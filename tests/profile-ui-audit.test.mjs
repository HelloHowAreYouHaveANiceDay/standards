// ui-audit 1.0.0: config parsing and defaults, viewport expansion, every check evaluator on synthetic rect data,
// price extraction, the report summary and contact sheet, the CLI's failure modes, and (only when Playwright is
// resolvable: UI_AUDIT_PLAYWRIGHT_FROM=<dir with node_modules/playwright>) one real run against a local fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { KIT_ROOT, tmpdir, node, runAsync } from './helpers.mjs';

const DIR = process.env.UI_AUDIT_SRC ? path.join(KIT_ROOT, 'src/profiles/ui-audit') : path.join(KIT_ROOT, 'profiles/ui-audit/1.0.0');
const STD = path.join(DIR, '.standards/ui-audit');
const AUDIT = path.join(STD, 'audit.mjs');
const a = await import(pathToFileURL(AUDIT).href);
const B = a.DEFAULT_BUDGETS;

const cfg = (over = {}) => a.normalizeConfig({ bases: { live: 'https://example.com', preview: 'https://preview.example.com' }, steps: [{ id: 'landing', url: '/' }], ...over });
// Synthetic snapshot: a 393x659 phone with no overflow; els carry document coordinates.
let n = 0;
const el = (o) => ({ i: n++, sel: o.sel ?? `#e${n}`, tag: 'div', role: null, text: '', x: 0, y: 0, w: 100, h: 50, vis: true, inter: false, txt: false, money: false, inline: false, inlineLink: false, layered: false, fixed: false, parent: -1, clip: null, lh: 24, ovh: false, sw: 100, cw: 100, ...o });
const snap = (els = [], over = {}) => {
  els.forEach((e, i) => { e.i = i; });
  return { vw: 393, vh: 659, cw: 393, sw: 393, sx: 0, sy: 0, visibility: 'visible', touchMin: null, els, offenders: [], ...over };
};
const fixEls = (list) => { list.forEach((e, i) => { e.i = i; }); return list; };

// ---------------------------------------------------------------------------------------------- config
test('config: defaults are the D6 screen list, payment-frame mask, /api/checkout, rubric budgets', () => {
  const c = cfg();
  assert.deepEqual(c.viewports.map((v) => v.name), ['320x568', '360x780', '393x659', '768x1024', '1366x768', '1920x1080']);
  const p = c.viewports.find((v) => v.name === '393x659');
  assert.equal(p.isMobile, true); assert.equal(p.hasTouch, true); assert.equal(p.deviceScaleFactor, 3);
  assert.match(p.userAgent, /iPhone/);
  assert.match(c.viewports[1].userAgent, /Android/);
  const d = c.viewports.find((v) => v.name === '1366x768');
  assert.equal(d.isMobile, false); assert.equal(d.deviceScaleFactor, 1); assert.equal(d.userAgent, undefined);
  assert.deepEqual(c.masks, [{ role: 'payment-frame' }]);
  assert.deepEqual(c.checkout, { api: ['/api/checkout'], expireSessions: false });
  assert.equal(c.budgets.cls, 0.1); assert.equal(c.budgets.inlineLinkMin, 24); assert.equal(c.budgets.stickyMaxFraction, 0.15);
  assert.equal(c.budgets.touchMin, null); assert.equal(c.budgets.touchMinFallback, 44);
  assert.equal(c.budgets.longTaskMs, 50); assert.equal(c.budgets.cpuRate, 4);
});

test('config: budgets override, unknown keys warn, actions normalize (offer-cta clicks are timed)', () => {
  const c = cfg({ budgets: { cls: 0.25, bogus: 1 }, extra: true, steps: [{ id: 'a', url: '/', actions: [
    { fill: { label: 'Address', text: '1 Main' } }, { click: { role: 'offer-cta' } }, { click: { selector: '#x' } },
    { waitFor: { role: 'result', timeout: 9000 } }, { wait: 50 }, { scroll: { role: 'offer' } }, { scroll: { to: 'bottom' } },
    { mockRoute: { urlIncludes: '/api/order', json: { ok: true } } }, { cpu: { rate: 4 } }, { goto: '/thanks' }, { press: { selector: 'input', key: 'Enter' } },
  ] }] });
  assert.equal(c.budgets.cls, 0.25);
  assert.ok(c.warnings.some((w) => /bogus/.test(w)) && c.warnings.some((w) => /extra/.test(w)));
  const acts = c.steps[0].actions;
  assert.deepEqual(acts.map((x) => x.type), ['fill', 'click', 'click', 'waitFor', 'wait', 'scroll', 'scroll', 'mockRoute', 'cpu', 'goto', 'press']);
  assert.equal(acts[1].timing, true); assert.equal(acts[2].timing, false);
  assert.equal(acts[7].status, 200); assert.equal(acts[8].rate, 4);
});

