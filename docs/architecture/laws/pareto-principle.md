# Pareto Principle (80/20 Rule)

> 80% of the effects come from 20% of the causes.

**Attribution**: Vilfredo Pareto, Italian economist (1896, observing that 80% of land in Italy was owned by 20% of the population). Generalized as a heuristic by Joseph M. Juran in the 1940s.

## What it says

In many systems, outcomes are extremely uneven. A small fraction of causes dominates effects: 20% of customers drive 80% of revenue, 20% of bugs cause 80% of crashes, 20% of code accounts for 80% of CPU time. The exact ratio varies — but the shape is consistent.

## When it applies

- Performance optimization (find the hot 20%, ignore the rest).
- Bug triage (the bug-prone 20% of files deserves disproportionate attention).
- Feature usage (most users use 20% of features).
- Refactoring priorities.

## When it does NOT apply

- Genuinely uniform distributions (rare in software).
- When the long tail itself is the value proposition (search relevance, content libraries).

## Examples

- **Generic**: A profiler shows 80% of request time is in 5% of the codebase. Optimize there; ignore the rest.
- **Sovrium**: Of 56 documented laws, ~10-15 (DRY, YAGNI, KISS, Conway, Hyrum, Murphy, Pareto itself, ...) will be cited 80% of the time. The README index orders these accessibly.

## Related laws

- [Price's Law](prices-law.md) — same shape, applied to people.
- [Sturgeon's Law](sturgeons-law.md) — same shape, applied to quality.
- [Amdahl's Law](amdahls-law.md) — Pareto in performance form (focus on the bottleneck).
- [Premature Optimization](premature-optimization.md) — Pareto tells you which 20% is worth optimizing; PO tells you not to optimize the other 80%.

## How agents should apply this

When triaging, optimizing, or prioritizing, look for the heavy-tail concentration before doing uniform work. When proposing changes "across the codebase," ask whether the impact justifies the breadth — usually focusing on the critical 20% wins.
