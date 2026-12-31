# Goodhart's Law

> When a measure becomes a target, it ceases to be a good measure.

**Attribution**: Charles Goodhart, British economist (1975). Popular paraphrase by Marilyn Strathern.

## What it says

The moment you tie incentives or pressure to a metric, people optimize for the metric rather than the underlying goal it was meant to capture. The metric stops measuring what you cared about.

## When it applies

- KPIs, OKRs, performance reviews tied to numeric targets.
- Code-quality metrics used as gates (coverage %, line counts, ESLint error counts).
- "Velocity" or "story points per sprint" as team performance signals.

## When it does NOT apply

- Diagnostic metrics observed without pressure to move them.
- Metrics that _are_ the goal (latency budget for a real-time system, error rate for a payment processor).

## Examples

- **Generic**: A team mandated to "increase test coverage to 90%" writes vacuous tests that touch lines without asserting behavior.
- **Sovrium**: Domain-layer coverage at 93.4% is meaningful only because it co-exists with the Testing Trophy strategy (ADR-010). Forcing 93% across all layers would Goodhart the metric — agents would write low-value tests just to satisfy the gate.

## Related laws

- [Gilb's Law](gilbs-law.md) — the productive counter-balance — measure things, but carefully.
- [Pareto Principle](pareto-principle.md) — focus on the metrics that drive 80% of the outcome.
- [Hyrum's Law](hyrums-law.md) — once a metric is observable, it becomes depended on.

## How agents should apply this

When proposing a new metric, gate, or quality threshold, ask: "What will people do when this becomes a target?" If the answer is "game it" or "write filler," propose a different metric or use the metric diagnostically only. Resist suggesting numeric thresholds without naming the underlying behavior they're proxying for.
