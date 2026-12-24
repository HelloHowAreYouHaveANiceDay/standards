import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const profiles = fileURLToPath(new URL('../src/profiles/', import.meta.url));
const policyPath = (profile) => path.join(profiles, profile, '.standards', ...(profile === 'base' ? [] : [profile]), 'RULES.md');
const policy = (profile) => fs.readFileSync(policyPath(profile), 'utf8');
const requires = (profile, patterns) => {
  const text = policy(profile);
  for (const pattern of patterns) assert.match(text, pattern, `${profile}: missing local decision ${pattern}`);
};

test('analytics decisions are local: geo granularity, consent and coordinator admin boundary', () => {
  requires('analytics-web', [
    /finer value needs an owner decision/,
    /cf\.country.*cf\.regionCode.*cf\.metroCode/,
    /cf\.city.*cf\.postalCode/,
    /target_state.*county_fips.*ZIP5/,
    /in memory.*coordinates.*discard/s,
    /EU\/EEA\/UK\/CH.*browser time zone/,
    /Inside.*denied.*no person id.*no replay.*in memory/,
    /Outside.*granted.*per tab/,
    /Storing anything on the device.*banner first/,
    /coordinator.*GA4.*admin writes.*never in a PR/s,
  ]);
});

test('Firebase manual review and conditional backup deferral are local', () => {
  requires('firebase-web', [
    /demo-\*/,
    /custom claims.*only by the Admin SDK/,
    /Cross-document invariants.*functions in a transaction/,
    /validate input at entry.*refuse unknown fields/,
    /does this user exist/,
    /rate-limited or batched/,
    /no sequential IDs.*cursors not offsets/,
    /index exemptions.*TTL.*sensitive/s,
    /owner accepts.*risk.*paying customers/s,
    /"backups": "deferred"/,
    /Any other value.*required/,
  ]);
});

test('Stripe manual decisions are local, with live owner approval and sandbox scope intact', () => {
  requires('stripe', [
    /one key per capability.*shared across products/,
    /never widens the shared/,
    /Preview, dev and CI use sandbox keys only/,
    /raw.*body.*before parsing/,
    /failed verification returns 400.*changes nothing/,
    /idempotent.*session or payment-intent/,
    /metadata\[property\].*line-item price/,
    /routing, not security/,
    /owner approval for live changes/,
    /harness.*not.*worker/s,
  ]);
});

test('UI manual decisions preserve named owner approval and exact no-visible-change exception', () => {
  requires('ui-kit', [
    /Every new or changed mark, spot colour or name needs libo or pyline's approval on the generated brand page/,
    /two directions.*owner picks one/s,
    /Codifying an existing mark.*moving files into `design\/brand\/`.*recolouring to token values with no visible change/s,
    /needs no review.*before\/after screenshots of the header and favicon/s,
    /changing one needs an evidence-based reason and an owner decision/,
    /16px.*one colour/s,
    /weight.*state/i,
    /320x568.*844x390/s,
  ]);
});

test('new local policies start with an explicit read trigger', () => {
  for (const name of ['ci-local', 'cost-table', 'go-base', 'go-strict', 'release-local', 'sdlc-docs']) {
    assert.match(policy(name).split('\n\n')[1], /^Read before /, name);
  }
});

test('ci-local preserves manifest-only automation and the narrow trusted approval gate', () => {
  requires('ci-local', [
    /check-manifest.*only/s,
    /minimums by default.*exact: true/s,
    /signatures, tree, toolchain.*OS coverage/,
    /explicit OS list requires all listed OSes/,
    /approval gate covers changes under `\.standards\/ci-local` only/,
    /`ci\/suites.json`, `ci\/scripts\/\*\*` and `\.github\/\*\*` are not gated/,
    /only a trusted caller's `--approved`/,
    /must not self-approve/,
    /codehost side effects for the authorized harness/,
  ]);
});

test('cost estimates cannot silently substitute guessed prices or unmeasured billing', () => {
  requires('cost-table', [
    /does not fetch vendor pages or prove/,
    /USD per million tokens/,
    /source.*checked.*YYYY-MM-DD/,
    /exact ID.*exact alias.*unknown IDs throw/s,
    /never a guessed or max-rate fallback/,
    /shadow_multiplier.*not measured subscription billing/,
    /usd_per_min: 0.*measured: false/,
  ]);
});

test('Go policies distinguish ratchet scope, generated config and exact strict exemptions', () => {
  for (const name of ['go-base', 'go-strict']) {
    requires(name, [/go vet/, /gofmt -l/, /--new-from-merge-base=origin\/main/, /enough.*history/, /not proof/, /Never hand-edit generated/, /\.golangci.local.yml/, /linter.*reason/s]);
  }
  requires('go-base', [/correctness-focused/, /alternative broader selection/]);
  requires('go-strict', [/G107, G204, G304, G301, G306, G115 and G703/, /`_test.go`.*`errcheck`, `gosec` and `bodyclose`/, /`main.go`.*`gosec`/, /QF1005/, /do not authorize unsafe input handling/]);
});

test('release-local separates configuration checks, credentials and irreversible publication', () => {
  requires('release-local', [
    /gate validates configuration only/,
    /HEAD at the tag's commit/,
    /green `ci verify --sha <commit>`/,
    /harness-provided `GH_TOKEN`/,
    /secrets: false.*do not add that exception/s,
    /--dry-run.*still executes build steps/,
    /Post hooks run AFTER publication/,
    /post-failed.*release IS published/,
  ]);
});

test('SDLC binding scope and self-approval limits are available without scaffold', () => {
  requires('sdlc-docs', [
    /Decided, ACs and Out are binding.*Out items are hard no-gos/,
    /How it works is guidance/,
    /WHAT changes.*\[must\] AC.*human-blocked; do not guess/s,
    /Never self-approve.*never set a spec to approved, change appetite or edit an approved spec's body/,
    /Factory workers supply these result notes.*do not create\/edit PRs or perform codehost actions/,
    /does not judge prose, AC coverage, actual owner approval, tracker state or spend/,
    /Normal sync\/apply.*does not refresh that active block/,
  ]);
});

test('every source profile has nonempty conventional local policy', () => {
  const names = fs.readdirSync(profiles, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  assert.ok(names.length > 0);
  const missing = names.filter((name) => !fs.existsSync(policyPath(name)));
  assert.deepEqual(missing, [], 'source profiles missing local RULES.md');
  for (const name of names) {
    assert.match(policy(name), /^# .+\n\n\S/m, `${name}: title and scope paragraph required`);
    assert.ok(policy(name).trim().length > 100, `${name}: policy must not be a stub`);
  }
});
