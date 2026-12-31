# SOLID Principles

> Five OO design guidelines that enhance maintainability and scalability.

**Attribution**: Robert C. Martin (Uncle Bob), early 2000s; acronym by Michael Feathers.

## What it says

- **S — Single Responsibility**: A class/module should have one reason to change.
- **O — Open/Closed**: Open for extension, closed for modification.
- **L — Liskov Substitution**: Subtypes must be substitutable for their base types.
- **I — Interface Segregation**: Many small interfaces beat one fat one.
- **D — Dependency Inversion**: Depend on abstractions, not concretions.

## When it applies

- Object-oriented systems with non-trivial inheritance/polymorphism.
- Module boundaries in any paradigm — the spirit translates to functions, services, and effects.
- Long-lived libraries with downstream consumers.

## When it does NOT apply (or applies differently)

- Trivial scripts and one-off code — SOLID overhead is wasted.
- Functional codebases — SRP and DIP transfer; OCP and LSP are less load-bearing in pure FP.

## Examples

- **Generic**: Replacing a `PaymentProcessor` superclass with a `PaymentMethod` interface (Interface Segregation + Dependency Inversion) lets new payment types plug in without modifying the processor (Open/Closed).
- **Sovrium**: The Application layer's port-and-adapter pattern (`src/application/ports/` defining `Context.Tag` services; `src/infrastructure/` implementing them) is direct Dependency Inversion. The 4-layer architecture enforces SRP at the layer level.

## Related laws

- [DRY](dry-principle.md) — SRP supports DRY.
- [Law of Demeter](law-of-demeter.md) — coupling guidance complementary to SOLID.
- [KISS](kiss-principle.md) — SOLID can be over-applied; KISS keeps it grounded.
- [YAGNI](yagni.md) — apply SOLID where current pain demands it, not preemptively.

## How agents should apply this

When proposing structure (new modules, services, abstractions), check it against SOLID — but don't apply SOLID for its own sake. The principles are tools for managing change; if a piece of code isn't likely to change, SOLID-ifying it is YAGNI. Use Sovrium's existing layer-and-port patterns; resist inventing new abstraction layers.
