import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnv, findExampleFiles } from '../src/detectors/env.js';
import { composeHostPorts } from '../src/detectors/docker.js';
import { auditDependencies, checkPinnedVersion, toolVersionsEntry } from '../src/detectors/node.js';
import { requiresPython } from '../src/detectors/python.js';
import { matches } from '../src/diagnose.js';
import { project, install } from './helpers.js';

test('parseEnv reads keys, quotes, exports and ignores comments', () => {
  const entries = parseEnv(`
# comment
A=1
export B="two words"
C='x' 
D=value # trailing
EMPTY=
not a line
`);
  assert.deepEqual(
    entries.map(({ key, value }) => [key, value]),
    [['A', '1'], ['B', 'two words'], ['C', 'x'], ['D', 'value'], ['EMPTY', '']],
  );
  assert.equal(entries[1].line, 'B="two words"');
});

test('findExampleFiles maps example files to their real file', () => {
  assert.deepEqual(findExampleFiles(['.env.example', '.env.local.sample', '.env', 'README.md', '.envrc']), [
    { example: '.env.example', target: '.env' },
    { example: '.env.local.sample', target: '.env.local' },
  ]);
});

test('composeHostPorts finds published host ports', () => {
  const ports = composeHostPorts(`
services:
  db:
    image: postgres
    ports:
      - "5432:5432"
      - 127.0.0.1:6379:6379/tcp
      - "\${WEB_PORT:-8080}:80"
      - "\${NO_DEFAULT}:81"
      - "9000"            # container port only
      - 3000-3005:3000-3005
    environment:
      - PORT=1234:1
  web:
    ports:
      - target: 80
        published: "8443"
`);
  assert.deepEqual(ports, [5432, 6379, 8080, 8443]);
});

test('auditDependencies reports missing and wrong versions, and looks in parent folders', () => {
  const root = project({ 'packages/app/package.json': '{}' });
  install(root, 'express', '4.19.2');
  install(root, 'zod', '2.0.0');
  install(root, 'local-lib', '0.0.1');
  install(root, '@scope/pkg', '1.5.0');
  const pkg = {
    dependencies: { express: '^4.19.0', zod: '^3.23.0', 'local-lib': 'workspace:*', '@scope/pkg': '~1.5.0' },
    devDependencies: { vitest: '^2.0.0', tagged: 'latest' },
  };
  const audit = auditDependencies(pkg, `${root}/packages/app`, root);
  assert.equal(audit.total, 6);
  assert.deepEqual(audit.missing, ['vitest', 'tagged']);
  assert.deepEqual(audit.outdated, ['zod (installed 2.0.0, wants ^3.23.0)']);
});

test('checkPinnedVersion compares against .nvmrc style pins', () => {
  assert.equal(checkPinnedVersion('20.11.0', '20'), 'pass');
  assert.equal(checkPinnedVersion('20.11.0', 'v20.11.0\n'), 'pass');
  assert.equal(checkPinnedVersion('20.12.1', '20.11.0'), 'pass');
  assert.equal(checkPinnedVersion('20.9.0', '20.11.0'), 'warn');
  assert.equal(checkPinnedVersion('22.1.0', '20'), 'fail');
  assert.equal(checkPinnedVersion('22.1.0', 'lts/*'), null);
});

test('toolVersionsEntry reads asdf/mise files', () => {
  const text = '# tools\nnodejs 20.11.0\npython 3.12.1 # comment\n';
  assert.equal(toolVersionsEntry(text, ['node', 'nodejs']), '20.11.0');
  assert.equal(toolVersionsEntry(text, ['python']), '3.12.1');
  assert.equal(toolVersionsEntry(text, ['ruby']), null);
  assert.equal(toolVersionsEntry(null, ['ruby']), null);
});

test('requiresPython reads pyproject.toml', () => {
  assert.equal(requiresPython('[project]\nname = "x"\nrequires-python = ">=3.10"\n'), '>=3.10');
  assert.equal(requiresPython('[project]\nname = "x"\n'), null);
});

test('filter patterns match ids, groups and suffixed ids', () => {
  assert.equal(matches('node', 'node.version'), true);
  assert.equal(matches('node.version', 'node.version'), true);
  assert.equal(matches('env.file', 'env.file:.env.local'), true);
  assert.equal(matches('node', 'nodeish.thing'), false);
  assert.equal(matches('node.version', 'node.dependencies'), false);
});
