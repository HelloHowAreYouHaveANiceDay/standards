import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { renderLock, verifyLock } from '../src/verify-lock.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function fixture() {
  const payloads = { 'Z.bin': Buffer.from([0, 255, 128]), 'a.txt': Buffer.from('app\n'), 'prerequisite.txt': Buffer.from('prerequisite\n') };
  const files = Object.entries(payloads).map(([name, bytes]) => ({
    path: `.standards/${name}`, type: 'file', sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
  const release = (paths, requires = {}, options = {}) => ({ paths, requires, options, conflicts: [] });
  const catalog = {
    base: { default: '2.0.0', versions: { '2.0.0': release(['.standards/Z.bin']) } },
    app: { default: '2.0.0', versions: { '2.0.0': release(['.standards/a.txt'], { prerequisite: ['2.0.0'] }, { mode: ['standard', 'strict'] }) } },
    prerequisite: { default: '2.0.0', versions: { '2.0.0': release(['.standards/prerequisite.txt']) } },
  };
  const manifest = { components: { base: { version: '2.0.0' }, app: { version: '2.0.0' } }, schema: 2 };
  const expected = {
    files: [...files].reverse().map(({ path, type, sha256 }) => ({ sha256, type, path })),
    checks: ['base', 'check-app'], sha256: 'b'.repeat(64), revision: 'a'.repeat(40),
  };
  // Independently specify closure, defaults, field order, file order and final LF.
  const canonical = Buffer.from(JSON.stringify({
    schema: 2, revision: 'a'.repeat(40), sha256: 'b'.repeat(64),
    components: { app: { version: '2.0.0', mode: 'standard' }, base: { version: '2.0.0' }, prerequisite: { version: '2.0.0' } },
    checks: ['base', 'check-app'], files,
  }) + '\n', 'utf8');
  return { manifest, catalog, expected, canonical, payloads };
}
function rejected(run, message = 'Unable to render lock') {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, message);
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

test('renders independent exact bytes with defaults, prerequisites and reordered inputs without mutation', () => {
  const { manifest, catalog, expected, canonical } = fixture();
  const inputs = [manifest, catalog, expected];
  const before = JSON.stringify(inputs);
  const first = renderLock(...inputs);
  assert.ok(Buffer.isBuffer(first));
  assert.deepEqual(first, canonical);
  assert.equal(JSON.stringify(inputs), before);
  freeze(inputs);
  const second = renderLock(...inputs);
  assert.deepEqual(second, canonical);
  assert.notEqual(first, second);
  first.fill(0);
  assert.deepEqual(second, canonical);
  second.fill(1);
  assert.deepEqual(renderLock(...inputs), canonical);
  assert.equal(JSON.stringify(inputs), before);
});

test('sanitizes invalid manifest, metadata and check failures into fresh plain errors', () => {
  const { manifest, catalog, expected } = fixture();
  for (const selection of [null, [], {}, { ...manifest, schema: 1 }, { schema: 2, components: {} },
    { ...manifest, components: { ...manifest.components, app: { version: 'SECRET' } } }]) {
    rejected(() => renderLock(selection, catalog, expected));
  }
  const missing = clone(expected);
  delete missing.files;
  const variants = [undefined, null, [], {}, missing, { ...expected, extra: 'SECRET' }];
  for (const key of ['revision', 'sha256']) {
    for (const value of [null, 1, '', expected[key].slice(1), expected[key] + 'a', expected[key].toUpperCase(), expected[key] + '\n', expected[key] + ' ', 'g'.repeat(expected[key].length)]) {
      variants.push({ ...expected, [key]: value });
    }
  }
  for (const checks of [null, {}, [], ['base', 'base'], ['z', 'a'], ['Base'], ['é'], ['a_b'], ['1a'], ['a\n'], ['a '], [1]]) {
    variants.push({ ...expected, checks });
  }
  for (const variant of variants) rejected(() => renderLock(manifest, catalog, variant));
});

test('rejects missing, extra, duplicate, reserved and malformed expected files', () => {
  const { manifest, catalog, expected } = fixture();
  const entry = expected.files[0];
  const variants = [null, {}, [], expected.files.slice(1),
    [...expected.files, { ...entry, path: '.standards/extra' }], [...expected.files, entry],
    [{ ...entry, extra: true }, ...expected.files.slice(1)],
    [null, ...expected.files.slice(1)],
  ];
  for (const badPath of ['.standards/lock.json', '.standards/LOCK.JSON/child', '../SECRET', '.standards/../SECRET', '.standards/trailing.', 1]) {
    variants.push([{ ...entry, path: badPath }, ...expected.files.slice(1)]);
  }
  for (const patch of [{ type: 'symlink' }, { sha256: 'A'.repeat(64) }, { sha256: 'f'.repeat(63) }, { sha256: 'f'.repeat(64) + '\n' }]) {
    variants.push([{ ...entry, ...patch }, ...expected.files.slice(1)]);
  }
  const missingDigest = { ...entry };
  delete missingDigest.sha256;
  variants.push([missingDigest, ...expected.files.slice(1)]);
  for (const files of variants) rejected(() => renderLock(manifest, catalog, { ...expected, files }));
});

test('rendered bytes verify on an independently populated tree and reject payload tampering', () => {
  const { manifest, catalog, expected, payloads } = fixture();
  const bytes = renderLock(manifest, catalog, expected);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'render-lock-'));
  try {
    const managed = path.join(root, '.standards');
    fs.mkdirSync(managed);
    for (const [name, payload] of Object.entries(payloads)) fs.writeFileSync(path.join(managed, name), payload);
    fs.writeFileSync(path.join(managed, 'lock.json'), bytes);
    assert.equal(verifyLock(root, manifest, catalog, expected), true);
    fs.writeFileSync(path.join(managed, 'a.txt'), 'SECRET tampered payload');
    rejected(() => verifyLock(root, manifest, catalog, expected), 'Unable to verify lock');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
