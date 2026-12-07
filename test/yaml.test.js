import test from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml, YamlError } from '../src/yaml.js';

test('parses the documented config shape', () => {
  const data = parseYaml(`
# comment
checks:
  - name: Database is reachable   # trailing comment
    run: pg_isready -h localhost -p 5432
    fix: docker compose up -d db

  - name: API port
    port: 3000
    state: open
  - env: STRIPE_SECRET_KEY
  - command: terraform
    version: ">=1.5"
skip:
  - docker.ports
  - git
`);
  assert.deepEqual(data, {
    checks: [
      { name: 'Database is reachable', run: 'pg_isready -h localhost -p 5432', fix: 'docker compose up -d db' },
      { name: 'API port', port: 3000, state: 'open' },
      { env: 'STRIPE_SECRET_KEY' },
      { command: 'terraform', version: '>=1.5' },
    ],
    skip: ['docker.ports', 'git'],
  });
});

test('keeps colons, hashes and urls inside values', () => {
  const data = parseYaml(`
checks:
  - name: "Health: api"
    run: curl -fsS http://localhost:3000/health
  - run: echo "a: b" && echo '#not a comment'
`);
  assert.equal(data.checks[0].name, 'Health: api');
  assert.equal(data.checks[0].run, 'curl -fsS http://localhost:3000/health');
  assert.equal(data.checks[1].run, `echo "a: b" && echo '#not a comment'`);
});

test('supports lists at the parent indentation, inline lists and scalars', () => {
  const data = parseYaml(`
skip:
- node
- env
only: [a, "b c", 3]
flag: true
nothing: null
empty:
`);
  assert.deepEqual(data, { skip: ['node', 'env'], only: ['a', 'b c', 3], flag: true, nothing: null, empty: null });
});

test('supports block strings', () => {
  const data = parseYaml(`
checks:
  - name: multi
    run: |
      echo one
      echo two
    severity: warn
`);
  assert.equal(data.checks[0].run, 'echo one\necho two');
  assert.equal(data.checks[0].severity, 'warn');
});

test('comment-only and empty files give an empty map', () => {
  assert.deepEqual(parseYaml('# nothing\n\n'), {});
  assert.deepEqual(parseYaml(''), {});
});

test('handles CRLF line endings', () => {
  assert.deepEqual(parseYaml('skip:\r\n  - git\r\n'), { skip: ['git'] });
});

test('rejects what it does not support instead of guessing', () => {
  assert.throws(() => parseYaml('a: &anchor 1'), YamlError);
  assert.throws(() => parseYaml('a: {b: 1}'), YamlError);
  assert.throws(() => parseYaml('a:\n\t- b'), YamlError);
  assert.throws(() => parseYaml('a: "unterminated'), YamlError);
  assert.throws(() => parseYaml('just some text'), YamlError);
});
