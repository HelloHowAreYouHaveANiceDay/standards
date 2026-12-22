import fs from 'node:fs';
import path from 'node:path';

export const fixture = {
  id: 'repo-privacy', profiles: ['base@1.0.1', 'repo-privacy@1.0.0'],
  files: { 'sample.json': '{"owner":"Manager 01"}\n' },
  inject(dir, h) {
    fs.writeFileSync(path.join(dir, 'dump.sqlite.gz'), 'synthetic');
    h.git('add', 'dump.sqlite.gz');
    const r = h.check();
    h.step(r.code === 1 && r.out.includes('repo-privacy/database'), 'staged backup blocked', r.out);
    h.git('rm', '-f', 'dump.sqlite.gz');
  },
};
