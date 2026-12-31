# Pesticide Paradox

> Repeatedly running the same tests becomes less effective over time. The bugs you have tests for stop appearing; the bugs you don't get worse.

**Attribution**: Boris Beizer, _Software Testing Techniques_ (1990).

## What it says

Like agricultural pests adapting to a pesticide, defect classes adapt to a test suite. Code stops failing in the ways the suite checks, and starts failing in new ways the suite doesn't. A test suite that doesn't evolve loses defect-finding power.

## When it applies

- Long-lived test suites that haven't been re-examined.
- High-coverage suites that catch fewer bugs over time.
- Manual QA scripts that haven't changed in years.

## When it does NOT apply

- Brand-new test suites against unchanged code.
- Pure regression tests (their job is to catch _re_-occurrence, not novelty).

## Examples

- **Generic**: A team has 95% coverage but every production incident is from a class of bug nobody ever wrote a test for (race conditions, encoding bugs, time-zone edge cases).
- **Sovrium**: The `@regression` test class (combined workflow tests) explicitly preserves "we tested this once" coverage; the `@spec` tests grow with new use cases. Without periodically reviewing whether new bug classes need new spec patterns, Pesticide Paradox would set in.

## Related laws

- [Murphy's Law](murphys-law.md) — the new bug classes will surface eventually.
- [Goodhart's Law](goodharts-law.md) — coverage as a target accelerates the paradox.
- [Linus's Law](linus-law.md) — fresh eyes find what stale tests miss.

## How agents should apply this

When reviewing tests, ask "what bug class does this catch?" If the answer is "the same one we've been catching for two years," consider what new failure modes the system has acquired and whether they're tested. Suggest mutation testing or chaos testing if defect-finding is plateauing.
