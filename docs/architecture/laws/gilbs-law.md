# Gilb's Law

> Anything you need to quantify can be measured in some way better than not measuring it.

**Attribution**: Tom Gilb, _Principles of Software Engineering Management_ (1988).

## What it says

A counterweight to "we can't measure that, so let's not try." Even a rough, biased, or proxy measurement is more decision-useful than no measurement at all — provided you stay aware of its limits.

## When it applies

- Quality attributes that "feel" unmeasurable: maintainability, dev experience, user satisfaction.
- Early-stage metrics where rigor is impossible but direction matters.
- Trade-off discussions stuck on "we don't have data."

## When it does NOT apply

- When the cost of measuring exceeds the value of the decision (Gilb knew this — measure proportionally).
- When a measurement will be misused as a target (see Goodhart's Law).

## Examples

- **Generic**: "Maintainability is unmeasurable" → measure time-to-first-PR for new contributors as a proxy.
- **Sovrium**: `bun run progress` measures spec/user-story consistency — an imperfect proxy for "is the spec aligned with code" but vastly better than the binary "we just check manually sometimes."

## Related laws

- [Goodhart's Law](goodharts-law.md) — Gilb's necessary partner — measure, but don't gameify.
- [The Map Is Not the Territory](map-is-not-the-territory.md) — your measurement is a map, not the thing.
- [First Principles Thinking](first-principles-thinking.md) — helps decompose "unmeasurable" into measurable parts.

## How agents should apply this

When a discussion stalls on "we have no data," propose a cheap proxy measurement and explicitly call it a proxy. When proposing the measurement, also state how it could be gamed and how you'd notice.