test('config: malformed configs fail with a named path', () => {
  const bad = [
    [{ bases: {} }, /bases/],
    [{ bases: { live: 'ftp://x' } }, /bases\.live/],
    [{ steps: [] }, /steps/],
    [{ steps: [{ id: 'Bad Id', url: '/' }] }, /steps\[0\]\.id/],
    [{ steps: [{ id: 'a', url: '/' }, { id: 'a' }] }, /duplicate/],
    [{ steps: [{ id: 'a' }] }, /first step needs a url/],
    [{ steps: [{ id: 'a', url: '/', requires: ['hero'] }] }, /unknown data-ui-role "hero"/],
    [{ steps: [{ id: 'a', url: '/', actions: [{ tap: {} }] }] }, /exactly one action key/],
    [{ steps: [{ id: 'a', url: '/', actions: [{ click: { role: 'offer-cta' }, wait: 5 }] }] }, /exactly one action key/],
    [{ steps: [{ id: 'a', url: '/', actions: [{ click: {} }] }] }, /target needs one of/],
    [{ steps: [{ id: 'a', url: '/', actions: [{ fill: { selector: 'input' } }] }] }, /fill needs text/],
    [{ steps: [{ id: 'a', url: '/', actions: [{ mockRoute: { urlIncludes: '/x' } }] }] }, /needs json/],
    [{ masks: [{ role: 'map' }] }, /unknown data-ui-role "map"/],
    [{ viewports: [{ width: 'wide', height: 3 }] }, /viewports\[0\]\.width/],
    [{ checkout: { expireCommand: 'stripe' } }, /expireCommand/],
  ];
  for (const [over, re] of bad) assert.throws(() => cfg(over), (e) => e instanceof a.ConfigError && re.test(e.message), JSON.stringify(over));
});

test('viewports: breakpoints add bp-1 and bp at the phone height; landscape only for checkout steps', () => {
  const c = cfg({ breakpoints: ['40rem', 768, '400px'], steps: [{ id: 'a', url: '/' }, { id: 'pay', checkout: true }] });
  const vs = a.expandViewports(c);
  const names = vs.map((v) => v.name);
  assert.deepEqual(names.slice(0, 6), ['320x568', '360x780', '393x659', '768x1024', '1366x768', '1920x1080']);
  assert.deepEqual(names.slice(6), ['639x659', '640x659', '767x659', '768x659', '399x659', '400x659', '844x390']);
  assert.equal(vs.find((v) => v.name === '399x659').isMobile, true);
  assert.equal(vs.find((v) => v.name === '767x659').isMobile, false);
  const land = vs.find((v) => v.name === '844x390');
  assert.equal(land.checkoutOnly, true); assert.equal(land.isMobile, true); assert.equal(land.deviceScaleFactor, 3);
  assert.equal(a.viewportAppliesTo(land, c.steps[0]), false);
  assert.equal(a.viewportAppliesTo(land, c.steps[1]), true);
  assert.equal(a.viewportAppliesTo(vs[0], c.steps[0]), true);
  assert.ok(!a.expandViewports(cfg()).some((v) => v.checkoutOnly), 'no checkout step, no landscape');
  assert.ok(!a.expandViewports(cfg({ landscape: false, steps: [{ id: 'p', url: '/', checkout: true }] })).some((v) => v.checkoutOnly));
  const dup = a.expandViewports(cfg({ breakpoints: [321], viewports: [{ width: 320, height: 659 }] }));
  assert.deepEqual(dup.map((v) => v.name), ['320x659', '321x659'], 'deduped by name');
});

test('base: preview first, then live; explicit name or URL; unknown name fails', () => {
  assert.deepEqual(a.resolveBase(cfg(), undefined), { kind: 'preview', url: 'https://preview.example.com' });
  assert.deepEqual(a.resolveBase(cfg({ bases: { live: 'https://x.com/' } }), undefined), { kind: 'live', url: 'https://x.com' });
  assert.equal(a.resolveBase(cfg(), 'live').url, 'https://example.com');
  assert.deepEqual(a.resolveBase(cfg(), 'http://localhost:4321/'), { kind: 'url', url: 'http://localhost:4321' });
  assert.throws(() => a.resolveBase(cfg(), 'staging'), /no "staging"/);
  assert.equal(a.joinUrl('https://x.com', '/a'), 'https://x.com/a');
  assert.equal(a.joinUrl('https://x.com', 'https://y.com/b'), 'https://y.com/b');
});

test('args: flags parse; unknown flag throws', () => {
  const p = a.parseArgs(['--config', 'c.json', '--base', 'live', '--out', 'o', '--sweep', '--strict', '--steps', 'a,b', '--viewports', '320x568', '--from', 'x']);
  assert.deepEqual(p, { config: 'c.json', base: 'live', out: 'o', sweep: true, strict: true, headed: false, help: false, steps: ['a', 'b'], viewports: ['320x568'], from: 'x' });
  assert.equal(a.parseArgs([]).config, 'design/audit.json');
  assert.throws(() => a.parseArgs(['--nope']), /unknown argument/);
  assert.throws(() => a.parseArgs(['--base']), /needs a value/);
});

