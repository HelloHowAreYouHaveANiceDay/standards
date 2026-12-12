// logging 1.0.0: lint.mjs passing and failing cases per rule L1-L4 (TOML and JSONC wrangler files, reachability from
// `main`, markers, never printing a matched value), and log.mjs unit tests (redaction, 2 KB cap, withLogging without the
// query string, rethrow, a throwing logger, upstream() WARNING with cause on non-2xx and timeout).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KIT_ROOT, tmpdir, node, git } from './helpers.mjs';

const DIR = process.env.LOGGING_SRC ? path.join(KIT_ROOT, 'src/profiles/logging') : path.join(KIT_ROOT, 'profiles/logging/1.0.0');
const SL = path.join(DIR, '.standards/logging');
const LINT = path.join(SL, 'lint.mjs');
const l = await import(pathToFileURL(LINT).href);
const s = await import(pathToFileURL(path.join(SL, 'log.mjs')).href);

const TOML = `name = "w"
main = "src/index.ts"
compatibility_date = "2026-11-01"

[observability]
enabled = true
head_sampling_rate = 1

[observability.logs]
invocation_logs = false
`;
const INDEX = `import { withLogging, upstream } from '../.standards/logging/log.mjs';
import { lookup } from './lookup.js';

export default withLogging('w', {
  async fetch(request, env, ctx, log) {
    const res = await upstream(log, 'api.example.com', (signal) => fetch('https://api.example.com/x', { signal }));
    return new Response(String(lookup(log, res.status)));
  },
});
`;
const LOOKUP = `export function lookup(log, status) {
  try {
    return status * 2;
  } catch (error) {
    log.warn('lookup.failed', 'lookup failed', { cause: 'bug', error });
    return 0;
  }
}
`;
const BASE = { 'wrangler.toml': TOML, 'src/index.ts': INDEX, 'src/lookup.ts': LOOKUP, 'scripts/dev.mjs': "console.log('dev only');\n" };

function repo(over = {}) {
  const r = tmpdir('logging-lint-');
  git(r, 'init', '-q', '-b', 'main');
  for (const [f, text] of Object.entries({ ...BASE, ...over })) {
    if (text === null) continue;
    fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true });
    fs.writeFileSync(path.join(r, f), text);
  }
  git(r, 'add', '-A');
  return r;
}
const run = (over) => l.lint(repo(over));
const has = (list, re) => list.some((x) => re.test(x));
const withLookup = (body) => ({ 'src/lookup.ts': `${LOOKUP}${body}` });

test('a clean Worker follower passes with no warnings and the CLI exits 0', () => {
  const r = repo();
  const out = l.lint(r);
  assert.deepEqual(out.fails, []);
  assert.deepEqual(out.warns, []);
  assert.deepEqual(out.server, ['src/index.ts', 'src/lookup.ts'], 'reachable from main; scripts/ is not');
  const c = node([LINT, r]);
  assert.equal(c.code, 0, c.out);
  assert.match(c.out, /\[logging\/lint\] OK/);
});

test('L1 (TOML): missing block, enabled off, no sample rate, invocation logs on or absent each fail naming file:line', () => {
  const noBlock = run({ 'wrangler.toml': 'name = "w"\nmain = "src/index.ts"\n' });
  assert.ok(has(noBlock.fails, /FAIL \[logging\/L1\] wrangler\.toml:2: Worker has no \[observability\] block/), noBlock.fails.join('\n'));
  assert.ok(has(run({ 'wrangler.toml': TOML.replace('enabled = true', 'enabled = false') }).fails, /L1\] wrangler\.toml:6: observability\.enabled is not true/));
  assert.ok(has(run({ 'wrangler.toml': TOML.replace('head_sampling_rate = 1\n', '') }).fails, /L1\] wrangler\.toml:5: observability has no explicit numeric head_sampling_rate/));
  assert.ok(has(run({ 'wrangler.toml': TOML.replace('head_sampling_rate = 1', 'head_sampling_rate = "1"') }).fails, /head_sampling_rate/));
  assert.ok(has(run({ 'wrangler.toml': TOML.replace('invocation_logs = false', 'invocation_logs = true') }).fails, /L1\] wrangler\.toml:10: observability\.logs\.invocation_logs is not false/));
  assert.ok(has(run({ 'wrangler.toml': TOML.replace('[observability.logs]\ninvocation_logs = false\n', '') }).fails, /L1\] wrangler\.toml:5: observability\.logs\.invocation_logs is not false/));
  const c = node([LINT, repo({ 'wrangler.toml': 'name = "w"\nmain = "src/index.ts"\n' })]);
  assert.equal(c.code, 1, c.out);
});

test('L1 (TOML): dotted keys and inline tables count; env overrides are checked whole', () => {
  const dotted = 'name = "w"\nmain = "src/index.ts"\nobservability = { enabled = true, head_sampling_rate = 0.5, logs = { invocation_logs = false } }\n';
  assert.deepEqual(run({ 'wrangler.toml': dotted }).fails, []);
  const keys = 'main = "src/index.ts"\nobservability.enabled = true\nobservability.head_sampling_rate = 1\nobservability.logs.invocation_logs = false\n';
  assert.deepEqual(run({ 'wrangler.toml': keys }).fails, []);
  const env = `${TOML}\n[env.prod.observability]\nenabled = true\nhead_sampling_rate = 1\n\n[env.prod.observability.logs]\ninvocation_logs = true\n`;
  assert.ok(has(run({ 'wrangler.toml': env }).fails, /L1\] wrangler\.toml:17: an \[env\] override: observability\.logs\.invocation_logs is not false/));
  assert.deepEqual(run({ 'wrangler.toml': `${TOML}\n[env.prod]\nroute = "x.com/*"\n` }).fails, [], 'an env without its own block inherits the top level');
});

