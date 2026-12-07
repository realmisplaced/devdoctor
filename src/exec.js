import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findVersion } from './semver.js';

const isWindows = process.platform === 'win32';
const whichCache = new Map();

/** Locate an executable on PATH. Returns its full path or null. */
export function which(command) {
  if (whichCache.has(command)) return whichCache.get(command);
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = isWindows
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];
  let found = null;
  outer: for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.statSync(candidate).isFile()) {
          if (!isWindows) fs.accessSync(candidate, fs.constants.X_OK);
          found = candidate;
          break outer;
        }
      } catch {
        // keep looking
      }
    }
  }
  whichCache.set(command, found);
  return found;
}

function collect(child, timeout) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout);
    child.stdout?.on('data', (d) => (stdout += d));
    child.stderr?.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: stderr || String(err.message), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, code, stdout, stderr, timedOut });
    });
  });
}

/**
 * Run a known executable with fixed arguments (never repo-provided input).
 * Resolves to { ok, code, stdout, stderr, timedOut, missing }.
 */
export async function exec(command, args = [], { cwd, timeout = 10_000 } = {}) {
  const resolved = which(command);
  if (!resolved) {
    return { ok: false, code: null, stdout: '', stderr: '', timedOut: false, missing: true };
  }
  const options = { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
  let child;
  try {
    if (isWindows && /\.(cmd|bat)$/i.test(resolved)) {
      // Batch files cannot be spawned directly on Windows.
      const line = [`"${resolved}"`, ...args.map((a) => (/[\s"]/.test(a) ? `"${a}"` : a))].join(' ');
      child = spawn(line, { ...options, shell: true });
    } else {
      child = spawn(resolved, args, options);
    }
  } catch (err) {
    return { ok: false, code: null, stdout: '', stderr: String(err.message), timedOut: false };
  }
  return collect(child, timeout);
}

/** Run a shell command line (used for fixes and trusted custom checks). */
export async function shell(commandLine, { cwd, timeout = 120_000, inherit = false, env } = {}) {
  let child;
  try {
    child = spawn(commandLine, {
      cwd,
      shell: true,
      windowsHide: true,
      env: env ?? process.env,
      stdio: inherit ? ['ignore', inherit, inherit] : ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return { ok: false, code: null, stdout: '', stderr: String(err.message), timedOut: false };
  }
  return collect(child, timeout);
}

const versionCache = new Map();

/**
 * Installed version of a tool, or null when it is missing / not runnable.
 * Results are cached for the lifetime of the process.
 */
export function toolVersion(command, args = ['--version']) {
  const key = `${command} ${args.join(' ')}`;
  if (!versionCache.has(key)) {
    versionCache.set(
      key,
      exec(command, args).then((r) => {
        if (r.missing || r.timedOut) return null;
        const version = findVersion(`${r.stdout}\n${r.stderr}`);
        // A zero exit with no version still means "it exists".
        if (!version) return r.ok ? '0.0.0' : null;
        return version;
      }),
    );
  }
  return versionCache.get(key);
}

export function clearCaches() {
  whichCache.clear();
  versionCache.clear();
}
