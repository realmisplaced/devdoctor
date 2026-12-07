import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { project, install, cli, byId } from './helpers.js';

const pkg = (extra = {}) => ({ name: 'demo', dependencies: { leftpad: '^1.0.0' }, ...extra });

test('a healthy project exits 0', () => {
  const dir = project({ 'package.json': pkg(), '.env.example': 'A=1\n', '.env': 'A=2\n' });
  install(dir, 'leftpad', '1.3.0');
  const run = cli([dir, '--json']);
  assert.equal(run.code, 0, run.stdout + run.stderr);
  assert.equal(run.json.ok, true);
  assert.equal(run.json.summary.fail, 0);
  assert.equal(byId(run.json, 'node.dependencies').status, 'pass');
  assert.equal(byId(run.json, 'env.variables').status, 'pass');
});

test('missing dependencies and env file are problems with fixes', () => {
  const dir = project({ 'package.json': pkg(), '.env.example': 'A=1\nB=2\n' });
  const run = cli([dir, '--json']);
  assert.equal(run.code, 1);
  assert.equal(run.json.ok, false);
  const deps = byId(run.json, 'node.dependencies');
  assert.equal(deps.status, 'fail');
  assert.equal(deps.fix.command, 'npm install');
  assert.equal(byId(run.json, 'env.file').status, 'fail');
  assert.equal(byId(run.json, 'env.file').fix.auto, true);
});

test('an unsatisfied engines.node range fails', () => {
  const dir = project({ 'package.json': { name: 'x', engines: { node: '<1' } } });
  const run = cli([dir, '--json']);
  assert.equal(run.code, 1);
  assert.match(byId(run.json, 'node.version').title, /does not satisfy "<1"/);
});

test('wrong dependency versions are named', () => {
  const dir = project({ 'package.json': pkg() });
  install(dir, 'leftpad', '0.9.0');
  const run = cli([dir, '--json']);
  const deps = byId(run.json, 'node.dependencies');
  assert.equal(deps.status, 'fail');
  assert.match(deps.details.join(' '), /leftpad \(installed 0\.9\.0, wants \^1\.0\.0\)/);
});

test('the lockfile decides the package manager', () => {
  const dir = project({ 'package.json': pkg(), 'pnpm-lock.yaml': '' });
  const run = cli([dir, '--json']);
  assert.equal(byId(run.json, 'node.dependencies').fix.command, 'pnpm install');
});

test('--fix creates .env and appends missing variables', () => {
  const dir = project({ '.env.example': 'A=1\nB="two words"\n' });
  const first = cli([dir, '--fix', '--json']);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  assert.equal(first.json.fixes.length, 1);
  assert.equal(first.json.fixes[0].ok, true);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'A=1\nB="two words"\n');

  fs.writeFileSync(path.join(dir, '.env'), 'A=mine');
  const second = cli([dir, '--json']);
  assert.equal(byId(second.json, 'env.variables').status, 'fail');
  const third = cli([dir, '--fix', '--json']);
  assert.equal(third.code, 0);
  const text = fs.readFileSync(path.join(dir, '.env'), 'utf8');
  assert.match(text, /^A=mine\n# added by devdoctor from \.env\.example\nB="two words"\n$/);
});

test('--dry-run changes nothing', () => {
  const dir = project({ '.env.example': 'A=1\n' });
  const run = cli([dir, '--fix', '--dry-run']);
  assert.match(run.stdout, /would run/);
  assert.equal(fs.existsSync(path.join(dir, '.env')), false);
});

test('--only and --skip select checks', () => {
  const dir = project({ 'package.json': pkg(), '.env.example': 'A=1\n' });
  const only = cli([dir, '--json', '--only', 'env']);
  assert.deepEqual(only.json.checks.map((c) => c.id), ['env.file']);
  const skip = cli([dir, '--json', '--skip', 'node,env']);
  assert.equal(skip.json.checks.length, 0);
  assert.equal(skip.code, 0);
});

test('sub-projects are checked and labelled', () => {
  const dir = project({ 'web/package.json': pkg(), 'node_modules/ignored/package.json': '{}' });
  const run = cli([dir, '--json']);
  const deps = byId(run.json, 'node.dependencies@web');
  assert.equal(deps.status, 'fail');
  assert.equal(deps.dir, 'web');
  assert.equal(cli([dir, '--json', '--root-only']).json.checks.length, 0);
});

