#!/usr/bin/env node
// ui-audit: walk a site's conversion funnel at a fixed list of screen sizes with Playwright, compute layout and
// money-path checks per step x size (no pixel baselines), and write results.json, outlined PNG screenshots and a
// contact sheet (HTML + PDF). Rules and config schema: .standards/ui-audit/RULES.md.
//
//   node .standards/ui-audit/audit.mjs --config design/audit.json [--base live|preview|<url>] [--out <dir>]
//        [--sweep] [--strict] [--steps a,b] [--viewports 320x568,...] [--from <dir>] [--headed]
//
// Not a check.mjs gate: it needs a browser and the network. Playwright (`playwright` or `@playwright/test`) and,
// optionally, `axe-core` are resolved from the FOLLOWER's node_modules (--from, default cwd); the kit ships no deps.
// The audit never pays (D3): it never acts inside the payment frame, aborts Stripe confirm calls, and lists every
// Checkout Session id the site's checkout API returned in results.json `sessions_to_expire` (it holds no Stripe key).
// Exit: 0 report-only; 1 with --strict and a money-path failure; 2 run error (config, no Playwright, page hidden).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TOOL_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, 'check.json'), 'utf8')).version; } catch { return '0.0.0'; }
})();

// ------------------------------------------------------------------------------------------------ constants
export const ROLES = ['result', 'offer', 'offer-cta', 'price', 'sticky-offer', 'checkout-panel', 'checkout-heading',
  'checkout-total', 'payment-frame', 'delivery-list']; // ui-kit 1.3.0 data-ui-role names (spec D9)
export const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
export const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

// Spec D6. Phones: isMobile + hasTouch + DPR 3; heights are the VISIBLE heights (browser chrome removed).
export const DEFAULT_VIEWPORTS = [
  { width: 320, height: 568, mobile: true, userAgent: 'iphone' },
  { width: 360, height: 780, mobile: true, userAgent: 'android' },
  { width: 393, height: 659, mobile: true, userAgent: 'iphone' },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];
export const DEFAULT_LANDSCAPE = { width: 844, height: 390, mobile: true, userAgent: 'iphone' };

export const DEFAULT_BUDGETS = {
  touchMin: null, // null: the pack's --ui-size-touch-min read from :root, else touchMinFallback
  touchMinFallback: 44,
  inlineLinkMin: 24,
  overflowPx: 1,
  overlapPx: 2,
  offerReachScreens: 1,
  phoneMaxWidth: 430,
  stickyMaxFraction: 0.15,
  cls: 0.1,
  longTaskMs: 50,
  longTaskWindowMs: 1000,
  cpuRate: 4,
  settleMs: 300,
  actionTimeoutMs: 15000,
  navTimeoutMs: 45000,
  sweepFrom: 320,
  sweepTo: 1440,
  sweepStep: 8,
};

export const CHECKS = {
  C1: { name: 'horizontal overflow', severity: 'fail' },
  C2: { name: 'element collision', severity: 'warn' },
  C3: { name: 'element protrusion / clipped text', severity: 'warn' },
  C4: { name: 'tap target size', severity: 'fail' },
  C5: { name: 'axe target-size', severity: 'fail' },
  C6: { name: 'sticky offer bar', severity: 'warn' },
  C7: { name: 'layout shift (CLS)', severity: 'fail' },
  C8: { name: 'long task after offer tap', severity: 'fail' },
  M1: { name: 'offer within reach of the result', severity: 'fail', money: true },
  M2: { name: 'price with every offer CTA', severity: 'fail', money: true },
  M3: { name: 'one consistent offer price', severity: 'fail', money: true },
  M4: { name: 'checkout heading above the payment form', severity: 'fail', money: true },
  M5: { name: 'payment frame fits', severity: 'fail', money: true },
  R1: { name: 'required data-ui-role present', severity: 'fail', money: true },
  E1: { name: 'step ran', severity: 'fail' },
};

const ACTIONS = ['goto', 'fill', 'click', 'press', 'waitFor', 'wait', 'scroll', 'mockRoute', 'cpu'];
const TARGET_KEYS = ['role', 'selector', 'text', 'label', 'placeholder', 'ariaRole'];
const STEP_ID = /^[a-z0-9][a-z0-9-]*$/;

// ------------------------------------------------------------------------------------------------ config
export class ConfigError extends Error {}

function lenPx(v, where) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(px|rem|em)?\s*$/.exec(String(v ?? ''));
  if (!m) throw new ConfigError(`${where}: not a length (px number or "Nrem"/"Npx"): ${JSON.stringify(v)}`);
  return Math.round(parseFloat(m[1]) * (m[2] === 'rem' || m[2] === 'em' ? 16 : 1));
}

export function normalizeViewport(v, where = 'viewport') {
  if (!v || typeof v !== 'object') throw new ConfigError(`${where}: must be an object`);
  const width = lenPx(v.width, `${where}.width`);
  const height = lenPx(v.height, `${where}.height`);
  const mobile = v.mobile === true || v.isMobile === true;
  const ua = v.userAgent === 'android' ? ANDROID_UA : v.userAgent === 'iphone' || (mobile && !v.userAgent) ? IPHONE_UA : v.userAgent;
  return {
    name: v.name ?? `${width}x${height}`,
    width,
    height,
    isMobile: mobile,
    hasTouch: v.hasTouch ?? mobile,
    deviceScaleFactor: v.deviceScaleFactor ?? (mobile ? 3 : 1),
    ...(ua ? { userAgent: ua } : {}),
    ...(v.kind ? { kind: v.kind } : {}),
    ...(v.checkoutOnly ? { checkoutOnly: true } : {}),
  };
}

function checkTarget(t, where) {
  if (!t || typeof t !== 'object') throw new ConfigError(`${where}: needs a target object`);
  if (!TARGET_KEYS.some((k) => typeof t[k] === 'string' && t[k])) throw new ConfigError(`${where}: target needs one of ${TARGET_KEYS.join(', ')}`);
  if (t.role && !ROLES.includes(t.role)) throw new ConfigError(`${where}: unknown data-ui-role "${t.role}" (known: ${ROLES.join(', ')})`);
}

export function normalizeAction(a, where) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new ConfigError(`${where}: an action is an object like {"click": {"role": "offer-cta"}}`);
  const keys = Object.keys(a).filter((k) => ACTIONS.includes(k));
  if (keys.length !== 1) throw new ConfigError(`${where}: exactly one action key of ${ACTIONS.join(', ')} (got ${Object.keys(a).join(', ') || 'none'})`);
  const type = keys[0];
  const arg = a[type];
  switch (type) {
    case 'goto':
      if (typeof arg !== 'string' || !arg) throw new ConfigError(`${where}: goto needs a path or URL string`);
      return { type, url: arg };
    case 'wait':
      if (typeof arg !== 'number' || arg < 0) throw new ConfigError(`${where}: wait needs milliseconds`);
      return { type, ms: arg };
    case 'cpu': {
      const rate = typeof arg === 'number' ? arg : arg?.rate;
      if (typeof rate !== 'number' || rate < 1) throw new ConfigError(`${where}: cpu needs {"rate": >= 1}`);
      return { type, rate };
    }
    case 'mockRoute':
      if (!arg || typeof arg.urlIncludes !== 'string' || !arg.urlIncludes) throw new ConfigError(`${where}: mockRoute needs urlIncludes`);
      if (arg.json === undefined && typeof arg.body !== 'string') throw new ConfigError(`${where}: mockRoute needs json (or body)`);
      return { type, urlIncludes: arg.urlIncludes, json: arg.json, body: arg.body, status: arg.status ?? 200 };
    case 'fill':
      checkTarget(arg, where);
      if (typeof arg.text !== 'string') throw new ConfigError(`${where}: fill needs text`);
      return { type, target: arg, text: arg.text };
    case 'press':
      checkTarget(arg, where);
      if (typeof arg.key !== 'string') throw new ConfigError(`${where}: press needs key`);
      return { type, target: arg, key: arg.key };
    case 'click':
      checkTarget(arg, where);
      return { type, target: arg, timing: arg.timing ?? arg.role === 'offer-cta' };
    case 'waitFor':
      checkTarget(arg, where);
      return { type, target: arg, timeout: arg.timeout, state: arg.state ?? 'visible' };
    case 'scroll':
      if (arg && (arg.to === 'top' || arg.to === 'bottom' || typeof arg.to === 'number')) return { type, to: arg.to };
      checkTarget(arg, where);
      return { type, target: arg };
    default:
      throw new ConfigError(`${where}: unknown action ${type}`);
  }
}

function normalizeMasks(list, where) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ConfigError(`${where}: masks must be an array`);
  return list.map((m, i) => {
    if (typeof m === 'string') return { selector: m };
    if (m && typeof m === 'object' && (typeof m.role === 'string' || typeof m.selector === 'string')) {
      if (m.role && !ROLES.includes(m.role)) throw new ConfigError(`${where}[${i}]: unknown data-ui-role "${m.role}"`);
      return m.role ? { role: m.role } : { selector: m.selector };
    }
    throw new ConfigError(`${where}[${i}]: a mask is a CSS selector string, {"role": ...} or {"selector": ...}`);
  });
}

