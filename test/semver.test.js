import test from 'node:test';
import assert from 'node:assert/strict';
import { satisfies, findVersion, parseVersion, pep440ToRange, suggestVersion } from '../src/semver.js';

test('findVersion pulls a version out of tool output', () => {
  assert.equal(findVersion('git version 2.56.0.windows.4'), '2.56.0');
  assert.equal(findVersion('Python 3.11.9'), '3.11.9');
  assert.equal(findVersion('go version go1.22 windows/amd64'), '1.22.0');
  assert.equal(findVersion('nothing here'), null);
});

test('parseVersion accepts partial and prefixed versions', () => {
  assert.deepEqual(parseVersion('v20.11.1'), [20, 11, 1]);
  assert.deepEqual(parseVersion('18'), [18, 0, 0]);
  assert.deepEqual(parseVersion('5.0.0-beta.2'), [5, 0, 0]);
  assert.equal(parseVersion('lts/iron'), null);
});

const cases = [
  ['20.11.0', '>=18', true],
  ['16.20.0', '>=18', false],
  ['18.0.0', '>18', false],
  ['19.0.0', '>18', true],
  ['18.9.9', '<=18', true],
  ['19.0.0', '<=18', false],
  ['20.5.0', '>=18 <21', true],
  ['21.0.0', '>=18 <21', false],
  ['20.5.0', '>=18.0.0, <21', true],
  ['22.1.0', '18 || 20 || 22', true],
  ['21.1.0', '18 || 20 || 22', false],
  ['20.3.1', '20.x', true],
  ['20.3.1', '20', true],
  ['21.0.0', '20', false],
  ['1.4.2', '^1.2.3', true],
  ['2.0.0', '^1.2.3', false],
  ['1.2.2', '^1.2.3', false],
  ['0.2.9', '^0.2.3', true],
  ['0.3.0', '^0.2.3', false],
  ['0.0.3', '^0.0.3', true],
  ['0.0.4', '^0.0.3', false],
  ['1.9.0', '^1', true],
  ['1.2.9', '~1.2.3', true],
  ['1.3.0', '~1.2.3', false],
  ['1.9.0', '~1', true],
  ['1.5.0', '1.2.3 - 2.0.0', true],
  ['2.0.1', '1.2.3 - 2.0.0', false],
  ['3.0.0', '*', true],
  ['3.0.0', '', true],
  ['20.0.0', '>= 18', true],
  ['1.2.3', '1.2.3', true],
  ['1.2.4', '1.2.3', false],
  ['1.2.3', '=1.2.3', true],
];

for (const [version, range, expected] of cases) {
  test(`satisfies(${version}, "${range}") is ${expected}`, () => {
    assert.equal(satisfies(version, range), expected);
  });
}

test('satisfies returns null for things it cannot judge', () => {
  assert.equal(satisfies('1.0.0', 'latest'), null);
  assert.equal(satisfies('1.0.0', 'lts/*'), null);
  assert.equal(satisfies('not-a-version', '>=1'), null);
});

test('pep440ToRange converts Python specifiers', () => {
  assert.equal(satisfies('3.11.4', pep440ToRange('>=3.10,<3.13')), true);
  assert.equal(satisfies('3.13.0', pep440ToRange('>=3.10,<3.13')), false);
  assert.equal(satisfies('3.12.1', pep440ToRange('~=3.10')), true);
  assert.equal(satisfies('4.0.0', pep440ToRange('~=3.10')), false);
  assert.equal(satisfies('3.10.9', pep440ToRange('~=3.10.2')), true);
  assert.equal(satisfies('3.11.0', pep440ToRange('~=3.10.2')), false);
  assert.equal(satisfies('3.11.7', pep440ToRange('==3.11.*')), true);
  assert.equal(satisfies('3.9.0', pep440ToRange('>=3.9, !=3.9.1')), true);
  assert.equal(pep440ToRange('garbage'), null);
});

test('suggestVersion picks the lower bound', () => {
  assert.equal(suggestVersion('>=18.17 <21'), '18.17');
  assert.equal(suggestVersion('^20'), '20');
  assert.equal(suggestVersion('*'), null);
});