test('L1 (JSONC): comments and trailing commas parse; defects fail naming file:line', () => {
  const good = '{\n  // worker\n  "name": "w",\n  "main": "src/index.ts",\n  /* on */\n  "observability": {\n    "enabled": true,\n    "head_sampling_rate": 1,\n    "logs": { "invocation_logs": false },\n  },\n}\n';
  assert.deepEqual(run({ 'wrangler.toml': null, 'wrangler.jsonc': good }).fails, []);
  assert.ok(has(run({ 'wrangler.toml': null, 'wrangler.jsonc': good.replace('"invocation_logs": false', '"invocation_logs": true') }).fails, /L1\] wrangler\.jsonc:9: observability\.logs\.invocation_logs/));
  assert.ok(has(run({ 'wrangler.toml': null, 'wrangler.json': '{\n  "main": "src/index.ts"\n}\n' }).fails, /L1\] wrangler\.json:2: Worker has no \[observability\] block/));
  assert.ok(has(run({ 'wrangler.toml': null, 'wrangler.jsonc': '{\n  "main": "src/index.ts",\n  "x": tru\n}\n' }).fails, /L1\] wrangler\.jsonc:3: does not parse/));
});

test('L1: an asset-only wrangler file (no main) is exempt; an unparseable one fails; L1 has no marker', () => {
  assert.deepEqual(run({ 'site/wrangler.jsonc': '{\n  "name": "site",\n  "assets": { "directory": "./public" },\n}\n', 'docs/wrangler.toml': 'name = "docs"\n[assets]\ndirectory = "./dist"\n' }).fails, []);
  assert.ok(has(run({ 'wrangler.toml': 'main = "src/index.ts\n' }).fails, /L1\] wrangler\.toml:1: does not parse/));
  const marked = '# standards: log-ok -- we want invocation logs\nname = "w"\nmain = "src/index.ts" # standards: log-ok -- no\n';
  assert.ok(has(run({ 'wrangler.toml': marked }).fails, /L1\] wrangler\.toml:3: Worker has no \[observability\] block/));
  assert.deepEqual(run({ 'node_modules/x/wrangler.toml': 'main = "a.js"\n' }).fails, [], 'vendored dirs are skipped');
});

test('L2: bare console.* warns in main-reachable files and functions/src only; comments, markers and tests do not', () => {
  const w = run(withLookup("export function x() { console.error('boom'); }\n")).warns;
  assert.ok(has(w, /WARN \[logging\/L2\] src\/lookup\.ts:9: bare console\.error\(\) in Worker server code/), w.join('\n'));
  assert.deepEqual(run({ 'src/unused.ts': "console.error('not reachable');\n" }).warns, []);
  assert.deepEqual(run(withLookup("// console.error('commented')\n/* console.log('x') */\nconst s = 'console.log(\"in a string\")';\n")).warns, []);
  assert.deepEqual(run(withLookup("console.warn('kept'); // standards: log-ok -- local dev banner\n")).warns, []);
  assert.ok(has(run(withLookup("console.warn('kept'); // standards: log-ok\n")).warns, /L2\]/), 'a marker without a reason does not suppress');
  const fb = run({ 'functions/src/index.ts': "export const f = () => console.warn('x');\n" }).warns;
  assert.ok(has(fb, /L2\] functions\/src\/index\.ts:1: bare console\.warn\(\) in Firebase functions code/));
  assert.deepEqual(run({ 'functions/src/index.test.ts': "console.log('test');\n" }).warns, []);
  const deep = { 'src/index.ts': `${INDEX}import './a/b';\n`, 'src/a/b/index.ts': "export * from '../c.mjs';\n", 'src/a/c.mts': "console.info('deep');\n" };
  assert.ok(has(run(deep).warns, /L2\] src\/a\/c\.mts:1: bare console\.info/), 'follows index files, re-exports and .mjs -> .mts');
});

test('L3: secret- and person-named keys or identifiers in a log call warn; the matched value is never printed', () => {
  const body = "export function y(log, req, token) {\n  log.info('auth.ok', 'ok', { token: 'sk_live_FAKE0123456789' });\n  log.warn('a.b', 'm', { cause: 'bug', Authorization: req.headers.get('x') });\n  console.error({ who: req.user.email });\n  log.error('a.c', 'm', { cause: 'bug', apiKey, password });\n  log.info('a.d', 'm', { token_count: 1, address_kind: 'street', has_email: true });\n}\n";
  const r = repo(withLookup(body));
  const w = l.lint(r).warns;
  assert.ok(has(w, /WARN \[logging\/L3\] src\/lookup\.ts:10: log call passes a key or identifier named token/), w.join('\n'));
  assert.ok(has(w, /L3\] src\/lookup\.ts:11: log call passes a key or identifier named authorization/));
  assert.ok(has(w, /L3\] src\/lookup\.ts:12: log call passes a key or identifier named email/));
  assert.ok(has(w, /L3\] src\/lookup\.ts:13: log call passes a key or identifier named apiKey/));
  assert.ok(has(w, /L3\] src\/lookup\.ts:13: log call passes a key or identifier named password/));
  assert.ok(!w.some((x) => /lookup\.ts:14:/.test(x)), 'derived shape keys are allowed (exact names only)');
  const c = node([LINT, r]);
  assert.equal(c.code, 0, c.out);
  assert.doesNotMatch(c.out, /sk_live_FAKE0123456789|FAKE/, 'never prints a matched value');
  assert.deepEqual(run(withLookup("log.info('stripe.key', 'm', { token }); // standards: log-ok -- rk_ prefix only, by design\n")).warns, []);
});

