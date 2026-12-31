# Confirmation Bias

> A tendency to favor information that supports our existing beliefs or ideas.

**Attribution**: Peter Wason, _Quarterly Journal of Experimental Psychology_ (1960). Term coined in cognitive psychology.

## What it says

When we have a hypothesis, we unconsciously seek and weight evidence that supports it, while discounting or ignoring evidence that contradicts it. This applies even to careful scientists — and especially to engineers debugging "I know what's wrong here."

## When it applies

- Debugging — once you have a theory, you stop looking for alternatives.
- Code review — you look harder for problems in styles you dislike.
- Tool selection — you find articles confirming your preferred framework.
- Post-mortems — you find the cause that fits the team's existing narrative.

## When it does NOT apply

- Truly randomized testing (fuzzing, property-based testing) — those are deliberately bias-resistant.

## Examples

- **Generic**: A developer suspects the database is slow, runs a query, sees high latency, declares root cause. Misses that the latency is the _application_ doing CPU-bound work between queries.
- **Sovrium**: An agent that has decided a test is failing because of "bad mocking" will keep finding mocking problems and miss that the actual issue is a race condition in real code. Always state the leading hypothesis up front and explicitly look for one falsifying piece of evidence.

## Related laws

- [Dunning-Kruger Effect](dunning-kruger-effect.md) — bias amplifies misplaced confidence.
- [Sunk Cost Fallacy](sunk-cost-fallacy.md) — we confirm investments are worth continuing.
- [Inversion](inversion.md) — explicit antidote — assume the opposite.
- [Hanlon's Razor](hanlons-razor.md) — when investigating, prefer mundane explanations to confirmation-friendly malice theories.

## How agents should apply this

When investigating a problem, write down the leading hypothesis and one piece of evidence that would refute it. Look for that refuting evidence first. When recommending a tool/pattern, deliberately consider one strong reason against it before committing.
