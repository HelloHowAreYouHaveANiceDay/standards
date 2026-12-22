// Never emit paths, matched text, or git diagnostics; any of them can contain PII.
import { execFileSync } from 'node:child_process';

import { readFileSync } from 'node:fs';
const rules = {
  slack: /\b[UWCTG]0[A-Z0-9]{9,11}\b/,
  email: /[\w.+-]@(?:gmail|googlemail|yahoo|icloud|outlook|hotmail|protonmail)\.com\b/i,
  home: /(?:\/(?:Users|home)\/|[a-z]:[\\/]+Users[\\/]+)(?!Public\b|runner\b|example\b|user\b)[\w.-]+[\\/]/i,
  account: /["'](?:owner|manager|account|user)_?(?:id)?["']\s*:\s*["']\{?(?!00000000-)[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b/i,
  profile: /profiles\.sports\.yahoo\.com\/user\/[\w-]+/i,
};
function git(args, input) {
  return execFileSync('git', args, { input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024 });
}
function normalize(s) {
  return s.normalize('NFKC').toLowerCase().replace(/&#0*39;|&#x0*27;|&apos;|’/g, "'").replace(/&amp;/g, '&');
}
function scan() {
  const args = process.argv.slice(2);
  if (args.length && args.join(' ') !== '--terms-stdin') throw Error();
  const terms = args.length ? normalize(readFileSync(0, 'utf8')).split(/\r?\n/).map(x => x.trim()).filter(Boolean) : [];
  if (args.length && !terms.length) throw Error();
  const numeric = new Set(terms.filter(t => /^\d+$/.test(t)));
  const labels = terms.filter(t => !numeric.has(t));
  const index = git(['ls-files', '--stage', '-z', '--full-name', '--', ':/']).toString().split('\0').filter(Boolean);
  if (!index.length) throw Error();
  const files = index.map((entry, i) => {
    const match = /^(\d+) ([\da-f]+) 0\t(.*)$/s.exec(entry);
    if (!match) throw Error();
    return { mode: match[1], oid: match[2], name: match[3], number: i + 1 };
  }).filter(f => f.mode !== '160000');
  // Read the staged blobs, never symlink targets or unstaged edits. Bound batch memory.
  const sizes = git(['cat-file', '--batch-check=%(objectsize)'], files.map(f => f.oid + '\n').join('')).toString().trim().split('\n');
  if (sizes.length !== files.length || sizes.some(s => !/^\d+$/.test(s))) throw Error();
  let count = 0;
  for (let start = 0; start < files.length;) {
    let end = start, bytes = 0;
    do { bytes += Number(sizes[end++]); } while (end < files.length && bytes + Number(sizes[end]) < 16 * 1024 * 1024 && end - start < 500);
    const batch = files.slice(start, end);
    const buf = git(['cat-file', '--batch'], batch.map(f => f.oid + '\n').join(''));
    let pos = 0;
    for (const { oid, name, number } of batch) {
      const size = Number(sizes[start++]);
      const nl = buf.indexOf(10, pos);
      if (nl < 0 || buf.toString('ascii', pos, nl) !== `${oid} blob ${size}` || buf[nl + size + 1] !== 10) throw Error();
      const data = buf.subarray(nl + 1, nl + 1 + size);
      pos = nl + size + 2;
      const report = rule => { count++; console.log(`FAIL [repo-privacy/${rule}] index entry ${number}`); };
      if (/\.(?:db|sqlite3?|duckdb|sql\.dump)(?:-(?:shm|wal|journal))?(?:\.(?:gz|bz2|xz|zip|zst))?$/i.test(name) || data.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) report('database');
      const text = name + '\n' + (data.includes(0) ? '' : data.toString());
      for (const [rule, pattern] of Object.entries(rules)) if (pattern.test(text)) report(rule);
      if (terms.length) {
        const canonical = normalize(text);
        if (labels.some(t => canonical.includes(t)) ||
            (numeric.size && Array.from(canonical.matchAll(/\d+/g)).some(m => numeric.has(m[0])))) report('private-term');
      }
    }
  }
  console.log(`repo-privacy: ${files.length} entries, ${count} findings`);
  if (count) process.exitCode = 1;
}
try { scan(); } catch { console.error('repo-privacy: incomplete index scan'); process.exitCode = 2; }
