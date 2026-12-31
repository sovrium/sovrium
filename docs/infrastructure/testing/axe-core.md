# axe-core - Automated Accessibility Sweep for E2E Specs

## Overview

**Package**: `@axe-core/playwright`
**Version**: 4.14.1 (exact pin; pulls `axe-core` 4.14.x through its `~4.14.0` range, held by `bun.lock`)
**Purpose**: Runs the axe-core accessibility rule engine inside a Playwright page and returns the WCAG violations it finds. Sovrium uses it as the automated half of an RGAA 4.1 conformance gate.
**Scope**: dev/test only. It is a `devDependency`, imported from `specs/` and never from `src/`, so it is not in the production closure and never ships in the binary, the container or the desktop app.
**License**: MPL-2.0 (both `@axe-core/playwright` and `axe-core`). No hand-written notice is needed: `Third-Party License Drift` and `sovrium licenses` cover the production closure only, and this package is not in it.

## Why it exists

RGAA 4.1, the French public-sector accessibility standard, is built on WCAG 2.1 level AA. Part of its criteria can be checked mechanically (contrast, names on controls and images, form labels, landmark and heading structure, `lang`, ARIA validity), and the rest needs a human. axe-core covers the mechanical part with a near-zero false-positive policy, so a red result is a real defect rather than noise.

The consumer is the RGAA sweep spec, `specs/accessibility/rgaa-sweep.spec.ts`, which visits the rendered surfaces and fails on any violation tagged WCAG 2 A/AA or WCAG 2.1 AA. A green sweep is evidence for the automatable criteria only: it never claims RGAA conformance on its own, and the manual criteria stay a manual audit. The standard itself (WCAG 2.1 AA as the target, RGAA 4.1 as the method, what the engine and the operator each owe) is recorded in [ADR-058](../../architecture/decisions/058-accessibility-standard-wcag-21-aa-and-rgaa.md).

## Usage

```typescript
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures'

test('page has no WCAG 2.1 AA violations', async ({ page }) => {
  await page.goto('/')

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze()

  expect(results.violations).toEqual([])
})
```

| API                                         | Use                                                                                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `new AxeBuilder({ page })`                  | Bind the engine to a Playwright `Page`. The axe source is injected into every frame at `analyze()` time                                |
| `.withTags([...])`                          | Restrict the run to rules carrying those tags. Sovrium's gate uses exactly `['wcag2a', 'wcag2aa', 'wcag21aa']`                         |
| `.include(selector)` / `.exclude(selector)` | Narrow or widen the scanned region (for example, exclude a third-party embed the app does not control)                                 |
| `.disableRules([...])`                      | Switch a rule off. Each use needs a written reason at the call site, and a rule disabled to make the gate green is a defect, not a fix |
| `.analyze()`                                | Returns `{ violations, passes, incomplete, inapplicable }`. Gate on `violations`; `incomplete` items need a human and are not failures |

**Assert on a projection, not the raw objects**, when a test needs a readable failure: mapping `violations` to `{ id, impact, nodes: nodes.map((n) => n.target) }` before `expect` gives a diff that names the rule and the selector instead of a wall of HTML.

**Scan after the page has settled.** Run `analyze()` once hydration and any lazy island have finished, otherwise the scan reads a transient DOM. Wait on the element the page is about (a heading, a landmark) rather than on a timeout.

## Integration points

| Component                                                | Relation                                                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright (`docs/infrastructure/testing/playwright.md`) | Peer: `@axe-core/playwright` declares `playwright-core >= 1.0.0` and drives the same browser the spec already runs                                       |
| E2E scope rule (`.claude/rules/e2e-scope.md`)            | The sweep spec is an ordinary spec under `specs/accessibility/`; run it scoped (`bun test:e2e -- specs/accessibility/rgaa-sweep.spec.ts`) like any other |
| Knip                                                     | Seen as used through its import in `specs/`; a devDependency nothing imports is reported as unused                                                       |

## Upgrading

- Keep the exact pin. A new axe-core minor adds or tightens rules, so a bump can turn the sweep red without any product change: bump on purpose, run the sweep spec, and treat new violations as findings to route, not as a reason to disable rules.
- `@axe-core/playwright` pins `axe-core` with a tilde range, so the engine moves only on a deliberate bump of the wrapper (or a patch release within the same minor).
- Update the version line above and the row in `docs/infrastructure/dependency-sustainability.md` in the same change-set.

## Troubleshooting

| Symptom                                              | Cause / fix                                                                                                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `violations` empty but a known defect is on the page | The tag filter excludes the rule (for example a `best-practice`-only rule), or the element was not rendered when `analyze()` ran. Check `results.inapplicable` and wait for the element first |
| Violation inside an iframe the app does not own      | `.exclude('<iframe selector>')` with a reason; the third party is out of the gate's scope                                                                                                     |
| Results differ between local and CI                  | Contrast and layout-dependent rules read computed styles: a missing font or a different viewport changes them. Pin the viewport in the spec                                                   |

## References

- axe-core rule descriptions: https://dequeuniversity.com/rules/axe/4.14
- `@axe-core/playwright`: https://github.com/dequelabs/axe-core-npm/tree/develop/packages/playwright
- RGAA 4.1 criteria: https://accessibilite.numerique.gouv.fr/methode/criteres-et-tests/
