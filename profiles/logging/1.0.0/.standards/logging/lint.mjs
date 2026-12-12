#!/usr/bin/env node
// Vendored by HelloHowAreYouHaveANiceDay/standards (profile logging); do not edit -- re-run sync.
// Zero dependencies, offline. Ops/error logging lint: Workers Logs on with invocation logs off and an explicit sample
// rate (L1, FAIL); no bare console.* in Worker server code (L2), no secret-named keys in log calls (L3), no empty catch
// (L4) -- L2-L4 WARN in 1.0.0. Rules: RULES.md here; standard: the kit's docs/logging.md.
//
//   node .standards/logging/lint.mjs [repo-root]
//
// Findings print `standards: FAIL|WARN [logging/L<n>] <file>:<line>: <what> (fix: ...)`. Matched values (secrets, URLs,
// config values) are NEVER printed -- only where they are. WARN does not fail the gate.
// Suppress one L2-L4 finding (this line or the one above): `standards: log-ok -- <reason>`. L1 has no marker.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKIP = /(^|\/)(node_modules|\.standards|vendor|dist|build|out|\.output|\.wrangler|coverage|\.git)\//;
const TEST = /(^|\/)(tests?|__tests__|__mocks__|spec|e2e|fixtures?|testdata)\/|\.(test|spec)\.[a-z]+$/;
const WRANGLER = /(^|\/)wrangler\.(toml|jsonc?)$/;
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const FUNCTIONS = /(^|\/)functions\/src\//;
const MARKER = /standards:\s*log-ok\s+--\s*\S/;
const MAX = 5_000_000;
const SECRET_KEYS = ['token', 'secret', 'password', 'authorization', 'cookie', 'apiKey', 'email', 'address'];
const RESOLVE = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.mjs'];
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"\n]+)['"]/g;
const CONSOLE = /(?<![\w$.])console\s*\.\s*(log|info|warn|error|debug|trace)\s*\(/g;
const LOG_CALL = /(?<![\w$])[A-Za-z_$][\w$]*\s*\.\s*(log|info|warn|error|debug|trace)\s*\(/g;
const EMPTY_CATCH = /(?<![\w$.])catch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const FIX_L1 = 'fix: [observability] enabled = true and head_sampling_rate = 1, [observability.logs] invocation_logs = false';

export function tracked(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw Object.assign(new Error('git ls-files failed (is this a git checkout?)'), { code: 'NOT_GIT' });
  return r.stdout.split('\0').filter(Boolean);
}

function readText(abs) {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > MAX) return null;
    const buf = fs.readFileSync(abs);
    return buf.includes(0) ? null : buf.toString('utf8');
  } catch { return null; }
}

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
// Parsed config is prototype-free; prototype-named keys are refused, and settings are read as own properties only.
const dict = () => Object.create(null);
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const own = (o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined);
// Parse errors carry a line and our own wording only (never the input text).
const parseError = (line, what) => Object.assign(new Error(`line ${line}: ${what}`), { line, what, parse: true });

