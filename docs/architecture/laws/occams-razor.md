# Occam's Razor

> The simplest explanation that fits the evidence is usually the correct one.

**Attribution**: William of Ockham, 14th-century English friar. Stated formally as _"entities should not be multiplied without necessity."_

## What it says

Among competing explanations, the one requiring the fewest assumptions or unobserved entities is most likely true. Occam's Razor isn't a proof — exotic explanations are sometimes right — but it's the right starting heuristic.

## When it applies

- Debugging: "the new dependency probably broke it" beats "the universe shifted."
- Diagnosing flaky tests: "race condition or environment difference" beats "compiler bug."
- Triage: start with the most-recent change, not the deepest theory.

## When it does NOT apply

- Domains where the simple explanation is known to be wrong (relativity vs Newton, quantum mechanics).
- When cumulative evidence has ruled out the simple explanation — keep looking.

## Examples

- **Generic**: A test passes locally and fails in CI. Occam: environment difference (Node version, env vars, file system case sensitivity). Not: "CI infrastructure has a fundamental flaw."
- **Sovrium**: When a Bun unit test passes locally on macOS and fails on Linux CI, the simplest explanation is `mock.module()` contamination ([Dependency Injection Over mock.module()](../testing-strategy/16-test-mocking-dependency-injection-over-mock-module.md)). Always check that hypothesis first before blaming the test runner.

## Related laws

- [Hanlon's Razor](hanlons-razor.md) — sibling razor for explanation choice.
- [First Principles Thinking](first-principles-thinking.md) — when Occam's simple answer doesn't fit, decompose.
- [Murphy's Law](murphys-law.md) — most surprises are mundane Murphy events, not exotic.

## How agents should apply this

When debugging, generate hypotheses ordered by simplicity and test the simplest first. Resist the urge to investigate the most-interesting hypothesis — investigate the most-likely. State the assumed explanation explicitly so it can be falsified.