// ---------------------------------------------------------------------------------------------- prices
test('prices: $ amounts to cents, thousands separators, first amount', () => {
  assert.deepEqual(a.extractAmounts('Get 4 reports for $36 ($9 each)'), [3600, 900]);
  assert.deepEqual(a.extractAmounts('$1,299.50 and $ 7.5'), [129950, 750]);
  assert.equal(a.firstAmount('Buy - $9.00'), a.firstAmount('$9'));
  assert.equal(a.firstAmount('9 dollars'), null);
  assert.equal(a.fmtCents(900), '$9'); assert.equal(a.fmtCents(950), '$9.50');
});

// ---------------------------------------------------------------------------------------------- evaluators
test('C1 overflow: page scroll, hidden overflow via an unclipped offender, clipped offenders ignored', () => {
  assert.equal(a.checkOverflow(snap(), B).status, 'pass');
  const wide = a.checkOverflow(snap([], { sw: 600, offenders: [{ sel: '.wide', text: 'x', x: 16, y: 10, w: 584, h: 40, clipped: false }] }), B);
  assert.equal(wide.status, 'fail'); assert.equal(wide.severity, 'fail');
  assert.equal(wide.measured.worstPx, 207);
  assert.equal(wide.elements[0].selector, '.wide');
  assert.match(wide.message, /scrolls sideways by 207px/);
  const hidden = a.checkOverflow(snap([], { offenders: [{ sel: '.x', x: 300, y: 0, w: 200, h: 10, clipped: false }] }), B);
  assert.equal(hidden.status, 'fail'); assert.match(hidden.message, /hides sideways overflow/);
  assert.equal(a.checkOverflow(snap([], { offenders: [{ sel: '.carousel-item', x: 300, y: 0, w: 200, h: 10, clipped: true }] }), B).status, 'pass');
});

test('C2 collision: overlapping siblings warn; nested, layered and inline boxes do not', () => {
  const p = el({ txt: true, x: 0, y: 0, w: 200, h: 40, sel: 'p' });
  const btn = el({ inter: true, x: 10, y: 30, w: 100, h: 44, sel: 'button' });
  const r = a.checkCollision(snap(fixEls([p, btn])), B);
  assert.equal(r.status, 'warn'); assert.equal(r.severity, 'warn');
  assert.match(r.message, /p overlaps button/);
  const child = el({ inter: true, x: 10, y: 5, w: 50, h: 20, parent: 0 });
  assert.equal(a.checkCollision(snap(fixEls([el({ txt: true, w: 200, h: 40 }), child])), B).status, 'pass');
  assert.equal(a.checkCollision(snap(fixEls([el({ txt: true, w: 200, h: 40 }), el({ inter: true, x: 10, y: 30, w: 100, h: 44, layered: true })])), B).status, 'pass');
  assert.equal(a.checkCollision(snap(fixEls([el({ txt: true, w: 200, h: 40 }), el({ inter: true, x: 10, y: 30, w: 100, h: 44, inline: true })])), B).status, 'pass');
  assert.equal(a.checkCollision(snap(fixEls([el({ txt: true, w: 200, h: 40 }), el({ inter: true, x: 10, y: 39, w: 100, h: 44 })])), B).status, 'pass', '1px touch is not a collision');
});

test('C3 protrusion: spill out of an overflow:hidden container and clipped text warn', () => {
  const clip = { x: 0, y: 0, w: 300, h: 100, ox: 'hidden', oy: 'hidden', sel: '.card' };
  const r = a.checkProtrusion(snap(fixEls([el({ txt: true, x: 10, y: 10, w: 340, h: 20, clip })])), B);
  assert.equal(r.status, 'warn'); assert.match(r.message, /spills out of \.card by 50px/);
  assert.equal(a.checkProtrusion(snap(fixEls([el({ txt: true, x: 10, y: 10, w: 340, h: 20, clip: { ...clip, ox: 'auto', oy: 'auto' } })])), B).status, 'pass', 'scroll containers may hold wider content');
  const ell = a.checkProtrusion(snap(fixEls([el({ txt: true, ovh: true, sw: 180, cw: 120 })])), B);
  assert.equal(ell.status, 'warn'); assert.match(ell.message, /text clipped by 60px/);
});