export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('config: must be a JSON object');
  const warnings = [];
  const known = ['$schema', 'site', 'bases', 'viewports', 'breakpoints', 'breakpointHeight', 'landscape', 'masks', 'checkout', 'budgets', 'steps', 'notes'];
  for (const k of Object.keys(raw)) if (!known.includes(k)) warnings.push(`config: unknown key "${k}" ignored`);
  const bases = raw.bases ?? {};
  if (typeof bases !== 'object' || Array.isArray(bases)) throw new ConfigError('config.bases: must be {"live": url, "preview": url}');
  for (const [k, v] of Object.entries(bases)) {
    if (typeof v !== 'string' || !/^https?:\/\//.test(v)) throw new ConfigError(`config.bases.${k}: must be an http(s) URL`);
  }
  if (!Object.keys(bases).length) throw new ConfigError('config.bases: give at least one of live, preview');
  const budgets = { ...DEFAULT_BUDGETS };
  for (const [k, v] of Object.entries(raw.budgets ?? {})) {
    if (!(k in DEFAULT_BUDGETS)) { warnings.push(`config.budgets: unknown budget "${k}" ignored`); continue; }
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new ConfigError(`config.budgets.${k}: must be a number`);
    budgets[k] = v;
  }
  const viewports = raw.viewports === undefined || raw.viewports === null
    ? DEFAULT_VIEWPORTS.map((v) => normalizeViewport(v))
    : (() => {
      if (!Array.isArray(raw.viewports) || !raw.viewports.length) throw new ConfigError('config.viewports: a non-empty array (omit for the D6 default list)');
      return raw.viewports.map((v, i) => normalizeViewport(v, `config.viewports[${i}]`));
    })();
  if (raw.breakpoints !== undefined && !Array.isArray(raw.breakpoints)) throw new ConfigError('config.breakpoints: an array of widths ("48rem" or 768)');
  const breakpoints = (raw.breakpoints ?? []).map((b, i) => lenPx(b, `config.breakpoints[${i}]`));
  const breakpointHeight = raw.breakpointHeight === undefined ? 659 : lenPx(raw.breakpointHeight, 'config.breakpointHeight');
  const landscape = raw.landscape === false ? null : normalizeViewport({ ...DEFAULT_LANDSCAPE, ...(raw.landscape ?? {}) }, 'config.landscape');
  const masks = raw.masks === undefined ? [{ role: 'payment-frame' }] : normalizeMasks(raw.masks, 'config.masks');
  const co = raw.checkout ?? {};
  if (typeof co !== 'object' || Array.isArray(co)) throw new ConfigError('config.checkout: must be an object');
  const api = co.api === undefined ? ['/api/checkout'] : (Array.isArray(co.api) ? co.api : [co.api]);
  if (!api.every((x) => typeof x === 'string' && x)) throw new ConfigError('config.checkout.api: a path string or array of them');
  if (co.expireCommand !== undefined && (!Array.isArray(co.expireCommand) || !co.expireCommand.length || !co.expireCommand.every((x) => typeof x === 'string'))) {
    throw new ConfigError('config.checkout.expireCommand: an argv array, e.g. ["node", "scripts/expire-session.mjs", "{id}"]');
  }
  const checkout = { api, expireSessions: co.expireSessions === true, ...(co.expireCommand ? { expireCommand: co.expireCommand } : {}) };
  if (!Array.isArray(raw.steps) || !raw.steps.length) throw new ConfigError('config.steps: a non-empty ordered array of funnel steps');
  const seen = new Set();
  const steps = raw.steps.map((s, i) => {
    const where = `config.steps[${i}]`;
    if (!s || typeof s !== 'object') throw new ConfigError(`${where}: must be an object`);
    if (typeof s.id !== 'string' || !STEP_ID.test(s.id)) throw new ConfigError(`${where}.id: lowercase letters, digits, dashes`);
    if (seen.has(s.id)) throw new ConfigError(`${where}.id: duplicate "${s.id}"`);
    seen.add(s.id);
    if (s.url !== undefined && (typeof s.url !== 'string' || !s.url)) throw new ConfigError(`${where}.url: a path or URL`);
    if (s.actions !== undefined && !Array.isArray(s.actions)) throw new ConfigError(`${where}.actions: an array`);
    const actions = (s.actions ?? []).map((a, j) => normalizeAction(a, `${where}.actions[${j}]`));
    const requires = s.requires ?? [];
    if (!Array.isArray(requires)) throw new ConfigError(`${where}.requires: an array of data-ui-role names`);
    for (const r of requires) if (!ROLES.includes(r)) throw new ConfigError(`${where}.requires: unknown data-ui-role "${r}" (known: ${ROLES.join(', ')})`);
    if (s.ready !== undefined) checkTarget(s.ready, `${where}.ready`);
    return {
      id: s.id,
      name: typeof s.name === 'string' ? s.name : s.id,
      ...(s.url ? { url: s.url } : {}),
      actions,
      requires,
      ...(s.ready ? { ready: s.ready } : {}),
      checkout: s.checkout === true,
      sweep: s.sweep === true,
      masks: normalizeMasks(s.masks, `${where}.masks`),
    };
  });
  if (!steps[0].url && steps[0].actions[0]?.type !== 'goto') throw new ConfigError('config.steps[0]: the first step needs a url (or a goto action first)');
  return { site: typeof raw.site === 'string' ? raw.site : '', bases, viewports, breakpoints, breakpointHeight, landscape, masks, checkout, budgets, steps, warnings };
}

// Every viewport the run uses: configured list, then bp-1 and bp at the phone height per breakpoint, then the
// landscape phone (only when some step is a checkout step). Deduped by name, order kept.
export function expandViewports(cfg) {
  const out = [];
  const add = (v) => { if (!out.some((o) => o.name === v.name)) out.push(v); };
  for (const v of cfg.viewports) add(v);
  for (const bp of cfg.breakpoints) {
    for (const w of [bp - 1, bp]) {
      const mobile = w <= cfg.budgets.phoneMaxWidth;
      add(normalizeViewport({ width: w, height: cfg.breakpointHeight, mobile, kind: 'breakpoint' }));
    }
  }
  if (cfg.landscape && cfg.steps.some((s) => s.checkout)) add({ ...cfg.landscape, checkoutOnly: true });
  return out;
}

export const viewportAppliesTo = (vp, step) => !vp.checkoutOnly || step.checkout;

