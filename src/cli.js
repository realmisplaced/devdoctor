import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { diagnose, summarize } from './diagnose.js';
import { planFixes, applyFixes } from './fix.js';
import { clearCaches } from './exec.js';
import { loadConfig, isTrusted, rememberTrust, ConfigError, CONFIG_FILES } from './config.js';
import { createStyle, renderPretty, renderJson, renderMarkdown } from './report.js';

const HELP = `devdoctor: find out why a repo won't run on your machine, and fix it.

Usage
  devdoctor [directory] [options]
  devdoctor init [directory]      write a starter devdoctor.yml

Options
  --fix               apply the automatic fixes, then check again
  --dry-run           with --fix: only show what would be run
  --json              machine-readable output (same as --format json)
  --format <name>     pretty (default), json or markdown
  --only <ids>        run only these checks or groups, e.g. --only node,env
  --skip <ids>        skip these checks or groups, e.g. --skip docker.ports
  --strict            exit with an error on warnings too
  --quiet             show only problems and warnings
  --root-only         do not look into sub-folders such as ./frontend
  --trust             allow the commands written in this repo's devdoctor.yml
  --no-color          plain output
  -v, --version       print the version
  -h, --help          print this help

Exit codes
  0  everything is fine     1  problems were found     2  devdoctor could not run
`;

const TEMPLATE = `# devdoctor.yml: project-specific checks, on top of what devdoctor detects by itself.
# Docs: https://github.com/realmisplaced/devdoctor#configuration
#
# Every check needs exactly one of: run, port, env, command, file.
# Optional for all: name, fix (a command for --fix), hint (text), severity (error | warn).
#
# checks:
#   - name: Database is reachable
#     run: pg_isready -h localhost -p 5432
#     fix: docker compose up -d db
#
#   - name: API port
#     port: 3000            # must be free; add "state: open" to require a listener
#
#   - env: STRIPE_SECRET_KEY
#     hint: Ask a teammate for the test key
#
#   - command: terraform
#     version: ">=1.5"
#
#   - file: config/local.json
#     fix: cp config/local.example.json config/local.json
#     severity: warn
#
# Turn off built-in checks by id or group:
# skip:
#   - docker.ports
#   - git
`;

class UsageError extends Error {}

export function parseArgs(argv) {
  const options = {
    command: 'check',
    dir: null,
    fix: false,
    dryRun: false,
    format: 'pretty',
    only: [],
    skip: [],
    strict: false,
    quiet: false,
    rootOnly: false,
    trust: false,
    color: null,
    help: false,
    version: false,
  };
  const args = [...argv];
  const list = (flag) => {
    const value = args.shift();
    if (!value || value.startsWith('-')) throw new UsageError(`${flag} needs a value`);
    return value.split(',').map((s) => s.trim()).filter(Boolean);
  };
  let first = true;
  while (args.length) {
    const arg = args.shift();
    if (first && arg === 'init') {
      options.command = 'init';
      first = false;
      continue;
    }
    first = false;
    switch (arg) {
      case '--fix': options.fix = true; break;
      case '--dry-run': options.dryRun = true; break;
      case '--json': options.format = 'json'; break;
      case '--format': {
        const [value] = list('--format');
        if (!['pretty', 'json', 'markdown'].includes(value)) throw new UsageError(`unknown format "${value}"`);
        options.format = value;
        break;
      }
      case '--only': options.only.push(...list('--only')); break;
      case '--skip': options.skip.push(...list('--skip')); break;
      case '--strict': options.strict = true; break;
      case '--quiet': case '-q': options.quiet = true; break;
      case '--root-only': options.rootOnly = true; break;
      case '--trust': options.trust = true; break;
      case '--no-color': options.color = false; break;
      case '--color': options.color = true; break;
      case '-h': case '--help': options.help = true; break;
      case '-v': case '--version': options.version = true; break;
      default:
        if (arg.startsWith('-')) throw new UsageError(`unknown option "${arg}"`);
        if (options.dir !== null) throw new UsageError(`unexpected argument "${arg}"`);
        options.dir = arg;
    }
  }
  if (options.dryRun) options.fix = true;
  return options;
}