test('L4: an empty catch or one holding only a comment warns; a catch that logs, and promise .catch(), do not', () => {
  const w = run(withLookup('try { a(); } catch {}\ntry { a(); } catch (e) {\n  // ignore\n}\n')).warns;
  assert.ok(has(w, /WARN \[logging\/L4\] src\/lookup\.ts:9: empty catch swallows the error/), w.join('\n'));
  assert.ok(has(w, /L4\] src\/lookup\.ts:10: empty catch/));
  assert.deepEqual(run(withLookup('p.catch(() => {});\n')).warns, []);
  assert.deepEqual(run(withLookup('try { a(); } catch { /* standards: log-ok -- best-effort cache warm */ }\n')).warns, []);
});

test('lint output never contains a matched value, across every rule (fake secret fixture)', () => {
  const FAKE = 'sk_live_51FAKEfakeFAKEfake';
  const r = repo({
    'wrangler.toml': `name = "w"\nmain = "src/index.ts"\n[vars]\nKEY = "${FAKE}"\n[observability]\nenabled = true\nhead_sampling_rate = 1\n[observability.logs]\ninvocation_logs = true\n`,
    'src/lookup.ts': `${LOOKUP}console.error('${FAKE}');\nlog.info('x', '${FAKE}', { secret: '${FAKE}', cookie: req.cookie });\ntry { a('${FAKE}'); } catch {}\n`,
  });
  const c = node([LINT, r]);
  assert.equal(c.code, 1, c.out);
  for (const rule of ['L1', 'L2', 'L3', 'L4']) assert.match(c.out, new RegExp(`\\[logging/${rule}\\]`), rule);
  assert.ok(!c.out.includes(FAKE) && !/51FAKE/.test(c.out), c.out);
});

const plain = (x) => JSON.parse(JSON.stringify(x));
test('parsers: TOML subset and JSONC with line numbers; parse errors carry a line, never the input', () => {
  const t = l.parseToml('# c\na = "x # not a comment"\nb.c = 1_000\n"q k" = \'lit\'\nd = [\n  1,\n  2, # c\n]\n\n[t]\ne = { f = true }\n[[r]]\ng = 1979-05-27\n[[r]]\ng = """\nmulti\n"""\n');
  assert.deepEqual(plain(t.data), { a: 'x # not a comment', b: { c: 1000 }, 'q k': 'lit', d: [1, 2], t: { e: { f: true } }, r: [{ g: '1979-05-27' }, { g: 'multi\n' }] });
  assert.equal(t.lines['b.c'], 3);
  assert.equal(t.lines['t.e'], 11);
  assert.equal(t.lines['r.1.g'], 15);
  assert.throws(() => l.parseToml('a = 1\na = 2\n'), (e) => e.line === 2 && /duplicate key/.test(e.what));
  assert.throws(() => l.parseToml('a = "sk_live_SECRET'), (e) => !/SECRET/.test(e.message));
  const j = l.parseJsonc('{\n  "a": { "b": [1, 2,], },\n  // x\n  "c": "//not a comment",\n}\n');
  assert.deepEqual(plain(j.data), { a: { b: [1, 2] }, c: '//not a comment' });
  assert.equal(Object.getPrototypeOf(t.data), null, 'parsed tables are prototype-free');
  assert.equal(Object.getPrototypeOf(j.data.a), null);
  assert.equal(j.lines['a.b'], 2);
  assert.equal(j.lines.c, 4);
  assert.throws(() => l.parseJsonc('{\n "a": sk_live_SECRET\n}'), (e) => e.line === 2 && !/SECRET/.test(e.message));
  assert.equal(l.stripComments("a // b\n'//' /* c\nd */ e").length, "a // b\n'//' /* c\nd */ e".length);
});

// ---- log.mjs ----
function capture(fn) {
  const lines = [];
  const orig = { log: console.log, error: console.error };
  console.log = (x) => lines.push({ to: 'log', x, j: JSON.parse(x) });
  console.error = (x) => lines.push({ to: 'error', x, j: JSON.parse(x) });
  const done = () => { console.log = orig.log; console.error = orig.error; };
  try {
    const r = fn(lines);
    if (r && typeof r.then === 'function') return r.then(() => lines, (e) => { throw e; }).finally(done);
    done();
    return lines;
  } catch (e) { done(); throw e; }
}

