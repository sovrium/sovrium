# The Map Is Not the Territory

> Our representations of reality are not the same as reality itself.

**Attribution**: Alfred Korzybski, _Science and Sanity_ (1933).

## What it says

A model, diagram, dashboard, schema, or test is a _representation_ of the real system, not the system. Confusing the map with the territory leads to confident wrong answers — your model might be perfect about a system that no longer exists.

## When it applies

- Architecture diagrams that don't match the deployed system.
- Database schemas vs the actual data quality.
- Test suites vs production behavior.
- Specifications vs implementation.

## When it does NOT apply

- Pure mathematical/logical systems where the model IS the territory.

## Examples

- **Generic**: A dashboard says CPU is at 30%. A user reports the system is unresponsive. The dashboard sampled at 1Hz; the spikes are sub-second. The map missed the territory.
- **Sovrium**: `SPEC-PROGRESS.md` is a map of feature implementation status. The real territory is the codebase + tests. When they diverge, trust the territory and update the map. The `bun run progress` script's job is to keep the map and territory aligned.

## Related laws

- [Gilb's Law](gilbs-law.md) — measurement-as-map — useful but never the thing itself.
- [Dunning-Kruger Effect](dunning-kruger-effect.md) — confidence in the map without checking the territory.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — every abstraction is a map.

## How agents should apply this

When making claims about a system, check the actual code/data/state — don't trust derived artifacts (docs, dashboards, summaries) without verification. When asked to update documentation, also verify the code matches what the doc claims. Surface map-vs-territory drift to the user explicitly.