test('C4 tap targets: pack touch-min, inline text links by line box at 24px, offer CTAs never inline-exempt', () => {
  const small = el({ inter: true, w: 120, h: 40, sel: 'button.small' });
  const r = a.checkTap(snap(fixEls([small, el({ inter: true, w: 120, h: 44 })])), B);
  assert.equal(r.status, 'fail'); assert.equal(r.measured.tooSmall, 1); assert.equal(r.elements[0].selector, 'button.small');
  assert.match(r.threshold, />= 44px/);
  assert.equal(a.checkTap(snap(fixEls([el({ inter: true, w: 120, h: 44 })]), { touchMin: 48 }), B).status, 'fail', 'pack token 48 wins over 44');
  assert.equal(a.checkTap(snap(fixEls([el({ inter: true, w: 120, h: 44 })]), { touchMin: 48 }), { ...B, touchMin: 40 }).status, 'pass', 'budget override wins');
  const link = (o) => el({ inter: true, tag: 'a', inline: true, inlineLink: true, w: 80, h: 18, ...o });
  assert.equal(a.checkTap(snap(fixEls([link({ lh: 24 })])), B).status, 'pass');
  assert.equal(a.checkTap(snap(fixEls([link({ lh: 20 })])), B).status, 'fail');
  const offer = a.checkTap(snap(fixEls([link({ lh: 24, role: 'offer-cta', sel: 'a[data-ui-role="offer-cta"]' })])), B);
  assert.equal(offer.status, 'fail'); assert.match(offer.message, /text link.*18px < 44px/);
  assert.equal(a.checkTap(snap(fixEls([el({ inter: true, w: 13, h: 13, tw: 200, th: 44 })])), B).status, 'pass', 'checkbox measured by its label');
  assert.equal(a.checkTap(snap(fixEls([el({ inter: true, w: 10, h: 10, vis: false, role: 'offer-cta' })])), B).status, 'pass', 'hidden targets skipped');
});

test('C5 axe target-size: only when axe ran', () => {
  assert.equal(a.checkAxe(null), null);
  assert.equal(a.checkAxe({ nodes: [] }).status, 'pass');
  const r = a.checkAxe({ nodes: [{ sel: '.x', text: '', x: 0, y: 0, w: 10, h: 10 }] });
  assert.equal(r.status, 'fail'); assert.equal(r.id, 'C5');
  assert.equal(a.checkAxe({ error: 'CSP' }).status, 'skip');
});

test('M1 offer in reach: phones by visible screens below the result, wider screens by the first viewport', () => {
  const result = el({ role: 'result', y: 100, h: 300 });
  const near = a.checkOfferReach(snap(fixEls([result, el({ role: 'offer', y: 700, h: 200 })])), B);
  assert.equal(near.status, 'pass'); assert.equal(near.measured.screensBelowResult, 0.46);
  const far = a.checkOfferReach(snap(fixEls([el({ role: 'result', y: 100, h: 300 }), el({ role: 'offer', y: 400 + 1.8 * 659, h: 200 })])), B);
  assert.equal(far.status, 'fail'); assert.equal(far.measured.screensBelowResult, 1.8); assert.match(far.message, /1\.8 screens below/);
  assert.equal(far.elements.length, 2);
  const zoomed = a.checkOfferReach(snap(fixEls([el({ role: 'result', y: 100, h: 300 }), el({ role: 'offer', y: 700, h: 100 })]), { vw: 616, vpw: 320 }), B);
  assert.ok('screensBelowResult' in zoomed.measured, 'device width, not a zoomed-out innerWidth, picks the phone rule');
  const wide = (y) => a.checkOfferReach(snap(fixEls([el({ role: 'result', y: 100, h: 300 }), el({ role: 'offer', y, h: 100 })]), { vw: 1366, vh: 768, cw: 1366, sw: 1366 }), B);
  assert.equal(wide(500).status, 'pass');
  assert.equal(wide(900).status, 'fail');
  assert.equal(a.checkOfferReach(snap(fixEls([el({ role: 'offer' })])), B).status, 'skip');
});

test('M2 price with every CTA: inside, price descendant, within one line; covered bars ignored', () => {
  assert.equal(a.checkPriceWithCta(snap(fixEls([el({ role: 'offer-cta', text: 'Get the report $9' })]))).status, 'pass');
  assert.equal(a.checkPriceWithCta(snap(fixEls([el({ role: 'offer-cta', text: 'Get the report' }), el({ role: 'price', text: '9', parent: 0 })]))).status, 'fail', 'price role without a $ amount does not count');
  assert.equal(a.checkPriceWithCta(snap(fixEls([el({ role: 'sticky-offer', text: 'Buy', y: 0, h: 44 }), el({ role: 'price', text: '$9', y: 60, h: 20 })]))).status, 'pass', '16px gap < one 24px line');
  const far = a.checkPriceWithCta(snap(fixEls([el({ role: 'offer-cta', text: 'Buy report', y: 0, h: 44, sel: 'button.buy' }), el({ money: true, text: 'only $9', y: 200, h: 20 })])));
  assert.equal(far.status, 'fail'); assert.match(far.message, /button\.buy "Buy report" shows no price/);
  assert.equal(a.checkPriceWithCta(snap(fixEls([el({ role: 'sticky-offer', text: 'Buy', hit: false })]))).status, 'skip', 'a bar covered by the panel is not checked');
  assert.equal(a.checkPriceWithCta(snap()).status, 'skip');
});

