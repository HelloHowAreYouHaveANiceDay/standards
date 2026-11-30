// ui-kit 1.3.0: funnel data-ui-role names (UK13), breakpoint widths from pack.json (UK14), narrow fixed/sticky height cap
// (UK15), the layout names in UK8, the template breakpoints. All three rules are WARN in 1.3.0 (minor), FAIL in 2.0.0.
//   node --test tests/profile-ui-kit-130.test.mjs      (1.3.0; UI_KIT_SRC=1 for src/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KIT_ROOT, tmpdir, git } from './helpers.mjs';
import { fixture as fx } from './fixtures/ui-kit.mjs';

const DIR = process.env.UI_KIT_SRC ? path.join(KIT_ROOT, 'src/profiles/ui-kit') : path.join(KIT_ROOT, 'profiles/ui-kit', process.env.UI_KIT_VERSION || '1.3.0');
const SK = path.join(DIR, '.standards/ui-kit');
const l = await import(pathToFileURL(path.join(SK, 'lint.mjs')).href);
const g = await import(pathToFileURL(path.join(SK, 'ui-gen.mjs')).href);
const contract = JSON.parse(fs.readFileSync(path.join(SK, 'contract.json'), 'utf8'));
const TPL = path.join(SK, 'templates/pack');

function repo(files) {
  const r = tmpdir('uk130-');
  git(r, 'init', '-q', '-b', 'main');
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(r, f)), { recursive: true });
    fs.writeFileSync(path.join(r, f), text);
  }
  git(r, 'add', '-A');
  return r;
}
const BP = { sm: '40rem', md: '48rem', lg: '64rem', xl: '80rem' };
const packWith = (over) => `${JSON.stringify({ ...JSON.parse(fx.files['design/pack.json']), ...over }, null, 2)}\n`;
const run = (files, over = {}) => l.lint(repo({ ...fx.files, 'design/pack.json': packWith({ breakpoints: BP, sources: ['src/**/*.{css,html,vue,astro,jsx,tsx}'], ...over }), ...files }));
const of = (found, rule) => found.filter((f) => f.rule === rule);
const lines = (found, rule) => of(found, rule).map((f) => `${f.level} ${f.file}:${f.line} ${f.msg}`);
const fails = (found) => found.filter((f) => f.level === 'FAIL');
const noBrandWarn = (found) => found.filter((f) => f.rule !== 'UK9'); // the fixture has no brand book (UK9 WARN since 1.2.0)

test('contract: the ten funnel roles, the breakpoint category and the default layout', () => {
  assert.deepEqual(contract.roles, ['result', 'offer', 'offer-cta', 'price', 'sticky-offer', 'checkout-panel', 'checkout-heading', 'checkout-total', 'payment-frame', 'delivery-list']);
  assert.ok(contract.categories.includes('breakpoint'));
  assert.deepEqual(contract.known.breakpoint.roles, ['sm', 'md', 'lg', 'xl']);
  for (const r of ['page-max', 'measure', 'viewport-floor']) assert.ok(contract.known.size.roles.includes(r), r);
  assert.deepEqual(contract.layout.breakpoints, BP);
  assert.equal(contract.layout.narrowMaxPx, 640);
});

test('the clean fixture with a breakpoints block has no finding; without one, a single UK14 WARN', () => {
  assert.deepEqual(noBrandWarn(run({})), []);
  const none = noBrandWarn(l.lint(repo({ ...fx.files, 'design/pack.json': packWith({ breakpoints: undefined }) })));
  assert.deepEqual(none.map((f) => `${f.level} ${f.rule} ${f.file}`), ['WARN UK14 design/pack.json']);
  assert.match(none[0].fix, /"breakpoints": \{"sm":"40rem","md":"48rem","lg":"64rem","xl":"80rem"\}/);
  // even with off-list widths in sources: one WARN, no per-query findings
  const skip = l.lint(repo({ ...fx.files, 'design/pack.json': packWith({ breakpoints: undefined }), 'src/x.css': '@media (max-width: 600px) { .a { color: inherit; } }\n' }));
  assert.equal(of(skip, 'UK14').length, 1);
});