test('shim: one JSON line with the core keys; INFO to console.log, WARNING/ERROR to console.error; child merges fields', () => {
  const lines = capture(() => {
    const log = s.logger({ service: 'svc', request_id: 'ray-1' });
    log.info('a.b', 'hello', { n: 1 });
    log.child({ tool: 'flood' }).warn('a.c', 'warned', { cause: 'quota', service: 'spoof', severity: 'INFO' });
    log.error('a.d', 'failed', { cause: 'bug', error: new TypeError('nope') });
  });
  assert.deepEqual(lines.map((x) => x.to), ['log', 'error', 'error']);
  assert.deepEqual(lines[0].j, { severity: 'INFO', message: 'hello', event: 'a.b', service: 'svc', request_id: 'ray-1', n: 1 });
  assert.deepEqual(Object.keys(lines[0].j).slice(0, 5), ['severity', 'message', 'event', 'service', 'request_id']);
  assert.equal(lines[1].j.severity, 'WARNING');
  assert.equal(lines[1].j.service, 'svc', 'fields cannot overwrite the core keys');
  assert.equal(lines[1].j.tool, 'flood');
  assert.equal(lines[2].j.error.type, 'TypeError');
  assert.equal(lines[2].j.error.message, undefined, 'an exception never logs its message');
  assert.equal(lines[2].j.error.stack, undefined, 'an exception never logs its stack');
  assert.ok(!lines.some((x) => x.x.includes('\n')), 'one line each');
});

test('shim: redaction of each listed key and suffix (any depth, any case); 2 KB truncation; URL queries dropped', () => {
  const keys = ['authorization', 'Authorization', 'cookie', 'password', 'apiKey', 'api_key', 'email', 'phone', 'address',
    'access_token', 'refresh_token', 'csrfToken', 'token', 'secret', 'client_secret', 'webhookSecret'];
  for (const k of keys) assert.equal(s.redacts(k), true, k);
  for (const k of ['id', 'status', 'email_count', 'address_kind', 'tokens_used', 'cause']) assert.equal(s.redacts(k), false, k);
  const fields = Object.fromEntries(keys.map((k) => [k, `value-of-${k}`]));
  const [line] = capture(() => s.logger({ service: 'svc' }).info('r.t', 'm', { ...fields, nested: { deeper: { password: 'p@ss' } }, list: [{ email: 'a@b.co' }], long: 'x'.repeat(5000), url: 'see https://x.test/a?address=1%20Main#frag ok' }));
  for (const k of keys) assert.equal(line.j[k], '[redacted]', k);
  assert.equal(line.j.nested.deeper.password, '[redacted]');
  assert.equal(line.j.list[0].email, '[redacted]');
  assert.ok(!/value-of-|p@ss|a@b\.co/.test(line.x));
  assert.ok(Buffer.byteLength(line.j.long) <= 2048 && line.j.long.startsWith('x'.repeat(2000)) && line.j.long.endsWith('[truncated]'));
  assert.equal(line.j.url, 'see https://x.test/a', 'the query and fragment are dropped to the end of the line');
});

test('shim: withLogging logs request.failed on a 5xx with the path only (no ? and no address=), request_id from cf-ray', async () => {
  const w = s.withLogging('svc', { fetch: async () => new Response('no', { status: 503 }) });
  let res;
  const lines = await capture(async () => { res = await w.fetch(new Request('https://x/a?address=1 Main St', { headers: { 'cf-ray': 'abc123-IAD' } }), {}, {}); });
  assert.equal(res.status, 503, 'the response is returned unchanged');
  assert.equal(lines.length, 1);
  const { j, x } = lines[0];
  assert.equal(j.event, 'request.failed');
  assert.equal(j.severity, 'ERROR');
  assert.equal(j.path, '/a');
  assert.equal(j.status, 503);
  assert.equal(j.request_id, 'abc123-IAD');
  assert.equal(j.cause, 'bug');
  assert.ok(!x.includes('?') && !x.includes('address=') && !x.includes('Main'), x);
  const ok = await capture(async () => { await s.withLogging('svc', { fetch: async () => new Response('ok') }).fetch(new Request('https://x/b?q=1'), {}, {}); });
  assert.deepEqual(ok, [], 'a 2xx logs nothing');
});

test('shim: withLogging logs a throw (path only, cause from the error) and rethrows the same error; handler gets the logger', async () => {
  const boom = Object.assign(new Error('boom'), { cause: 'upstream_timeout' });
  let got;
  const w = s.withLogging('svc', { async fetch(req, env, ctx, log) { got = log; throw boom; }, other: 1 });
  assert.equal(w.other, 1, 'other export keys pass through');
  const lines = await capture(async () => {
    await assert.rejects(w.fetch(new Request('https://x/a?address=1 Main St'), {}, {}), (e) => e === boom);
  });
  assert.equal(typeof got.info, 'function');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].j.event, 'request.failed');
  assert.equal(lines[0].j.path, '/a');
  assert.equal(lines[0].j.cause, 'upstream_timeout');
  assert.deepEqual(Object.keys(lines[0].j.error), ['type'], 'type only, never the message or stack');
  assert.ok(!lines[0].x.includes('boom'), lines[0].x);
  assert.ok(!lines[0].x.includes('?') && !lines[0].x.includes('address='), lines[0].x);
  const sched = s.withLogging('svc', { async scheduled() { throw new Error('cron broke'); } });
  const sl = await capture(async () => { await assert.rejects(sched.scheduled({ cron: '0 * * * *' }, {}, {}), /cron broke/); });
  assert.equal(sl[0].j.event, 'request.failed');
  assert.equal(sl[0].j.cron, '0 * * * *');
  assert.equal(sl[0].j.cause, 'bug');
});

