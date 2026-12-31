# Technical Debt

> Technical debt is everything that slows us down when developing software.

**Attribution**: Ward Cunningham (1992 OOPSLA), originally as a financial metaphor for taking shortcuts to ship faster.

## What it says

Like financial debt, technical debt has principal (the shortcut taken) and interest (every future change costing more because of it). Some debt is strategic (deliberately taken, with a payback plan); some is accidental (unrecognized, accumulating silently).

## Four quadrants (Martin Fowler):

- **Reckless + Deliberate**: "We don't have time for design."
- **Reckless + Inadvertent**: "What's layering?"
- **Prudent + Deliberate**: "We must ship now and deal with consequences."
- **Prudent + Inadvertent**: "Now we know how we should have done it."

## When it applies

- Always. No real codebase is debt-free.

## When it does NOT apply

- Pure greenfield in a brand-new domain you understand perfectly. (Doesn't exist.)

## Examples

- **Generic**: Skipping tests to ship a launch. The "interest" is every future bug that tests would have caught, paid in incident response time.
- **Sovrium**: TDD discipline (RED → GREEN → REFACTOR) and the codebase-refactor-auditor agent are the structural debt-management approach. New features pay down adjacent debt as they go.

## Related laws

- [Boy Scout Rule](boy-scout-rule.md) — continuous small repayments.
- [Broken Windows Theory](broken-windows-theory.md) — what unmanaged debt looks like in practice.
- [Premature Optimization](premature-optimization.md) — the inverse — sometimes "debt" is correctly chosen.

## How agents should apply this

When taking a shortcut, name it as debt and propose the payback condition: "This is debt — pay back when X." When refactoring, distinguish principal (one-time fix) from interest (ongoing cost reduction) so the user can prioritize. Don't moralize about debt — sometimes shipping with debt is correct.
