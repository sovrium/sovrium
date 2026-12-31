# Testing Pyramid

> A project should have many fast unit tests, fewer integration tests, and only a small number of UI/end-to-end tests.

**Attribution**: Mike Cohn, _Succeeding with Agile_ (2009).

## What it says

Tests at lower levels (units) are fast, deterministic, and cheap to maintain. Tests at higher levels (UI/E2E) are slow, flaky, and expensive. Inverting the pyramid (the "ice-cream cone" anti-pattern) produces brittle, slow test suites that lose value over time.

## When it applies

- Most application codebases with logic to test.
- CI pipelines where total test runtime matters.

## When it does NOT apply (or applies differently)

- **Testing Trophy** (Kent C. Dodds, 2018) — argues for more integration and fewer pure unit tests in modern UI work. This is what Sovrium adopts.
- Tools whose surface IS the UI (CLI tools, browser extensions) — E2E may dominate appropriately.

## Examples

- **Generic**: A team writes 200 Selenium UI tests, 30 unit tests, and the suite takes 90 minutes per PR. Failures are rarely-real bugs, mostly flake.
- **Sovrium**: Sovrium uses the **Testing Trophy** (ADR-010) — domain layer 93.4% covered by unit tests; presentation/application validated by E2E (locator assertions; the ARIA and visual snapshots that played this role were deleted on 2026-09-07 for the design-system redesign and are rebuilt after it). The pyramid's spirit (cheap-fast-many at the bottom) is preserved with a different middle layer.

## Related laws

- [Pesticide Paradox](pesticide-paradox.md) — even good test pyramids decay if not refreshed.
- [Goodhart's Law](goodharts-law.md) — coverage % as a target Goodharts the pyramid.
- [Linus's Law](linus-law.md) — tests are a form of inspection but no substitute for human review.

## How agents should apply this

When proposing or writing tests, push the test as low in the pyramid as possible without losing realism. If the test only makes sense at the UI level, write it there — but don't default to E2E because it "covers everything." For Sovrium specifically, follow the Testing Trophy guidance in `@docs/architecture/decisions/010-testing-trophy-strategy.md`.