test('shim: a throwing logger leaves the request unaffected and never throws', async () => {
  const orig = { log: console.log, error: console.error };
  console.log = () => { throw new Error('sink down'); };
  console.error = () => { throw new Error('sink down'); };
  try {
    const ok = s.withLogging('svc', { fetch: async () => new Response('fine', { status: 500 }) });
    const res = await ok.fetch(new Request('https://x/a?b=1'), {}, {});
    assert.equal(res.status, 500);
    assert.equal(await res.text(), 'fine');
    const boom = new Error('original');
    await assert.rejects(s.withLogging('svc', { fetch: async () => { throw boom; } }).fetch(new Request('https://x/a'), {}, {}), (e) => e === boom);
    const log = s.logger({ service: 'svc' });
    const cyclic = {}; cyclic.self = cyclic;
    assert.doesNotThrow(() => log.info('a.b', 'm', { get bad() { throw new Error('getter'); } }));
    assert.doesNotThrow(() => log.error('a.b', 'm', { n: 10n, cyclic, f: () => 1 }));
    assert.doesNotThrow(() => s.logger(null).warn(undefined, undefined, 'not an object'));
    assert.doesNotThrow(() => log.child(null).info('a', 'b'));
    const odd = await s.withLogging('svc', { fetch: async () => ({ get status() { throw new Error('x'); } }) }).fetch({ get url() { throw new Error('u'); }, get headers() { throw new Error('h'); } }, {}, {});
    assert.ok(odd, 'a broken request/response object still flows through');
  } finally { console.log = orig.log; console.error = orig.error; }
});

test('shim: upstream() logs INFO on 2xx and WARNING with cause on non-2xx and on a timeout', async () => {
  const lines = await capture(async () => {
    const log = s.logger({ service: 'svc', request_id: 'r1' });
    assert.equal((await s.upstream(log, 'api.ok.test', async () => new Response('ok'))).status, 200);
    assert.equal((await s.upstream(log, 'api.bad.test', async () => new Response('x', { status: 502 }))).status, 502);
    await s.upstream(log, 'api.auth.test', async () => new Response('x', { status: 401 }));
    await s.upstream(log, 'api.quota.test', async () => new Response('x', { status: 429 }));
    let aborted = false;
    await assert.rejects(s.upstream(log, 'api.slow.test', (signal) => new Promise(() => { signal.addEventListener('abort', () => { aborted = true; }); }), 20), (e) => e.name === 'TimeoutError');
    assert.equal(aborted, true, 'the signal is aborted on timeout');
    await assert.rejects(s.upstream(log, 'api.down.test', async () => { throw new TypeError('fetch failed'); }), /fetch failed/);
  });
  const by = Object.fromEntries(lines.map((x) => [x.j.upstream, x]));
  assert.deepEqual([by['api.ok.test'].j.severity, by['api.ok.test'].j.status, by['api.ok.test'].j.cause], ['INFO', 200, undefined]);
  assert.equal(by['api.ok.test'].j.event, 'upstream.call');
  assert.equal(typeof by['api.ok.test'].j.dur_ms, 'number');
  assert.equal(by['api.ok.test'].j.request_id, 'r1');
  assert.deepEqual([by['api.bad.test'].j.severity, by['api.bad.test'].j.status, by['api.bad.test'].j.cause], ['WARNING', 502, 'upstream_error']);
  assert.equal(by['api.bad.test'].to, 'error');
  assert.equal(by['api.auth.test'].j.cause, 'auth_expired');
  assert.equal(by['api.quota.test'].j.cause, 'quota');
  assert.deepEqual([by['api.slow.test'].j.severity, by['api.slow.test'].j.cause], ['WARNING', 'upstream_timeout']);
  assert.ok(by['api.slow.test'].j.dur_ms >= 15);
  assert.deepEqual([by['api.down.test'].j.severity, by['api.down.test'].j.cause, by['api.down.test'].j.error.type], ['WARNING', 'upstream_error', 'TypeError']);
});

test('log.mjs stays under 100 lines with zero imports; d.ts, RULES.md and check.json agree', () => {
  const src = fs.readFileSync(path.join(SL, 'log.mjs'), 'utf8');
  assert.ok(src.split('\n').length - 1 < 100, `log.mjs has ${src.split('\n').length - 1} lines`);
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(fs.readFileSync(LINT, 'utf8'), /^import .* from '(?!node:)/m, 'lint imports node built-ins only');
  const dts = fs.readFileSync(path.join(SL, 'log.d.ts'), 'utf8');
  for (const n of ['logger', 'withLogging', 'upstream', 'redacts']) assert.match(dts, new RegExp(`export function ${n}\\b`));
  const rules = fs.readFileSync(path.join(SL, 'RULES.md'), 'utf8');
  for (const r of ['L1', 'L2', 'L3', 'L4']) assert.match(rules, new RegExp(`^\\| ${r} \\|`, 'm'));
  assert.match(rules, /standards: log-ok -- <reason>/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(SL, 'check.json'), 'utf8')).commands.map((c) => c.run), [['node', '.standards/logging/lint.mjs']]);
});

// ---- review regressions (#91): one focused test per finding ----
const EMAIL = 'person@example.test', STREET = '12 Main St', TOKEN = 'FAKE_SECRET_7f3a', ENV_SENTINEL = 'PRIVATE_ENV_VALUE';
const leaks = (x) => [EMAIL, 'example.test', STREET, 'Main St', TOKEN, 'pw@'].filter((v) => x.includes(v));

