import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assemblePayload } from '../src/assemble-payload.mjs';
import { renderLock, verifyLock } from '../src/verify-lock.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
function freeze(value) {
  if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
function fixture() {
  const payload = [
    { path: '.standards/z/empty', bytes: Buffer.alloc(0) },
    { path: '.standards/a.txt', bytes: Buffer.from('text\n') },
    { path: '.standards/Z.bin', bytes: Buffer.from([0, 255, 128, 13, 10]) },
  ];
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const catalog = { base: { default: '2.0.0', versions: { '2.0.0': {
    paths: payload.map(({ path }) => path), requires: {}, options: {}, conflicts: [],
  } } } };
  const expected = {
    revision: 'a'.repeat(40), sha256: 'b'.repeat(64), checks: ['base'],
    files: payload.map(({ path, bytes }) => ({
      path, type: 'file', sha256: createHash('sha256').update(bytes).digest('hex'),
    })),
  };
  return { manifest, catalog, expected, payload };
}
function rejected(run) {
  let previous;
  for (let i = 0; i < 2; i++) assert.throws(run, (error) => {
    assert.equal(Object.getPrototypeOf(error), Error.prototype);
    assert.equal(error.message, 'Unable to assemble payload');
    assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
    assert.notEqual(error, previous);
    previous = error;
    return true;
  });
}

test('assembles shuffled binary and empty bytes in JS order with deterministic canonical lock', () => {
  const { manifest, catalog, expected, payload } = fixture();
  const inputs = freeze([manifest, catalog, expected, payload]);
  const before = JSON.stringify(inputs);
  const first = assemblePayload(...inputs);
  const second = assemblePayload(manifest, catalog, expected, [...payload].reverse());
  assert.deepEqual(first.map(({ path }) => path), [
    '.standards/Z.bin', '.standards/a.txt', '.standards/lock.json', '.standards/z/empty',
  ]);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  for (const entry of first) {
    assert.deepEqual(Object.keys(entry), ['path', 'bytes']);
    assert.ok(Buffer.isBuffer(entry.bytes));
    const source = payload.find(({ path }) => path === entry.path);
    assert.deepEqual(entry.bytes, source ? source.bytes : renderLock(manifest, catalog, expected));
    assert.notEqual(entry, source);
    assert.notEqual(entry.bytes, source?.bytes);
  }
  assert.equal(JSON.stringify(inputs), before);
  const snapshots = second.map(({ bytes }) => Buffer.from(bytes));
  first.forEach(({ bytes }) => bytes.fill(42));
  assert.equal(JSON.stringify(inputs), before);
  second.forEach(({ bytes }, i) => assert.deepEqual(bytes, snapshots[i]));
  payload.forEach(({ bytes }) => bytes.fill(17));
  second.forEach(({ bytes }, i) => assert.deepEqual(bytes, snapshots[i]));
});

test('copies shared input buffers independently for each output', () => {
  const { manifest, catalog, expected, payload } = fixture();
  payload[1].bytes = payload[2].bytes;
  expected.files[1].sha256 = expected.files[2].sha256;
  const result = assemblePayload(manifest, catalog, expected, payload);
  assert.notEqual(result[0].bytes, result[1].bytes);
  const saved = Buffer.from(result[1].bytes);
  result[0].bytes.fill(12);
  assert.deepEqual(result[1].bytes, saved);
});

test('rejects malformed payload containers, sparse arrays and record shapes', () => {
  const { manifest, catalog, expected, payload } = fixture();
  const entry = payload[0];
  const sparse = [...payload];
  delete sparse[1];
  for (const value of [undefined, null, {}, 'SECRET', [], sparse]) {
    rejected(() => assemblePayload(manifest, catalog, expected, value));
  }
  for (const value of [undefined, null, [], 'SECRET', 1, {}, { path: entry.path },
    { bytes: entry.bytes }, { ...entry, extra: 'SECRET' }, { ...entry, path: 1 },
    { ...entry, bytes: '' }, { ...entry, bytes: new Uint8Array() },
    { ...entry, bytes: { type: 'Buffer', data: [] } }]) {
    rejected(() => assemblePayload(manifest, catalog, expected, [value, ...payload.slice(1)]));
  }
});

test('rejects duplicates, missing, extra, case drift, lock injection and digest mismatches', () => {
  const { manifest, catalog, expected, payload } = fixture();
  const variants = [payload.slice(1), [...payload, payload[0]],
    [payload[0], payload[0], payload[2]]];
  for (const name of ['.standards/extra', '.standards/Z/empty', '.standards/lock.json',
    '.standards/LOCK.JSON', '../SECRET', '.standards.json']) {
    variants.push([{ ...payload[0], path: name }, ...payload.slice(1)]);
  }
  variants.push([{ ...payload[0], bytes: Buffer.from('SECRET') }, ...payload.slice(1)]);
  for (const value of variants) rejected(() => assemblePayload(manifest, catalog, expected, value));
  const changed = clone(expected);
  changed.files[1].sha256 = 'c'.repeat(64);
  rejected(() => assemblePayload(manifest, catalog, changed, payload));
});

test('redacts refusals from invalid render inputs without modifying them', () => {
  const { manifest, catalog, expected, payload } = fixture();
  const cases = [
    [null, catalog, expected], [{ ...manifest, schema: 1 }, catalog, expected],
    [{ schema: 2, components: { base: { version: 'SECRET' } } }, catalog, expected],
    [manifest, null, expected], [manifest, {}, expected],
    [manifest, catalog, null], [manifest, catalog, { ...expected, revision: 'SECRET' }],
    [manifest, catalog, { ...expected, checks: ['z', 'a'] }],
  ];
  for (const files of [[], [...expected.files, expected.files[0]],
    [{ ...expected.files[0], path: '.standards/lock.json' }, ...expected.files.slice(1)],
    [{ ...expected.files[0], type: 'symlink' }, ...expected.files.slice(1)]]) {
    cases.push([manifest, catalog, { ...expected, files }]);
  }
  for (const inputs of cases) {
    const before = JSON.stringify(inputs);
    rejected(() => assemblePayload(...freeze(inputs), payload));
    assert.equal(JSON.stringify(inputs), before);
  }
});

test('assembled managed tree verifies in a disposable directory', () => {
  const { manifest, catalog, expected, payload } = fixture();
  const assembled = assemblePayload(manifest, catalog, expected, payload);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assemble-payload-'));
  try {
    for (const entry of assembled) {
      const destination = path.join(root, entry.path);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, entry.bytes);
    }
    assert.equal(fs.existsSync(path.join(root, '.standards.json')), false);
    assert.equal(verifyLock(root, manifest, catalog, expected), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