// ------------------------------------------------------------------ TOML (the subset wrangler files use)
// Tables, arrays of tables, dotted keys, basic/literal/multi-line strings, numbers, booleans, dates (kept as text),
// arrays and inline tables. Returns { data, lines } where lines maps a dotted key path to its 1-based line.
export function parseToml(text) {
  const data = dict(), lines = dict();
  let i = 0, line = 1, cur = data, prefix = [];
  const err = (what) => { throw parseError(line, what); };
  const ws = () => { while (text[i] === ' ' || text[i] === '\t') i++; };
  const wsnl = () => {
    for (;;) {
      ws();
      if (text[i] === '#') while (i < text.length && text[i] !== '\n') i++;
      if (text[i] === '\n') { line++; i++; } else if (text[i] === '\r') i++; else return;
    }
  };
  // Basic-string escapes per TOML; anything else (or a non-scalar code point) fails closed.
  const ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
  const unesc = (s, multi) => s.replace(/\\(?:([btnfr"\\])|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([ \t]*\r?\n[ \t\r\n]*)|)/g, (m, e, u, U, nl) => {
    if (e) return ESC[e];
    const h = u || U;
    if (h) {
      const cp = parseInt(h, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) err('bad string escape');
      return String.fromCodePoint(cp);
    }
    if (nl && multi) return '';
    return err('bad string escape');
  });
  const str = () => {
    const q = text[i];
    if (text.startsWith(q.repeat(3), i)) {
      i += 3;
      if (text[i] === '\r') i++;
      if (text[i] === '\n') { line++; i++; }
      const end = text.indexOf(q.repeat(3), i);
      if (end < 0) err('unterminated multi-line string');
      const s = text.slice(i, end);
      line += s.split('\n').length - 1;
      i = end + 3;
      return q === '"' ? unesc(s, true) : s;
    }
    i++;
    let s = '';
    while (i < text.length && text[i] !== q) {
      if (text[i] === '\n') err('newline inside a string');
      if (q === '"' && text[i] === '\\') { s += text.slice(i, i + 2); i += 2; } else s += text[i++];
    }
    if (text[i] !== q) err('unterminated string');
    i++;
    return q === '"' ? unesc(s, false) : s;
  };
  const key = () => {
    const parts = [];
    for (;;) {
      ws();
      if (text[i] === '"' || text[i] === "'") parts.push(str());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(text.slice(i, i + 256));
        if (!m) err('expected a key');
        parts.push(m[0]);
        i += m[0].length;
      }
      if (RESERVED.has(parts[parts.length - 1])) err('reserved key name');
      ws();
      if (text[i] !== '.') return parts;
      i++;
    }
  };
  const setPath = (obj, parts, v) => {
    let o = obj;
    for (const p of parts.slice(0, -1)) {
      if (!Object.hasOwn(o, p)) o[p] = dict();
      o = Array.isArray(o[p]) ? o[p][o[p].length - 1] : o[p];
      if (!o || typeof o !== 'object') err('key redefined');
    }
    if (Object.hasOwn(o, parts[parts.length - 1])) err('duplicate key');
    o[parts[parts.length - 1]] = v;
  };
  const value = () => {
    const c = text[i];
    if (c === '"' || c === "'") return str();
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) {
        wsnl();
        if (text[i] === ']') { i++; return arr; }
        if (i >= text.length) err('unterminated array');
        arr.push(value());
        wsnl();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') err("expected ',' or ']' in an array");
      }
    }
    if (c === '{') {
      i++;
      const obj = dict();
      ws();
      if (text[i] === '}') { i++; return obj; }
      for (;;) {
        const k = key();
        if (text[i] !== '=') err("expected '=' in an inline table");
        i++; ws();
        setPath(obj, k, value());
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return obj; }
        err("expected ',' or '}' in an inline table");
      }
    }
    const m = /^[^\s,\]}#]+(?: \d\d:\d\d[^\s,\]}#]*)?/.exec(text.slice(i, i + 128));
    if (!m) err('expected a value');
    i += m[0].length;
    const tok = m[0];
    if (tok === 'true') return true;
    if (tok === 'false') return false;
    // TOML numbers only: no leading zeros, underscores between digits, unsigned hex/octal/binary.
    if (/^(0x[0-9a-fA-F](_?[0-9a-fA-F])*|0o[0-7](_?[0-7])*|0b[01](_?[01])*)$/.test(tok)) return Number(tok.replace(/_/g, ''));
    if (/^[+-]?(0|[1-9](_?\d)*)(\.\d(_?\d)*)?([eE][+-]?\d(_?\d)*)?$/.test(tok)) return Number(tok.replace(/_/g, ''));
    if (/^[+-]?(inf|nan)$/.test(tok)) return tok.endsWith('nan') ? NaN : tok.startsWith('-') ? -Infinity : Infinity;
    if (/^\d{4}-\d\d-\d\d|^\d\d:\d\d/.test(tok)) return tok;
    return err('expected a value');
  };
  for (;;) {
    wsnl();
    if (i >= text.length) break;
    if (text[i] === '[') {
      const isArr = text[i + 1] === '[';
      i += isArr ? 2 : 1;
      const k = key();
      if (text[i] !== ']' || (isArr && text[i + 1] !== ']')) err('expected ] after a table name');
      i += isArr ? 2 : 1;
      let o = data;
      prefix = [];
      k.forEach((p, n) => {
        const last = n === k.length - 1;
        if (last && isArr) {
          if (!Object.hasOwn(o, p)) o[p] = [];
          if (!Array.isArray(o[p])) err('table redefined as an array of tables');
          o[p].push(dict());
          prefix.push(p, String(o[p].length - 1));
          o = o[p][o[p].length - 1];
          return;
        }
        if (!Object.hasOwn(o, p)) o[p] = dict();
        if (Array.isArray(o[p])) { prefix.push(p, String(o[p].length - 1)); o = o[p][o[p].length - 1]; return; }
        if (typeof o[p] !== 'object' || o[p] === null) err('key redefined as a table');
        prefix.push(p);
        o = o[p];
      });
      cur = o;
      lines[prefix.join('.')] ??= line;
    } else {
      const k = key();
      if (text[i] !== '=') err("expected '=' after a key");
      i++; ws();
      const at = line;
      setPath(cur, k, value());
      lines[[...prefix, ...k].join('.')] = at;
    }
    ws();
    if (text[i] === '#') while (i < text.length && text[i] !== '\n') i++;
    if (text[i] === '\r') i++;
    if (i < text.length && text[i] !== '\n') err('expected a newline after a value');
  }
  return { data, lines };
}

