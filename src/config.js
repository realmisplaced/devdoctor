import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseYaml } from './yaml.js';

export const CONFIG_FILES = ['devdoctor.yml', 'devdoctor.yaml', '.devdoctor.yml', 'devdoctor.json'];
const KINDS = ['run', 'port', 'env', 'command', 'file'];

export class ConfigError extends Error {}

function slug(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

function validateCheck(raw, index, file) {
  const where = `${file}: checks[${index}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${where} must be a map, e.g. "- name: ... / run: ..."`);
  }
  const kinds = KINDS.filter((kind) => raw[kind] !== undefined && raw[kind] !== null);
  if (kinds.length !== 1) {
    throw new ConfigError(`${where} needs exactly one of: ${KINDS.join(', ')}`);
  }
  const kind = kinds[0];
  const value = raw[kind];
  if (kind === 'port') {
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new ConfigError(`${where}: "port" must be a number between 1 and 65535`);
    }
  } else if (typeof value !== 'string' || !value.trim()) {
    throw new ConfigError(`${where}: "${kind}" must be a non-empty string`);
  }
  const state = raw.state ?? 'free';
  if (kind === 'port' && !['free', 'open'].includes(state)) {
    throw new ConfigError(`${where}: "state" must be "free" or "open"`);
  }
  const severity = raw.severity ?? 'error';
  if (!['error', 'warn'].includes(severity)) {
    throw new ConfigError(`${where}: "severity" must be "error" or "warn"`);
  }
  for (const key of ['name', 'fix', 'hint', 'version']) {
    if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string' && typeof raw[key] !== 'number') {
      throw new ConfigError(`${where}: "${key}" must be text`);
    }
  }
  const name = raw.name != null ? String(raw.name) : null;
  return {
    kind,
    value,
    name,
    id: `custom.${slug(name ?? `${kind}-${value}`) || index}`,
    fix: raw.fix != null ? String(raw.fix) : null,
    hint: raw.hint != null ? String(raw.hint) : null,
    version: raw.version != null ? String(raw.version) : null,
    state,
    severity,
  };
}

/** Load devdoctor.yml (or .json) from `root`. Returns null when there is none. */
export function loadConfig(root) {
  const file = CONFIG_FILES.find((name) => fs.existsSync(path.join(root, name)));
  if (!file) return null;
  const fullPath = path.join(root, file);
  const text = fs.readFileSync(fullPath, 'utf8');
  let data;
  try {
    data = file.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  } catch (err) {
    throw new ConfigError(`${file}: ${err.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ConfigError(`${file}: expected top-level keys "checks" and/or "skip"`);
  }
  for (const key of Object.keys(data)) {
    if (!['checks', 'skip'].includes(key)) throw new ConfigError(`${file}: unknown key "${key}"`);
  }
  const rawChecks = data.checks ?? [];
  if (!Array.isArray(rawChecks)) throw new ConfigError(`${file}: "checks" must be a list`);
  const skip = data.skip ?? [];
  if (!Array.isArray(skip) || skip.some((s) => typeof s !== 'string')) {
    throw new ConfigError(`${file}: "skip" must be a list of check ids`);
  }
  const checks = rawChecks.map((raw, index) => validateCheck(raw, index, file));
  // Commands from the repo that devdoctor would execute. These need trust.
  const commands = [];
  for (const check of checks) {
    if (check.kind === 'run') commands.push(check.value);
    if (check.fix) commands.push(check.fix);
  }
  return {
    file,
    path: fullPath,
    checks,
    skip,
    commands,
    hash: crypto.createHash('sha256').update(`${path.resolve(fullPath)}\0${text}`).digest('hex'),
  };
}

function trustFile() {
  const base =
    process.env.DEVDOCTOR_HOME ||
    (process.platform === 'win32' && process.env.APPDATA
      ? path.join(process.env.APPDATA, 'devdoctor')
      : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'devdoctor'));
  return path.join(base, 'trusted.json');
}

function readTrusted() {
  try {
    const data = JSON.parse(fs.readFileSync(trustFile(), 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** Has the user approved running the commands in exactly this version of the config? */
export function isTrusted(config) {
  return readTrusted().includes(config.hash);
}

export function rememberTrust(config) {
  const file = trustFile();
  const hashes = readTrusted();
  if (hashes.includes(config.hash)) return;
  hashes.push(config.hash);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(hashes.slice(-500), null, 2));
}