test('M3 one consistent offer: first amount (or price descendant) agrees across CTA, sticky bar, panel', () => {
  const same = a.checkConsistentOffer(snap(fixEls([el({ role: 'offer-cta', text: 'Report $9' }), el({ role: 'sticky-offer', text: 'Buy $9.00' }), el({ role: 'checkout-total', text: 'Total $9' })])));
  assert.equal(same.status, 'pass'); assert.equal(same.measured.amounts.length, 3);
  const diff = a.checkConsistentOffer(snap(fixEls([el({ role: 'offer-cta', text: '4 reports $36' }), el({ role: 'sticky-offer', text: 'Get it $9' })])));
  assert.equal(diff.status, 'fail'); assert.match(diff.message, /sticky bar \$9 matches no inline offer/);
  // Two products on one page (single report + pack) are fine when each offer, the sticky bar and the panel agree.
  const two = a.checkConsistentOffer(snap(fixEls([el({ role: 'offer' }), el({ role: 'offer-cta', text: 'Report $9', parent: 0 }), el({ role: 'offer' }), el({ role: 'offer-cta', text: 'All 4 - $18', parent: 2 }), el({ role: 'checkout-total', text: '$18 total' })])));
  assert.equal(two.status, 'pass', two.message);
  const panelOff = a.checkConsistentOffer(snap(fixEls([el({ role: 'offer-cta', text: 'Report $9' }), el({ role: 'checkout-heading', text: 'Pack - $18' }), el({ role: 'checkout-total', text: '$19 total' })])));
  assert.equal(panelOff.status, 'fail'); assert.match(panelOff.message, /checkout heading\/total disagree/);
  const viaPrice = a.checkConsistentOffer(snap(fixEls([el({ role: 'offer-cta', text: 'was $49 now $29' }), el({ role: 'price', text: '$29', parent: 0 }), el({ role: 'checkout-heading', text: 'Report - $29' })])));
  assert.equal(viaPrice.status, 'pass');
  assert.equal(a.checkConsistentOffer(snap(fixEls([el({ role: 'offer-cta', text: '$9' })]))).status, 'skip');
});

test('M4 heading above the payment form and in view; M5 frame fits, no sideways scroll in the panel', () => {
  const panel = (o = {}) => el({ role: 'checkout-panel', x: 0, y: 0, w: 393, h: 659, fixed: true, sw: 393, cw: 393, ...o });
  const ok = fixEls([panel(), el({ role: 'checkout-heading', y: 16, h: 30 }), el({ role: 'checkout-total', y: 50, h: 24 }), el({ role: 'payment-frame', y: 100, h: 500, w: 361, x: 16, pw: 361 })]);
  assert.equal(a.checkHeadingAboveFrame(snap(ok)).status, 'pass');
  assert.equal(a.checkFrameFits(snap(ok), B).status, 'pass');
  const below = fixEls([panel(), el({ role: 'checkout-heading', y: 540, h: 30 }), el({ role: 'payment-frame', y: 16, h: 500, w: 361 })]);
  const m4 = a.checkHeadingAboveFrame(snap(below));
  assert.equal(m4.status, 'fail'); assert.match(m4.message, /not above/);
  const offscreen = fixEls([panel(), el({ role: 'checkout-heading', y: 700, h: 30 }), el({ role: 'payment-frame', y: 800, h: 500, w: 361 })]);
  assert.match(a.checkHeadingAboveFrame(snap(offscreen)).message, /outside the viewport/);
  assert.equal(a.checkHeadingAboveFrame(snap(fixEls([panel(), el({ role: 'payment-frame' })]))).status, 'fail', 'open panel without a heading');
  assert.equal(a.checkHeadingAboveFrame(snap(fixEls([panel({ vis: false })]))).status, 'skip');
  const wide = a.checkFrameFits(snap(fixEls([panel({ sw: 434, cw: 393 }), el({ role: 'payment-frame', x: 16, w: 402, pw: 361 })])), B);
  assert.equal(wide.status, 'fail');
  assert.match(wide.message, /402px wider than its container 361px/); assert.match(wide.message, /viewport edge/); assert.match(wide.message, /panel scrolls sideways/);
});

test('C6 sticky bar: at most 15% of the visible height and hidden while the panel is open (warn)', () => {
  const bar = (h) => el({ role: 'sticky-offer', y: 659 - h, h, w: 393, fixed: true });
  assert.equal(a.checkSticky(snap(fixEls([bar(72)])), B).status, 'pass');
  const tall = a.checkSticky(snap(fixEls([bar(120)])), B);
  assert.equal(tall.status, 'warn'); assert.match(tall.message, /120px > 98\.9px/);
  const open = a.checkSticky(snap(fixEls([bar(60), el({ role: 'checkout-panel', h: 400 })])), B);
  assert.equal(open.status, 'warn'); assert.match(open.message, /while the checkout panel is open/);
  assert.equal(a.checkSticky(snap(fixEls([bar(60), el({ role: 'checkout-panel', h: 400 })]).map((e) => (e.role === 'sticky-offer' ? { ...e, hit: false } : e))), B).status, 'skip', 'covered bar is hidden');
});