export function resolveBase(cfg, flag) {
  const pick = flag ?? (cfg.bases.preview ? 'preview' : 'live');
  if (/^https?:\/\//.test(pick)) return { kind: 'url', url: pick.replace(/\/+$/, '') };
  if (!cfg.bases[pick]) throw new ConfigError(`--base ${pick}: config.bases has no "${pick}" (have: ${Object.keys(cfg.bases).join(', ')})`);
  return { kind: pick, url: cfg.bases[pick].replace(/\/+$/, '') };
}

export const joinUrl = (base, u) => (/^https?:\/\//.test(u) ? u : `${base}${u.startsWith('/') ? '' : '/'}${u}`);

export function parseArgs(argv) {
  const a = { config: 'design/audit.json', sweep: false, strict: false, headed: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const val = () => { if (i + 1 >= argv.length) throw new ConfigError(`${k} needs a value`); return argv[++i]; };
    if (k === '--config') a.config = val();
    else if (k === '--base') a.base = val();
    else if (k === '--out') a.out = val();
    else if (k === '--from') a.from = val();
    else if (k === '--steps') a.steps = val().split(',').filter(Boolean);
    else if (k === '--viewports') a.viewports = val().split(',').filter(Boolean);
    else if (k === '--sweep') a.sweep = true;
    else if (k === '--strict') a.strict = true;
    else if (k === '--headed') a.headed = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else throw new ConfigError(`unknown argument ${k}`);
  }
  return a;
}

// ------------------------------------------------------------------------------------------------ prices
const AMOUNT_RE = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g;
export function extractAmounts(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(AMOUNT_RE)) {
    const whole = parseInt(m[1].replace(/,/g, ''), 10);
    const cents = m[2] ? parseInt(m[2].padEnd(2, '0'), 10) : 0;
    out.push(whole * 100 + cents);
  }
  return out;
}
export const firstAmount = (text) => extractAmounts(text)[0] ?? null;
export const hasAmount = (text) => extractAmounts(text).length > 0;
export const fmtCents = (c) => (c % 100 ? `$${(c / 100).toFixed(2)}` : `$${c / 100}`);

// ------------------------------------------------------------------------------------------------ CLS / long tasks
// Largest session window: shifts < 1 s apart, window <= 5 s; input-driven shifts are already dropped (web.dev CLS).
export function clsMax(entries) {
  const es = [...(entries ?? [])].filter((e) => !e.hadRecentInput).sort((a, b) => a.t - b.t);
  let best = 0; let cur = 0; let first = null; let last = null; let bestWin = [];
  let win = [];
  for (const e of es) {
    if (first !== null && e.t - last < 1000 && e.t - first < 5000) { cur += e.v; win.push(e); } else { cur = e.v; first = e.t; win = [e]; }
    last = e.t;
    if (cur > best) { best = cur; bestWin = [...win]; }
  }
  return { value: Math.round(best * 10000) / 10000, entries: bestWin };
}

// ------------------------------------------------------------------------------------------------ evaluators
// A snapshot is what collectInPage returns: viewport numbers plus element records with DOCUMENT coordinates.
const right = (e) => e.x + e.w;
const bottom = (e) => e.y + e.h;
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const elRef = (e) => ({ selector: e.sel, text: (e.text ?? '').slice(0, 80), rect: { x: r1(e.x), y: r1(e.y), w: r1(e.w), h: r1(e.h) }, fixed: !!e.fixed });
const byRole = (s, role) => s.els.filter((e) => e.role === role);
const shownRole = (s, role) => byRole(s, role).filter((e) => e.vis);

function mk(id, ok, extra = {}) {
  const c = CHECKS[id];
  const status = ok === null ? 'skip' : ok ? 'pass' : c.severity === 'warn' ? 'warn' : 'fail';
  return { id, name: c.name, status, severity: c.severity, measured: null, threshold: null, message: '', elements: [], ...extra };
}

function ancestorsOf(s, e) {
  const set = new Set();
  for (let p = e.parent; p !== undefined && p !== null && p >= 0; p = s.els[p]?.parent) { if (set.has(p)) break; set.add(p); }
  return set;
}

export function checkOverflow(s, b) {
  const doc = s.sw - s.cw;
  const off = (s.offenders ?? [])
    .filter((o) => !o.clipped && (o.x + o.w - s.cw > b.overflowPx || o.x < -b.overflowPx))
    .map((o) => ({ ...o, by: Math.max(o.x + o.w - s.cw, -o.x) }))
    .sort((a, c) => c.by - a.by);
  const ok = doc <= b.overflowPx && off.length === 0;
  return mk('C1', ok, {
    measured: { scrollWidth: s.sw, clientWidth: s.cw, offenders: off.length, worstPx: off.length ? r1(off[0].by) : 0 },
    threshold: `scrollWidth <= clientWidth + ${b.overflowPx}; no element past the viewport edge`,
    message: ok ? '' : `page ${doc > b.overflowPx ? `scrolls sideways by ${r1(doc)}px` : 'hides sideways overflow'}${off.length ? `; ${off[0].sel} ${r1(off[0].by)}px past the edge` : ''}`,
    elements: off.slice(0, 5).map(elRef),
  });
}

export function checkCollision(s, b) {
  const c = s.els.filter((e) => e.vis && (e.inter || e.txt) && !e.inline && !e.layered && e.w > 0 && e.h > 0).sort((x, y) => x.y - y.y);
  const anc = new Map();
  const A = (e) => { if (!anc.has(e.i)) anc.set(e.i, ancestorsOf(s, e)); return anc.get(e.i); };
  const pairs = [];
  for (let i = 0; i < c.length && pairs.length < 50; i++) {
    for (let j = i + 1; j < c.length; j++) {
      const p = c[i]; const q = c[j];
      if (q.y >= bottom(p)) break;
      const ix = Math.min(right(p), right(q)) - Math.max(p.x, q.x);
      const iy = Math.min(bottom(p), bottom(q)) - Math.max(p.y, q.y);
      if (ix <= b.overlapPx || iy <= b.overlapPx) continue;
      if (A(q).has(p.i) || A(p).has(q.i)) continue;
      pairs.push([p, q, r1(ix), r1(iy)]);
    }
  }
  return mk('C2', pairs.length === 0, {
    measured: { pairs: pairs.length },
    threshold: `no two non-nested text/interactive boxes overlap by more than ${b.overlapPx}px`,
    message: pairs.length ? `${pairs[0][0].sel} overlaps ${pairs[0][1].sel} (${pairs[0][2]}x${pairs[0][3]}px)` : '',
    elements: pairs.slice(0, 4).flatMap(([p, q]) => [elRef(p), elRef(q)]),
  });
}

export function checkProtrusion(s, b) {
  const hits = [];
  for (const e of s.els) {
    if (!e.vis || e.inline || !(e.inter || e.txt || e.role) || e.w <= 1 || e.h <= 1) continue;
    const k = e.clip;
    if (k && k.w > 2 && k.h > 2) {
      const hx = k.ox === 'hidden' || k.ox === 'clip';
      const hy = k.oy === 'hidden' || k.oy === 'clip';
      const over = Math.max(hx ? Math.max(k.x - e.x, right(e) - (k.x + k.w)) : 0, hy ? Math.max(k.y - e.y, bottom(e) - (k.y + k.h)) : 0);
      if (over > b.overlapPx) { hits.push({ e, over, why: `spills out of ${k.sel} by ${r1(over)}px` }); continue; }
    }
    if (e.txt && e.ovh && e.sw > e.cw + 1) hits.push({ e, over: e.sw - e.cw, why: `text clipped by ${e.sw - e.cw}px` });
  }
  hits.sort((x, y) => y.over - x.over);
  return mk('C3', hits.length === 0, {
    measured: { elements: hits.length },
    threshold: `no element outside its clipping container by more than ${b.overlapPx}px; no clipped text`,
    message: hits.length ? `${hits[0].e.sel} ${hits[0].why}` : '',
    elements: hits.slice(0, 5).map((h) => elRef(h.e)),
  });
}

export const effectiveTouchMin = (s, b) => b.touchMin ?? s.touchMin ?? b.touchMinFallback;

export function checkTap(s, b) {
  const min = effectiveTouchMin(s, b);
  const bad = [];
  let n = 0;
  for (const e of s.els) {
    if (!e.vis || !e.inter) continue;
    n++;
    const tw = e.tw ?? e.w; const th = e.th ?? e.h;
    const cta = e.role === 'offer-cta' || e.role === 'sticky-offer';
    const need = e.inlineLink && !cta ? b.inlineLinkMin : min;
    // an inline text link is measured by its line box (line-height), not the glyph box
    const got = Math.min(tw, e.inlineLink && !cta ? Math.max(th, e.lh ?? th) : th);
    if (got + 0.01 < need) bad.push({ e, got, need });
  }
  bad.sort((x, y) => (x.got - x.need) - (y.got - y.need));
  return mk('C4', bad.length === 0, {
    measured: { targets: n, tooSmall: bad.length, smallestPx: bad.length ? r1(bad[0].got) : null },
    threshold: `min(width, height) >= ${min}px (pack --ui-size-touch-min); inline text links >= ${b.inlineLinkMin}px; offer CTAs never count as inline links`,
    message: bad.length ? `${bad.length} target(s) too small; ${bad[0].e.sel}${bad[0].e.inlineLink ? ' (text link)' : ''} is ${r1(bad[0].got)}px < ${bad[0].need}px` : '',
    elements: bad.slice(0, 10).map((x) => elRef(x.e)),
  });
}

export function checkAxe(axe) {
  if (!axe) return null;
  if (axe.error) return mk('C5', null, { message: `axe-core did not run: ${axe.error}` });
  const nodes = axe.nodes ?? [];
  return mk('C5', nodes.length === 0, {
    measured: { violations: nodes.length },
    threshold: 'axe-core target-size (WCAG 2.2 SC 2.5.8, 24px or spacing)',
    message: nodes.length ? `${nodes.length} node(s) fail target-size, first ${nodes[0].sel}` : '',
    elements: nodes.slice(0, 10).map(elRef),
  });
}

export function checkOfferReach(s, b) {
  const offer = shownRole(s, 'offer')[0];
  const result = shownRole(s, 'result')[0];
  if (!offer || !result) return mk('M1', null, { message: 'offer and result not both shown on this step' });
  const phone = (s.vpw ?? s.vw) <= b.phoneMaxWidth; // device width: a zoomed-out mobile page reports a wider innerWidth
  if (phone) {
    const gap = offer.y - bottom(result);
    const screens = r2(gap / s.vh);
    const ok = gap <= b.offerReachScreens * s.vh;
    return mk('M1', ok, {
      measured: { screensBelowResult: screens, gapPx: r1(gap), visibleHeight: s.vh },
      threshold: `offer top <= result bottom + ${b.offerReachScreens} visible height (width <= ${b.phoneMaxWidth})`,
      message: ok ? '' : `offer ${screens} screens below the result`,
      elements: [elRef(offer), elRef(result)],
    });
  }
  const top = offer.y - s.sy;
  const ok = top < s.vh;
  return mk('M1', ok, {
    measured: { offerTopInViewportPx: r1(top), visibleHeight: s.vh },
    threshold: `offer starts inside the first viewport (width > ${b.phoneMaxWidth})`,
    message: ok ? '' : `offer starts ${r1(top - s.vh)}px below the first screen`,
    elements: [elRef(offer)],
  });
}

function gapPx(a, c) {
  const dx = Math.max(0, a.x - right(c), c.x - right(a));
  const dy = Math.max(0, a.y - bottom(c), c.y - bottom(a));
  return Math.max(dx, dy);
}

export function checkPriceWithCta(s) {
  const ctas = s.els.filter((e) => e.vis && e.hit !== false && (e.role === 'offer-cta' || e.role === 'sticky-offer')); // hit false: covered (e.g. by the open panel)
  if (!ctas.length) return mk('M2', null, { message: 'no offer-cta or sticky-offer shown' });
  const prices = s.els.filter((e) => e.vis && (e.role === 'price' || e.money));
  const bad = [];
  for (const c of ctas) {
    if (hasAmount(c.text)) continue;
    if (prices.some((p) => p.role === 'price' && hasAmount(p.text) && ancestorsOf(s, p).has(c.i))) continue;
    const line = Math.max(16, c.lh ?? 24);
    if (prices.some((p) => p.i !== c.i && gapPx(c, p) <= line && hasAmount(p.text))) continue;
    bad.push(c);
  }
  return mk('M2', bad.length === 0, {
    measured: { ctas: ctas.length, withoutPrice: bad.length },
    threshold: 'a $ amount inside each offer-cta / sticky-offer, or a price within one line of it',
    message: bad.length ? `${bad[0].sel} "${(bad[0].text ?? '').slice(0, 40)}" shows no price` : '',
    elements: bad.map(elRef),
  });
}

export function offerAmounts(s) {
  const out = [];
  for (const role of ['offer-cta', 'sticky-offer', 'checkout-heading', 'checkout-total']) {
    for (const e of byRole(s, role)) {
      if (!e.vis) continue;
      const inner = s.els.find((p) => p.role === 'price' && p.vis && ancestorsOf(s, p).has(e.i) && hasAmount(p.text));
      const amount = firstAmount(inner ? inner.text : e.text);
      if (amount !== null) out.push({ role, e, amount });
    }
  }
  return out;
}

export function checkConsistentOffer(s) {
  // A page may sell more than one product (a single report and a multi-address pack), so prices are compared per
  // offer, not page-wide: (1) all priced CTAs inside one `offer` block agree; (2) a sticky-offer repeats the price of
  // an inline offer CTA; (3) an open checkout's heading/total repeat the price of an inline offer CTA and each other.
  const src = offerAmounts(s);
  if (src.length < 2) return mk('M3', null, { message: 'fewer than two priced offer parts shown', measured: { amounts: src.map((x) => ({ role: x.role, amount: fmtCents(x.amount) })) } });
  const offers = byRole(s, 'offer').filter((o) => o.vis);
  const inline = src.filter((x) => x.role === 'offer-cta' && !byRole(s, 'sticky-offer').some((st) => ancestorsOf(s, x.e).has(st.i)));
  const inlineAmounts = new Set(inline.map((x) => x.amount));
  const problems = [];
  for (const o of offers) {
    const mine = inline.filter((x) => ancestorsOf(s, x.e).has(o.i));
    const d = [...new Set(mine.map((x) => x.amount))];
    if (d.length > 1) problems.push({ why: `one offer shows ${d.map(fmtCents).join(' and ')}`, parts: mine });
  }
  const sticky = src.filter((x) => x.role === 'sticky-offer' || (x.role === 'offer-cta' && byRole(s, 'sticky-offer').some((st) => ancestorsOf(s, x.e).has(st.i))));
  for (const x of sticky) if (inlineAmounts.size && !inlineAmounts.has(x.amount)) problems.push({ why: `sticky bar ${fmtCents(x.amount)} matches no inline offer`, parts: [x] });
  const panel = src.filter((x) => x.role === 'checkout-heading' || x.role === 'checkout-total');
  const pd = [...new Set(panel.map((x) => x.amount))];
  if (pd.length > 1) problems.push({ why: `checkout heading/total disagree: ${pd.map(fmtCents).join(' vs ')}`, parts: panel });
  for (const x of panel) if (inlineAmounts.size && !inlineAmounts.has(x.amount)) problems.push({ why: `checkout ${fmtCents(x.amount)} matches no inline offer`, parts: [x] });
  const ok = problems.length === 0;
  return mk('M3', ok, {
    measured: { amounts: src.map((x) => ({ role: x.role, selector: x.e.sel, amount: fmtCents(x.amount) })) },
    threshold: 'per offer: its CTAs agree; sticky bar and open checkout repeat an inline offer price',
    message: ok ? '' : problems.map((p) => p.why).join('; '),
    elements: ok ? [] : problems.flatMap((p) => p.parts.map((x) => elRef(x.e))),
  });
}

export function checkHeadingAboveFrame(s) {
  const panel = shownRole(s, 'checkout-panel')[0];
  if (!panel) return mk('M4', null, { message: 'checkout panel not open' });
  const heading = shownRole(s, 'checkout-heading')[0];
  const total = shownRole(s, 'checkout-total')[0];
  const frame = shownRole(s, 'payment-frame')[0];
  if (!heading || !frame) {
    return mk('M4', false, { message: `checkout panel open but no ${!heading ? 'checkout-heading' : 'payment-frame'} shown`, threshold: 'heading and payment-frame shown when the panel is open', elements: [elRef(panel)] });
  }
  const hy = heading.y - s.sy;
  const above = heading.y < frame.y && (!total || total.y < frame.y);
  const inView = hy >= 0 && hy + heading.h <= s.vh;
  const ok = above && inView;
  return mk('M4', ok, {
    measured: { headingTop: r1(heading.y), totalTop: total ? r1(total.y) : null, frameTop: r1(frame.y), headingTopInViewport: r1(hy), visibleHeight: s.vh },
    threshold: 'checkout-heading (and checkout-total) top < payment-frame top; heading inside the viewport',
    message: ok ? '' : !above ? 'checkout heading/total is not above the payment form' : `checkout heading is outside the viewport (top ${r1(hy)}px)`,
    elements: ok ? [] : [elRef(heading), elRef(frame), ...(total ? [elRef(total)] : [])],
  });
}

export function checkFrameFits(s, b) {
  const panel = shownRole(s, 'checkout-panel')[0];
  const frame = shownRole(s, 'payment-frame')[0];
  if (!panel || !frame) return mk('M5', null, { message: 'checkout panel or payment frame not shown' });
  const issues = [];
  if (frame.pw !== undefined && frame.pw !== null && frame.w > frame.pw + b.overflowPx) issues.push(`frame ${r1(frame.w)}px wider than its container ${r1(frame.pw)}px`);
  if (right(frame) > s.cw + b.overflowPx || frame.x < -b.overflowPx) issues.push('frame crosses the viewport edge');
  if (panel.sw > panel.cw + b.overflowPx) issues.push(`panel scrolls sideways (${panel.sw} > ${panel.cw})`);
  return mk('M5', issues.length === 0, {
    measured: { frameWidth: r1(frame.w), containerWidth: frame.pw ?? null, panelScrollWidth: panel.sw, panelClientWidth: panel.cw },
    threshold: 'payment-frame width <= its container; inside the viewport; no horizontal scroll in checkout-panel',
    message: issues.join('; '),
    elements: issues.length ? [elRef(frame), elRef(panel)] : [],
  });
}

export function checkSticky(s, b) {
  const inView = (e) => e.vis && e.y - s.sy < s.vh && bottom(e) - s.sy > 0;
  const sticky = byRole(s, 'sticky-offer').filter((e) => inView(e) && e.hit !== false);
  if (!sticky.length) return mk('C6', null, { message: 'no sticky offer bar on screen' });
  const panelOpen = shownRole(s, 'checkout-panel').length > 0;
  const max = b.stickyMaxFraction * s.vh;
  const tall = sticky.filter((e) => e.h > max + 0.5);
  const issues = [];
  if (tall.length) issues.push(`sticky bar ${r1(tall[0].h)}px > ${r1(max)}px (${Math.round(b.stickyMaxFraction * 100)}% of ${s.vh})`);
  if (panelOpen) issues.push('sticky bar shown while the checkout panel is open');
  return mk('C6', issues.length === 0, {
    measured: { heightPx: r1(sticky[0].h), fraction: r2(sticky[0].h / s.vh), panelOpen },
    threshold: `height <= ${Math.round(b.stickyMaxFraction * 100)}% of the visible height; hidden while checkout-panel is open`,
    message: issues.join('; '),
    elements: issues.length ? sticky.map(elRef) : [],
  });
}

export function checkRequires(s, requires) {
  if (!requires?.length) return null;
  const missing = [];
  for (const r of requires) {
    const all = byRole(s, r);
    if (!all.length) missing.push({ role: r, why: 'missing' });
    else if (!all.some((e) => e.vis)) missing.push({ role: r, why: 'present but hidden' });
  }
  return mk('R1', missing.length === 0, {
    measured: { required: requires, missing: missing.map((m) => `${m.role} (${m.why})`) },
    threshold: 'every role in the step\'s "requires" is rendered (data-ui-role, never guessed)',
    message: missing.length ? `missing data-ui-role: ${missing.map((m) => `${m.role}${m.why === 'missing' ? '' : ' (hidden)'}`).join(', ')}` : '',
  });
}

export function checkCls(cls, b, visibility) {
  if (!cls) return null;
  if (visibility && visibility !== 'visible') {
    return mk('C7', false, { measured: { visibility }, threshold: 'page visible during timing checks', message: `page reported visibilityState=${visibility}; timing invalid` });
  }
  const m = clsMax(cls);
  const ok = m.value <= b.cls;
  const srcs = m.entries.flatMap((e) => e.src ?? []).filter(Boolean);
  return mk('C7', ok, {
    measured: { cls: m.value, shifts: (cls ?? []).length },
    threshold: `CLS <= ${b.cls} (largest session window across the step)`,
    message: ok ? '' : `CLS ${m.value} > ${b.cls}${srcs[0] ? `; shifted ${srcs[0].sel}` : ''}`,
    elements: ok ? [] : srcs.slice(0, 5).map((x) => elRef({ ...x, text: '' })),
  });
}

export function checkLongTask(t, b) {
  if (!t) return null;
  const hidden = t.visibility.find((v) => v !== 'visible');
  if (hidden) return mk('C8', false, { measured: { visibility: t.visibility }, threshold: 'page visible during timing checks', message: `page reported visibilityState=${hidden} during the offer tap; timing invalid` });
  const ok = t.maxMs <= b.longTaskMs;
  return mk('C8', ok, {
    measured: { maxLongTaskMs: Math.round(t.maxMs), longTasks: t.count, cpuRate: t.cpuRate, target: t.target },
    threshold: `no long task > ${b.longTaskMs}ms within ${b.longTaskWindowMs}ms after the offer-cta tap (CPU ${b.cpuRate}x)`,
    message: ok ? '' : `long task ${Math.round(t.maxMs)}ms after tapping ${t.target}`,
  });
}

// All checks for one step x viewport. ctx: { step, budgets, cls, clsVisibility, timing, axe, error }.
export function evaluateSnapshot(s, ctx) {
  const b = ctx.budgets;
  const out = [];
  if (ctx.error) out.push(mk('E1', false, { message: ctx.error.slice(0, 300) }));
  if (s) {
    out.push(checkOverflow(s, b), checkCollision(s, b), checkProtrusion(s, b), checkTap(s, b));
    const ax = checkAxe(ctx.axe); if (ax) out.push(ax);
    out.push(checkSticky(s, b));
    const req = checkRequires(s, ctx.step?.requires); if (req) out.push(req);
    out.push(checkOfferReach(s, b), checkPriceWithCta(s), checkConsistentOffer(s), checkHeadingAboveFrame(s), checkFrameFits(s, b));
  }
  const c = checkCls(ctx.cls, b, ctx.clsVisibility); if (c) out.push(c);
  for (const t of ctx.timing ?? []) { const l = checkLongTask(t, b); if (l) out.push(l); }
  return out;
}

// ------------------------------------------------------------------------------------------------ report
export function tally(runs) {
  const t = { pass: 0, fail: 0, warn: 0, skip: 0 };
  for (const r of runs) for (const c of r.checks) t[c.status]++;
  return t;
}
export const moneyFailures = (runs) => runs.flatMap((r) => r.checks.filter((c) => c.status === 'fail' && CHECKS[c.id]?.money).map((c) => ({ run: r, check: c })));

export function exitCode(results, strict) {
  if (results.hidden_during_timing || results.fatal) return 2;
  if (strict && moneyFailures(results.runs).length) return 1;
  return 0;
}

export function compressWidths(ws) {
  const s = [...new Set(ws)].sort((a, c) => a - c);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] - s[j] <= 8) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}-${s[j]}`);
    i = j;
  }
  return out.join(', ');
}

// Slack-sized text: at most maxLines lines.
export function summarize(results, maxLines = 15) {
  const lines = [];
  const runs = results.runs ?? [];
  const t = tally(runs);
  const steps = new Set(runs.map((r) => r.step)).size;
  const sizes = new Set(runs.map((r) => r.viewport)).size;
  const head = results.mode === 'sweep'
    ? `ui-audit ${results.site || ''} @ ${results.base?.kind} (${results.base?.url}): sweep ${results.sweep?.length ?? 0} widths, ${(results.sweep ?? []).filter((x) => x.checks.some((c) => c.status !== 'pass')).length} with findings`
    : `ui-audit ${results.site || ''} @ ${results.base?.kind} (${results.base?.url}): ${steps} steps x ${sizes} sizes, ${t.fail} fail, ${t.warn} warn${results.strict ? ' [strict]' : ''}`;
  lines.push(head.replace(/\s+/g, ' '));
  if (results.hidden_during_timing) lines.push('RUN INVALID: the page reported itself hidden during a timing check (keep the tab visible)');
  const tail = [];
  const sess = results.sessions_to_expire ?? [];
  const expired = (results.sessions_expired ?? []).filter((x) => x.expired);
  if (expired.length) tail.push(`Stripe sessions expired: ${expired.length}`);
  if (sess.length) tail.push(`Stripe sessions to expire NOW: ${sess.length} (ids in results.json sessions_to_expire)`);
  if (results.contact_sheet) tail.push(`contact sheet: ${results.contact_sheet}`);
  const items = [];
  if (results.mode === 'sweep') {
    const by = new Map();
    for (const x of results.sweep ?? []) for (const c of x.checks) if (c.status !== 'pass' && c.status !== 'skip') {
      const k = `${x.step} ${c.id} ${c.name}`; if (!by.has(k)) by.set(k, []); by.get(k).push(x.width);
    }
    for (const [k, ws] of by) items.push(`${k}: widths ${compressWidths(ws)}`);
  } else {
    const order = { fail: 0, warn: 1 };
    const found = runs.flatMap((r) => r.checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => ({ r, c })));
    found.sort((a, c) => order[a.c.status] - order[c.c.status] || (CHECKS[c.c.id]?.money ? 1 : 0) - (CHECKS[a.c.id]?.money ? 1 : 0));
    for (const { r, c } of found) items.push(`${c.status === 'fail' ? 'FAIL' : 'warn'} ${r.viewport} ${r.step} ${c.id}: ${c.message || c.name}`);
  }
  const room = Math.max(0, maxLines - lines.length - tail.length);
  if (items.length <= room) lines.push(...items);
  else { lines.push(...items.slice(0, Math.max(0, room - 1))); lines.push(`... +${items.length - Math.max(0, room - 1)} more in results.json`); }
  lines.push(...tail);
  return lines.slice(0, maxLines).map((l) => (l.length > 200 ? `${l.slice(0, 197)}...` : l)).join('\n');
}

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function contactSheetHtml(results) {
  const runs = results.runs ?? [];
  const steps = results.steps ?? [...new Set(runs.map((r) => r.step))].map((id) => ({ id, name: id }));
  const vps = results.viewports ?? [...new Set(runs.map((r) => r.viewport))].map((name) => ({ name }));
  const cell = (st, vp) => {
    const r = runs.find((x) => x.step === st.id && x.viewport === vp.name);
    if (!r) return '<td class="na">-</td>';
    const f = r.checks.filter((c) => c.status === 'fail');
    const w = r.checks.filter((c) => c.status === 'warn');
    const badges = `${f.length ? `<span class="b f">${f.length}</span>` : ''}${w.length ? `<span class="b w">${w.length}</span>` : ''}${!f.length && !w.length ? '<span class="b ok">ok</span>' : ''}`;
    const ids = [...f, ...w].map((c) => `<span class="${c.status}">${esc(c.id)}</span>`).join(' ');
    const img = r.screenshots?.first ? `<a href="${esc(r.screenshots.full ?? r.screenshots.first)}"><img src="${esc(r.screenshots.first)}" alt="${esc(st.id)} ${esc(vp.name)}"></a>` : '<div class="noimg">no screenshot</div>';
    return `<td>${img}<div class="meta">${badges} ${ids}</div></td>`;
  };
  const fails = runs.flatMap((r) => r.checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => ({ r, c })));
  const detail = fails.map(({ r, c }) => `<tr class="${c.status}"><td>${esc(r.step)}</td><td>${esc(r.viewport)}</td><td>${esc(c.id)}</td><td>${esc(c.status)}</td><td>${esc(c.message || c.name)}</td><td>${esc(JSON.stringify(c.measured))}</td><td>${esc(c.threshold)}</td><td>${esc(c.elements.map((e) => e.selector).slice(0, 3).join(' | '))}</td></tr>`).join('\n');
  const t = tally(runs);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>ui-audit ${esc(results.site)}</title>
<style>
@page { size: A3 landscape; margin: 8mm; }
body { font: 11px/1.35 system-ui, sans-serif; margin: 12px; color: #111; }
h1 { font-size: 16px; margin: 0 0 4px; } p.sub { margin: 0 0 10px; color: #444; }
table.sheet { border-collapse: collapse; table-layout: fixed; width: 100%; }
table.sheet th, table.sheet td { border: 1px solid #ccc; padding: 4px; vertical-align: top; }
table.sheet th.step { width: 90px; text-align: left; }
table.sheet img { width: 100%; height: auto; max-height: 260px; object-fit: contain; object-position: top; display: block; background: #f4f4f4; }
td.na { color: #999; text-align: center; vertical-align: middle; }
.meta { margin-top: 3px; } .b { display: inline-block; min-width: 16px; padding: 0 4px; border-radius: 8px; color: #fff; font-weight: 700; text-align: center; margin-right: 2px; }
.b.f { background: #d00000; } .b.w { background: #c77700; } .b.ok { background: #2a7a2a; }
span.fail { color: #d00000; font-weight: 700; } span.warn { color: #a06000; }
table.detail { border-collapse: collapse; table-layout: fixed; margin-top: 14px; width: 100%; page-break-before: always; }
table.detail td, table.detail th { border: 1px solid #ddd; padding: 2px 4px; text-align: left; vertical-align: top; word-break: break-word; }
tr.fail td:nth-child(4) { color: #d00000; font-weight: 700; }
</style></head><body>
<h1>ui-audit ${esc(results.site)} - ${esc(results.base?.kind)} ${esc(results.base?.url)}</h1>
<p class="sub">${esc(results.started)} | ui-audit ${esc(results.tool_version)} | ${t.fail} fail, ${t.warn} warn, ${t.pass} pass | red = fail, amber = warn; failing elements are outlined red in each screenshot${(results.sessions_to_expire ?? []).length ? ` | <b>${results.sessions_to_expire.length} Stripe session(s) to expire</b>` : ''}</p>
<table class="sheet"><thead><tr><th class="step">step</th>${vps.map((v) => `<th>${esc(v.name)}</th>`).join('')}</tr></thead>
<tbody>
${steps.map((st) => `<tr><th class="step">${esc(st.name ?? st.id)}<br><small>${esc(st.id)}</small></th>${vps.map((v) => cell(st, v)).join('')}</tr>`).join('\n')}
</tbody></table>
<table class="detail"><colgroup><col style="width:90px"><col style="width:70px"><col style="width:44px"><col style="width:44px"><col><col><col><col></colgroup><thead><tr><th>step</th><th>size</th><th>check</th><th>status</th><th>finding</th><th>measured</th><th>threshold</th><th>element</th></tr></thead>
<tbody>
${detail || '<tr><td colspan="8">no failures</td></tr>'}
</tbody></table>
</body></html>
`;
}

