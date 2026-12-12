// Vendored by HelloHowAreYouHaveANiceDay/standards (profile logging); do not edit -- re-run sync.
// Zero-dep Worker logger: one JSON object per line (severity, message, event, service, request_id, cause, ...fields).
// Redacts by key name, caps strings at 2048 UTF-8 bytes, drops URL userinfo/query/fragment; an exception logs as
// { type, stack } (sanitized name, frame lines only), never its message. Never throws. Types: log.d.ts.
const KEYS = new Set(['authorization', 'cookie', 'password', 'apikey', 'api_key', 'email', 'phone', 'address']);
const CAUSES = new Set(['upstream_timeout', 'upstream_error', 'auth_expired', 'quota', 'bad_input', 'bug']);
const MAX = 2048, CUT = '...[truncated]', enc = new TextEncoder(), ID = /^[\w.:-]{1,128}$/, TYPE = /^[A-Za-z_$][\w$]{0,63}$/;
// Exact names (any case) or a name ending in token / _token / secret.
export const redacts = (k) => KEYS.has(String(k).toLowerCase()) || /(token|secret)$/i.test(String(k));

// URLs lose userinfo and everything from a query or fragment to the end of that line (queries may hold spaces); then
// a cap of MAX UTF-8 bytes including the marker, never splitting a code point.
function str(s) {
  const t = String(s).replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]*@/gi, '$1').replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*)[?#][^\n]*/gi, '$1');
  if (t.length <= MAX / 3 || enc.encode(t).length <= MAX) return t;
  return t.slice(0, enc.encodeInto(t, new Uint8Array(MAX - CUT.length)).read) + CUT;
}
// Core strings: a fixed charset and length, else the default (never the raw input).
const safe = (v, d) => { try { const s = v == null ? '' : String(v); return ID.test(s) ? s : d; } catch { return d; } }; // coerce once
const typeOf = (e) => { try { const n = e && e.name; return typeof n === 'string' && TYPE.test(n) ? n : 'Error'; } catch { return 'Error'; } };
// Frames only: stack must start with exactly "<name>: <message>\n" (else no stack); kept lines must be V8 frame locations.
const FRAME = /^\s+at (?:[^()\n]{1,200} \()?(?:[a-z][a-z0-9+.-]*:\/\/[^\s()]+|\/[^\s()]+|[A-Za-z]:\\[^\s()]+|node:[^\s()]+|native|<anonymous>)\)?$/i;
const errOf = (e) => { let stack = ''; try { const s = e.stack, h = Error.prototype.toString.call(e); if (typeof s === 'string' && s.startsWith(h + '\n')) stack = str(s.slice(h.length + 1).split('\n').filter((x) => FRAME.test(x)).join('\n')); } catch { stack = ''; } return { type: typeOf(e), stack }; };
const num = (f) => { try { return Number(f()); } catch { return NaN; } };

