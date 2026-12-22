const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const passthrough = new Set([
  'base', 'repo-gate', 'sdlc-docs', 'ci-local', 'release-local', 'c-base',
  'pwsh-base', 'python-base', 'ruby-base', 'analytics-web', 'logging', 'repo-privacy',
  'firebase-web', 'stripe', 'mcp-connector', 'ui-kit', 'ui-audit', 'cost-table',
]);
const variants = [
  ['go', 'mode', [['go-base', 'standard'], ['go-strict', 'strict']]],
  ['typescript', 'preset', [
    ['ts-base', 'plain'], ['react-ts', 'react'], ['vue-ts', 'vue'],
    ['next-ts', 'next'], ['astro-ts', 'astro'],
  ]],
];
const overlays = [
  ['dotnet', 'dotnet-base', 'dotnet-addin', 'addin'],
  ['rust', 'rust-base', 'rust-unsafe', 'unsafe'],
  ['github-actions', 'gha-base', 'ci-base', 'selfHosted'],
];
const recognized = new Set([
  ...passthrough,
  ...variants.flatMap(([, , choices]) => choices.map(([name]) => name)),
  ...overlays.flatMap(([, base, overlay]) => [base, overlay]),
]);
const sortedObject = (entries) => Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

/** Pure legacy inspection report: source pins are evidence, never target versions. */
export function planLegacy(manifest, hasVendor) {
  if (manifest === undefined) {
    return {
      status: hasVendor ? 'review' : 'empty', sources: {}, components: {},
      reasons: hasVendor ? ['partial: vendored content without manifest'] : [],
    };
  }
  if (!isObject(manifest) || !Object.hasOwn(manifest, 'profiles') || !isObject(manifest.profiles)) {
    return { status: 'review', sources: {}, components: {}, reasons: ['malformed: manifest requires a profiles object'] };
  }

  const reasons = new Set();
  const sources = new Map();
  const components = new Map();
  if (!hasVendor) reasons.add('partial: manifest without vendored content');
  for (const key of Object.keys(manifest).sort()) {
    if (key === 'profiles') continue;
    if (key === 'kit') {
      if (typeof manifest.kit !== 'string' || manifest.kit.length === 0) reasons.add('invalid kit');
    } else {
      reasons.add(`unsupported manifest field: ${key}`);
    }
  }
  for (const name of Object.keys(manifest.profiles).sort()) {
    const pin = manifest.profiles[name];
    if (typeof pin !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+(?![\s\S])/.test(pin)) {
      reasons.add(`invalid pin: ${name}`);
      continue;
    }
    sources.set(name, pin);
    if (passthrough.has(name)) components.set(name, {});
    if (!recognized.has(name)) reasons.add(`unsupported profile: ${name}`);
  }
  if (!sources.has('base') || sources.get('base') === '1.0.0') reasons.add('base requires review');
  for (const [group, option, choices] of variants) {
    const selected = choices.filter(([name]) => sources.has(name));
    if (selected.length > 1) reasons.add(`ambiguous group: ${group}`);
    else if (selected.length === 1) components.set(group, { [option]: selected[0][1] });
  }
  for (const [group, base, overlay, option] of overlays) {
    if (sources.has(base)) components.set(group, { [option]: sources.has(overlay) });
    else if (sources.has(overlay)) reasons.add(`incomplete group: ${group}; ${overlay} requires ${base}`);
  }
  if (sources.has('gha-base') || sources.has('ci-base')) reasons.add('github-actions requires workflow presence review');
  if (sources.has('release-local') && !sources.has('ci-local')) reasons.add('release-local requires ci-local');
  return {
    status: reasons.size ? 'review' : 'mapped',
    sources: sortedObject([...sources]),
    components: sortedObject([...components]),
    reasons: [...reasons].sort(),
  };
}
