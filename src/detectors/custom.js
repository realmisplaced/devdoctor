import { shell, which, toolVersion } from '../exec.js';
import { satisfies } from '../semver.js';
import { installHint, whoUsesPortHint } from '../platform.js';
import { isPortInUse } from '../ports.js';
import { parseEnv } from './env.js';

const GROUP = 'Project checks';

function lastLines(text, count = 3) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count);
}

export function detectCustom(ctx) {
  if (!ctx.isRoot || !ctx.config) return;

  for (const check of ctx.config.checks) {
    const bad = check.severity === 'warn' ? 'warn' : 'fail';
    // A fix written in the repo's config is a command from the repo: it needs trust.
    const fix = check.fix
      ? { description: check.fix, command: check.fix, cwd: ctx.dir, auto: ctx.trust, needsTrust: !ctx.trust }
      : undefined;
    const problem = (title, extra = {}) => ({ status: bad, title, hint: check.hint ?? extra.hint, fix, details: extra.details });

    ctx.add(check.id, GROUP, async () => {
      switch (check.kind) {
        case 'run': {
          const name = check.name ?? check.value;
          if (!ctx.trust) {
            return {
              status: 'skip',
              title: `${name}: not run, because ${ctx.config.file} is not trusted yet`,
              hint: `Review ${ctx.config.file}, then run: devdoctor --trust`,
            };
          }
          const result = await shell(check.value, { cwd: ctx.dir, timeout: 60_000 });
          if (result.ok) return { status: 'pass', title: name };
          const why = result.timedOut ? 'timed out after 60s' : `exit code ${result.code}`;
          return problem(`${name} (${why})`, { details: lastLines(result.stderr || result.stdout) });
        }
        case 'port': {
          const inUse = await isPortInUse(check.value);
          const name = check.name ?? `Port ${check.value}`;
          if (check.state === 'open') {
            if (inUse) return { status: 'pass', title: `${name}: something is listening on port ${check.value}` };
            return problem(`${name}: nothing is listening on port ${check.value}`);
          }
          if (!inUse) return { status: 'pass', title: `${name}: port ${check.value} is free` };
          return problem(`${name}: port ${check.value} is already in use`, {
            hint: `Find the program with: ${whoUsesPortHint(check.value)}`,
          });
        }
        case 'env': {
          const name = check.value;
          let present = process.env[name] !== undefined && process.env[name] !== '';
          if (!present) {
            for (const file of ['.env', '.env.local']) {
              if (parseEnv(ctx.read(file)).some((entry) => entry.key === name && entry.value !== '')) present = true;
            }
          }
          if (present) return { status: 'pass', title: `${check.name ?? name}: ${name} is set` };
          return problem(`${check.name ?? name}: environment variable ${name} is not set`, {
            hint: `Set ${name} in your shell or in .env`,
          });
        }
        case 'command': {
          const tool = check.value;
          const label = check.name ?? tool;
          if (!which(tool)) {
            return problem(`${label}: "${tool}" is not installed`, { hint: installHint(tool) });
          }
          if (!check.version) return { status: 'pass', title: `${label}: ${tool} is installed` };
          const version = await toolVersion(tool);
          const ok = version && version !== '0.0.0' ? satisfies(version, check.version) : null;
          if (ok === false) {
            return problem(`${label}: ${tool} ${version} does not satisfy "${check.version}"`, { hint: installHint(tool) });
          }
          if (ok === null) {
            return { status: 'warn', title: `${label}: could not tell whether ${tool} satisfies "${check.version}"` };
          }
          return { status: 'pass', title: `${label}: ${tool} ${version}` };
        }
        case 'file': {
          if (ctx.has(check.value)) return { status: 'pass', title: `${check.name ?? check.value}: ${check.value} exists` };
          return problem(`${check.name ?? check.value}: ${check.value} is missing`);
        }
        default:
          return null;
      }
    });
  }
}
