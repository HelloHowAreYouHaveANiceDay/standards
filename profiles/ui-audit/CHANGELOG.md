# ui-audit

Funnel visual audit across screen sizes (spec: wiki `projects/spec--funnel-visual-audit.md`). One zero-dependency
runner, `audit.mjs`, drives the follower's own Playwright through the funnel steps in `design/audit.json` at the D6
screen list, computes layout and money-path checks per step x size without pixel baselines, and writes `results.json`,
outlined screenshots and a contact sheet (HTML + PDF). Not a `check.mjs` gate (needs a browser and the network).
Pairs with ui-kit (1.3.0 adds the `data-ui-role` names it reads).

## 1.0.0

- First release (spec slice 1, AC1-AC6, AC9). Checks C1 overflow, C2 collision (WARN), C3 protrusion / clipped text
  (WARN), C4 tap size against the pack's `--ui-size-touch-min` (inline text links 24 px; offer CTAs never exempt),
  C5 axe-core `target-size` when the follower has axe-core, C6 sticky bar <= 15% and hidden under the open panel
  (WARN), C7 CLS <= 0.1 per step, C8 no long task > 50 ms in the 1 s after the offer tap at 4x CPU on phones, money
  path M1-M5 (offer in reach, price with every CTA, one consistent price, panel heading above the payment form,
  payment frame fits), R1 required roles, E1 step errors.
- Report-only: exit 0 unless `--strict` (then 1 on a money-path failure); exit 2 on a run error or a hidden page.
- Never pays: Stripe confirm calls aborted, the payment iframe only measured and masked, Checkout Session ids from
  the site's checkout API listed as `sessions_to_expire` (optional operator `expireCommand`; the runner holds no key);
  checkout steps against live require `checkout.expireSessions: true`.
- `--sweep`: C1-C3 every 8 px from 320 to 1440 on steps flagged `sweep`.
- Template `templates/audit.json`; schema and run rules in RULES.md.