test('R1 required roles: missing or hidden roles fail, never guessed', () => {
  assert.equal(a.checkRequires(snap(), []), null);
  const r = a.checkRequires(snap(fixEls([el({ role: 'offer' }), el({ role: 'price', vis: false })])), ['offer', 'offer-cta', 'price']);
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.measured.missing, ['offer-cta (missing)', 'price (present but hidden)']);
  assert.equal(a.checkRequires(snap(fixEls([el({ role: 'offer' })])), ['offer']).status, 'pass');
});

test('C7 CLS: largest session window (1 s gap, 5 s cap), fails over 0.1 and on a hidden page', () => {
  assert.equal(a.clsMax([{ v: 0.05, t: 0 }, { v: 0.04, t: 500 }, { v: 0.08, t: 3000 }]).value, 0.09);
  assert.equal(a.clsMax([{ v: 0.05, t: 0 }, { v: 0.05, t: 900 }, { v: 0.05, t: 1800 }, { v: 0.05, t: 2700 }, { v: 0.05, t: 3600 }, { v: 0.05, t: 4500 }, { v: 0.05, t: 5400 }]).value, 0.3, '5 s window cap');
  assert.equal(a.clsMax([{ v: 0.5, t: 0, hadRecentInput: true }]).value, 0);
  assert.equal(a.checkCls([], B, 'visible').status, 'pass');
  const bad = a.checkCls([{ v: 0.12, t: 10, src: [{ sel: '[data-ui-role="offer"]', x: 0, y: 500, w: 300, h: 200 }] }], B, 'visible');
  assert.equal(bad.status, 'fail'); assert.match(bad.message, /CLS 0\.12 > 0\.1; shifted \[data-ui-role="offer"\]/);
  assert.equal(bad.elements.length, 1);
  assert.match(a.checkCls([], B, 'hidden').message, /visibilityState=hidden/);
  assert.equal(a.checkCls(null, B), null);
});

test('C8 long task after the offer tap: max over 50 ms fails; a hidden page invalidates the timing', () => {
  const t = (o) => ({ target: '[data-ui-role=offer-cta]', cpuRate: 4, visibility: ['visible', 'visible'], count: 1, maxMs: 30, ...o });
  assert.equal(a.checkLongTask(t({}), B).status, 'pass');
  const slow = a.checkLongTask(t({ maxMs: 180.4 }), B);
  assert.equal(slow.status, 'fail'); assert.equal(slow.measured.maxLongTaskMs, 180);
  assert.match(a.checkLongTask(t({ visibility: ['visible', 'hidden'] }), B).message, /hidden/);
});

test('evaluateSnapshot: every check with its severity; warn-level checks never report fail', () => {
  const s = snap(fixEls([el({ role: 'offer', y: 0 }), el({ role: 'offer-cta', inter: true, text: 'Buy', w: 120, h: 30 })]), { sw: 500 });
  const out = a.evaluateSnapshot(s, { step: { requires: ['result'] }, budgets: B, cls: [], clsVisibility: 'visible', timing: [], axe: null, error: 'x: timeout' });
  const ids = out.map((c) => c.id);
  assert.deepEqual(ids, ['E1', 'C1', 'C2', 'C3', 'C4', 'C6', 'R1', 'M1', 'M2', 'M3', 'M4', 'M5', 'C7']);
  const by = Object.fromEntries(out.map((c) => [c.id, c]));
  for (const id of ['E1', 'C1', 'C4', 'R1', 'M2']) assert.equal(by[id].status, 'fail', id);
  for (const c of out) {
    assert.ok(['pass', 'fail', 'warn', 'skip'].includes(c.status));
    if (c.severity === 'warn') assert.notEqual(c.status, 'fail', c.id);
    for (const k of ['id', 'name', 'status', 'severity', 'measured', 'threshold', 'message', 'elements']) assert.ok(k in c, `${c.id}.${k}`);
  }
  assert.ok(Object.values(a.CHECKS).every((c) => c.severity === 'fail' || c.severity === 'warn'));
  for (const id of ['M1', 'M2', 'M3', 'M4', 'M5']) assert.equal(a.CHECKS[id].money, true);
  for (const id of ['C1', 'C4', 'C5', 'C7', 'C8']) assert.equal(a.CHECKS[id].severity, 'fail');
  for (const id of ['C2', 'C3', 'C6']) assert.equal(a.CHECKS[id].severity, 'warn');
});

// ---------------------------------------------------------------------------------------------- report
const results = (runs, extra = {}) => ({ site: 'example.com', base: { kind: 'live', url: 'https://example.com' }, runs, sessions_to_expire: [], ...extra });
const chk = (id, status, message = '') => ({ id, name: a.CHECKS[id].name, status, severity: a.CHECKS[id].severity, measured: {}, threshold: '', message, elements: [] });

