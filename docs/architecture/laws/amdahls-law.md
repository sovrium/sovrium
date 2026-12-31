# Amdahl's Law

> The speedup from parallelization is limited by the fraction of work that cannot be parallelized.

**Attribution**: Gene Amdahl, IBM (1967).

## What it says

If a program is _p_ fraction parallelizable and _(1−p)_ serial, the maximum speedup with N parallel workers is `1 / ((1-p) + p/N)`. Even with infinite workers, the speedup approaches `1/(1-p)` — the serial bottleneck dominates.

A program that's 95% parallelizable maxes out at 20× speedup, no matter how much hardware you throw at it.

## When it applies

- Multi-threaded, multi-process, or distributed performance work.
- Build pipelines (the slowest serial step caps total CI time).
- ETL/data processing.

## When it does NOT apply (well)

- When you can scale the _problem size_ with the workers (see Gustafson's Law).
- When the bottleneck is I/O latency, not compute.

## Examples

- **Generic**: A test suite with 100 tests, of which 5 must run serially (DB setup), parallelizing the other 95 will reduce runtime — but the 5 serial ones become the floor.
- **Sovrium**: The `bun run quality` pipeline has parallel-able steps (typecheck, lint, format) and serial ones (E2E tests must run after the build). Optimizing total CI time means attacking the serial path, not adding workers to the parallel one.

## Related laws

- [Gustafson's Law](gustafsons-law.md) — the friendly counterpoint — scale the problem with the workers.
- [Pareto Principle](pareto-principle.md) — focus on the bottleneck (the 20% of code consuming 80% of time).
- [Premature Optimization](premature-optimization.md) — measure the serial fraction before parallelizing.

## How agents should apply this

When asked to "speed something up by parallelizing," first measure the serial fraction. If most of the work is already serial, parallelism barely helps — go after the serial bottleneck instead. Resist the urge to throw concurrency at problems whose Amdahl ceiling is low.