test('the template pack ships the breakpoints block and tokens, and lints clean on them', () => {
  const pack = JSON.parse(fs.readFileSync(path.join(TPL, 'pack.json'), 'utf8'));
  assert.deepEqual(pack.breakpoints, BP);
  const tokens = fs.readFileSync(path.join(TPL, 'tokens.css'), 'utf8');
  for (const [k, v] of Object.entries(BP)) assert.match(tokens, new RegExp(`--ui-breakpoint-${k}: ${v};`));
  for (const n of ['--ui-size-page-max', '--ui-size-measure', '--ui-size-viewport-floor']) assert.ok(tokens.includes(`${n}:`), n);
});

test('UK8: layout names are legal; breakpoint keys from pack.json are legal; others are not', () => {
  for (const n of ['--ui-breakpoint-sm', '--ui-breakpoint-xl', '--ui-size-page-max', '--ui-size-measure', '--ui-size-viewport-floor']) assert.equal(l.checkPublicName(n, []), null, n);
  assert.match(l.checkPublicName('--ui-breakpoint-tablet', []), /not a standard role/);
  assert.equal(l.checkPublicName('--ui-breakpoint-tablet', [], ['tablet']), null);
  const ext = run({ 'design/tokens.css': fx.files['design/tokens.css'].replace('--ui-size-focus-ring: 2px;', '--ui-size-focus-ring: 2px;\n  --ui-breakpoint-sm: 40rem;\n  --ui-breakpoint-tablet: 50rem;\n  --ui-size-page-max: 64rem;') }, { breakpoints: { ...BP, tablet: '50rem' } });
  assert.deepEqual(noBrandWarn(ext), []);
  const bad = run({ 'design/tokens.css': fx.files['design/tokens.css'].replace('--ui-size-focus-ring: 2px;', '--ui-size-focus-ring: 2px;\n  --ui-breakpoint-tablet: 50rem;') });
  assert.deepEqual(lines(bad, 'UK8').map((x) => x.split(' ')[0]), ['FAIL']);
});

test('UK14: a --ui-breakpoint-* token that differs from pack.json warns', () => {
  const f = run({ 'design/tokens.css': fx.files['design/tokens.css'].replace('--ui-size-focus-ring: 2px;', '--ui-size-focus-ring: 2px;\n  --ui-breakpoint-sm: 600px;\n  --ui-breakpoint-md: 768px;') });
  assert.deepEqual(lines(f, 'UK14').map((x) => x.replace(/:\d+ /, ' ')), ['WARN design/tokens.css --ui-breakpoint-sm is 600px but pack.json breakpoints.sm is 40rem']);
  assert.deepEqual(fails(f), []);
});

test('UK13: contract roles pass in HTML, JSX, CSS selectors and setAttribute; unknown, multi and empty values warn', () => {
  const ok = run({
    'src/a.html': '<section data-ui-role="result"><div data-ui-role=offer><a data-ui-role=\'offer-cta\'>Buy</a><b data-ui-role="price">$9</b></div></section>\n',
    'src/b.jsx': 'export const B = () => <aside data-ui-role={"checkout-panel"}><h2 data-ui-role="checkout-heading" /><p data-ui-role={`checkout-total`} /><iframe data-ui-role="payment-frame" /><ul data-ui-role="delivery-list" /></aside>;\nel.setAttribute("data-ui-role", "sticky-offer");\nel.dataset.uiRole = "offer";\nconst dyn = <i data-ui-role={role} />;\nconst t = <i data-ui-role={`x-${n}`} />;\n',
    'src/c.css': '[data-ui-role="sticky-offer"] { inset-block-end: 0; }\n',
    'src/d.vue': '<template><div :data-ui-role="role" /></template>\n',
  });
  assert.deepEqual(of(ok, 'UK13'), []);
  const bad = run({
    'src/a.html': '<div data-ui-role="buy-box">\n<div data-ui-role="offer price">\n<div data-ui-role="">\n<!-- -->\n',
    'src/c.css': '[data-ui-role="Offer"] { color: inherit; }\n/* [data-ui-role="commented"] */\n',
  });
  assert.deepEqual(lines(bad, 'UK13'), [
    'WARN src/a.html:1 data-ui-role="buy-box" is not a contract role',
    'WARN src/a.html:2 data-ui-role="offer price" must hold exactly one role name',
    'WARN src/a.html:3 data-ui-role="" must hold exactly one role name',
    'WARN src/c.css:1 data-ui-role="Offer" is not a contract role',
  ]);
  assert.deepEqual(fails(bad), [], 'UK13 is WARN in 1.3.0');
});