// ------------------------------------------------------------------ JSONC (comments, trailing commas)
export function parseJsonc(text) {
  const lines = dict();
  let i = 0, line = 1;
  const err = (what) => { throw parseError(line, what); };
  const skip = () => {
    for (;;) {
      const c = text[i];
      if (c === '\n') { line++; i++; } else if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF') i++;
      else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; } else if (text.startsWith('/*', i)) {
        const e = text.indexOf('*/', i + 2);
        if (e < 0) err('unterminated comment');
        line += text.slice(i, e).split('\n').length - 1;
        i = e + 2;
      } else return;
    }
  };
  const str = () => {
    const s = i++;
    while (i < text.length && text[i] !== '"') { if (text[i] === '\n') err('newline inside a string'); if (text[i] === '\\') i++; i++; }
    if (text[i] !== '"') err('unterminated string');
    i++;
    try { return JSON.parse(text.slice(s, i)); } catch { return err('bad string escape'); }
  };
  const value = (p) => {
    skip();
    const c = text[i];
    if (c === '{') {
      i++;
      const o = dict();
      for (;;) {
        skip();
        if (text[i] === '}') { i++; return o; }
        if (text[i] !== '"') err('expected a quoted key');
        const k = str();
        if (RESERVED.has(k)) err('reserved key name');
        const kp = p ? `${p}.${k}` : k;
        lines[kp] = line;
        skip();
        if (text[i] !== ':') err("expected ':'");
        i++;
        o[k] = value(kp);
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') err("expected ',' or '}'");
      }
    }
    if (c === '[') {
      i++;
      const a = [];
      for (;;) {
        skip();
        if (text[i] === ']') { i++; return a; }
        if (i >= text.length) err('unterminated array');
        a.push(value(`${p}.${a.length}`));
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') err("expected ',' or ']'");
      }
    }
    if (c === '"') return str();
    const m = /^(true|false|null|-?\d+(\.\d+)?([eE][+-]?\d+)?)/.exec(text.slice(i, i + 64));
    if (!m) err('unexpected token');
    i += m[0].length;
    return JSON.parse(m[0]);
  };
  const data = value('');
  skip();
  if (i < text.length) err('unexpected content after the top-level value');
  return { data, lines };
}

// Comments (and, with strings = true, string contents) blanked to spaces, newlines kept, so offsets and line numbers
// still match the original text.
export function stripComments(t, strings = false) {
  let out = '', q = '';
  const keep = (ch) => (strings && ch !== '\n' ? ' ' : ch);
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '\\' && i + 1 < t.length) { out += keep(c) + keep(t[++i]); continue; }
      if (c === q || (c === '\n' && q !== '`')) { q = ''; out += c; continue; }
      out += keep(c);
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; continue; }
    if (c === '/' && t[i + 1] === '/') {
      while (i < t.length && t[i] !== '\n') { out += ' '; i++; }
      if (i < t.length) out += '\n';
      continue;
    }
    if (c === '/' && t[i + 1] === '*') {
      const e = t.indexOf('*/', i + 2);
      const end = e < 0 ? t.length : e + 2;
      out += t.slice(i, end).replace(/[^\n]/g, ' ');
      i = end - 1;
      continue;
    }
    out += c;
  }
  return out;
}