test('summary: <= 15 lines, failures first, sessions to expire and the contact sheet named', () => {
  const runs = [];
  for (let i = 0; i < 30; i++) runs.push({ step: `s${i}`, viewport: '393x659', checks: [chk('C2', 'warn', 'overlap'), chk('M1', 'fail', 'offer 1.8 screens below the result'), chk('C1', 'pass')] });
  const txt = a.summarize(results(runs, { sessions_to_expire: [{ id: 'cs_test_x' }], contact_sheet: 'audit-out/x/contact-sheet.pdf' }));
  const lines = txt.split('\n');
  assert.ok(lines.length <= 15, `${lines.length} lines`);
  assert.match(lines[0], /^ui-audit example\.com @ live \(https:\/\/example\.com\): 30 steps x 1 sizes, 30 fail, 30 warn$/);
  assert.match(lines[1], /^FAIL 393x659 s0 M1: offer 1\.8 screens below the result$/);
  assert.match(txt, /\.\.\. \+\d+ more in results\.json/);
  assert.match(txt, /Stripe sessions to expire NOW: 1/);
  assert.equal(lines.at(-1), 'contact sheet: audit-out/x/contact-sheet.pdf');
  const clean = a.summarize(results([{ step: 'a', viewport: '320x568', checks: [chk('C1', 'pass')] }]));
  assert.equal(clean.split('\n').length, 1);
  assert.match(a.summarize(results([], { hidden_during_timing: true })), /RUN INVALID/);
  const sw = a.summarize(results([], { mode: 'sweep', sweep: [320, 328, 336, 600].map((w) => ({ step: 'landing', width: w, checks: [chk('C1', 'fail')] })) }));
  assert.match(sw, /landing C1 horizontal overflow: widths 320-336, 600/);
});

test('exit code: report-only 0; --strict 1 on a money-path failure only; hidden page 2', () => {
  const money = results([{ step: 'a', viewport: 'v', checks: [chk('M3', 'fail')] }]);
  const other = results([{ step: 'a', viewport: 'v', checks: [chk('C1', 'fail')] }]);
  assert.equal(a.exitCode(money, false), 0);
  assert.equal(a.exitCode(money, true), 1);
  assert.equal(a.exitCode(other, true), 0);
  assert.equal(a.exitCode(results([], { hidden_during_timing: true }), false), 2);
  assert.equal(a.compressWidths([320, 328, 344, 352, 1000]), '320-328, 344-352, 1000');
});

test('contact sheet: rows = steps, columns = viewports, red badge with the fail count, escaped text', () => {
  const html = a.contactSheetHtml(results([
    { step: 'result', viewport: '320x568', screenshots: { first: 'shots/01-result--320x568-first.png', full: 'shots/01-result--320x568-full.png' }, checks: [chk('M1', 'fail', '<b>far</b>'), chk('C4', 'fail'), chk('C2', 'warn')] },
    { step: 'result', viewport: '1366x768', screenshots: { first: 'shots/b.png' }, checks: [chk('C1', 'pass')] },
  ], { steps: [{ id: 'result', name: 'Free result' }, { id: 'pay', name: 'Checkout' }], viewports: [{ name: '320x568' }, { name: '1366x768' }] }));
  assert.match(html, /<th>320x568<\/th><th>1366x768<\/th>/);
  assert.match(html, /<span class="b f">2<\/span><span class="b w">1<\/span>/);
  assert.match(html, /<span class="b ok">ok<\/span>/);
  assert.match(html, /src="shots\/01-result--320x568-first\.png"/);
  assert.match(html, /Checkout<br><small>pay<\/small><\/th><td class="na">-<\/td>/);
  assert.match(html, /&lt;b&gt;far&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>far<\/b>/);
  assert.match(html, /size: A3 landscape/);
});

// ---------------------------------------------------------------------------------------------- profile shape
test('profile: check.json registers no gate command; files are ASCII; RULES.md documents every check id', () => {
  const cj = JSON.parse(fs.readFileSync(path.join(STD, 'check.json'), 'utf8'));
  assert.equal(cj.profile, 'ui-audit');
  assert.deepEqual(cj.commands, [], 'audit.mjs needs a browser and the network: never a check.mjs gate');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(DIR)) assert.equal(fs.readFileSync(f).findIndex((b) => b > 0x7f), -1, `${path.relative(DIR, f)} is ASCII`);
  const rules = fs.readFileSync(path.join(STD, 'RULES.md'), 'utf8');
  for (const id of Object.keys(a.CHECKS)) assert.match(rules, new RegExp(`^\\| ${id} \\|`, 'm'), id);
  for (const r of a.ROLES) assert.ok(rules.includes(`\`${r}\``), r);
  assert.match(rules, /node \.standards\/ui-audit\/audit\.mjs --config design\/audit\.json/);
  const tpl = a.normalizeConfig(JSON.parse(fs.readFileSync(path.join(STD, 'templates/audit.json'), 'utf8')));
  assert.deepEqual(tpl.warnings, []);
  assert.ok(tpl.steps.some((s) => s.checkout) && tpl.checkout.expireSessions);
});

