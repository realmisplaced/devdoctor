import fs from 'node:fs';
import path from 'node:path';

/**
 * A context describes one project directory being examined.
 * `root` is the directory devdoctor was pointed at; `dir` is either the
 * root itself or one of its sub-projects (then `label` is its relative name).
 */
export function createContext({ root, dir, label = '', wants = () => true, trust = false, config = null }) {
  const pending = [];
  const ctx = {
    root,
    dir,
    label,
    trust,
    config,
    isRoot: dir === root,
    path: (rel) => path.join(dir, rel),
    has(rel) {
      return fs.existsSync(path.join(dir, rel));
    },
    isDir(rel) {
      try {
        return fs.statSync(path.join(dir, rel)).isDirectory();
      } catch {
        return false;
      }
    },
    read(rel) {
      try {
        return fs.readFileSync(path.join(dir, rel), 'utf8').replace(/^﻿/, '');
      } catch {
        return null;
      }
    },
    json(rel) {
      const text = ctx.read(rel);
      if (text === null) return null;
      try {
        return JSON.parse(text);
      } catch {
        return undefined; // exists but is not valid JSON
      }
    },
    /** First of the given file names that exists, or null. */
    firstOf(names) {
      return names.find((name) => ctx.has(name)) ?? null;
    },
    /**
     * Register a check. `fn` resolves to a result
     * ({ status, title, details?, hint?, fix? }) or null when not applicable.
     */
    add(id, group, fn) {
      if (!wants(id)) return;
      const fullId = label ? `${id}@${label}` : id;
      const base = { id: fullId, group, dir: label };
      pending.push(
        Promise.resolve()
          .then(fn)
          .then(
            (result) => {
              if (!result) return null;
              // Tell the user where a fix command has to be run.
              if (result.fix && !result.fix.cwdLabel && label) result.fix.cwdLabel = `./${label}`;
              return { ...base, ...result };
            },
            (err) => ({
              ...base,
              status: 'warn',
              title: `devdoctor could not run this check (${err?.message ?? err})`,
            }),
          ),
      );
    },
    async results() {
      return (await Promise.all(pending)).filter(Boolean);
    },
  };
  return ctx;
}

/** How a path inside the project should be shown to the user. */
export function displayDir(ctx) {
  return ctx.label ? `./${ctx.label}` : '.';
}
