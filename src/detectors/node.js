import fs from 'node:fs';
import path from 'node:path';
import { which, toolVersion } from '../exec.js';
import { satisfies, parseVersion, suggestVersion } from '../semver.js';
import { installHint, nodeVersionHint } from '../platform.js';
import { displayDir } from '../context.js';

const GROUP = 'Node.js';

const LOCKFILES = [
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
];

/** Version files such as .nvmrc pin one version; "20" or "20.11.0" style. */
export function checkPinnedVersion(installed, pinned) {
  const text = pinned.trim().replace(/^v/, '');
  if (!/^\d+(\.\d+){0,2}$/.test(text)) return null; // "lts/*", "node", ...
  const want = text.split('.').map(Number);
  const have = parseVersion(installed);
  if (!have) return null;
  if (have[0] !== want[0]) return 'fail';
  for (let i = 1; i < want.length; i++) {
    if (have[i] > want[i]) return 'pass';
    if (have[i] < want[i]) return 'warn';
  }
  return 'pass';
}

/** Read the version a tool is pinned to in .tool-versions (asdf / mise). */
export function toolVersionsEntry(text, names) {
  if (!text) return null;
  for (const line of text.split(/\r?\n/)) {
    const [tool, version] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (tool && version && names.includes(tool)) return version;
  }
  return null;
}