// Text of a call's argument list starting just after its "(" (balanced, strings respected, capped).
export function argsAt(text, open) {
  let depth = 1, q = '';
  for (let i = open; i < text.length && i < open + 4000; i++) {
    const c = text[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') { depth--; if (depth === 0) return text.slice(open, i); }
  }
  return text.slice(open, open + 4000);
}

// ------------------------------------------------------------------ L1 helpers
// `pre` (an env key path) is used only to locate the line; diagnostics are fixed wording and never name the env.
function checkObservability(obs, at, pre, fail) {
  const where = (k) => at(`${pre}${k}`);
  const who = pre ? 'an [env] override: ' : '';
  if (!isObj(obs)) {
    fail(where('observability'), pre ? `${who}observability is not a table, so every log line is dropped (${FIX_L1})` : `Worker has no [observability] block, so every log line is dropped (${FIX_L1})`);
    return;
  }
  if (own(obs, 'enabled') !== true) fail(where('observability.enabled'), `${who}observability.enabled is not true (${FIX_L1})`);
  const rate = own(obs, 'head_sampling_rate');
  if (typeof rate !== 'number' || !(rate >= 0 && rate <= 1)) {
    fail(where('observability.head_sampling_rate'), `${who}observability has no explicit numeric head_sampling_rate (fix: head_sampling_rate = 1, so lowering it is a visible diff)`);
  }
  if (own(own(obs, 'logs'), 'invocation_logs') !== false) {
    fail(where('observability.logs.invocation_logs'), `${who}observability.logs.invocation_logs is not false; Cloudflare's per-request record holds the full URL, query string included (fix: [observability.logs] invocation_logs = false)`);
  }
}

function resolveImport(set, fromFile, spec) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  if (base.startsWith('../') || base === '..') return null;
  const cands = RESOLVE.map((e) => base + e);
  const js = /\.(m|c)?jsx?$/.exec(base);
  if (js) for (const e of ['.ts', '.tsx', '.mts', '.cts']) cands.push(base.slice(0, -js[0].length) + e);
  return cands.find((c) => set.has(c)) || null;
}

