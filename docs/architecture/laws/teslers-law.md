# Tesler's Law (Conservation of Complexity)

> Every application has an inherent amount of irreducible complexity that can only be shifted, not eliminated.

**Attribution**: Larry Tesler, computer scientist (1980s, while at Xerox PARC).

## What it says

A given problem domain has an essential complexity — moving it around doesn't remove it. You can shift complexity from the user to the developer, from runtime to compile time, from the API to the consumer. But the total stays roughly constant.

## When it applies

- API design (server-side complexity vs client-side complexity).
- Configuration vs convention trade-offs.
- "Magic" frameworks vs explicit code.
- Build-time generation vs runtime computation.

## When it does NOT apply

- Removing accidental complexity (bad design, redundant layers) — that's actual reduction, not redistribution.

## Examples

- **Generic**: A no-code platform shifts complexity from "writing code" to "configuring the platform" — the user-facing complexity is similar, just rebranded as configuration.
- **Sovrium**: Sovrium's configuration-driven philosophy (declare app behavior in `app.yaml` or schema) shifts complexity from per-app code to platform-engine code. The total complexity stays — but it concentrates in one well-tested engine instead of spreading across N apps.

## Related laws

- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — abstractions cannot hide essential complexity, only redistribute it.
- [KISS](kiss-principle.md) — focus on removing accidental complexity, not pretending essential complexity isn't there.
- [Conway's Law](conways-law.md) — where complexity lives often mirrors who's responsible for it.

## How agents should apply this

When proposing to "simplify" an API, ask: "Where is the complexity moving?" Make the shift explicit. Resist solutions that claim to eliminate complexity — they almost always relocate it somewhere the proposer doesn't have to handle.