test('finding 1: automatic exception logging (fetch, scheduled, upstream) never emits the message; core strings, URLs and the upstream host are sanitized', async () => {
  const mk = () => {
    const e = new Error(`lookup ${EMAIL} at ${STREET}; token=${TOKEN}\n    at ${STREET} (${EMAIL})`);
    e.name = `Bad Name ${EMAIL}`;
    e.stack = `${String(e)}\n    at handler (https://u:pw@h.test/w.js?token=${TOKEN}#${STREET}:1:2)\n    at run (file:///w.js:3:4)`;
    return e;
  };
  const lines = await capture(async () => {
    await assert.rejects(s.withLogging('svc', { async fetch() { throw mk(); } }).fetch(new Request(`https://x/a?address=1 ${STREET}`), {}, {}));
    await assert.rejects(s.withLogging('svc', { async scheduled() { throw mk(); } }).scheduled({ cron: '0 * * * *' }, {}, {}));
    await assert.rejects(s.upstream(s.logger({ service: 'svc' }), `https://user:${TOKEN}@api.x.test/p?q=${EMAIL}`, async () => { throw mk(); }));
    await assert.rejects(s.withLogging('svc', { async fetch() { throw `${EMAIL} ${STREET}`; } }).fetch(new Request('https://x/b'), {}, {}));
  });
  assert.equal(lines.length, 4);
  for (const { j, x } of lines) {
    assert.deepEqual(leaks(x), [], x);
    assert.deepEqual(Object.keys(j.error), ['type']);
    assert.equal(j.error.type, 'Error', 'an unsafe Error name falls back to Error');
  }
  assert.equal(lines[2].j.upstream, 'api.x.test', 'credential-free hostname only');
  const more = capture(() => {
    s.logger({ service: `svc ${EMAIL}`, request_id: `r ${STREET}` }).info(`ev ${EMAIL}`, 'm', {
      a: `https://x/a?address=1 ${STREET}#FRAGMENT`, b: `https://user:${TOKEN}@h.test/p`, c: 'https://h.test/p#frag with space\nnext line', e: Object.assign(new TypeError(EMAIL), { name: 'TypeError' }),
    });
  });
  const { j, x } = more[0];
  assert.deepEqual(leaks(x), [], x);
  assert.equal(j.event, 'invalid.event');
  assert.equal(j.service, undefined);
  assert.equal(j.request_id, undefined);
  assert.deepEqual([j.a, j.b, j.c, j.e.type], ['https://x/a', 'https://h.test/p', 'https://h.test/p\nnext line', 'TypeError']);
  const odd = await capture(async () => { await s.upstream(s.logger({ service: 'svc' }), `not a host ${STREET}`, async () => new Response('ok')); });
  assert.equal(odd[0].j.upstream, undefined);
});

test('finding 1 (re-review): a mutated message after the stack was cached, and values that change between reads, never leak', async () => {
  // Every way the review found to smuggle message text into a cached stack: a later message change, a prefix-truncated
  // message (location-only and function-shaped continuation lines), and name/message getters swapped in after caching.
  const variants = [
    (e) => { e.message = 'reclassified'; },
    (e) => { e.message = 'lookup failed'; },
    (e) => { Object.defineProperty(e, 'message', { get: () => 'lookup failed' }); },
  ];
  let k = 0;
  const cached = () => {
    const i = k++ % 4;
    if (i === 3) {
      const e = new Error('');
      e.name = `Custom\n    at ${EMAIL} ${TOKEN} (/app/worker.js:1:2)`;
      void e.stack;
      Object.defineProperty(e, 'name', { get: () => 'Custom' });
      return e;
    }
    const e = new Error(i === 1 ? `lookup failed\n    at /${TOKEN}:1:2` : `lookup failed\n    at ${EMAIL} ${STREET} ${TOKEN} (/app/worker.js:1:2)`);
    void e.stack;
    variants[i](e);
    return e;
  };
  const errs = [];
  const lines = await capture(async () => {
    for (let v = 0; v < 4; v++) for (const run of [
      () => s.withLogging('svc', { async fetch() { const e = cached(); errs.push(e); throw e; } }).fetch(new Request('https://x/a'), {}, {}),
      () => s.withLogging('svc', { async scheduled() { const e = cached(); errs.push(e); throw e; } }).scheduled({ cron: '0 * * * *' }, {}, {}),
      () => s.upstream(s.logger({ service: 'svc' }), 'api.x.test', async () => { const e = cached(); errs.push(e); throw e; }),
    ]) await assert.rejects(run(), (got) => got === errs[errs.length - 1]);
    let n = 0;
    const flip = { toString() { return ++n === 1 ? 'svc' : `${EMAIL} ${TOKEN}`; } };
    s.logger({ service: flip, request_id: flip }).info(flip, 'm');
    let reads = 0;
    const odd = { get cause() { return ++reads === 1 ? 'bug' : `${EMAIL} ${TOKEN}`; } };
    await assert.rejects(s.withLogging('svc', { async fetch() { throw odd; } }).fetch(new Request('https://x/b'), {}, {}), (got) => got === odd);
  });
  assert.equal(lines.length, 14);
  for (const { x } of lines) assert.deepEqual(leaks(x), [], x);
  for (const { j } of lines.slice(0, 12)) assert.deepEqual(Object.keys(j.error), ['type'], 'no stack text at all');
  assert.ok(!lines.some(({ x }) => x.includes('worker.js') || x.includes(':1:2')), 'no frame-shaped message text either');
  assert.equal(lines[13].j.cause, 'bug');
  const named = capture(() => { for (const n of ['TypeError', 'AbortError', 'DOMException', 'sk_live_FAKE', 'Custom', `${TOKEN}Error`]) s.logger({ service: 'svc' }).error('e.t', 'm', { error: Object.assign(new Error('x'), { name: n }) }); });
  assert.deepEqual(named.map(({ j }) => j.error.type), ['TypeError', 'AbortError', 'DOMException', 'Error', 'Error', 'Error'], 'only a class-like ...Error/...Exception name');
});

