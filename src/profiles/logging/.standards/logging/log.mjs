// Vendored by HelloHowAreYouHaveANiceDay/standards (profile logging); do not edit -- re-run sync.
// Zero-dep Worker logger: one JSON object per line (severity, message, event, service, request_id, cause, ...fields).
// Redacts by key name, caps strings at 2 KB, drops query strings from URLs. Never throws. Types: log.d.ts.
const KEYS = new Set(['authorization', 'cookie', 'password', 'apikey', 'api_key', 'email', 'phone', 'address']);
const CAUSES = new Set(['upstream_timeout', 'upstream_error', 'auth_expired', 'quota', 'bad_input', 'bug']);
const MAX = 2048;

// Exact names (any case) or a name ending in token / _token / secret.
export const redacts = (k) => KEYS.has(String(k).toLowerCase()) || /(token|secret)$/i.test(String(k));

function str(s) {
  const t = String(s).replace(/(\bhttps?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, '$1');
  return t.length > MAX ? `${t.slice(0, MAX)}...[truncated]` : t;
}

function clean(v, d = 0) {
  if (typeof v === 'string') return str(v);
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v instanceof Error) return { type: v.name, message: str(v.message), stack: str(v.stack || '') };
  if (!v || typeof v !== 'object') return v;
  if (d > 4) return '[depth]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clean(x, d + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = redacts(k) ? '[redacted]' : clean(x, d + 1);
  return o;
}

function emit(severity, base, extra, event, message, fields) {
  try {
    const core = { severity, message: str(message ?? ''), event: String(event), service: base.service, request_id: base.request_id };
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? clean(x) : {});
    const line = JSON.stringify({ ...core, ...obj(extra), ...obj(fields), ...core });
    if (severity === 'INFO') console.log(line);
    else console.error(line);
  } catch {
    try { console.error('{"severity":"ERROR","message":"logger failed","event":"log.failed"}'); } catch { /* never throw */ }
  }
}

// logger({ service, request_id }) -> { info, warn, error(event, message, fields), child(fields) }.
export function logger(opts, extra = {}) {
  let base = {};
  try { base = { service: opts && opts.service, request_id: (opts && opts.request_id) || undefined }; } catch { /* keep {} */ }
  const at = (sev) => (event, message, fields) => emit(sev, base, extra, event, message, fields);
  return {
    info: at('INFO'), warn: at('WARNING'), error: at('ERROR'),
    child: (fields) => { try { return logger(base, { ...extra, ...fields }); } catch { return logger(base, extra); } },
  };
}

const causeOf = (e) => { try { return CAUSES.has(e && e.cause) ? e.cause : 'bug'; } catch { return 'bug'; } };
const where = (req) => { try { return { method: req.method, path: new URL(req.url).pathname }; } catch { return {}; } };
const rayOf = (req) => { try { return req.headers.get('cf-ray') || undefined; } catch { return undefined; } };
const cronOf = (c) => { try { return c && c.cron; } catch { return undefined; } };

// Wraps a module Worker's fetch/scheduled. The handler gets the request logger as an extra last argument.
// A throw or a 5xx logs request.failed with the path only (never the query string); a throw is rethrown.
export function withLogging(service, handler) {
  const h = (typeof handler === 'function' ? { fetch: handler } : handler) || {};
  const out = { ...h };
  if (typeof h.fetch === 'function') out.fetch = async (request, env, ctx) => {
    const log = logger({ service, request_id: rayOf(request) });
    let res, status;
    try { res = await h.fetch(request, env, ctx, log); } catch (e) {
      log.error('request.failed', 'request failed', { ...where(request), cause: causeOf(e), error: e });
      throw e;
    }
    try { status = res && res.status; } catch { /* unreadable status: nothing to log */ }
    if (status >= 500) log.error('request.failed', 'request failed', { ...where(request), status, cause: 'bug' });
    return res;
  };
  if (typeof h.scheduled === 'function') out.scheduled = async (controller, env, ctx) => {
    const log = logger({ service });
    try { return await h.scheduled(controller, env, ctx, log); } catch (e) {
      log.error('request.failed', 'scheduled run failed', { cron: cronOf(controller), cause: causeOf(e), error: e });
      throw e;
    }
  };
  return out;
}

// Times fn(signal) (a fetch returning a Response) and logs upstream.call: INFO on 2xx, WARNING with cause otherwise.
export async function upstream(log, host, fn, timeoutMs = 10000) {
  const t0 = Date.now(), ac = new AbortController();
  const note = (sev, f) => { try { log[sev]('upstream.call', sev === 'info' ? 'upstream call' : 'upstream call failed', { upstream: host, dur_ms: Date.now() - t0, ...f }); } catch { /* never throw */ } };
  let timer;
  try {
    const call = Promise.resolve().then(() => fn(ac.signal));
    call.catch(() => {});
    const res = await Promise.race([call, new Promise((_, rej) => { timer = setTimeout(() => { const e = new Error(`upstream timed out after ${timeoutMs} ms`); e.name = 'TimeoutError'; ac.abort(e); rej(e); }, timeoutMs); })]);
    const status = res && res.status, ok = status >= 200 && status < 300;
    note(ok ? 'info' : 'warn', ok ? { status } : { status, cause: status === 401 || status === 403 ? 'auth_expired' : status === 429 ? 'quota' : 'upstream_error' });
    return res;
  } catch (e) {
    note('warn', { cause: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'upstream_timeout' : 'upstream_error', error: e });
    throw e;
  } finally { clearTimeout(timer); }
}