// ------------------------------------------------------------------------------------------------ in-page code
// Runs in the page (serialized by Playwright): must stay self-contained.
export function initInPage() {
  if (window.__uiAudit) return;
  const A = { doc: Math.random().toString(36).slice(2), cls: [], lt: [] };
  window.__uiAudit = A;
  const sel = (n) => {
    if (!n || n.nodeType !== 1) return null;
    const r = n.getAttribute('data-ui-role');
    if (r) return `[data-ui-role="${r}"]`;
    if (n.id) return `#${n.id}`;
    return n.tagName.toLowerCase() + (n.classList && n.classList[0] ? `.${n.classList[0]}` : '');
  };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.hadRecentInput) continue;
        A.cls.push({ v: e.value, t: e.startTime, src: (e.sources || []).slice(0, 3).map((s) => {
          const n = s.node; if (!n || n.nodeType !== 1) return null;
          const r = n.getBoundingClientRect();
          return { sel: sel(n), x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
        }).filter(Boolean) });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch { /* not Chromium */ }
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) A.lt.push({ t: e.startTime, d: e.duration }); }).observe({ type: 'longtask', buffered: true });
  } catch { /* not Chromium */ }
  const css = '*,*::before,*::after{animation-duration:0s !important;animation-delay:0s !important;transition-duration:0s !important;transition-delay:0s !important;scroll-behavior:auto !important;caret-color:transparent !important}';
  const add = () => {
    const st = document.createElement('style');
    st.setAttribute('data-ui-audit-overlay', 'freeze');
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add, { once: true }); else add();
}

