import fs from 'node:fs';
import path from 'node:path';
import { which, toolVersion } from '../exec.js';
import { satisfies, pep440ToRange, suggestVersion } from '../semver.js';
import { installHint, pythonVersionHint } from '../platform.js';
import { checkPinnedVersion, toolVersionsEntry } from './node.js';

const GROUP = 'Python';
const MARKERS = ['pyproject.toml', 'requirements.txt', 'Pipfile', 'setup.py', 'uv.lock', 'poetry.lock', 'pdm.lock', '.python-version'];

/** The interpreter to use: { command, args, version } or null. */
async function findPython() {
  const candidates = [
    ['python3', ['--version']],
    ['python', ['--version']],
    ['py', ['-3', '--version']],
  ];
  for (const [command, args] of candidates) {
    const version = await toolVersion(command, args);
    // The Windows Store stub answers without a real version.
    if (version && version !== '0.0.0') return { command, version };
  }
  return null;
}

export function requiresPython(pyproject) {
  const m = /^\s*requires-python\s*=\s*["']([^"']+)["']/m.exec(pyproject ?? '');
  return m ? m[1] : null;
}

function findVenv(ctx) {
  for (const name of ['.venv', 'venv', 'env']) {
    if (fs.existsSync(path.join(ctx.dir, name, 'pyvenv.cfg'))) return name;
  }
  return null;
}

export function detectPython(ctx) {
  if (!ctx.firstOf(MARKERS)) return;
  const pyproject = ctx.read('pyproject.toml');

  ctx.add('python.version', GROUP, async () => {
    const python = await findPython();
    if (!python) {
      return { status: 'fail', title: 'Python is not installed', hint: installHint('python') };
    }
    const spec = requiresPython(pyproject);
    if (spec) {
      const range = pep440ToRange(spec);
      if (range && satisfies(python.version, range) === false) {
        return {
          status: 'fail',
          title: `Python ${python.version} does not satisfy "${spec}" (pyproject.toml requires-python)`,
          hint: pythonVersionHint(suggestVersion(spec)),
        };
      }
    }
    const pins = [
      ['.python-version', ctx.read('.python-version')?.split(/\r?\n/)[0]],
      ['.tool-versions', toolVersionsEntry(ctx.read('.tool-versions'), ['python'])],
    ];
    for (const [file, pinned] of pins) {
      if (!pinned) continue;
      const want = pinned.trim();
      // For Python, a different minor version (3.10 vs 3.12) is a real mismatch.
      const [major, minor] = want.split('.');
      const sameMinor = minor === undefined || satisfies(python.version, `${major}.${minor}.x`);
      const verdict = checkPinnedVersion(python.version, want);
      if (verdict === 'fail' || (verdict !== null && sameMinor === false)) {
        return {
          status: 'fail',
          title: `Python ${python.version} is installed, but ${file} asks for ${want}`,
          hint: pythonVersionHint(want),
        };
      }
    }
    return { status: 'pass', title: `Python ${python.version}${spec ? ` (satisfies "${spec}")` : ''}` };
  });

  // Which tool manages this project's environment?
  let manager = null;
  if (ctx.has('uv.lock')) manager = 'uv';
  else if (ctx.has('poetry.lock') || /^\[tool\.poetry\]/m.test(pyproject ?? '')) manager = 'poetry';
  else if (ctx.has('pdm.lock')) manager = 'pdm';
  else if (ctx.has('Pipfile')) manager = 'pipenv';

  if (manager) {
    ctx.add('python.tool', GROUP, async () => {
      const version = await toolVersion(manager);
      if (version) return { status: 'pass', title: `${manager} ${version}` };
      return { status: 'fail', title: `${manager} is not installed (the project uses it)`, hint: installHint(manager) };
    });
  }

  ctx.add('python.venv', GROUP, async () => {
    const venv = findVenv(ctx);
    if (venv) return { status: 'pass', title: `Virtual environment found in ${venv}/` };
    if (process.env.VIRTUAL_ENV || process.env.CONDA_PREFIX) {
      return { status: 'pass', title: 'A virtual environment is active' };
    }
    if (manager === 'uv') {
      return {
        status: 'fail',
        title: 'No virtual environment yet (.venv is missing)',
        fix: { description: 'Create the environment and install dependencies with uv', command: 'uv sync', cwd: ctx.dir, auto: Boolean(which('uv')) },
      };
    }
    // poetry, pipenv and pdm keep environments outside the project by default.
    if (manager) return null;
    if (!ctx.has('requirements.txt')) return null;

    const python = await findPython();
    const bin = process.platform === 'win32' ? '.venv\\Scripts\\python' : '.venv/bin/python';
    const launcher = python?.command === 'py' ? 'py -3' : (python?.command ?? 'python');
    return {
      status: 'warn',
      title: 'No virtual environment found, so requirements.txt is probably not installed',
      fix: {
        description: 'Create .venv and install requirements.txt into it',
        command: `${launcher} -m venv .venv && ${bin} -m pip install -r requirements.txt`,
        cwd: ctx.dir,
        auto: Boolean(python),
      },
    };
  });
}