test('custom checks: file, env, port and command', () => {
  const dir = project({
    'present.txt': 'x',
    'devdoctor.yml': [
      'checks:',
      '  - file: present.txt',
      '  - name: Seed',
      '    file: missing.txt',
      '    severity: warn',
      '    hint: get it from the wiki',
      '  - env: DEVDOCTOR_TEST_DEFINITELY_UNSET',
      '  - env: DEVDOCTOR_TEST_SET',
      '  - command: node',
      '    version: ">=18"',
      '  - command: surely-not-a-real-tool-xyz',
      'skip:',
      '  - git',
    ].join('\n'),
  });
  const run = cli([dir, '--json'], { env: { DEVDOCTOR_TEST_SET: '1' } });
  assert.equal(run.code, 1);
  const status = Object.fromEntries(run.json.checks.map((c) => [c.id, c.status]));
  assert.deepEqual(status, {
    'custom.file-present-txt': 'pass',
    'custom.seed': 'warn',
    'custom.env-devdoctor-test-definitely-unset': 'fail',
    'custom.env-devdoctor-test-set': 'pass',
    'custom.command-node': 'pass',
    'custom.command-surely-not-a-real-tool-xyz': 'fail',
  });
  assert.equal(byId(run.json, 'custom.seed').hint, 'get it from the wiki');
});

test('commands from devdoctor.yml only run once trusted', () => {
  const marker = 'ran.txt';
  const dir = project({
    'devdoctor.yml': `checks:\n  - name: Marker\n    run: node -e "require('fs').writeFileSync('${marker}','x')"\n`,
  });
  const untrusted = cli([dir, '--json']);
  assert.equal(byId(untrusted.json, 'custom.marker').status, 'skip');
  assert.equal(fs.existsSync(path.join(dir, marker)), false);
  assert.equal(untrusted.code, 0);

  const trusted = cli([dir, '--json', '--trust']);
  assert.equal(byId(trusted.json, 'custom.marker').status, 'pass');
  assert.equal(fs.existsSync(path.join(dir, marker)), true);

  // Trust is remembered for this exact file content...
  fs.rmSync(path.join(dir, marker));
  const again = cli([dir, '--json'], { env: { DEVDOCTOR_HOME: trusted.home } });
  assert.equal(byId(again.json, 'custom.marker').status, 'pass');

  // ...and withdrawn as soon as the file changes.
  fs.appendFileSync(path.join(dir, 'devdoctor.yml'), '  - file: other.txt\n');
  fs.rmSync(path.join(dir, marker));
  const changed = cli([dir, '--json'], { env: { DEVDOCTOR_HOME: trusted.home } });
  assert.equal(byId(changed.json, 'custom.marker').status, 'skip');
  assert.equal(fs.existsSync(path.join(dir, marker)), false);
});

test('a failing custom command reports its output', () => {
  const dir = project({
    'devdoctor.yml': `checks:\n  - name: Boom\n    run: node -e "console.error('db is down'); process.exit(3)"\n    fix: node -e "process.exit(0)"\n`,
  });
  const run = cli([dir, '--json', '--trust']);
  const check = byId(run.json, 'custom.boom');
  assert.equal(check.status, 'fail');
  assert.match(check.title, /exit code 3/);
  assert.deepEqual(check.details, ['db is down']);
  assert.equal(check.fix.auto, true);
});

test('--strict turns warnings into a failing exit code', () => {
  const dir = project({ 'devdoctor.yml': 'checks:\n  - file: nope.txt\n    severity: warn\n' });
  assert.equal(cli([dir]).code, 0);
  assert.equal(cli([dir, '--strict']).code, 1);
  assert.equal(cli([dir, '--strict', '--json']).json.ok, false);
});

test('bad config and bad usage exit with 2', () => {
  const dir = project({ 'devdoctor.yml': 'checks:\n  - name: nothing to check\n' });
  const run = cli([dir]);
  assert.equal(run.code, 2);
  assert.match(run.stderr, /needs exactly one of/);
  assert.equal(cli(['--nope']).code, 2);
  assert.equal(cli([path.join(dir, 'does-not-exist')]).code, 2);
  assert.equal(cli(['--format', 'xml']).code, 2);
});

test('init writes a config that parses, and refuses to overwrite', () => {
  const dir = project({});
  assert.equal(cli(['init', dir]).code, 0);
  assert.equal(fs.existsSync(path.join(dir, 'devdoctor.yml')), true);
  assert.equal(cli([dir, '--json']).code, 0);
  assert.equal(cli(['init', dir]).code, 2);
});

test('pretty, quiet and markdown output', () => {
  const dir = project({ 'package.json': pkg(), '.env.example': 'A=1\n', '.env': 'A=1\n' });
  const pretty = cli([dir]);
  assert.match(pretty.stdout, /Dependencies are not installed/);
  assert.match(pretty.stdout, /fix: npm install/);
  assert.match(pretty.stdout, /1 problem/);
  assert.match(pretty.stdout, /\.env exists/);
  assert.doesNotMatch(cli([dir, '--quiet']).stdout, /\.env exists/);
  const md = cli([dir, '--format', 'markdown']);
  assert.match(md.stdout, /\| ❌ \| `node\.dependencies` \|/);
  assert.match(cli(['--help']).stdout, /Usage/);
  assert.match(cli(['--version']).stdout, /^\d+\.\d+\.\d+/);
});

test('an empty folder says that nothing applies', () => {
  const run = cli([project({})]);
  assert.equal(run.code, 0);
  assert.match(run.stdout, /No checks apply here/);
});