export function collectInPage(opt) {
  const de = document.documentElement;
  const body = document.body || de;
  const sx = window.scrollX; const sy = window.scrollY;
  const cs = (e) => getComputedStyle(e);
  const rootFs = parseFloat(cs(de).fontSize) || 16;
  const len = (v) => {
    const m = /^\s*(-?[\d.]+)\s*(px|rem|em)?\s*$/.exec(v || '');
    if (!m) return null;
    const n = parseFloat(m[1]);
    return m[2] === 'rem' || m[2] === 'em' ? n * rootFs : n;
  };
  const ROLE = 'data-ui-role';
  const IGN = '[data-ui-audit-ignore],[data-audit-ignore],[data-ui-audit-overlay]';
  const INTER = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch]';
  const TEXT = 'h1,h2,h3,h4,h5,h6,p,li,label,dt,dd,td,th,figcaption,blockquote';
  const MONEY = /\$\s?\d/;
  const okId = (id) => /^[A-Za-z][\w-]*$/.test(id);
  const selOf = (el) => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e !== de && parts.length < 5; e = e.parentElement) {
      const ro = e.getAttribute(ROLE);
      if (ro) { parts.unshift(`${e.tagName.toLowerCase()}[${ROLE}="${ro}"]`); break; }
      if (e.id && okId(e.id)) { parts.unshift(`#${e.id}`); break; }
      let s = e.tagName.toLowerCase();
      const p = e.parentElement;
      if (p) {
        const same = Array.from(p.children).filter((c) => c.tagName === e.tagName);
        if (same.length > 1) s += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(s);
    }
    return parts.join(' > ');
  };
  const shown = (el, r) => {
    if (r.width <= 0 || r.height <= 0) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const s = cs(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0;
  };
  const ownText = (el) => { let t = ''; for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue; return t; };
  const textOf = (el) => {
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return el.getAttribute('aria-label') || el.value || el.placeholder || '';
    return (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  };
  const els = []; const idx = new Map(); const offenders = [];
  const max = (opt && opt.maxEls) || 2500;
  for (const el of body.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') continue;
    if (el.closest(IGN)) continue;
    const r = el.getBoundingClientRect();
    const s = cs(el);
    const vis = shown(el, r);
    const role = el.getAttribute(ROLE);
    if (vis && s.position !== 'fixed' && (r.right > de.clientWidth + 0.5 || r.left < -0.5) && offenders.length < 400) {
      let clipped = false;
      for (let p = el.parentElement; p && p !== body && p !== de; p = p.parentElement) {
        const ps = cs(p);
        if (ps.overflowX !== 'visible' || ps.position === 'fixed') { clipped = true; break; }
      }
      offenders.push({ sel: selOf(el), tag, text: textOf(el).slice(0, 60), x: r.left + sx, y: r.top + sy, w: r.width, h: r.height, clipped });
    }
    const inter = el.matches(INTER);
    const txt = el.matches(TEXT);
    const money = MONEY.test(ownText(el));
    if (!inter && !txt && !role && !money) continue;
    if (!vis && !role) continue;
    if (els.length >= max) continue;
    let parent = -1;
    for (let p = el.parentElement; p; p = p.parentElement) if (idx.has(p)) { parent = idx.get(p); break; }
    let layered = false; let fixed = false;
    for (let p = el; p && p !== de; p = p.parentElement) {
      const pos = (p === el ? s : cs(p)).position;
      if (pos === 'fixed') { fixed = true; layered = true; break; }
      if (pos === 'absolute' || pos === 'sticky') layered = true;
    }
    let clip = null;
    for (let p = el.parentElement; p && p !== body && p !== de; p = p.parentElement) {
      const ps = cs(p);
      if (ps.overflowX !== 'visible' || ps.overflowY !== 'visible') {
        const pr = p.getBoundingClientRect();
        clip = { x: pr.left + sx, y: pr.top + sy, w: pr.width, h: pr.height, ox: ps.overflowX, oy: ps.overflowY, sel: selOf(p) };
        break;
      }
    }
    const inline = s.display === 'inline';
    let inlineLink = false;
    if (tag === 'a' && inline) {
      const blk = el.parentElement && el.parentElement.closest('p,li,dd,td,th,blockquote,figcaption');
      if (blk) inlineLink = (blk.textContent || '').trim().length > (el.textContent || '').trim().length + 1;
    }
    let tw = r.width; let th = r.height;
    if (inline && inter) { // a wrapped inline target: its largest line fragment is what a finger can hit
      let best = null;
      for (const f of el.getClientRects()) if (!best || f.width * f.height > best.width * best.height) best = f;
      if (best) { tw = best.width; th = best.height; }
    }
    if (tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) {
      const lab = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
      if (lab) { const lr = lab.getBoundingClientRect(); tw = Math.max(tw, lr.width); th = Math.max(th, lr.height); }
    }
    const fs = parseFloat(s.fontSize) || 16;
    const lh = s.lineHeight === 'normal' ? fs * 1.2 : (parseFloat(s.lineHeight) || fs * 1.2);
    const rec = {
      i: els.length, sel: selOf(el), tag, role, text: textOf(el), x: r.left + sx, y: r.top + sy, w: r.width, h: r.height,
      vis, inter, txt, money, inline, inlineLink, layered, fixed, parent, clip, tw, th, lh, fs,
      ovh: s.overflowX === 'hidden' || s.overflowX === 'clip', sw: el.scrollWidth, cw: el.clientWidth,
    };
    if (role && vis) {
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      if (cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight) {
        const h = document.elementFromPoint(cx, cy);
        rec.hit = !!h && (h === el || el.contains(h));
      } else rec.hit = null;
      if (el.parentElement) rec.pw = el.parentElement.clientWidth || el.parentElement.getBoundingClientRect().width;
    }
    idx.set(el, rec.i);
    els.push(rec);
  }
  return {
    url: location.href, title: document.title, vw: window.innerWidth, vh: window.innerHeight, cw: de.clientWidth, sw: de.scrollWidth,
    sx, sy, docH: de.scrollHeight, visibility: document.visibilityState, touchMin: len(cs(de).getPropertyValue('--ui-size-touch-min')),
    els, offenders,
  };
}

function drawOverlays(boxes) {
  for (const b of boxes) {
    const d = document.createElement('div');
    d.setAttribute('data-ui-audit-overlay', 'box');
    d.style.cssText = `position:${b.fixed ? 'fixed' : 'absolute'};left:${b.x}px;top:${b.y}px;width:${Math.max(b.w, 4)}px;height:${Math.max(b.h, 4)}px;outline:3px solid ${b.color};outline-offset:1px;background:${b.color}1f;pointer-events:none;z-index:2147483647;box-sizing:border-box;margin:0;padding:0`;
    const t = document.createElement('span');
    t.textContent = b.label;
    t.style.cssText = `position:absolute;left:0;top:-14px;font:bold 11px/14px sans-serif;color:#fff;background:${b.color};padding:0 3px;white-space:nowrap`;
    d.appendChild(t);
    document.documentElement.appendChild(d);
  }
}
function clearOverlays() { for (const n of document.querySelectorAll('[data-ui-audit-overlay="box"]')) n.remove(); }

// ------------------------------------------------------------------------------------------------ runner
export function resolveFrom(dir, name) {
  try { return createRequire(path.join(path.resolve(dir), 'package.json')).resolve(name); } catch { return null; }
}

export async function loadPlaywright(from) {
  for (const name of ['playwright', '@playwright/test']) {
    const p = resolveFrom(from, name);
    if (!p) continue;
    const mod = await import(pathToFileURL(p).href);
    const chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) return { chromium, name, path: p };
  }
  return null;
}

