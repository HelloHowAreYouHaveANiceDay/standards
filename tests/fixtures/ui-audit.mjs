// ui-audit fixture: the profile vendors audit.mjs, RULES.md and the template, and adds no check.mjs command, so the
// gate stays green with no Playwright installed and even with a broken design/audit.json (the audit is not a gate).
import fs from 'node:fs';
import path from 'node:path';

const CONFIG = '{\n  "site": "fixture.example",\n  "bases": { "preview": "https://preview.fixture.example" },\n  "steps": [{ "id": "landing", "url": "/" }]\n}\n';

export const fixture = {
  id: 'ui-audit',
  profiles: ['base@1.0.0', 'ui-audit@1.0.0'],
  files: { 'design/audit.json': CONFIG },
  inject: (dir, h) => {
    for (const f of ['audit.mjs', 'RULES.md', 'check.json', 'templates/audit.json']) {
      h.step(fs.existsSync(path.join(dir, '.standards/ui-audit', f)), `ui-audit: vendors .standards/ui-audit/${f}`);
    }
    fs.writeFileSync(path.join(dir, 'design/audit.json'), '{ not json');
    h.git('add', '-A');
    const r = h.check();
    h.step(r.code === 0, 'ui-audit: a broken design/audit.json does not fail check.mjs (audit.mjs is not a gate)', r.out);
    fs.writeFileSync(path.join(dir, 'design/audit.json'), CONFIG);
    h.git('add', '-A');
  },
};
