# Gall's Law

> A complex system that works is invariably found to have evolved from a simple system that worked. A complex system designed from scratch never works and cannot be patched up to make it work.

**Attribution**: John Gall, _Systemantics_ (1975).

## What it says

You cannot leap straight to a working complex system. Every successful complex system has a working simple ancestor that grew by accretion, with each step still working. Greenfield "big-design-up-front" complex systems fail; their failures cannot be remedied by more design.

## When it applies

- Architecture decisions for new systems, services, or platforms.
- Migrations from one system to another.
- Refactors that propose to "fix everything at once."

## When it does NOT apply

- Strict cloning of an already-working complex system (you're copying, not designing).
- Trivially simple systems where complexity isn't the issue.

## Examples

- **Generic**: A team rewrites a working monolith as a 12-microservice constellation. After 18 months, neither the old nor the new system works reliably.
- **Sovrium**: The project follows Gall's Law deliberately — Phase 0 is "Foundation (minimal schema with metadata only)." Each phase extends a working base, instead of designing the full configuration-driven platform up front.

## Related laws

- [Lehman's Laws](lehmans-laws.md) — the evolution dynamics of working systems.
- [Second-System Effect](second-system-effect.md) — the failure mode Gall warns against.
- [KISS](kiss-principle.md) — start simple, expand only as forced.
- [YAGNI](yagni.md) — don't pre-bake the complex shape.

## How agents should apply this

When asked to "design X from scratch," propose the smallest working version first and the iteration plan to grow into the goal. Reject big-bang designs unless the user explicitly accepts the risk. When reviewing a multi-step plan, ensure each intermediate state is itself a working system.
