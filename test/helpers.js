import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'devdoctor.js');

/** Create a temporary project from a { 'relative/path': 'content' } map. */
export function project(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devdoctor-test-'));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return dir;
}

/** Pretend a package is installed in node_modules. */
export function install(dir, name, version) {
  const target = path.join(dir, 'node_modules', name);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name, version }));
}

/** Run the real CLI. Returns { code, stdout, stderr, json }. */
export function cli(args, { env = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devdoctor-home-'));
  const result = spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', DEVDOCTOR_HOME: home, CI: '', ...env },
  });
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // not JSON output
  }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json, home };
}

export const byId = (json, id) => json.checks.find((check) => check.id === id);