function loadAxe(from) {
  const p = resolveFrom(from, 'axe-core');
  if (!p) return null;
  const min = path.join(path.dirname(p), 'axe.min.js');
  try { return fs.readFileSync(fs.existsSync(min) ? min : p, 'utf8'); } catch { return null; }
}

function locate(page, t) {
  let loc;
  if (t.role) loc = page.locator(`[data-ui-role="${t.role}"] >> visible=true`);
  else if (t.selector) loc = page.locator(`${t.selector} >> visible=true`);
  else if (t.label) loc = page.getByLabel(t.label, { exact: t.exact ?? false });
  else if (t.placeholder) loc = page.getByPlaceholder(t.placeholder, { exact: t.exact ?? false });
  else if (t.ariaRole) loc = page.getByRole(t.ariaRole, t.name ? { name: t.name, exact: t.exact ?? false } : {});
  else loc = page.getByText(t.text, { exact: t.exact ?? false });
  return typeof t.nth === 'number' ? loc.nth(t.nth) : loc.first();
}
const targetLabel = (t) => (t.role ? `[data-ui-role=${t.role}]` : t.selector ?? t.label ?? t.placeholder ?? (t.ariaRole ? `${t.ariaRole} "${t.name ?? ''}"` : `text "${t.text}"`));

