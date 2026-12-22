import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import path from 'node:path';
import { planPinned, stagePinned } from '../src/stage-pinned.mjs';
import { planBlobs } from '../src/plan-blobs.mjs';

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
  return [manifest, bytes, revision, pin, expected, payload];
}
const file = (path = '.standards/old', bytes = Buffer.from('old'), mode = '100644') =>
  ({ path, mode, bytes });
function rejected(before, args = fixture()) {
  const snapshot = structuredClone([before, args]);
  let previous;
  for (let i = 0; i < 2; i++) {
    assert.throws(() => planPinned(before, ...args), (error) => {
      assert.equal(Object.getPrototypeOf(error), Error.prototype);
      assert.equal(error.message, 'Unable to plan pinned payload');
      assert.deepEqual(Reflect.ownKeys(error).sort(), ['message', 'stack']);
      assert.notEqual(error, previous);
      previous = error;
      return true;
    });
    assert.deepEqual(structuredClone([before, args]), snapshot);
  }
}

function inventory(root, prefix = '') {
  return fs.readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? inventory(root, name) : [file(name,
      fs.readFileSync(path.join(root, name)),
      fs.statSync(path.join(root, name)).mode & 0o111 ? '100755' : '100644')];
  });
}

test('matches the staged child inventory including lock for additions, edits, modes and removals', (t) => {
  const parent = fs.realpathSync.native(fs.mkdtempSync(path.join(process.cwd(), '.plan-pinned-test-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const args = fixture();
  const child = stagePinned(parent, ...args);
  const after = inventory(child);
  assert.equal(after.length, 2);
  assert.ok(after.some(({ path }) => path === '.standards/lock.json'));
  const cases = [[], after, after.map((entry) => ({ ...entry, mode: '100755' })),
    [...after, file()], after.map((entry) => ({ ...entry, bytes: Buffer.from('old bytes') }))];
  for (const before of cases) {
    const snapshot = structuredClone([before, args]);
    const expected = planBlobs(before, after);
    assert.deepEqual(planPinned(before, ...args), expected);
    assert.deepEqual(planPinned(before, ...args), expected);
    assert.deepEqual(structuredClone([before, args]), snapshot);
  }
  assert.deepEqual(planPinned(after, ...args), []);
});

test('planning performs no filesystem writes, subprocess calls or logging', (t) => {
  for (const method of ['mkdtempSync', 'mkdirSync', 'writeFileSync', 'rmSync',
    'readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'realpathSync']) {
    t.mock.method(fs, method, () => { throw new Error('SECRET filesystem'); });
  }
  for (const method of ['execSync', 'execFileSync', 'spawnSync', 'exec', 'execFile', 'spawn']) {
    t.mock.method(childProcess, method, () => { throw new Error('SECRET subprocess'); });
  }
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) {
    t.mock.method(console, method, () => { throw new Error('SECRET logging'); });
  }
  assert.equal(planPinned([], ...fixture()).length, 2);
});

test('rejects bad pin, observed revision, expected identity, catalog and payload without mutation', () => {
  for (const change of [
    (args) => { args[1][0] ^= 1; },
    (args) => { args[2] = 'b'.repeat(40); },
    (args) => { args[3].sha256 = 'b'.repeat(64); },
    (args) => { args[4].revision = 'b'.repeat(40); },
    (args) => { args[4].sha256 = 'b'.repeat(64); },
    (args) => { args[4].revision = new String(args[3].revision); },
    (args) => { args[4].sha256 = new String(args[3].sha256); },
    (args) => { args[5][0].bytes = Buffer.from('SECRET payload'); },
    (args) => { args[5] = []; },
    (args) => { args[5].push(args[5][0]); },
    (args) => { args[0].components.base.version = '9.0.0'; },
  ]) {
    const args = fixture();
    change(args);
    rejected([], args);
  }
  rejected([], fixture(Buffer.from('{}')));
});

test('rejects correctly pinned noncanonical JSON and invalid roots', () => {
  const canonical = fixture()[1].toString('utf8');
  for (const bytes of [Buffer.from(canonical + '\n'), Buffer.from(' ' + canonical),
    Buffer.from(JSON.stringify(JSON.parse(canonical), null, 2)),
    Buffer.from(canonical.replace('"base":', '"base":{},"base":')),
    Buffer.from(canonical.replace('base', '\\u0062ase')),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(canonical)]),
    Buffer.concat([Buffer.from('{"unused":"'), Buffer.from([0xff]), Buffer.from('",' + canonical.slice(1))]),
    ...['{', '', 'null', '[]', '[{}]', 'true', '42', '"SECRET"'].map((s) => Buffer.from(s)),
  ]) rejected([], fixture(bytes));
});

test('rejects malformed inventories and any path outside the literal managed prefix', () => {
  for (const before of [undefined, null, {}, 'SECRET', new Array(1), [null], [undefined],
    [file(), file()], [file('.standards/a'), file('.standards/a/b')],
    [{ ...file(), mode: '120000' }], [{ ...file(), bytes: 'SECRET' }],
    [{ ...file(), extra: 'SECRET' }], [{ path: '.standards/a', bytes: Buffer.alloc(0) }],
    [Object.assign(Object.create({ secret: true }), file())],
    ...['file', '.standards', '.standards-other/a', 'x/.standards/a', '/.standards/a',
      '.Standards/a', '.standards/../secret', '.standards/.git/a', '.standards/a\n',
      '.standards//a', '.standards/'].map((p) => [file(p)]),
  ]) rejected(before);
  assert.equal(planPinned([Object.assign(Object.create(null), file())], ...fixture()).length, 3);
});
