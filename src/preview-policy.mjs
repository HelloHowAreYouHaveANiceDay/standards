import { previewFiles } from './preview-files.mjs';

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}

function modes({ installation, policy }) {
  const ids = installation.expected.checks;
  if (!exactKeys(policy, ids)) throw new Error();
  return new Map(ids.map((id) => {
    const mode = policy[id];
    if (!exactKeys(mode, ['severity', 'hosts'])
      || !['required', 'advisory'].includes(mode.severity)
      || !Array.isArray(mode.hosts) || mode.hosts.length === 0
      || mode.hosts.some((host) => host !== 'macos' && host !== 'windows')
      || new Set(mode.hosts).size !== mode.hosts.length) throw new Error();
    return [id, { severity: mode.severity, hosts: [...mode.hosts].sort() }];
  }));
}

/** Pair fixture file deltas with policy changes, reporting reduced requirements. */
export function previewPolicy(before, after) {
  try {
    if (!exactKeys(before, ['installation', 'policy'])
      || !exactKeys(after, ['installation', 'policy'])) throw new Error();
    const files = previewFiles(before.installation, after.installation);
    const previous = modes(before);
    const next = modes(after);
    const checks = [];
    for (const id of [...new Set([...previous.keys(), ...next.keys()])].sort()) {
      const before = previous.get(id) ?? null;
      const after = next.get(id) ?? null;
      if (before && after && before.severity === after.severity
        && before.hosts.length === after.hosts.length
        && before.hosts.every((host, index) => host === after.hosts[index])) continue;
      const reduced = before !== null && (after === null
        || (before.severity === 'required' && after.severity === 'advisory')
        || before.hosts.some((host) => !after.hosts.includes(host)));
      checks.push({ id, before, after, reduced });
    }
    return { files, checks };
  } catch {
    throw new Error('Unable to preview policy');
  }
}