async function settle(page, b, ready) {
  await page.waitForLoadState('load', { timeout: b.navTimeoutMs }).catch(() => {});
  if (ready) await locate(page, ready).waitFor({ state: 'visible', timeout: ready.timeout ?? b.actionTimeoutMs });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  if (b.settleMs) await page.waitForTimeout(b.settleMs);
}

async function timedClick(page, st, loc, t, b) {
  const vis0 = await page.evaluate(() => document.visibilityState);
  if (st.vp.isMobile) await st.cdp.send('Emulation.setCPUThrottlingRate', { rate: b.cpuRate });
  const before = await page.evaluate(() => ({ t0: performance.now(), doc: window.__uiAudit && window.__uiAudit.doc }));
  try {
    await loc.click({ timeout: b.actionTimeoutMs });
    await page.waitForTimeout(b.longTaskWindowMs);
  } finally {
    if (st.vp.isMobile) await st.cdp.send('Emulation.setCPUThrottlingRate', { rate: st.cpuBase }).catch(() => {});
  }
  const after = await page.evaluate((t0) => {
    const A = window.__uiAudit || { lt: [] };
    return { vis: document.visibilityState, doc: A.doc, lt: A.lt.map((e) => ({ t: e.t, d: e.d })), t0 };
  }, before.t0);
  const same = after.doc === before.doc;
  const win = after.lt.filter((e) => (same ? e.t >= before.t0 - 1 && e.t <= before.t0 + b.longTaskWindowMs : e.t <= b.longTaskWindowMs));
  return {
    target: targetLabel(t), cpuRate: st.vp.isMobile ? b.cpuRate : st.cpuBase, visibility: [vis0, after.vis], navigated: !same,
    count: win.length, maxMs: win.reduce((m, e) => Math.max(m, e.d), 0),
  };
}

async function doAction(page, a, st, b) {
  const to = { timeout: b.actionTimeoutMs };
  switch (a.type) {
    case 'goto': await page.goto(joinUrl(st.baseUrl, a.url), { waitUntil: 'load', timeout: b.navTimeoutMs }); return;
    case 'wait': await page.waitForTimeout(a.ms); return;
    case 'cpu': st.cpuBase = a.rate; await st.cdp.send('Emulation.setCPUThrottlingRate', { rate: a.rate }); return;
    case 'mockRoute':
      await page.route((u) => u.href.includes(a.urlIncludes), (route) => route.fulfill(a.json !== undefined
        ? { status: a.status, contentType: 'application/json', body: JSON.stringify(a.json) }
        : { status: a.status, body: a.body }));
      return;
    case 'fill': await locate(page, a.target).fill(a.text, to); return;
    case 'press': await locate(page, a.target).press(a.key, to); return;
    case 'waitFor': await locate(page, a.target).waitFor({ state: a.state, timeout: a.timeout ?? b.actionTimeoutMs }); return;
    case 'scroll':
      if (a.target) await locate(page, a.target).scrollIntoViewIfNeeded(to);
      else await page.evaluate((y) => window.scrollTo(0, y === 'bottom' ? document.documentElement.scrollHeight : y === 'top' ? 0 : y), a.to);
      return;
    case 'click': {
      const loc = locate(page, a.target);
      if (a.timing && st.vp.isMobile && st.measureTiming) { st.timing.push(await timedClick(page, st, loc, a.target, b)); return; }
      await loc.click(to);
      return;
    }
    default: throw new Error(`unknown action ${a.type}`);
  }
}

const STRIPE_CONFIRM = /^https:\/\/(api|m|r)\.stripe\.com\/.*\/(confirm|pay)(\?|$)/;

async function newAuditContext(browser, vp, run) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, screen: { width: vp.width, height: vp.height },
    isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor,
    ...(vp.userAgent ? { userAgent: vp.userAgent } : {}), reducedMotion: 'reduce', locale: 'en-US', serviceWorkers: 'block',
  });
  await ctx.addInitScript(initInPage);
  // D3: the audit never pays. Payment confirmation calls are aborted even if a step misfires.
  await ctx.route(STRIPE_CONFIRM, (r) => { run.blocked_payment_calls++; return r.abort(); });
  const page = await ctx.newPage();
  await page.bringToFront();
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp };
}

function watchSessions(page, cfg, run, where) {
  const pending = [];
  page.on('response', (resp) => {
    let u; try { u = new URL(resp.url()); } catch { return; }
    if (!cfg.checkout.api.some((p) => u.pathname.includes(p))) return;
    pending.push(resp.text().then((txt) => {
      for (const id of new Set(txt.match(/cs_(?:live|test)_[A-Za-z0-9]+/g) ?? [])) {
        if (!run.sessions.some((x) => x.id === id)) run.sessions.push({ id, live: id.startsWith('cs_live_'), step: where.step, viewport: where.viewport, url: u.pathname });
      }
    }).catch(() => {}));
  });
  return pending;
}

function boxesFor(checks, snap) {
  const boxes = [];
  for (const c of checks) {
    if (c.status !== 'fail' && c.status !== 'warn') continue;
    for (const e of c.elements ?? []) {
      if (!e.rect) continue;
      const fixed = !!e.fixed;
      boxes.push({ x: e.rect.x - (fixed ? snap?.sx ?? 0 : 0), y: e.rect.y - (fixed ? snap?.sy ?? 0 : 0), w: e.rect.w, h: e.rect.h, fixed, color: c.status === 'fail' ? '#e00000' : '#e08a00', label: c.id });
    }
  }
  return boxes.slice(0, 40);
}

async function shoot(page, cfg, step, outDir, base, boxes) {
  const masks = [...cfg.masks, ...step.masks].map((m) => (m.role ? page.locator(`[data-ui-role="${m.role}"]`) : page.locator(m.selector)));
  const shots = {};
  await page.evaluate(drawOverlays, boxes).catch(() => {});
  try {
    for (const [kind, fullPage] of [['first', false], ['full', true]]) {
      const rel = `shots/${base}-${kind}.png`;
      await page.screenshot({ path: path.join(outDir, rel), fullPage, mask: masks, animations: 'disabled', scale: 'css', timeout: 60000 });
      shots[kind] = rel;
    }
  } finally {
    await page.evaluate(clearOverlays).catch(() => {});
  }
  return shots;
}

