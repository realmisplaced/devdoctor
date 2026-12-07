import fs from 'node:fs';
import { exec } from '../exec.js';

const GROUP = 'Environment';
const EXAMPLE_SUFFIX = /\.(example|sample|template|dist)$/;

/** Parse dotenv text into an ordered list of { key, value, line }. */
export function parseEnv(text) {
  const entries = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, '');
    entries.push({ key: m[1], value, line: line.trim().replace(/^export\s+/, '') });
  }
  return entries;
}

/** Example files in a directory and the real file each one stands for. */
export function findExampleFiles(names) {
  return names
    .filter((name) => /^\.env/.test(name) && EXAMPLE_SUFFIX.test(name))
    .sort()
    .map((example) => ({ example, target: example.replace(EXAMPLE_SUFFIX, '') }));
}

// Files that frameworks also load, so a key defined there counts as present.
function relatedFiles(target) {
  if (target !== '.env') return [target];
  return ['.env', '.env.local', '.env.development', '.env.development.local'];
}

export function detectEnv(ctx) {
  let names;
  try {
    names = fs.readdirSync(ctx.dir);
  } catch {
    return;
  }
  const examples = findExampleFiles(names);

  for (const { example, target } of examples) {
    const suffix = examples.length > 1 ? `:${target}` : '';
    const related = relatedFiles(target);
    const existing = related.filter((file) => ctx.has(file));

    ctx.add(`env.file${suffix}`, GROUP, () => {
      if (existing.length) return { status: 'pass', title: `${existing[0]} exists` };
      return {
        status: 'fail',
        title: `${target} is missing (${example} shows what it should contain)`,
        fix: {
          description: `Create ${target} from ${example}`,
          auto: true,
          apply: () => fs.copyFileSync(ctx.path(example), ctx.path(target), fs.constants.COPYFILE_EXCL),
        },
      };
    });

    ctx.add(`env.variables${suffix}`, GROUP, () => {
      if (!existing.length) return null; // reported by env.file
      const wanted = parseEnv(ctx.read(example));
      if (!wanted.length) return null;
      const defined = new Set();
      for (const file of existing) {
        for (const { key } of parseEnv(ctx.read(file))) defined.add(key);
      }
      const missing = wanted.filter(({ key }) => !defined.has(key) && process.env[key] === undefined);
      if (!missing.length) {
        return { status: 'pass', title: `All ${wanted.length} variables from ${example} are set` };
      }
      const file = existing[0];
      return {
        status: 'fail',
        title: `${file} is missing ${missing.length} variable${missing.length === 1 ? '' : 's'} from ${example}`,
        details: [`missing: ${missing.map(({ key }) => key).join(', ')}`],
        fix: {
          description: `Append the missing variables to ${file} with their example values`,
          auto: true,
          apply: () => {
            const current = ctx.read(file) ?? '';
            const lead = current === '' || current.endsWith('\n') ? '' : '\n';
            const block = [`# added by devdoctor from ${example}`, ...missing.map(({ line }) => line)].join('\n');
            fs.appendFileSync(ctx.path(file), `${lead}${block}\n`);
          },
        },
      };
    });
  }

  // A committed .env is the classic way secrets leak.
  if (ctx.has('.env')) {
    ctx.add('env.git-tracked', GROUP, async () => {
      const result = await exec('git', ['ls-files', '--error-unmatch', '--', '.env'], { cwd: ctx.dir });
      if (result.missing || !result.ok) return null; // no git, not a repo, or not tracked
      return {
        status: 'warn',
        title: '.env is committed to git, so its secrets are in the repository history',
        hint: 'git rm --cached .env, add ".env" to .gitignore, then rotate any real secrets',
      };
    });
  }
}
