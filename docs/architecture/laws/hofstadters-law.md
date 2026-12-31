# Hofstadter's Law

> It always takes longer than you expect, even when you take into account Hofstadter's Law.

**Attribution**: Douglas Hofstadter, _Gödel, Escher, Bach_ (1979).

## What it says

Estimation is structurally biased toward optimism, and even self-aware adjustment cannot fully correct for it. There are unknown unknowns, and the act of building reveals them — but only after you've committed to the timeline.

## When it applies

- Any non-trivial software estimate.
- Especially: integrations, migrations, anything involving external systems, anything you've never done before.

## When it does NOT apply

- Truly repeatable mechanical work where prior runs give a calibrated baseline.

## Examples

- **Generic**: "This refactor will take 2 days." Two weeks later, the refactor has surfaced three latent bugs and an architectural inconsistency that needed to be fixed first.
- **Sovrium**: A "small" spec that touches authorization or theming usually pulls in adjacent concerns (CSS recompilation, layer enforcement, snapshot updates). Plan for the second-order work explicitly.

## Related laws

- [Ninety-Ninety Rule](ninety-ninety-rule.md) — describes where the unexpected time goes.
- [Parkinson's Law](parkinsons-law.md) — the opposite failure mode (work expands when there's slack).
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — a deeper explanation of why estimates miss.

## How agents should apply this

When asked for an estimate or plan, decompose into the smallest verifiable steps and double the rough total. Surface the unknowns explicitly: "this assumes X, Y, Z are unchanged." Never give a single-number estimate without a confidence range.
