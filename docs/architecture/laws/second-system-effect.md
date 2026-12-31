# Second-System Effect

> The second system designed by an architect is the most dangerous system they will ever design — it tends to be over-engineered and bloated.

**Attribution**: Fred Brooks, _The Mythical Man-Month_ (1975).

## What it says

A first system, built under constraints with discipline, succeeds modestly. The second is built with the freedom (and ego) of past success — and absorbs every feature the architect wished they'd had. It collapses under its own weight.

## When it applies

- Rewrites of successful v1 systems.
- "Greenfield-with-lessons-learned" projects.
- Migration projects where the new system is meant to "do everything the old one did, plus..."

## When it does NOT apply

- Genuinely incremental refactors that preserve simplicity.
- Rewrites driven by external constraints (e.g., framework EOL) with strict scope discipline.

## Examples

- **Generic**: A team rewrites a focused 5k-LOC tool as a "platform" with plugin architecture, theming, multi-tenancy, and i18n — none of the v1 users asked for any of it.
- **Sovrium**: The very existence of a phased roadmap (`SPEC-PROGRESS.md`) and an explicit "Phase 0: Foundation" gate is a guard against this. Each phase forces the system to be useful before adding the next layer.

## Related laws

- [Gall's Law](galls-law.md) — successful complex systems evolved; second-system designs ignore this.
- [YAGNI](yagni.md) — direct antidote to second-system feature creep.
- [Lindy Effect](lindy-effect.md) — the v1's longevity is itself evidence of its design choices being correct.

## How agents should apply this

When a user proposes a "v2" or rewrite, ask which v1 features are in scope and which are explicitly out. Every "and we should also..." in a rewrite proposal is a Second-System risk. Push to ship a minimal-equivalent first, then add features under YAGNI discipline.
