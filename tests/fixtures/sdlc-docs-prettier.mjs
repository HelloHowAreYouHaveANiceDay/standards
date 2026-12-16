// Check all templates with default Prettier options, then the scaffold through a real ts-base follower gate.
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT, walk } from '../helpers.mjs';
import { fixture as tsBase } from './ts-base.mjs';

export const fixture = {
  id: 'sdlc-docs-prettier',
  profiles: [...tsBase.profiles, 'sdlc-docs@1.3.1'],
  files: tsBase.files,
  prepare: (dir, h) => {
    if (!tsBase.prepare(dir, h)) return false;
    const prettier = path.join(dir, 'node_modules/prettier/bin/prettier.cjs');
    for (const profile of ['src/profiles/sdlc-docs', 'profiles/sdlc-docs/1.3.1']) {
      const templates = path.join(KIT_ROOT, profile, '.standards/sdlc-docs/templates');
      const files = Object.keys(walk(templates)).map(file => path.join(templates, file));
      const r = h.node([prettier, '--check', '--no-config', '--no-editorconfig', ...files], { cwd: dir });
      h.step(r.code === 0, `${profile}: every template passes default prettier@3.10.0 --check`, r.out);
    }
    const scaffold = h.node(['.standards/sdlc-docs/docs.mjs', '--scaffold'], { cwd: dir });
    h.step(scaffold.code === 0, 'scaffold into a ts-base follower', scaffold.out);
    // The template itself is exempt from R1; a real draft spec makes the follower complete.
    const spec = fs.readFileSync(path.join(dir, 'docs/specs/0000-template.md'), 'utf8');
    fs.writeFileSync(path.join(dir, 'docs/specs/0001-fixture.md'), spec.replace('id: 0000', 'id: 0001'));
    return scaffold.code === 0;
  },
};
