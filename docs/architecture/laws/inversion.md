# Inversion

> Solving a problem by considering the opposite outcome and working backward from it.

**Attribution**: Carl Jacobi, 19th-century mathematician ("invert, always invert"). Popularized in decision-making by Charlie Munger.

## What it says

Instead of asking "how do we succeed?", ask "how do we fail?" — then avoid those failure modes. The inverse problem is often clearer, more concrete, and easier to act on.

## When it applies

- Risk analysis, security review, post-mortem prevention.
- Code review — "what would break this?" beats "is this correct?"
- Test design — enumerate failure modes, write tests that drive each.
- Architecture review — "how does this design fail under load / partition / hostile input?"

## When it does NOT apply

- Pure greenfield exploration where you don't yet have a goal to invert.
- Tasks with very few possible failure modes (then direct reasoning suffices).

## Examples

- **Generic**: "How do we ship a high-quality release?" → Invert: "How would we ship a buggy release?" Answer: skip tests, no review, no rollback plan, deploy on Friday. Invert each → policy.
- **Sovrium**: TDD itself is inversion — define the test that would fail (the spec), then write the code that makes it stop failing. The `@regression` test class enumerates "all the ways this feature could be misused" and ensures none of them succeed silently.

## Related laws

- [First Principles Thinking](first-principles-thinking.md) — companion thinking technique.
- [Murphy's Law](murphys-law.md) — Murphy is what inversion warns about.
- [Fallacies of Distributed Computing](fallacies-of-distributed-computing.md) — pre-inverted catalog of network failure modes.
- [Confirmation Bias](confirmation-bias.md) — inversion is one of the strongest debiasing techniques.

## How agents should apply this

When designing or reviewing, explicitly run the inversion: "what would make this fail?" List concrete failure modes (race conditions, malformed inputs, partial outages, version mismatches). Address the realistic ones before declaring done.