test('CLI: missing config, missing Playwright, and live checkout without expireSessions exit 2 with a clear message', () => {
  const dir = tmpdir('ui-audit-cli-');
  let r = node([AUDIT, '--config', 'nope.json'], { cwd: dir });
  assert.equal(r.code, 2); assert.match(r.out, /nope\.json not found/);
  fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify({ bases: { live: 'https://example.com' }, steps: [{ id: 'pay', url: '/', checkout: true }] }));
  r = node([AUDIT, '--config', 'audit.json'], { cwd: dir });
  assert.equal(r.code, 2); assert.match(r.out, /expireSessions/);
  fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify({ bases: { live: 'https://example.com' }, steps: [{ id: 'a', url: '/' }] }));
  // An ancestor may have Playwright installed (including on builder hosts).
  // Shadow it with an unexported package so this fixture really lacks the dependency.
  const unavailable = path.join(dir, 'node_modules', 'playwright');
  fs.mkdirSync(unavailable, { recursive: true });
  fs.writeFileSync(path.join(unavailable, 'package.json'), JSON.stringify({ name: 'playwright', exports: {} }));
  r = node([AUDIT, '--config', 'audit.json', '--from', dir], { cwd: dir });
  assert.equal(r.code, 2); assert.match(r.out, /Playwright not found from .*npm i -D -E playwright/s);
  r = node([AUDIT, '--help'], { cwd: dir });
  assert.equal(r.code, 0); assert.match(r.out, /--config design\/audit\.json/);
});

// ---------------------------------------------------------------------------------------------- integration
const pwFrom = [process.env.UI_AUDIT_PLAYWRIGHT_FROM, KIT_ROOT].filter(Boolean).find((d) => {
  try { createRequire(path.join(path.resolve(d), 'package.json')).resolve('playwright'); return true; } catch { return false; }
});

test('integration: a real run flags the deliberate overflow, the text-link offer, the mismatched panel and lists the session', { skip: pwFrom ? false : 'playwright not resolvable (set UI_AUDIT_PLAYWRIGHT_FROM=<dir with node_modules/playwright>)', timeout: 240000 }, async () => {
  const site = path.join(KIT_ROOT, 'tests/fixtures/ui-audit-site');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x').pathname;
    const f = path.join(site, u === '/' ? 'index.html' : u.slice(1));
    if (u.includes('..') || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dir = tmpdir('ui-audit-int-');
    fs.writeFileSync(path.join(dir, 'audit.json'), JSON.stringify({
      site: 'fixture', bases: { preview: `http://127.0.0.1:${server.address().port}` },
      viewports: [{ width: 320, height: 568, mobile: true }], landscape: false,
      steps: [
        { id: 'result', url: '/', requires: ['result', 'offer', 'offer-cta'] },
        { id: 'offer', url: '/checkout.html', requires: ['offer-cta'] },
        { id: 'checkout', checkout: true, requires: ['checkout-panel', 'checkout-heading', 'payment-frame'], actions: [
          { mockRoute: { urlIncludes: '/api/checkout', json: { id: 'cs_test_fixture123', client_secret: 'cs_test_fixture123_secret_abc' } } },
          { click: { role: 'offer-cta' } },
          { waitFor: { role: 'payment-frame' } },
        ] },
      ],
    }));
    const r = await runAsync(process.execPath, [AUDIT, '--config', 'audit.json', '--out', 'out', '--from', pwFrom], { cwd: dir });
    if (/Executable doesn't exist|browserType\.launch/.test(r.out)) { console.log('# chromium not installed; skipping asserts'); return; }
    assert.equal(r.code, 0, r.out);
    const res = JSON.parse(fs.readFileSync(path.join(dir, 'out/results.json'), 'utf8'));
    const get = (step, id) => res.runs.find((x) => x.step === step).checks.find((c) => c.id === id);
    assert.equal(get('result', 'C1').status, 'fail', 'deliberate overflow');
    assert.equal(get('result', 'C4').status, 'fail', 'text-link offer');
    assert.match(get('result', 'C4').elements[0].selector, /offer-cta/);
    assert.equal(get('result', 'R1').status, 'pass');
    assert.equal(get('offer', 'C6').status, 'warn', '120px sticky bar on a 568px screen');
    assert.equal(get('checkout', 'M3').status, 'fail', '$9 offer vs $19 total');
    assert.equal(get('checkout', 'M4').status, 'fail', 'heading below the payment frame');
    assert.equal(get('checkout', 'M5').status, 'fail', '400px frame in a 320px panel');
    assert.equal(get('checkout', 'C8').status, 'fail', '120ms busy loop after the tap');
    assert.deepEqual(res.sessions_to_expire.map((s) => s.id), ['cs_test_fixture123']);
    for (const run of res.runs) for (const k of ['first', 'full']) assert.ok(fs.existsSync(path.join(dir, 'out', run.screenshots[k])), run.screenshots[k]);
    assert.ok(fs.statSync(path.join(dir, 'out/contact-sheet.pdf')).size > 1000);
    assert.ok(fs.existsSync(path.join(dir, 'out/contact-sheet.html')));
    assert.ok(r.stdout.trim().split('\n').length <= 15);
    assert.match(r.stdout, /Stripe sessions to expire NOW: 1/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
