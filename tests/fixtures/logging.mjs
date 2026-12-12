// logging fixture: a clean Cloudflare Worker follower (wrangler.toml with Workers Logs on, invocation logs off and an
// explicit sample rate; handlers wrapped by the vendored log.mjs shim; an asset-only site/wrangler.jsonc) that passes
// lint.mjs, plus injected defects. L1 defects fail check.mjs naming wrangler.toml:<line>; L2-L4 are WARN in 1.0.0, so
// each is proved by the finding naming its file with the gate still exiting 0 (they flip to FAIL in 1.1.0). lint.mjs is
// offline and zero-dep, so no downloads.
import fs from 'node:fs';
import path from 'node:path';

const WRANGLER = `name = "fixture"
main = "src/index.ts"
compatibility_date = "2026-11-01"

[observability]
enabled = true
head_sampling_rate = 1

[observability.logs]
invocation_logs = false
`;
const SITE = '{\n  // asset-only Worker: exempt from L1\n  "name": "fixture-site",\n  "assets": { "directory": "./public" },\n}\n';
const INDEX = `import { withLogging, upstream } from '../.standards/logging/log.mjs';
import { lookup } from './lookup.js';

export default withLogging('fixture', {
  async fetch(request, env, ctx, log) {
    const res = await upstream(log, 'api.example.com', (signal) => fetch('https://api.example.com/v1', { signal }));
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
const FAKE = 'sk_live_51FixtureFAKEnotAKey';

export const fixture = {
  id: 'logging',
  profiles: ['base@1.0.1', 'logging@1.0.0'],
  files: {
    'wrangler.toml': WRANGLER,
    'site/wrangler.jsonc': SITE,
    'src/index.ts': INDEX,
    'src/lookup.ts': LOOKUP,
    'scripts/dev.mjs': "console.log('local dev only, not reachable from main');\n",
  },
  inject: (dir, h) => {
    const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    const keep = (rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), 'utf8') : null);
    const restore = (rel, before) => { if (before === null) fs.rmSync(path.join(dir, rel)); else w(rel, before); h.git('add', '-A'); };
    // fails: the gate exits 1 naming the file. warns: the gate still exits 0 and the WARN names the file.
    const bites = (msg, re, rel, text, fails = false, extra = () => true) => {
      const before = keep(rel);
      w(rel, text);
      h.git('add', '-A');
      const r = h.check();
      h.step((fails ? r.code === 1 : r.code === 0) && re.test(r.out) && extra(r.out), msg, `exit ${r.code}\n${r.out}`);
      restore(rel, before);
    };
    {
      const r = h.check();
      h.step(r.code === 0 && /\[logging\/lint\] OK/.test(r.out) && !/\[logging\/L\d\]/.test(r.out), 'the clean follower has no L1-L4 finding; the asset-only site/wrangler.jsonc passes L1; scripts/ is not server code', r.out);
    }
    bites('no observability block fails L1 naming wrangler.toml', /FAIL \[logging\/L1\] wrangler\.toml:2: Worker has no \[observability\] block/, 'wrangler.toml', 'name = "fixture"\nmain = "src/index.ts"\ncompatibility_date = "2026-11-01"\n', true);
    bites('invocation_logs = true fails L1 naming wrangler.toml:10', /FAIL \[logging\/L1\] wrangler\.toml:10: observability\.logs\.invocation_logs is not false/, 'wrangler.toml', WRANGLER.replace('invocation_logs = false', 'invocation_logs = true'), true);
    bites('no explicit head_sampling_rate fails L1 naming wrangler.toml', /FAIL \[logging\/L1\] wrangler\.toml:5: observability has no explicit numeric head_sampling_rate/, 'wrangler.toml', WRANGLER.replace('head_sampling_rate = 1\n', ''), true);
    bites('an asset-only wrangler.toml (no main) passes L1', /\[logging\/lint\] OK/, 'site/wrangler.toml', 'name = "docs"\n\n[assets]\ndirectory = "./dist"\n', false, (o) => !/logging\/L1/.test(o));
    bites('a bare console.error in a main-reachable file warns L2 naming src/lookup.ts', /WARN \[logging\/L2\] src\/lookup\.ts:9: bare console\.error\(\) in Worker server code/, 'src/lookup.ts', `${LOOKUP}export function fail() { console.error('lookup failed'); }\n`);
    bites('log.info(..., {token}) warns L3 naming src/lookup.ts and never prints the value', /WARN \[logging\/L3\] src\/lookup\.ts:9: log call passes a key or identifier named token/, 'src/lookup.ts', `${LOOKUP}export function auth(log) { log.info('auth.ok', 'ok', { token: '${FAKE}' }); }\n`, false, (o) => !o.includes(FAKE));
    bites('an empty catch warns L4 naming src/lookup.ts', /WARN \[logging\/L4\] src\/lookup\.ts:9: empty catch swallows the error/, 'src/lookup.ts', `${LOOKUP}export function swallow(a) { try { a(); } catch {} }\n`);
    const again = h.check();
    h.step(again.code === 0 && !/\[logging\/L\d\]/.test(again.out), 'check.mjs passes clean again after the injections are removed', again.out);
  },
};
