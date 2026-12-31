# Law of Demeter (Principle of Least Knowledge)

> An object should only interact with its immediate friends, not strangers.

**Attribution**: Karl Lieberherr, Northeastern University (1987), as part of the Demeter Project.

## What it says

A method on object O should call only:

1. Methods on O itself,
2. Methods on parameters passed in,
3. Methods on objects O directly instantiates,
4. Methods on direct components of O.

It should NOT chain through other objects (`a.b.c.doSomething()`) — that "train wreck" couples O to the internal structure of `b` and `c`.

## When it applies

- OO codebases with deep object graphs.
- Refactor decisions when method chaining feels long.

## When it does NOT apply

- Fluent interfaces and builder patterns (where chaining is _the_ API and intentional).
- Pure functional pipelines on data (`pipe(a, b, c)` is not a Demeter violation).

## Examples

- **Generic**: `order.customer.address.zipCode` couples Order to Customer's _and_ Address's structure. Better: `order.shippingZipCode()` — let Order figure it out internally.
- **Sovrium**: Effect.gen blocks that pull a service from context and chain through its returned objects can violate Demeter in spirit. Prefer adding a higher-level method to the service rather than reaching through nested objects.

## Related laws

- [SOLID](solid-principles.md) — Demeter supports the Dependency Inversion principle.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — Demeter violations make leaks worse.
- [Hyrum's Law](hyrums-law.md) — chained access becomes depended-on path through internals.

## How agents should apply this

When you see `a.b.c.d` in a diff, ask: "Does the caller really need to know about all four levels?" Often, a single method on `a` that returns the desired value is cleaner. Don't be dogmatic — sometimes the chain genuinely is the right shape.