export function lint(root) {
  const fails = [];
  const warns = [];
  const fail = (rule, where, what) => fails.push(`standards: FAIL [logging/${rule}] ${where}: ${what}`);
  const files = tracked(root).filter((f) => !SKIP.test(f));
  const set = new Set(files);
  const text = new Map();
  const get = (f) => { if (!text.has(f)) text.set(f, readText(path.join(root, ...f.split('/')))); return text.get(f); };

  // L1 every wrangler file with `main`: observability on, explicit sample rate, invocation logs off.
  const worker = new Set();
  const entries = [];
  for (const f of files.filter((x) => WRANGLER.test(x)).sort()) {
    const t = get(f);
    if (t === null) { fail('L1', f, 'cannot be read'); continue; }
    let parsed;
    try { parsed = f.endsWith('.toml') ? parseToml(t) : parseJsonc(t); } catch (e) {
      const pe = e && e.parse === true; // anything else (e.g. too deeply nested) gets a fixed category
      fail('L1', `${f}:${pe ? e.line : 1}`, `does not parse (${pe ? e.what : 'unreadable'}), so the observability settings cannot be checked`);
      continue;
    }
    const { data, lines } = parsed;
    // Every effective Worker config: the top level when it has `main`, and each [env.<name>] whose own or inherited
    // `main` is set (its own observability block, else the inherited top-level one). No `main` anywhere: asset-only.
    const envs = isObj(own(data, 'env')) ? Object.keys(data.env).map((n) => [n, data.env[n]]).filter(([, e]) => isObj(e)) : [];
    const topMain = own(data, 'main');
    const mains = [topMain, ...envs.map(([, e]) => own(e, 'main'))].filter((m) => m !== undefined);
    if (!mains.length) continue; // asset-only wrangler file: exempt
    const firstMain = lines.main || envs.map(([n]) => lines[`env.${n}.main`]).find(Boolean) || 1;
    const at = (k) => {
      for (let p = k.split('.'); p.length; p.pop()) if (lines[p.join('.')]) return `${f}:${lines[p.join('.')]}`;
      return `${f}:${firstMain}`;
    };
    const L1 = (w, what) => fail('L1', w, what);
    let topChecked = false;
    const checkTop = () => { if (!topChecked) checkObservability(own(data, 'observability'), at, '', L1); topChecked = true; };
    if (topMain !== undefined) checkTop();
    for (const [n, env] of envs) {
      if (own(env, 'main') === undefined && topMain === undefined) continue; // asset-only env
      if (own(env, 'observability') !== undefined) checkObservability(own(env, 'observability'), at, `env.${n}.`, L1);
      else checkTop();
    }
    for (const m of mains.filter((x) => typeof x === 'string')) entries.push(path.posix.normalize(path.posix.join(path.posix.dirname(f), m.replace(/\\/g, '/'))));
  }
  // Worker server code: every tracked source file reachable from a `main` through relative imports.
  const stack = [...entries];
  while (stack.length) {
    const f = stack.pop();
    if (worker.has(f) || !set.has(f) || !CODE.test(f)) continue;
    worker.add(f);
    const t = get(f);
    if (!t) continue;
    for (const m of stripComments(t).matchAll(IMPORT)) {
      const r = resolveImport(set, f, m[1]);
      if (r) stack.push(r);
    }
  }
  const server = files.filter((f) => CODE.test(f) && !TEST.test(f) && (worker.has(f) || FUNCTIONS.test(f))).sort();

  for (const f of server) {
    const t = get(f);
    if (!t) continue;
    const c = stripComments(t);
    const code = stripComments(t, true);
    const src = t.split('\n');
    const warnAt = (rule, idx, what) => {
      const n = lineOf(t, idx);
      if (MARKER.test(src[n - 1] || '') || (n > 1 && MARKER.test(src[n - 2] || ''))) return;
      warns.push(`standards: WARN [logging/${rule}] ${f}:${n}: ${what}`);
    };
    const isWorker = worker.has(f);
    // L2 bare console.* on a server path.
    for (const m of code.matchAll(CONSOLE)) {
      warnAt('L2', m.index, isWorker
        ? `bare console.${m[1]}() in Worker server code (fix: the shim: import { logger, withLogging } from .standards/logging/log.mjs, then log.error(event, message, { cause }))`
        : `bare console.${m[1]}() in Firebase functions code (fix: import { logger } from "firebase-functions/logger"; logger.error(message, { event, cause }))`);
    }
    // L3 a log call's object argument has a secret- or person-named key or identifier.
    const keyRe = new RegExp(`(?:[{,(]\\s*['"]?|:\\s*(?:[A-Za-z_$][\\w$]*\\s*\\.\\s*)*)(${SECRET_KEYS.join('|')})['"]?\\s*(?=[:,})])`, 'gi');
    for (const m of code.matchAll(LOG_CALL)) {
      const args = argsAt(c, m.index + m[0].length);
      const seen = new Set();
      for (const k of args.matchAll(keyRe)) {
        const name = SECRET_KEYS.find((s) => s.toLowerCase() === k[1].toLowerCase());
        if (seen.has(name)) continue;
        seen.add(name);
        warnAt('L3', m.index, `log call passes a key or identifier named ${name} (fix: drop it; log a shape instead -- present/absent, length, an id -- never the value)`);
      }
    }
    // L4 an empty catch (or one holding only a comment).
    for (const m of code.matchAll(EMPTY_CATCH)) {
      warnAt('L4', m.index, 'empty catch swallows the error (fix: log it, e.g. log.warn("telemetry.write_failed", "...", { cause: "bug", error }), or rethrow)');
    }
  }
  return { fails, warns, workers: entries.length, server };
}

export function main(root = process.cwd()) {
  let res;
  try { res = lint(root); } catch (e) {
    // A fixed category only: an exception message could carry input text.
    console.log(`standards: FAIL [logging/lint] lint could not run (${e && e.code === 'NOT_GIT' ? 'not a git checkout' : 'internal error'})`);
    return 1;
  }
  const { fails, warns } = res;
  for (const l of [...fails, ...warns]) console.log(l);
  if (fails.length) console.log(`standards: logging: ${fails.length} finding(s)${warns.length ? `, ${warns.length} warning(s)` : ''}`);
  else console.log(`standards: [logging/lint] OK${warns.length ? ` with ${warns.length} warning(s)` : ''}`);
  return fails.length ? 1 : 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exitCode = main(process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
