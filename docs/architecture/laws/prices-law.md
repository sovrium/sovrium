# Price's Law

> The square root of the total number of participants does 50% of the work.

**Attribution**: Derek J. de Solla Price, science historian, 1963.

## What it says

In any creative or productive group, output is wildly unequal. With 100 contributors, ~10 produce half the output. With 10,000 contributors, ~100 produce half. The distribution is a power law, not a normal one.

## When it applies

- Open-source projects (commit counts, issue triage).
- Engineering teams (high-impact PRs concentrate in a few authors).
- Internal documentation contributions, code review participation.

## When it does NOT apply

- Strictly regulated workflows where output per worker is capped.
- Small teams (n < ~5) — the square root math breaks down.

## Examples

- **Generic**: In a 25-person engineering org, ~5 engineers produce half the meaningful output. This is normal, not a failure mode.
- **Sovrium**: Among ~56 documented laws, the 10-12 most-cited (Conway, DRY, YAGNI, Hyrum, Pareto, etc.) will likely cover 80% of agent references. Optimize the README index for those.

## Related laws

- [Pareto Principle](pareto-principle.md) — same shape (uneven distribution), different framing.
- [Ringelmann Effect](ringelmann-effect.md) — explains some of why the bottom contributors disengage.
- [Bus Factor](bus-factor.md) — Price's Law implies most projects have a low bus factor by default.

## How agents should apply this

Don't assume work will be evenly distributed. When designing process or doc structure, optimize for the heavy-contributor path. When triaging metrics, expect a long tail and resist policies that try to "level" output — they punish the productive few.