function readVersion() {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')).version;
}

function useColor(options, stream) {
  if (options.color !== null) return options.color;
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY);
}

async function askToTrust(config, style) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write(`\n ${style.bold(config.file)} wants devdoctor to run these commands:\n`);
    for (const command of config.commands) process.stderr.write(`   ${style.cyan('$')} ${command}\n`);
    const answer = await rl.question(' Allow them for this version of the file? [y/N] ');
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

function runInit(root) {
  const existing = CONFIG_FILES.find((name) => fs.existsSync(path.join(root, name)));
  if (existing) {
    console.error(`${existing} already exists in ${root}`);
    return 2;
  }
  fs.writeFileSync(path.join(root, 'devdoctor.yml'), TEMPLATE, { flag: 'wx' });
  console.log(`Created ${path.join(root, 'devdoctor.yml')}. Uncomment the examples to add your own checks.`);
  return 0;
}

export async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    console.error(`devdoctor: ${err.message}\nTry: devdoctor --help`);
    return 2;
  }
  const version = readVersion();
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  if (options.version) {
    console.log(version);
    return 0;
  }

  const root = path.resolve(options.dir ?? '.');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    console.error(`devdoctor: "${root}" is not a directory`);
    return 2;
  }
  if (options.command === 'init') return runInit(root);

  let config;
  try {
    config = loadConfig(root);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(`devdoctor: ${err.message}`);
    return 2;
  }

  const pretty = options.format === 'pretty';
  const style = createStyle({ color: useColor(options, process.stdout) });

  // Commands written in a repo's config are only run once the user agrees.
  let trust = false;
  if (config && config.commands.length) {
    if (options.trust) {
      rememberTrust(config);
      trust = true;
    } else if (isTrusted(config)) {
      trust = true;
    } else if (pretty && process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) {
      trust = await askToTrust(config, style);
      if (trust) rememberTrust(config);
    }
  }

  const started = performance.now();
  const run = () => diagnose({ root, only: options.only, skip: options.skip, rootOnly: options.rootOnly, trust, config });
  let results = await run();
  let fixes = null;

  if (options.fix) {
    const plan = planFixes(results);
    if (options.dryRun) {
      fixes = plan.map((fix) => ({ id: fix.id, description: fix.description, command: fix.command ?? null, ok: null, error: null }));
      if (pretty) {
        console.log('');
        if (!plan.length) console.log(' Nothing to fix automatically.');
        else {
          console.log(` ${style.bold('devdoctor --fix would run:')}`);
          for (const fix of plan) {
            const where = fix.cwdLabel && fix.cwdLabel !== '.' ? style.dim(` (in ${fix.cwdLabel})`) : '';
            console.log(`  ${style.cyan(style.symbols.arrow)} ${fix.command ?? fix.description}${where}`);
          }
        }
        console.log('');
        return summarize(results).fail ? 1 : 0;
      }
    } else if (plan.length) {
      fixes = await applyFixes(plan, {
        // Keep stdout clean for --json / --format markdown.
        stdio: pretty ? 'inherit' : process.stderr,
        onStart: (fix) => {
          const where = fix.cwdLabel && fix.cwdLabel !== '.' ? ` (in ${fix.cwdLabel})` : '';
          const line = `\n ${style.cyan(style.symbols.arrow)} ${style.bold(fix.command ?? fix.description)}${style.dim(where)}\n`;
          (pretty ? process.stdout : process.stderr).write(line);
        },
      });
      clearCaches();
      results = await run();
    } else {
      fixes = [];
    }
  }

  const elapsedMs = performance.now() - started;
  const name = path.basename(root);
  if (options.format === 'json') {
    console.log(renderJson({ results, root, version, fixes, strict: options.strict }));
  } else if (options.format === 'markdown') {
    console.log(renderMarkdown({ results, name }));
  } else {
    console.log(renderPretty({ results, name, version, elapsedMs, fixes, quiet: options.quiet, style }));
  }

  const summary = summarize(results);
  if (summary.fail || (options.strict && summary.warn)) return 1;
  return 0;
}
