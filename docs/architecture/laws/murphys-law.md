# Murphy's Law / Sod's Law

> Anything that can go wrong, will go wrong.

**Attribution**: Edward A. Murphy Jr., aerospace engineer (1949). British variant: "Sod's Law."

## What it says

In any sufficiently long-running system, every possible failure will eventually occur. The corollary: every assumption you make ("this won't happen") is a future incident. This isn't pessimism — it's a calibration of risk over time.

## When it applies

- Production systems: every error path will be exercised.
- Edge cases in input validation: every "impossible" input will arrive.
- Time-of-check/time-of-use bugs: the race condition will happen.

## When it does NOT apply

- One-off scripts whose runtime is short.
- Systems where the cost of the failure is genuinely lower than the cost of guarding against it.

## Examples

- **Generic**: A "this can never be null" assumption holds for a year, then a malformed import file produces a null and the service crashes.
- **Sovrium**: TDD specs (`@spec` and `@regression`) are Murphy-aware testing — they enumerate failure modes (permission denials, validation errors, concurrent edits) instead of trusting the happy path.

## Related laws

- [Fallacies of Distributed Computing](fallacies-of-distributed-computing.md) — Murphy applied to the network.
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — the cousin that explains _why_ things go wrong.
- [Pesticide Paradox](pesticide-paradox.md) — Murphy still applies to bug classes you've stopped testing for.

## How agents should apply this

Treat every assumption as a future incident. When writing or reviewing code that says "this can't happen," ask: "What if it does?" If the answer is "we crash and lose data," add the guard. If the answer is "we degrade gracefully," document the degradation.