function clean(v, d = 0) {
  if (typeof v === 'string') return str(v);
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v instanceof Error) return errOf(v);
  if (!v || typeof v !== 'object') return v;
  if (d > 4) return '[depth]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clean(x, d + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = redacts(k) ? '[redacted]' : clean(x, d + 1);
  return o;
}
function emit(severity, base, extra, event, message, fields) {
  try {
    const core = { severity, message: str(message ?? ''), event: safe(event, 'invalid.event'), service: safe(base.service), request_id: safe(base.request_id) };
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? clean(x) : {});
    const line = JSON.stringify({ ...core, ...obj(extra), ...obj(fields), ...core });
    if (severity === 'INFO') console.log(line); else console.error(line);
  } catch { try { console.error('{"severity":"ERROR","message":"logger failed","event":"log.failed"}'); } catch { /* never throw */ } }
}
// logger({ service, request_id }) -> { info, warn, error(event, message, fields), child(fields) }.
export function logger(opts, extra = {}) {
  let base = {};
  try { base = { service: opts && opts.service, request_id: (opts && opts.request_id) || undefined }; } catch { /* keep {} */ }
  const at = (sev) => (event, message, fields) => emit(sev, base, extra, event, message, fields);
  const child = (fields) => { try { return logger(base, { ...extra, ...fields }); } catch { return logger(base, extra); } };
  return { info: at('INFO'), warn: at('WARNING'), error: at('ERROR'), child };
}
const causeOf = (e) => { try { const c = e && e.cause; return typeof c === 'string' && CAUSES.has(c) ? c : 'bug'; } catch { return 'bug'; } }; // read once
const where = (req) => { try { return { method: safe(req.method), path: new URL(req.url).pathname }; } catch { return {}; } };
const rayOf = (req) => { try { return req.headers.get('cf-ray') || undefined; } catch { return undefined; } };
const cronOf = (c) => { try { return c && c.cron; } catch { return undefined; } };
const hostOf = (h) => { try { const n = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(h) ? h : `https://${h}`).hostname; return typeof h === 'string' && /^[a-z0-9.:[\]-]{1,253}$/.test(n) ? n : undefined; } catch { return undefined; } };

// Wraps a module Worker's fetch/scheduled. The handler gets the request logger as an extra last argument.
// A throw or a 5xx logs request.failed with the path only (never the query string); a throw is rethrown as is.
export function withLogging(service, handler) {
  const h = (typeof handler === 'function' ? { fetch: handler } : handler) || {}, out = { ...h };
  if (typeof h.fetch === 'function') out.fetch = async (request, env, ctx) => {
    const log = logger({ service, request_id: rayOf(request) });
    let res; try { res = await h.fetch(request, env, ctx, log); } catch (e) {
      log.error('request.failed', 'request failed', { ...where(request), cause: causeOf(e), error: errOf(e) });
      throw e;
    }
    const status = num(() => res.status); if (status >= 500) log.error('request.failed', 'request failed', { ...where(request), status, cause: 'bug' });
    return res;
  };
  if (typeof h.scheduled === 'function') out.scheduled = async (controller, env, ctx) => {
    const log = logger({ service });
    try { return await h.scheduled(controller, env, ctx, log); } catch (e) {
      log.error('request.failed', 'scheduled run failed', { cron: cronOf(controller), cause: causeOf(e), error: errOf(e) });
      throw e;
    }
  };
  return out;
}

// Times fn(signal) (a fetch returning a Response) and logs upstream.call: INFO on 2xx, WARNING with cause otherwise.
// `upstream` is the credential-free hostname of `host` only. Whatever fn throws is rethrown unchanged.
export async function upstream(log, host, fn, timeoutMs = 10000) {
  const t0 = Date.now(), ac = new AbortController(), up = hostOf(host);
  const note = (sev, f) => { try { log[sev]('upstream.call', sev === 'info' ? 'upstream call' : 'upstream call failed', { upstream: up, dur_ms: Date.now() - t0, ...f }); } catch { /* never throw */ } };
  let timer;
  try {
    const call = Promise.resolve().then(() => fn(ac.signal)); call.catch(() => {});
    const res = await Promise.race([call, new Promise((_, rej) => { timer = setTimeout(() => { const e = new Error(`upstream timed out after ${timeoutMs} ms`); e.name = 'TimeoutError'; ac.abort(e); rej(e); }, timeoutMs); })]);
    const status = num(() => res.status), ok = status >= 200 && status < 300;
    note(ok ? 'info' : 'warn', ok ? { status } : { status, cause: status === 401 || status === 403 ? 'auth_expired' : status === 429 ? 'quota' : 'upstream_error' });
    return res;
  } catch (e) {
    note('warn', { cause: /^(Timeout|Abort)Error$/.test(typeOf(e)) ? 'upstream_timeout' : 'upstream_error', error: errOf(e) });
    throw e;
  } finally { clearTimeout(timer); }
}
