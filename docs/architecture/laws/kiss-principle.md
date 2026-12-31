# KISS (Keep It Simple, Stupid)

> Designs and systems should be as simple as possible, no simpler.

**Attribution**: U.S. Navy, attributed to Kelly Johnson (1960). Often paraphrased as "Keep It Short and Simple."

## What it says

Most systems benefit from being simpler than their designers initially imagine. Complexity should be added only when justified by a concrete requirement. When two designs both solve the problem, prefer the one with fewer moving parts.

## When it applies

- Architectural decisions, API design, code structure.
- Especially valuable when reviewing your own clever idea.

## When it does NOT apply (the Einstein corollary)

- Truly inherent complexity (Tesler's Law). Oversimplifying a complex domain produces a wrong solution that _looks_ right.

## Examples

- **Generic**: A team designs a 5-microservice solution for a feature that fits comfortably in a single function. KISS says: write the function; if it grows, refactor when forced.
- **Sovrium**: The CSS compiler in `src/infrastructure/css/compiler.ts` is programmatic instead of static — but it's still the _simplest_ design that supports per-app theming. A YAML-config-driven CSS generator would be more "flexible" and harder to debug.

## Related laws

- [YAGNI](yagni.md) — KISS's enforcement mechanism for features.
- [Premature Optimization](premature-optimization.md) — sibling for performance.
- [Tesler's Law](teslers-law.md) — the warning that you can't simplify essential complexity away.
- [Kernighan's Law](kernighans-law.md) — clever code violates KISS by exhausting cognitive headroom.

## How agents should apply this

When you have two working designs, recommend the simpler one and name what it gives up. When complexity is proposed, ask: "What concrete requirement forces this?" If the answer is "future flexibility," push back per YAGNI. Default to functions over classes, plain objects over wrappers, single files over many — until forced otherwise.