test('UK14: on-list widths in px, rem, em, range syntax and +-1px / 0.02rem forms pass', () => {
  const css = [
    '@media (min-width: 640px) { .a { color: inherit; } }',
    '@media (max-width: 639px) { .a { color: inherit; } }',
    '@media (max-width: 639.98px) { .a { color: inherit; } }',
    '@media (max-width: 47.98rem) { .a { color: inherit; } }',
    '@media (min-width: 641px) { .a { color: inherit; } }',
    '@media screen and (min-width: 48em) and (max-width: 63.99rem) { .a { color: inherit; } }',
    '@media (width < 40rem) { .a { color: inherit; } }',
    '@media (40rem <= width < 64rem) { .a { color: inherit; } }',
    '@media (1280px <= width) { .a { color: inherit; } }',
    '@media (prefers-color-scheme: dark), (orientation: landscape) and (max-height: 500px) { .a { color: inherit; } }',
    '@container card (min-width: 48rem) { .a { color: inherit; } }',
    '@container (inline-size > 40rem) { .a { color: inherit; } }',
    '/* @media (max-width: 600px) is history */',
  ].join('\n');
  const f = run({ 'src/ok.css': `${css}\n`, 'src/Ok.astro': `---\n---\n<div />\n<style>\n@media (max-width: 1023px) { .b { color: inherit; } }\n</style>\n` });
  assert.deepEqual(of(f, 'UK14'), []);
});

test('UK14: off-list widths warn per length with file:line in css, astro, vue and js; waivers and var() handled', () => {
  const f = run({
    'src/x.css': '@media (max-width: 600px) { .a { color: inherit; } }\n@media (min-width: 700px) and (max-width: 1023px) { .a { color: inherit; } }\n@container (min-width: 30ch) { .a { color: inherit; } }\n@media (min-width: var(--ui-space-6)) { .a { color: inherit; } }\n',
    'src/Y.astro': '---\n---\n<style>\n  @media (width >= 900px) { .b { color: inherit; } }\n</style>\n',
    'src/w.css': '/* ui-kit: breakpoint -- third-party map widget breaks at 600 */\n@media (max-width: 600px) { .a { color: inherit; } }\n@media (max-width: 601px) { .a { color: inherit; } } /* ui-kit: breakpoint -- same widget */\n.x { color: inherit; }\n@media (max-width: 602px) { .a { color: inherit; } } /* ui-kit: breakpoint -- */\n',
    'src/z.jsx': 'const css = `@media (max-width: 500px) { .c { color: inherit; } }`;\n',
  });
  assert.deepEqual(lines(f, 'UK14').sort(), [
    'WARN src/Y.astro:4 @media (width >= 900px): 900px is not a pack breakpoint (sm 40rem, md 48rem, lg 64rem, xl 80rem)',
    'WARN src/w.css:5 @media (max-width: 602px): 602px is not a pack breakpoint (sm 40rem, md 48rem, lg 64rem, xl 80rem)',
    'WARN src/x.css:1 @media (max-width: 600px): 600px is not a pack breakpoint (sm 40rem, md 48rem, lg 64rem, xl 80rem)',
    'WARN src/x.css:2 @media (min-width: 700px): 700px is not a pack breakpoint (sm 40rem, md 48rem, lg 64rem, xl 80rem)',
    'WARN src/x.css:3 @container (min-width: 30ch): 30ch is not a px, rem or em length',
    'WARN src/x.css:4 @media width reads var(): custom properties do not work in media or container queries',
    'WARN src/z.jsx:1 @media (max-width: 500px): 500px is not a pack breakpoint (sm 40rem, md 48rem, lg 64rem, xl 80rem)',
  ]);
  assert.deepEqual(fails(f), [], 'UK14 is WARN in 1.3.0');
  // a pack's own list replaces the default
  const own = run({ 'src/x.css': '@media (max-width: 599px) { .a { color: inherit; } }\n@media (min-width: 640px) { .a { color: inherit; } }\n' }, { breakpoints: { narrow: '600px', wide: '75rem' } });
  assert.deepEqual(lines(own, 'UK14'), ['WARN src/x.css:2 @media (min-width: 640px): 640px is not a pack breakpoint (narrow 600px, wide 75rem)']);
});