function findUp(startDir, rootDir, names) {
  let dir = startDir;
  for (;;) {
    for (const name of names) {
      if (fs.existsSync(path.join(dir, name))) return { dir, name };
    }
    if (path.resolve(dir) === path.resolve(rootDir)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Which package manager does this project use, and where is its lockfile? */
export function detectPackageManager(ctx, pkg) {
  const lockNames = LOCKFILES.map(([name]) => name);
  const lock = findUp(ctx.dir, ctx.root, lockNames);
  const field = typeof pkg?.packageManager === 'string' ? /^(npm|pnpm|yarn|bun)@([\w.]+)/.exec(pkg.packageManager) : null;
  const fromLock = lock ? LOCKFILES.find(([name]) => name === lock.name)[1] : null;
  return {
    name: field?.[1] ?? fromLock ?? 'npm',
    wantedVersion: field?.[2] ?? null,
    installDir: lock?.dir ?? ctx.dir,
    lockfile: lock?.name ?? null,
    source: field ? '"packageManager" in package.json' : lock ? lock.name : 'default',
  };
}

function resolveInstalled(name, startDir, rootDir) {
  let dir = startDir;
  for (;;) {
    const manifest = path.join(dir, 'node_modules', name, 'package.json');
    if (fs.existsSync(manifest)) {
      try {
        return { version: JSON.parse(fs.readFileSync(manifest, 'utf8')).version ?? null };
      } catch {
        return { version: null };
      }
    }
    if (path.resolve(dir) === path.resolve(rootDir)) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const NON_REGISTRY = /^(git|https?|file|link|workspace|npm|github|gitlab|bitbucket|catalog|portal|patch|jsr)[:+]/;

/** Compare declared dependencies with what is actually in node_modules. */
export function auditDependencies(pkg, dir, rootDir) {
  const declared = { ...pkg.dependencies, ...pkg.devDependencies };
  const missing = [];
  const outdated = [];
  let total = 0;
  for (const [name, range] of Object.entries(declared)) {
    if (typeof range !== 'string') continue;
    total++;
    const installed = resolveInstalled(name, dir, rootDir);
    if (!installed) {
      missing.push(name);
      continue;
    }
    if (NON_REGISTRY.test(range) || range.includes('/') || !installed.version) continue;
    if (satisfies(installed.version, range) === false) {
      outdated.push(`${name} (installed ${installed.version}, wants ${range})`);
    }
  }
  return { total, missing, outdated };
}

function list(items, max = 8) {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} and ${items.length - max} more`;
}

export function detectNode(ctx) {
  if (!ctx.has('package.json')) return;
  const pkg = ctx.json('package.json');

  if (pkg === undefined) {
    ctx.add('node.manifest', GROUP, () => ({
      status: 'fail',
      title: 'package.json is not valid JSON',
      hint: 'Fix the syntax error in package.json (look for trailing commas or merge-conflict markers)',
    }));
    return;
  }

  ctx.add('node.version', GROUP, async () => {
    const installed = await toolVersion('node');
    if (!installed) {
      return { status: 'fail', title: 'Node.js is not installed', hint: installHint('node') };
    }
    const range = typeof pkg.engines?.node === 'string' ? pkg.engines.node : null;
    if (range) {
      const ok = satisfies(installed, range);
      if (ok === false) {
        return {
          status: 'fail',
          title: `Node ${installed} does not satisfy "${range}" (package.json engines)`,
          hint: nodeVersionHint(suggestVersion(range)),
        };
      }
    }
    const pins = [
      ['.nvmrc', ctx.read('.nvmrc')],
      ['.node-version', ctx.read('.node-version')],
      ['.tool-versions', toolVersionsEntry(ctx.read('.tool-versions'), ['nodejs', 'node'])],
    ];
    for (const [file, pinned] of pins) {
      if (!pinned) continue;
      const verdict = checkPinnedVersion(installed, pinned);
      const want = pinned.trim().replace(/^v/, '');
      if (verdict === 'fail') {
        return {
          status: 'fail',
          title: `Node ${installed} is installed, but ${file} asks for ${want}`,
          hint: nodeVersionHint(want),
        };
      }
      if (verdict === 'warn') {
        return {
          status: 'warn',
          title: `Node ${installed} is older than ${want} from ${file}`,
          hint: nodeVersionHint(want),
        };
      }
    }
    const source = range ? ` (satisfies "${range}")` : '';
    return { status: 'pass', title: `Node ${installed}${source}` };
  });

  const pm = detectPackageManager(ctx, pkg);

  ctx.add('node.package-manager', GROUP, async () => {
    const present = LOCKFILES.filter(([name]) => ctx.has(name));
    const managers = [...new Set(present.map(([, manager]) => manager))];
    const installed = await toolVersion(pm.name);
    if (!installed) {
      const viaCorepack = (pm.name === 'pnpm' || pm.name === 'yarn') && which('corepack');
      return {
        status: 'fail',
        title: `${pm.name} is not installed (required by ${pm.source})`,
        hint: viaCorepack ? 'corepack enable' : installHint(pm.name),
      };
    }
    if (pm.wantedVersion) {
      const want = parseVersion(pm.wantedVersion);
      const have = parseVersion(installed);
      if (want && have && want[0] !== have[0]) {
        return {
          status: 'warn',
          title: `${pm.name} ${installed} is installed, but the project pins ${pm.name}@${pm.wantedVersion}`,
          hint: which('corepack') ? 'corepack enable' : `npm install -g ${pm.name}@${pm.wantedVersion}`,
        };
      }
    }
    if (managers.length > 1) {
      return {
        status: 'warn',
        title: `Lockfiles of several package managers found: ${present.map(([name]) => name).join(', ')}`,
        hint: `Keep only the lockfile of the package manager the project really uses (looks like ${pm.name})`,
      };
    }
    return { status: 'pass', title: `${pm.name} ${installed}` };
  });

  ctx.add('node.dependencies', GROUP, () => {
    if (pkg === null || typeof pkg !== 'object') return null;
    // Yarn Plug'n'Play has no node_modules to inspect.
    if (ctx.has('.pnp.cjs') || fs.existsSync(path.join(pm.installDir, '.pnp.cjs'))) {
      return { status: 'pass', title: "Dependencies are managed by Yarn Plug'n'Play" };
    }
    const { total, missing, outdated } = auditDependencies(pkg, ctx.dir, ctx.root);
    if (total === 0) return null;

    const where = path.relative(ctx.root, pm.installDir).split(path.sep).join('/');
    const fix = {
      description: `Install dependencies with ${pm.name}`,
      command: `${pm.name} install`,
      cwd: pm.installDir,
      cwdLabel: where ? `./${where}` : displayDir({ label: '' }),
      auto: Boolean(which(pm.name)),
    };

    if (missing.length === total) {
      return { status: 'fail', title: `Dependencies are not installed (${total} packages)`, fix };
    }
    if (missing.length || outdated.length) {
      const parts = [];
      if (missing.length) parts.push(`${missing.length} missing`);
      if (outdated.length) parts.push(`${outdated.length} at the wrong version`);
      const details = [];
      if (missing.length) details.push(`missing: ${list(missing)}`);
      if (outdated.length) details.push(`wrong version: ${list(outdated, 5)}`);
      return {
        status: 'fail',
        title: `Dependencies are out of sync with package.json: ${parts.join(', ')}`,
        details,
        fix,
      };
    }
    return { status: 'pass', title: `All ${total} dependencies are installed` };
  });
}
