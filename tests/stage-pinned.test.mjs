import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stagePinned } from '../src/stage-pinned.mjs';
import { verifyLock } from '../src/verify-lock.mjs';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function fixture(bytes) {
  const catalog = { base: { versions: { '2.0.0': {
    paths: ['.standards/base/data'], requires: {}, options: {}, conflicts: [],
  } }, default: '2.0.0' } };
  bytes ??= Buffer.from(JSON.stringify(catalog));
  const revision = 'a'.repeat(40);
  const pin = { revision, sha256: digest(bytes) };
  const manifest = { schema: 2, components: { base: { version: '2.0.0' } } };
  const payload = [{ path: '.standards/base/data', bytes: Buffer.from([0, 255, 128, 10]) }];
  const expected = { ...pin, checks: ['base'], files: payload.map(({ path, bytes }) => ({
    path, type: 'file', sha256: digest(bytes),
  })) };
  return { catalog, args: [manifest, bytes, revision, pin, expected, payload] };
}
function scratch(t) {
  const parent = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'stage-pinned-test-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  return parent;
}
function rejected(parent, args) {
  const before = structuredClone(args);
  const children = fs.readdirSync(parent);
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(() => stagePinned(parent, ...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to stage pinned payload');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
    assert.deepEqual(fs.readdirSync(parent), children);
    assert.deepEqual(structuredClone(args), before);
  }
}

test('stages two caller-owned children using the pinned catalog and preserves inputs and property order', (t) => {
  const parent = scratch(t);
  const { catalog, args } = fixture();
  const before = structuredClone(args);
  const mkdtemp = fs.mkdtempSync;
  const created = [];
  t.mock.method(fs, 'mkdtempSync', (...values) => {
    const child = mkdtemp(...values);
    created.push(child);
    return child;
  });
  const first = stagePinned(parent, ...args);
  const second = stagePinned(parent, ...args);
  assert.deepEqual(created, [first, second]);
  assert.notEqual(first, second);
  for (const child of [first, second]) {
    assert.equal(path.dirname(child), parent);
    assert.equal(verifyLock(child, args[0], catalog, args[4]), true);
    assert.deepEqual(fs.readFileSync(path.join(child, args[5][0].path)), args[5][0].bytes);
    const lock = JSON.parse(fs.readFileSync(path.join(child, '.standards/lock.json'), 'utf8'));
    assert.equal(lock.revision, args[3].revision);
    assert.equal(lock.sha256, args[3].sha256);
  }
  assert.deepEqual(structuredClone(args), before);
  fs.rmSync(first, { recursive: true });
  assert.equal(verifyLock(second, args[0], catalog, args[4]), true);
});

test('rejects altered bytes or observed revision and each mismatched expected identity', (t) => {
  const parent = scratch(t);
  for (const change of [
    (args) => { args[1][0] ^= 1; },
    (args) => { args[2] = 'b'.repeat(40); },
    (args) => { args[4].revision = 'b'.repeat(40); },
    (args) => { args[4].sha256 = 'b'.repeat(64); },
    (args) => { args[4].revision = new String(args[3].revision); },
    (args) => { args[4].sha256 = new String(args[3].sha256); },
  ]) {
    const { args } = fixture();
    change(args);
    rejected(parent, args);
  }
});

test('rejects correctly pinned noncanonical encodings, malformed JSON and non-object roots before staging', (t) => {
  const parent = scratch(t);
  const canonical = fixture().args[1].toString('utf8');
  let creations = 0;
  t.mock.method(fs, 'mkdtempSync', () => { creations++; throw new Error('SECRET creation'); });
  for (const bytes of [
    Buffer.from(canonical + '\n'), Buffer.from(' ' + canonical),
    Buffer.from(JSON.stringify(JSON.parse(canonical), null, 2)),
    Buffer.from(canonical.replace('"base":', '"base":{},"base":')),
    Buffer.from(canonical.replace('base', '\\u0062ase')),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(canonical)]),
    Buffer.concat([Buffer.from('{"unused":"'), Buffer.from([0xff]),
      Buffer.from('",' + canonical.slice(1))]),
    ...['{', '', 'null', '[]', '[{}]', 'true', '42', '"SECRET"'].map((value) => Buffer.from(value)),
  ]) rejected(parent, fixture(bytes).args);
  assert.equal(creations, 0);
});

test('rejects a pinned catalog that cannot resolve the selected component and invalid payloads', (t) => {
  const parent = scratch(t);
  rejected(parent, fixture(Buffer.from('{}')).args);
  for (const change of [
    (args) => { args[5][0].bytes = Buffer.from('SECRET payload'); },
    (args) => { args[5] = []; },
  ]) {
    const { args } = fixture();
    change(args);
    rejected(parent, args);
  }
});

test('redacts ordinary staging failures and lets stagePayload clean only its child', (t) => {
  const parent = scratch(t);
  fs.writeFileSync(path.join(parent, 'sibling'), 'keep');
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('SECRET path and payload'); });
  rejected(parent, fixture().args);
  assert.equal(fs.readFileSync(path.join(parent, 'sibling'), 'utf8'), 'keep');
});