test('UK14: a malformed breakpoints block warns (never fails) and skips the width check', () => {
  for (const bp of [[640], {}, { sm: 640 }, { SM: '40rem' }, { sm: '40vw' }]) {
    const f = run({ 'src/x.css': '@media (max-width: 600px) { .a { color: inherit; } }\n' }, { breakpoints: bp });
    assert.ok(of(f, 'UK14').length >= 1 && of(f, 'UK14').every((x) => x.level === 'WARN' && x.file === 'design/pack.json'), JSON.stringify(bp));
    assert.deepEqual(fails(f), []);
  }
});

test('UK15: fixed/sticky inside a narrow @media needs a height bound in the same rule', () => {
  const css = [
    '@media (max-width: 639px) {',
    '  .bar { position: sticky; bottom: 0; }',
    '  .ok1 { position: fixed; max-height: 30vh; }',
    '  .ok2 { position: sticky; block-size: var(--ui-space-6); }',
    '  .rel { position: relative; }',
    '  /* ui-kit: sticky-height -- full-screen menu by design */',
    '  .menu { position: fixed; inset: 0; }',
    '}',
    '@media (width < 40rem) { .b2 { position: fixed !important; } }',
    '@media (min-width: 640px) { .wide { position: sticky; } }',
    '@media (max-width: 1023px) { .tab { position: fixed; } }',
    '.base { position: fixed; }',
    '@media (max-width: 40rem) { .n { .deep { position: sticky; top: 0; } } }',
  ].join('\n');
  const f = run({ 'src/s.css': `${css}\n`, 'src/S.vue': '<template><div /></template>\n<style scoped>\n@media (max-width: 639px) {\n  .v { position: sticky; }\n}\n</style>\n' });
  assert.deepEqual(lines(f, 'UK15').map((x) => x.replace(/ inside .*/, '')), [
    'WARN src/S.vue:4 position: sticky on `.v`',
    'WARN src/s.css:2 position: sticky on `.bar`',
    'WARN src/s.css:9 position: fixed on `.b2`',
    'WARN src/s.css:13 position: sticky on `.deep`',
  ]);
  assert.deepEqual(fails(f), [], 'UK15 is WARN in 1.3.0');
});

test('lint CLI stays exit 0 with only 1.3.0 warnings, and ui-gen lists the breakpoint tokens', () => {
  const r = repo({ ...fx.files, 'design/pack.json': packWith({ breakpoints: BP }), 'design/tokens.css': fx.files['design/tokens.css'].replace('--ui-size-focus-ring: 2px;', '--ui-size-focus-ring: 2px;\n  --ui-breakpoint-sm: 40rem;'), 'src/x.css': '@media (max-width: 600px) { .a { position: fixed; } }\n', 'src/i.html': '<p data-ui-role="nope"></p>\n' });
  const found = noBrandWarn(l.lint(r));
  assert.deepEqual([...new Set(found.map((f) => `${f.level} ${f.rule}`))].sort(), ['WARN UK13', 'WARN UK14', 'WARN UK15']);
  assert.equal(g.main([r, '--out', 'dist-ui']), 0);
  assert.match(fs.readFileSync(path.join(r, 'dist-ui/index.html'), 'utf8'), /Breakpoints[\s\S]*--ui-breakpoint-sm/);
});
