# Premature Optimization (Knuth's Optimization Principle)

> Premature optimization is the root of all evil.

**Attribution**: Donald Knuth, "Structured Programming with go to Statements" (1974). Often quoted out of context — Knuth's full sentence: "We should forget about small efficiencies, say about 97% of the time: premature optimization is the root of all evil. Yet we should not pass up our opportunities in that critical 3%."

## What it says

Optimizing code before you know it's a bottleneck wastes effort and creates complexity that obscures the actual hot path. Profile first; optimize second; only optimize the 3% that measurably matters.

## When it applies

- Designing a system before any production data exists.
- "Just in case" caching, indexing, or memoization.
- Micro-optimizations (manual loop unrolling, bit tricks) on non-hot code.

## When it does NOT apply

- Algorithms with clearly worse asymptotic complexity (O(n²) where O(n log n) is trivial) — those aren't "premature," they're just better designs.
- Latency budgets where the requirement is known up front (e.g., real-time systems).

## Examples

- **Generic**: Adding a Redis cache to a query that runs once per request, before any load test, "in case it gets slow."
- **Sovrium**: React 19 Compiler is unavailable in Bun, so manual `useMemo`/`useCallback` is acceptable — but only after measured re-render cost. Don't preemptively memoize every component (CLAUDE.md `react.md` reinforces this).

## Related laws

- [YAGNI](yagni.md) — same family — don't build what you don't yet need.
- [KISS](kiss-principle.md) — simpler code is easier to optimize later if you actually need to.
- [Pareto Principle](pareto-principle.md) — the 3% Knuth refers to is exactly the 20% that drives 80% of the cost.
- [Amdahl's Law](amdahls-law.md) — when you do optimize, focus on the serial bottleneck.

## How agents should apply this

When reviewing or writing code, default to clarity. If you're tempted to add caching, batching, or pre-computation, ask: "Is there a measurement showing this is a bottleneck?" If no, omit it and leave a TODO with the metric to watch.
