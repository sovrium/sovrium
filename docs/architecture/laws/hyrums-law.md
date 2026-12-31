# Hyrum's Law

> With a sufficient number of users of an API, it does not matter what you promise in the contract: all observable behaviors of your system will be depended on by somebody.

**Attribution**: Hyrum Wright, Google (https://hyrumslaw.com).

## What it says

Once an API has enough consumers, every observable quirk — undocumented ordering, default values, error message text, performance characteristics, even bugs — becomes a de facto contract. Changing them breaks someone, even if no spec promised the behavior.

## When it applies

- Public APIs, SDK libraries, command-line tools.
- Internal APIs across team boundaries (especially in monorepos).
- Database schemas exposed to BI tools, ETLs, or user-controlled queries.
- Error messages that get parsed by client code.

## When it does NOT apply

- Truly private internals with no observers.
- Pre-1.0 APIs explicitly marked unstable AND respected as such (rare).

## Examples

- **Generic**: A team renames a JSON field from `user_id` to `userId` to follow style. Three downstream services break the next morning.
- **Sovrium**: The OpenAPI schema generated from `src/domain/models/api/` becomes a contract the moment any client (RPC, external integration) consumes it. Use the schema versioning strategy (`schemas/{version}/app.openapi.json`) to make breakage explicit.

## Related laws

- [Postel's Law](postels-law.md) — explains why your strict producer + lenient consumer makes Hyrum bite harder.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — leaks become depended on too.
- [Law of Unintended Consequences](law-of-unintended-consequences.md) — the upstream surprise mechanism.

## How agents should apply this

When changing anything observable — field names, error messages, ordering, default values, log formats — treat it as a breaking change unless you can prove no consumer exists. When introducing a new API, deliberately limit what's observable to limit future Hyrum exposure.