test('finding 2: env-only Workers (JSONC and TOML) are checked for L1 and their entry points for L2', () => {
  const jsonc = '{"env":{"prod":{"main":"src/index.js","observability":{"enabled":false,"logs":{"invocation_logs":true}}}}}\n';
  const r = run({ 'wrangler.toml': null, 'src/index.ts': null, 'src/lookup.ts': null, 'wrangler.jsonc': jsonc, 'src/index.js': "console.error('x');\n" });
  assert.equal(r.workers, 1);
  assert.deepEqual(r.server, ['src/index.js']);
  for (const what of ['observability\\.enabled is not true', 'observability has no explicit numeric head_sampling_rate', 'observability\\.logs\\.invocation_logs is not false']) {
    assert.ok(has(r.fails, new RegExp(`L1\\] wrangler\\.jsonc:1: an \\[env\\] override: ${what}`)), r.fails.join('\n'));
  }
  assert.ok(has(r.warns, /L2\] src\/index\.js:1: bare console\.error/), r.warns.join('\n'));
  const tomlNone = run({ 'wrangler.toml': 'name = "w"\n\n[env.prod]\nmain = "src/index.ts"\n' });
  assert.ok(has(tomlNone.fails, /L1\] wrangler\.toml:4: Worker has no \[observability\] block/), tomlNone.fails.join('\n'));
  const tomlUnsafe = run({ 'wrangler.toml': 'name = "w"\n[env.prod]\nmain = "src/index.ts"\n[env.prod.observability]\nenabled = true\nhead_sampling_rate = 1\n[env.prod.observability.logs]\ninvocation_logs = true\n' });
  assert.ok(has(tomlUnsafe.fails, /L1\] wrangler\.toml:8: an \[env\] override: observability\.logs\.invocation_logs is not false/), tomlUnsafe.fails.join('\n'));
  const inherits = 'name = "w"\n[observability]\nenabled = true\nhead_sampling_rate = 1\n[observability.logs]\ninvocation_logs = false\n[env.prod]\nmain = "src/index.ts"\n';
  const ok = run({ 'wrangler.toml': inherits });
  assert.deepEqual(ok.fails, [], 'an env Worker inherits a safe top-level block');
  assert.ok(ok.server.includes('src/lookup.ts'), 'env entry points feed L2 reachability');
  assert.deepEqual(run({ 'wrangler.toml': 'name = "w"\n[env.prod]\nroute = "x.com/*"\n' }).fails, [], 'no main anywhere: still asset-only');
});

test('finding 3: prototype-named keys are refused, never mutate prototypes and never satisfy L1 by inheritance (also across files)', () => {
  const evil = '__proto__.observability = { enabled = true, head_sampling_rate = 1, logs = { invocation_logs = false } }\n';
  for (const t of [evil, '[__proto__]\nx = 1\n', '"__proto__" = 1\n', 'constructor.prototype.x = 1\n', 'a = { __proto__ = 1 }\n']) {
    assert.throws(() => l.parseToml(t), (e) => /reserved key name/.test(e.what), t);
  }
  assert.throws(() => l.parseJsonc('{"main":"x","__proto__":{"observability":{}}}'), (e) => /reserved key name/.test(e.what));
  assert.equal({}.observability, undefined, 'Object.prototype untouched');
  const cross = run({ 'a/wrangler.toml': evil, 'wrangler.toml': 'main = "src/index.ts"\n' });
  assert.ok(has(cross.fails, /L1\] a\/wrangler\.toml:1: does not parse/), cross.fails.join('\n'));
  assert.ok(has(cross.fails, /L1\] wrangler\.toml:1: Worker has no \[observability\] block/), cross.fails.join('\n'));
  const json = run({ 'wrangler.toml': null, 'wrangler.jsonc': '{\n  "main": "src/index.ts",\n  "__proto__": { "observability": { "enabled": true, "head_sampling_rate": 1, "logs": { "invocation_logs": false } } }\n}\n' });
  assert.ok(has(json.fails, /L1\] wrangler\.jsonc:3: does not parse/), json.fails.join('\n'));
  Object.defineProperty(Object.prototype, 'observability', { value: { enabled: true, head_sampling_rate: 1, logs: { invocation_logs: false } }, configurable: true });
  try {
    assert.ok(has(run({ 'wrangler.toml': 'main = "src/index.ts"\n' }).fails, /no \[observability\] block/), 'an inherited block does not count');
  } finally { delete Object.prototype.observability; }
});

