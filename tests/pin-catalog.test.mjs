import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pinCatalog } from '../src/pin-catalog.mjs';

const revision = '0123456789abcdef'.repeat(2) + '01234567';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const makePin = (bytes) => ({ revision, sha256: digest(bytes) });

function rejected(bytes, observed, pin) {
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(() => pinCatalog(bytes, observed, pin), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to pin catalog');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
  }
}

test('accepts both plain prototypes and preserves empty, binary and exact text bytes', () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from([0, 255, 128, 13, 10]),
    Buffer.from('not JSON\r\n'), Buffer.from('{ "a": 1 }\n')]) {
    for (const prototype of [Object.prototype, null]) {
      const pin = Object.freeze(Object.assign(Object.create(prototype), makePin(bytes)));
      const before = Buffer.from(bytes);
      const result = pinCatalog(bytes, revision, pin);
      assert.ok(Buffer.isBuffer(result));
      assert.deepEqual(result, before);
      assert.deepEqual(bytes, before);
      assert.notEqual(result, bytes);
      assert.notEqual(result.buffer, bytes.buffer);
      assert.deepEqual(Object.keys(pin), ['revision', 'sha256']);
    }
  }
});

test('copies only a subarray and isolates input and repeated results in both directions', () => {
  const surrounding = Buffer.from([99, 0, 255, 128, 10, 88]);
  const bytes = surrounding.subarray(1, 5);
  const pin = makePin(bytes);
  const before = Buffer.from(bytes);
  const first = pinCatalog(bytes, revision, pin);
  const second = pinCatalog(bytes, revision, pin);
  assert.deepEqual(first, before);
  assert.deepEqual(second, before);
  assert.notEqual(first.buffer, second.buffer);
  first.fill(42);
  assert.deepEqual(bytes, before);
  assert.deepEqual(second, before);
  bytes.fill(17);
  assert.deepEqual(second, before);
  assert.deepEqual(first, Buffer.alloc(before.length, 42));
  assert.equal(surrounding[0], 99);
  assert.equal(surrounding[5], 88);
});

test('rejects changed bytes, complete-input changes and changed revisions', () => {
  const bytes = Buffer.from('private catalog');
  const pin = makePin(bytes);
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  for (const value of [changed, Buffer.concat([bytes, Buffer.from('\n')]), bytes.subarray(1)]) {
    rejected(value, revision, pin);
  }
  rejected(bytes, 'f'.repeat(40), pin);
  rejected(bytes, revision, { ...pin, revision: 'f'.repeat(40) });
  rejected(bytes, revision, { ...pin, sha256: '0'.repeat(64) });
});

test('rejects wrong byte types', () => {
  const bytes = Buffer.from('private catalog');
  for (const value of [undefined, null, '', 1, true, [], {}, new Uint8Array(bytes),
    bytes.buffer, { type: 'Buffer', data: [...bytes] }]) {
    rejected(value, revision, makePin(bytes));
  }
});

test('requires primitive exact lowercase hexadecimal fields without trailing newlines', () => {
  const bytes = Buffer.from('private catalog');
  const pin = makePin(bytes);
  const wrongTypes = [undefined, null, 1, true, [], {}, new String(revision)];
  for (const value of [...wrongTypes, '', revision.slice(1), revision + '0',
    revision.toUpperCase(), 'g'.repeat(40), revision + '\n', revision + '\r\n']) {
    rejected(bytes, value, pin);
    rejected(bytes, revision, { ...pin, revision: value });
  }
  for (const value of [...wrongTypes, new String(pin.sha256), '', pin.sha256.slice(1),
    pin.sha256 + '0', pin.sha256.toUpperCase(), 'g'.repeat(64),
    pin.sha256 + '\n', pin.sha256 + '\r\n']) {
    rejected(bytes, revision, { ...pin, sha256: value });
  }
});

test('requires exactly the two own enumerable keys on a plain object', () => {
  const bytes = Buffer.from('private catalog');
  const pin = makePin(bytes);
  class Pin { constructor() { Object.assign(this, pin); } }
  for (const value of [undefined, null, 1, true, 'private pin', [], [pin], new Pin(),
    {}, { revision }, { sha256: pin.sha256 }, { ...pin, secret: 'private data' },
    Object.create(pin), Object.assign(Object.create({ revision }), { sha256: pin.sha256 }),
    Object.assign(Object.create({ sha256: pin.sha256 }), { revision })]) {
    rejected(bytes, revision, value);
  }
  const reversed = { sha256: pin.sha256, revision };
  assert.deepEqual(pinCatalog(bytes, revision, reversed), bytes);
});
