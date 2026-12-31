# DRY (Don't Repeat Yourself)

> Every piece of knowledge must have a single, unambiguous, authoritative representation within a system.

**Attribution**: Andy Hunt and Dave Thomas, _The Pragmatic Programmer_ (1999).

## What it says

DRY is about _knowledge_, not about _code that looks similar_. If two pieces of code encode the same business decision, they should be expressed once. If two pieces of code happen to have identical syntax but represent different concepts, they're not DRY violations — they're coincidence.

## When it applies

- Business rules, validation logic, computed-value definitions.
- Configuration values referenced from multiple places.
- API contracts shared between server and client.

## When it does NOT apply (the WET caution)

- Premature deduplication of code that _looks_ similar but represents different concepts couples them artificially. The "Rule of Three" (Martin Fowler) — wait until you've seen the same knowledge three times before extracting it.
- Test code intentionally repeats setup for clarity (Kent Beck's "DAMP not DRY").

## Examples

- **Generic**: A user's "is admin" check is implemented in 5 places with slightly different rules. Bug: one place says `role === 'admin'`, another says `role.startsWith('admin')`. Single source needed.
- **Sovrium**: The `src/domain/models/api/` Effect Schema definitions are the single contract source — server validation and OpenAPI generation both derive from them. No duplicated field definitions.

## Related laws

- [KISS](kiss-principle.md) — pairs with DRY, but DRY can fight KISS if applied dogmatically.
- [Boy Scout Rule](boy-scout-rule.md) — incremental DRY-ing as you touch files.
- [SOLID](solid-principles.md) — Single Responsibility supports DRY.

## How agents should apply this

When you spot duplication, ask: "Is this the same knowledge expressed twice, or two coincidentally similar pieces of code?" If knowledge — extract. If coincidence — leave it. When extracting, name the abstraction by what it _means_, not by what it _looks like_.