async function runViewport(browser, cfg, vp, steps, env, results) {
  const b = cfg.budgets;
  const run = results._state;
  const { ctx, page, cdp } = await newAuditContext(browser, vp, run);
  const st = { vp, cdp, cpuBase: 1, baseUrl: env.base.url, timing: [], measureTiming: true };
  const where = { step: null, viewport: vp.name };
  const pending = watchSessions(page, cfg, run, where);
  try {
    for (const [i, step] of steps.entries()) {
      where.step = step.id;
      st.timing = [];
      const mark = await page.evaluate(() => (window.__uiAudit ? { doc: window.__uiAudit.doc, n: window.__uiAudit.cls.length } : null)).catch(() => null);
      let error = null;
      try {
        if (step.url) await page.goto(joinUrl(env.base.url, step.url), { waitUntil: 'load', timeout: b.navTimeoutMs });
        for (const a of step.actions) await doAction(page, a, st, b);
        await page.bringToFront();
        await settle(page, b, step.ready);
      } catch (e) {
        error = `${step.id}: ${String(e.message ?? e).split('\n')[0]}`;
      }
      if (!viewportAppliesTo(vp, step)) continue;
      let snap = null; let cls = null; let axe = null; let clsVisibility = null;
      try {
        snap = await page.evaluate(collectInPage, { maxEls: 2500 });
        snap.vpw = vp.width; snap.vph = vp.height;
        const c = await page.evaluate(() => (window.__uiAudit ? { doc: window.__uiAudit.doc, cls: window.__uiAudit.cls, vis: document.visibilityState } : null));
        if (c) { cls = mark && mark.doc === c.doc ? c.cls.slice(mark.n) : c.cls; clsVisibility = c.vis; }
        if (env.axeSrc) {
          axe = await page.evaluate(async (src) => {
            try {
              if (!window.axe) (0, eval)(src);
              const r = await window.axe.run(document, { runOnly: { type: 'rule', values: ['target-size'] }, resultTypes: ['violations'] });
              const nodes = [];
              for (const v of r.violations) for (const n of v.nodes) {
                const el = document.querySelector(n.target[0]);
                const rc = el ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
                nodes.push({ sel: String(n.target[0]), text: el ? (el.textContent || '').trim().slice(0, 60) : '', x: rc.left + scrollX, y: rc.top + scrollY, w: rc.width, h: rc.height });
              }
              return { nodes };
            } catch (e) { return { error: String(e && e.message || e) }; }
          }, env.axeSrc);
        }
      } catch (e) {
        error = error ?? `${step.id}: collect failed: ${String(e.message ?? e).split('\n')[0]}`;
      }
      if (clsVisibility && clsVisibility !== 'visible') run.hidden = true;
      for (const t of st.timing) if (t.visibility.some((v) => v !== 'visible')) run.hidden = true;
      const checks = evaluateSnapshot(snap, { step, budgets: b, cls, clsVisibility, timing: st.timing, axe, error });
      const fileBase = `${String(i + 1).padStart(2, '0')}-${step.id}--${vp.name}`;
      let screenshots = {};
      try { screenshots = await shoot(page, cfg, step, env.outDir, fileBase, boxesFor(checks, snap)); } catch (e) { checks.push(mk('E1', false, { message: `screenshot failed: ${String(e.message ?? e).split('\n')[0]}` })); }
      results.runs.push({
        step: step.id, viewport: vp.name, width: vp.width, height: vp.height, url: snap?.url ?? page.url(), touchMin: snap ? effectiveTouchMin(snap, b) : null,
        screenshots, checks,
      });
      const f = checks.filter((c) => c.status === 'fail').length;
      process.stderr.write(`[ui-audit] ${vp.name} ${step.id}: ${f} fail, ${checks.filter((c) => c.status === 'warn').length} warn\n`);
    }
  } finally {
    await Promise.all(pending);
    await ctx.close();
  }
}

async function runSweep(browser, cfg, steps, env, results) {
  const b = cfg.budgets;
  const run = results._state;
  results.sweep = [];
  for (const target of steps.filter((s) => s.sweep)) {
    const vp = normalizeViewport({ width: b.sweepFrom, height: 900 });
    const { ctx, page, cdp } = await newAuditContext(browser, vp, run);
    const st = { vp, cdp, cpuBase: 1, baseUrl: env.base.url, timing: [], measureTiming: false };
    const pending = watchSessions(page, cfg, run, { step: target.id, viewport: 'sweep' });
    try {
      for (const step of steps) {
        if (step.url) await page.goto(joinUrl(env.base.url, step.url), { waitUntil: 'load', timeout: b.navTimeoutMs });
        for (const a of step.actions) await doAction(page, a, st, b);
        await settle(page, b, step.ready);
        if (step.id === target.id) break;
      }
      for (let w = b.sweepFrom; w <= b.sweepTo; w += b.sweepStep) {
        await page.setViewportSize({ width: w, height: w <= b.phoneMaxWidth ? 659 : 900 });
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const s = await page.evaluate(collectInPage, { maxEls: 2500 });
        s.vpw = w;
        results.sweep.push({ step: target.id, width: w, checks: [checkOverflow(s, b), checkCollision(s, b), checkProtrusion(s, b)].map((c) => ({ id: c.id, name: c.name, status: c.status, message: c.message, measured: c.measured, elements: c.elements.slice(0, 3) })) });
      }
    } catch (e) {
      results.errors.push(`sweep ${target.id}: ${String(e.message ?? e).split('\n')[0]}`);
    } finally {
      await Promise.all(pending);
      await ctx.close();
    }
  }
}

function expireSessions(cfg, sessions, cwd) {
  const out = [];
  if (!cfg.checkout.expireCommand) return out;
  for (const s of sessions) {
    const [cmd, ...args] = cfg.checkout.expireCommand;
    const r = spawnSync(cmd, args.map((x) => x.split('{id}').join(s.id)), { cwd, encoding: 'utf8', timeout: 60000 });
    out.push({ id: s.id, expired: r.status === 0, note: (r.status === 0 ? '' : `${r.error?.message ?? ''}${(r.stderr || r.stdout || '').trim().split('\n').pop() ?? ''}`).slice(0, 200) });
  }
  return out;
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');

export async function main(argv = process.argv.slice(2)) {
  let args;
  try { args = parseArgs(argv); } catch (e) { console.error(`ui-audit: ${e.message}`); return 2; }
  if (args.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return 0; }
  let cfg; let base;
  try {
    const p = path.resolve(args.config);
    if (!fs.existsSync(p)) throw new ConfigError(`${args.config} not found (template: .standards/ui-audit/templates/audit.json)`);
    let raw; try { raw = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { throw new ConfigError(`${args.config}: invalid JSON: ${e.message}`); }
    cfg = normalizeConfig(raw);
    base = resolveBase(cfg, args.base);
    if (base.kind !== 'preview' && cfg.steps.some((s) => s.checkout) && !cfg.checkout.expireSessions) {
      throw new ConfigError(`checkout steps against ${base.kind} need "checkout": {"expireSessions": true} (D3: every live session is listed for expiry)`);
    }
  } catch (e) { console.error(`ui-audit: ${e.message}`); return 2; }
  for (const w of cfg.warnings) console.error(`ui-audit: warning: ${w}`);
  const from = path.resolve(args.from ?? process.cwd());
  const pw = await loadPlaywright(from);
  if (!pw) {
    console.error(`ui-audit: Playwright not found from ${from}. Install it in this repo (no deps ship with the kit):\n  npm i -D -E playwright && npx playwright install chromium\n(or @playwright/test; pass --from <dir> if node_modules lives elsewhere)`);
    return 2;
  }
  const steps = args.steps ? cfg.steps.filter((s) => args.steps.includes(s.id)) : cfg.steps;
  let vps = expandViewports(cfg);
  if (args.viewports) vps = vps.filter((v) => args.viewports.includes(v.name));
  if (!steps.length || (!vps.length && !args.sweep)) { console.error('ui-audit: --steps/--viewports selected nothing'); return 2; }
  const outDir = path.resolve(args.out ?? path.join('audit-out', stamp()));
  fs.mkdirSync(path.join(outDir, 'shots'), { recursive: true });
  const axeSrc = args.sweep ? null : loadAxe(from);
  const results = {
    tool: 'ui-audit', tool_version: TOOL_VERSION, site: cfg.site, mode: args.sweep ? 'sweep' : 'audit', strict: args.strict,
    base, started: new Date().toISOString(), finished: null, playwright: pw.name, axe: !!axeSrc,
    budgets: cfg.budgets, viewports: vps, steps: steps.map((s) => ({ id: s.id, name: s.name, checkout: s.checkout, requires: s.requires })),
    runs: [], errors: [], sessions_to_expire: [], sessions_expired: [], blocked_payment_calls: 0, hidden_during_timing: false,
    _state: { sessions: [], blocked_payment_calls: 0, hidden: false },
  };
  let browser;
  try {
    browser = await pw.chromium.launch({ headless: !args.headed });
    const env = { base, outDir, axeSrc };
    if (args.sweep) await runSweep(browser, cfg, steps, env, results);
    else for (const vp of vps) {
      try { await runViewport(browser, cfg, vp, steps, env, results); } catch (e) { results.errors.push(`${vp.name}: ${String(e.message ?? e).split('\n')[0]}`); }
    }
    const st = results._state;
    const expired = expireSessions(cfg, st.sessions, process.cwd());
    results.sessions_expired = expired;
    results.sessions_to_expire = st.sessions.filter((s) => !expired.some((x) => x.id === s.id && x.expired));
    results.blocked_payment_calls = st.blocked_payment_calls;
    results.hidden_during_timing = st.hidden;
    delete results._state;
    results.finished = new Date().toISOString();
    results.totals = tally(results.runs);
    if (!args.sweep) {
      const html = path.join(outDir, 'contact-sheet.html');
      fs.writeFileSync(html, contactSheetHtml(results));
      results.contact_sheet = path.relative(process.cwd(), path.join(outDir, 'contact-sheet.pdf')) || 'contact-sheet.pdf';
      try {
        const page = await browser.newPage();
        await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
        await page.pdf({ path: path.join(outDir, 'contact-sheet.pdf'), landscape: true, format: 'A3', printBackground: true, margin: { top: '8mm', bottom: '8mm', left: '8mm', right: '8mm' } });
        await page.close();
      } catch (e) {
        results.errors.push(`contact-sheet.pdf: ${String(e.message ?? e).split('\n')[0]}`);
        results.contact_sheet = path.relative(process.cwd(), html);
      }
    }
  } catch (e) {
    results.errors.push(`run aborted: ${String(e.message ?? e).split('\n')[0]}`);
    results.fatal = true;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
  if (results._state) {
    results.sessions_to_expire = results._state.sessions;
    results.hidden_during_timing = results._state.hidden;
  }
  delete results._state;
  fs.writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.log(summarize(results));
  for (const e of results.errors.slice(0, 3)) console.error(`ui-audit: error: ${e}`);
  return exitCode(results, args.strict);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.error(`ui-audit: ${e.stack ?? e}`); process.exitCode = 2; });
}
