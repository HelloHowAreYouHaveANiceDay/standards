// Build native artifacts independently of profile releases and follower sync.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [, , output, ...selected] = process.argv;
if (!output) throw new Error('Usage: node builder/package.mjs NEW_DIRECTORY [windows-amd64 darwin-arm64 ...]');
const dir = resolve(output);
const targets = selected.length ? selected : [process.platform + '-' + ({ x64: 'amd64' }[process.arch] ?? process.arch)];
const builds = targets.map((target) => {
  const platform = target.replace(/^win32-/, 'windows-');
  if (!/^(windows|darwin|linux)-(arm64|amd64)$/.test(platform)) throw new Error('Unsupported target');
  return platform;
});
mkdirSync(dir);
const sums = [];
for (const platform of new Set(builds)) {
  const [GOOS, GOARCH] = platform.split('-');
  const name = platform + '/bim-builder' + (GOOS === 'windows' ? '.exe' : '');
  mkdirSync(join(dir, platform));
  execFileSync('go', ['build', '-buildvcs=false', '-trimpath', '-ldflags=-s -w', '-o', join(dir, name), '.'], {
    cwd: here, env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: '0' }, stdio: 'inherit',
  });
  const hash = createHash('sha256').update(readFileSync(join(dir, name))).digest('hex');
  sums.push(hash + '  ' + name);
  console.log(name, hash);
}
writeFileSync(join(dir, 'SHA256SUMS'), sums.join('\n') + '\n');