test('finding 4: CLI output is fixed wording plus file:line -- no env name, fake value or malformed input, and a fixed category on a crash', () => {
  const r = repo({
    'wrangler.toml': TOML.replace('[observability]', `[env.${ENV_SENTINEL}.observability]\nenabled = false\nhead_sampling_rate = 1\n[env.${ENV_SENTINEL}.observability.logs]\ninvocation_logs = false\n\n[observability]`),
    'b/wrangler.toml': `main = "x.js"\nkey = "${TOKEN}\n`,
    'c/wrangler.jsonc': `{\n  "main": "x.js",\n  "${ENV_SENTINEL}": ${TOKEN}\n}\n`,
  });
  const c = node([LINT, r]);
  assert.equal(c.code, 1, c.out);
  assert.match(c.out, /FAIL \[logging\/L1\] wrangler\.toml:6: an \[env\] override: observability\.enabled is not true/);
  assert.match(c.out, /b\/wrangler\.toml:2: does not parse/);
  assert.match(c.out, /c\/wrangler\.jsonc:3: does not parse/);
  assert.ok(!c.out.includes(ENV_SENTINEL) && !c.out.includes(TOKEN), c.out);
  const crash = node([LINT, path.join(tmpdir('logging-nogit-'), ENV_SENTINEL)]);
  assert.equal(crash.code, 1);
  assert.equal(crash.out.trim(), 'standards: FAIL [logging/lint] lint could not run (not a git checkout)');
});

test('finding 5: whatever the app throws is rethrown by strict identity (throwing name/cause/stack getters, a trap-throwing Proxy)', async () => {
  const getters = { get name() { throw new Error('classification failed'); }, get cause() { throw new Error('cause failed'); }, get stack() { throw new Error('stack failed'); } };
  const traps = ['get', 'has', 'ownKeys', 'getPrototypeOf', 'getOwnPropertyDescriptor'];
  const proxy = new Proxy({}, Object.fromEntries(traps.map((t) => [t, () => { throw new Error(`trap ${t}`); }])));
  // Boxed: resolving a promise with the Proxy itself would probe its `then` and trip the trap.
  const caught = async (p) => { try { await p; } catch (e) { return { e }; } return {}; };
  const log = s.logger({ service: 'svc' });
  const lines = await capture(async () => {
    for (const v of [getters, proxy]) {
      assert.ok((await caught(s.upstream(log, 'api.x.test', async () => { throw v; }))).e === v, 'upstream');
      assert.ok((await caught(s.upstream(log, 'api.x.test', () => { throw v; }))).e === v, 'upstream (sync throw)');
      assert.ok((await caught(s.withLogging('svc', { async fetch() { throw v; } }).fetch(new Request('https://x/a'), {}, {}))).e === v, 'fetch');
      assert.ok((await caught(s.withLogging('svc', { async scheduled() { throw v; } }).scheduled({}, {}, {}))).e === v, 'scheduled');
    }
  });
  assert.equal(lines.length, 8, 'each failure still logs');
  for (const { j } of lines) assert.deepEqual(j.error, { type: 'Error' });
  assert.deepEqual(lines.filter((x) => x.j.event === 'upstream.call').map((x) => x.j.cause), Array(4).fill('upstream_error'));
});

test('finding 6: strings are capped at 2048 UTF-8 bytes including the marker, never splitting a code point', () => {
  const inputs = { ascii: 'x'.repeat(5000), accented: 'é'.repeat(3000), emoji: '😀'.repeat(1000), odd: `a${'😀'.repeat(1000)}`, mixed: 'aé€😀'.repeat(400) };
  const [line] = capture(() => s.logger({ service: 'svc' }).info('cap.test', 'é'.repeat(3000), inputs));
  for (const k of [...Object.keys(inputs), 'message']) {
    const v = line.j[k], n = Buffer.byteLength(v, 'utf8');
    assert.ok(n <= 2048 && n > 2040, `${k}: ${n} bytes`);
    assert.ok(v.endsWith('...[truncated]') && v.isWellFormed() && !v.includes('\uFFFD'), k);
  }
  const [short] = capture(() => s.logger({ service: 'svc' }).info('cap.test', 'm', { v: 'é'.repeat(1024) }));
  assert.equal(short.j.v, 'é'.repeat(1024), 'exactly 2048 bytes is kept whole');
});

test('finding 7: the TOML subset fails closed on invalid numbers and escapes', () => {
  for (const v of ['01', '+01', '00.5', '1__0', '_1', '1_', '1.', '.5', '1e', '+0x1F', '0x', '0b2', '1.0.0']) {
    assert.throws(() => l.parseToml(`a = ${v}\n`), (e) => e.parse === true && e.line === 1, v);
  }
  for (const v of ['"\\q"', '"\\u12"', '"\\uD800"', '"\\U00110000"', '"a\\\nb"', '"""\\x"""']) {
    assert.throws(() => l.parseToml(`a = ${v}\n`), (e) => e.what === 'bad string escape', v);
  }
  const ok = l.parseToml('a = 0\nb = -0\nc = 0.5\nd = 1e3\ne = 0x1F\nf = 1_000\ng = "\\u00e9\\t\\U0001F600"\nh = """x \\\n   y"""\n');
  assert.deepEqual(plain(ok.data), { a: 0, b: 0, c: 0.5, d: 1000, e: 31, f: 1000, g: 'é\t😀', h: 'x y' });
  const lint01 = run({ 'wrangler.toml': TOML.replace('head_sampling_rate = 1', 'head_sampling_rate = 01') });
  assert.ok(has(lint01.fails, /L1\] wrangler\.toml:7: does not parse/), lint01.fails.join('\n'));
});

