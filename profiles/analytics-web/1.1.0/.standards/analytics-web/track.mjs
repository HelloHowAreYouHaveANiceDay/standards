// Vendored by HelloHowAreYouHaveANiceDay/standards (profile analytics-web); do not edit -- re-run sync.
// Zero-dep tier-1 sink: host gate, Consent Mode v2 defaults, URL allowlist, track(), test/internal traffic marking (rules
// T1-T5 in the kit's docs/analytics.md). Calls window.gtag only; never loads a second tag, never validates at runtime, never
// throws. PostHog is called at tier 2 only.
const ZONE = /^(Europe|Arctic)\/|^(Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe|Faeroe|Jan_Mayen)|Asia\/(Nicosia|Famagusta)|America\/(Martinique|Guadeloupe|Cayenne|St_Barthelemy|Marigot)|Indian\/(Reunion|Mayotte))$/;
let state = { tier: 1, visit_id: false, traffic: null };

// EU/EEA/UK/CH by browser time zone (same definition as pdfmarkuptool consentRegion.ts); unreadable zone counts as inside.
export function inConsentRegion(zone) {
  try { if (zone === undefined) zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { zone = ''; }
  return !zone || ZONE.test(zone);
}

// Origin + path + allowlisted query keys ("utm_*" = prefix, else exact); fragment dropped. Bad input gives ''.
export function redactUrl(url, allow = ['utm_*', 'gclid']) {
  try {
    const u = new URL(url, globalThis.location ? globalThis.location.href : 'https://invalid.invalid/');
    const keep = new URLSearchParams();
    for (const [k, v] of u.searchParams) if (allow.some((p) => (p.endsWith('*') ? k.startsWith(p.slice(0, -1)) : k === p))) keep.append(k, v);
    const q = keep.toString();
    return u.origin + u.pathname + (q ? `?${q}` : '');
  } catch { return ''; }
}

// This browser's traffic class (T1/T2): 'test' when the UA carries everbeach-test/<ver> or the stored flag says so,
// 'internal' for a staff browser, else null. ?eb_internal=1 stores localStorage eb_traffic=internal, ?eb_internal=0 clears it.
export function trafficType() {
  try {
    const g = globalThis, ls = g.localStorage, m = /[?&]eb_internal=([01])(?:&|#|$)/.exec((g.location && g.location.href) || '');
    if (m && ls) { if (m[1] === '1') ls.setItem('eb_traffic', 'internal'); else ls.removeItem('eb_traffic'); }
    if (/\beverbeach-test\//i.test((g.navigator && g.navigator.userAgent) || '')) return 'test';
    const v = m ? (m[1] === '1' ? 'internal' : null) : ls && ls.getItem('eb_traffic');
    return v === 'internal' || v === 'test' ? v : null;
  } catch { return null; }
}

function boot(c) {
  const w = globalThis.window || globalThis, id = c.ga4;
  if (w['__aw_' + id]) return false;
  w['__aw_' + id] = true;
  if (!c.hosts.includes(globalThis.location.hostname)) { w['ga-disable-' + id] = true; return false; }
  const tt = trafficType();
  if (tt === 'test') w['ga-disable-' + id] = true; // harness browsers never send to GA4; dataLayer still fills for asserts
  w.dataLayer = w.dataLayer || [];
  w.gtag = w.gtag || function () { w.dataLayer.push(arguments); };
  w.gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: inConsentRegion() ? 'denied' : 'granted' });
  w.gtag('js', new Date());
  const cfg = { allow_google_signals: false, page_location: redactUrl(globalThis.location.href, c.url_params) };
  if (tt === 'internal') cfg.traffic_type = 'internal'; // GA4 "Internal Traffic" data filter (Active) drops these
  w.gtag('config', id, cfg);
  return true;
}

const cfgOf = (plan) => ({ ga4: plan.property.ga4, hosts: plan.property.hosts, url_params: plan.property.url_params || ['utm_*', 'gclid'] });

// Call inline before the gtag/js script. Returns false when the host gate or an earlier call stopped it.
export function initAnalytics(plan) {
  try { state = { tier: plan.tier, visit_id: !!plan.visit_id, traffic: trafficType() }; return boot(cfgOf(plan)); } catch { return false; }
}

// Inline <script> body for static sites (no bundler): the same code, serialized.
export function initSnippet(plan) {
  return `(function(){const ZONE=${ZONE};${inConsentRegion}${redactUrl}${trafficType}${boot}boot(${JSON.stringify(cfgOf(plan))});})();`;
}

// One call per event. Values cut to 100 chars, 25 params max; posthog only at tier 2.
export function track(name, params = {}) {
  try {
    const w = globalThis.window;
    if (!w) return;
    const p = {};
    for (const [k, v] of Object.entries(params || {}).slice(0, 25)) p[k] = typeof v === 'string' ? v.slice(0, 100) : v;
    if (typeof w.gtag === 'function') w.gtag('event', name, p);
    if (state.tier === 2 && w.posthog && typeof w.posthog.capture === 'function') w.posthog.capture(name, state.traffic ? { ...p, traffic_type: state.traffic } : p);
  } catch { /* analytics never breaks the page */ }
}

// Per-tab random id for our own server (x-visit-id), only when the plan sets visit_id; never sent to GA4.
let visit = null;
export function visitId() {
  try {
    if (!state.visit_id) return null;
    if (visit) return visit;
    const mk = () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID() : String(Math.random()).slice(2));
    const ss = !inConsentRegion() && globalThis.sessionStorage;
    visit = (ss && ss.getItem('aw_visit')) || mk();
    if (ss) ss.setItem('aw_visit', visit);
    return visit;
  } catch { return null; }
}

// Headers for our own first-party telemetry fetches (AE/D1): { 'x-eb-traffic': 'test' | 'internal' } or {}.
export function trafficHeaders() {
  const t = trafficType();
  return t ? { 'x-eb-traffic': t } : {};
}

// Server side (Worker/Node): the class a request declares -> client_kind. x-eb-traffic test|internal or the
// everbeach-test/ UA token; x-eb-ua-class (e.g. ai-user-fetch) is honoured ONLY on test traffic, so harnesses exercise
// bot code paths without impersonating a real bot UA. headers: a Headers object or a plain object.
export function requestTraffic(headers) {
  try {
    const get = (k) => String((typeof headers.get === 'function' ? headers.get(k) : Object.entries(headers).find(([n]) => n.toLowerCase() === k)?.[1]) || '').trim().toLowerCase();
    const h = get('x-eb-traffic'), o = get('x-eb-ua-class');
    const traffic = h === 'test' || /\beverbeach-test\//.test(get('user-agent')) ? 'test' : h === 'internal' ? 'internal' : null;
    return { traffic, ua_class: traffic === 'test' && /^[a-z][a-z0-9-]{0,39}$/.test(o) ? o : null };
  } catch { return { traffic: null, ua_class: null }; }
}
