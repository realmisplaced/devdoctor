import fs from 'node:fs';
import path from 'node:path';
import { createContext } from './context.js';
import { detectNode } from './detectors/node.js';
import { detectPython } from './detectors/python.js';
import { detectTools } from './detectors/tools.js';
import { detectEnv } from './detectors/env.js';
import { detectDocker } from './detectors/docker.js';
import { detectGit } from './detectors/git.js';
import { detectCustom } from './detectors/custom.js';

const DETECTORS = [detectNode, detectPython, detectTools, detectEnv, detectDocker, detectGit, detectCustom];

// A first-level folder containing one of these is treated as its own project.
const MANIFESTS = [
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Pipfile',
  'Cargo.toml',
  'go.mod',
  'Gemfile',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
  '.env.example',
];

const IGNORED_DIRS = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', 'venv', 'env',
  'example', 'examples', 'fixtures', 'test', 'tests', '__tests__', 'docs', 'doc', 'tmp', 'temp',
]);

const MAX_SUBPROJECTS = 25;

export function findSubprojects(root) {
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !IGNORED_DIRS.has(entry.name))
    .map((entry) => entry.name)
    .filter((name) => MANIFESTS.some((file) => fs.existsSync(path.join(root, name, file))))
    .sort()
    .slice(0, MAX_SUBPROJECTS);
}

/** Does a filter pattern ("node", "node.version", "custom.db") select this check id? */
export function matches(pattern, id) {
  return id === pattern || id.startsWith(`${pattern}.`) || id.startsWith(`${pattern}:`);
}

/**
 * Examine `root` (and its sub-projects) and return every check result.
 */
export async function diagnose({ root, only = [], skip = [], rootOnly = false, trust = false, config = null }) {
  const skipped = [...skip, ...(config?.skip ?? [])];
  const wants = (id) =>
    (only.length === 0 || only.some((pattern) => matches(pattern, id))) &&
    !skipped.some((pattern) => matches(pattern, id));

  const projects = [{ dir: root, label: '' }];
  if (!rootOnly) {
    for (const name of findSubprojects(root)) projects.push({ dir: path.join(root, name), label: name });
  }

  const perProject = await Promise.all(
    projects.map(async ({ dir, label }) => {
      const ctx = createContext({ root, dir, label, wants, trust, config });
      for (const detect of DETECTORS) detect(ctx);
      return ctx.results();
    }),
  );

  // "Rust 1.80" once is enough, even if ten crates each ask for it.
  const seen = new Set();
  const results = [];
  for (const result of perProject.flat()) {
    const key = `${result.id.split('@')[0]}\0${result.title}`;
    if (result.status === 'pass' && result.dir && seen.has(key)) continue;
    seen.add(key);
    results.push(result);
  }
  return results;
}

export function summarize(results) {
  const summary = { pass: 0, fail: 0, warn: 0, skip: 0 };
  for (const result of results) summary[result.status] = (summary[result.status] ?? 0) + 1;
  return summary;
}
