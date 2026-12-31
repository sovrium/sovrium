# The Law of Leaky Abstractions

> All non-trivial abstractions, to some degree, are leaky.

**Attribution**: Joel Spolsky, _Joel on Software_ blog (2002).

## What it says

Every abstraction hides underlying complexity, but eventually the underlying reality "leaks" through — performance characteristics, error modes, edge cases. Users of the abstraction must understand the layer beneath to debug failures, undermining the very purpose of the abstraction.

## When it applies

- ORMs (SQL still matters when queries are slow).
- Network protocols (TCP "looks like" a stream, until packet loss spikes latency).
- Build tools, package managers, container runtimes.
- Any framework that promises "you don't need to understand X."

## When it does NOT apply

- Truly trivial abstractions (renaming a variable, simple wrappers).

## Examples

- **Generic**: An ORM lets you write `user.posts.where(...)`, but to fix the N+1 query you must understand SQL JOINs.
- **Sovrium**: Effect.ts abstracts side effects elegantly — until you debug a Layer composition error, at which point you need to understand `Context.Tag`, `Layer.merge`, and Effect's structural-typing of services.

## Related laws

- [Tesler's Law](teslers-law.md) — complexity is conserved, not removed by abstraction.
- [Hyrum's Law](hyrums-law.md) — the leaks become depended-on behaviors.
- [Principle of Least Astonishment](principle-of-least-astonishment.md) — leaky abstractions astonish; minimize the leaks where you can.

## How agents should apply this

When recommending a library or abstraction, name the leaks explicitly: "this hides X, but you'll still need to understand Y when Z happens." Don't sell abstractions as "you'll never need to know what's underneath" — that promise is always wrong.
