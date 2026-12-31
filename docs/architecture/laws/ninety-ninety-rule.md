# The Ninety-Ninety Rule

> The first 90% of the code accounts for the first 90% of development time. The remaining 10% accounts for the other 90% of development time.

**Attribution**: Tom Cargill, Bell Labs (cited in Jon Bentley's _Programming Pearls_, 1985).

## What it says

The "almost done" phase is deceptively long. Edge cases, error handling, polish, integration, deployment, and the unforeseen problems of real users consume as much time as the original feature build.

## When it applies

- Almost all software projects.
- Especially: features touching auth, payments, internationalization, accessibility, error states, async failure modes.

## When it does NOT apply

- True throwaways and one-off scripts.
- Pure refactors with full test coverage and no behavior change.

## Examples

- **Generic**: "I built the form in an afternoon!" — then spends a week on validation, error states, mobile layout, accessibility, and the API contract.
- **Sovrium**: TDD specs with a happy-path `@spec` test pass quickly. The full `@regression` test (combining all use cases via `test.step()`) is where the second 90% lives — edge cases, rollback, permission denials, concurrent agents.

## Related laws

- [Hofstadter's Law](hofstadters-law.md) — same observation, different framing.
- [Parkinson's Law](parkinsons-law.md) — explains where the expansion goes if no deadline.
- [Pareto Principle](pareto-principle.md) — 20% of cases drive 80% of the remaining work.

## How agents should apply this

When a user says "I'm almost done with X" or asks for an estimate on a "small" remaining piece, double the estimate. When writing implementation plans, list the second-90% items explicitly: error states, edge cases, deployment, observability — not just the happy path.
