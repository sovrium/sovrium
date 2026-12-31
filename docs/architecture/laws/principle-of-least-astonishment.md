# Principle of Least Astonishment (POLA)

> Software and interfaces should behave in a way that least surprises users and other developers.

**Attribution**: Folklore in HCI and software design; appeared in print as early as the 1972 PL/I documentation.

## What it says

When a design decision has multiple defensible options, choose the one that matches existing user expectations and conventions. Surprise costs cognitive load, breeds bugs, and erodes trust.

## When it applies

- API and CLI design (flag names, return shapes, error messages).
- UI behavior (button placement, keyboard shortcuts, default values).
- Library names and module structure.
- Error and edge-case behavior.

## When it does NOT apply (or applies in tension)

- When the "expected" behavior is wrong (e.g., a security flaw). Surprise people, but explain why.
- Genuinely novel problems with no convention to lean on.

## Examples

- **Generic**: A `delete()` method that returns the deleted object instead of just removing it surprises users — most expect void/null. Either rename to `remove()` and document, or return void.
- **Sovrium**: ESLint rules that enforce layer boundaries (`eslint-plugin-boundaries`) are themselves applications of POLA — the layer architecture is documented as the convention, and surprises (cross-layer imports) are auto-flagged.

## Related laws

- [Postel's Law](postels-law.md) — strict, predictable output reduces astonishment.
- [Law of Leaky Abstractions](law-of-leaky-abstractions.md) — leaks are astonishing; minimize them.
- [Hyrum's Law](hyrums-law.md) — once a behavior is observed, changing it is astonishing (even if "correct").
- [Kernighan's Law](kernighans-law.md) — clever code is astonishing to its future maintainer.

## How agents should apply this

When making naming, default-value, or behavior decisions, prefer the option matching the project's existing patterns and the broader ecosystem's conventions (Bun, Effect, Hono, React idioms). When deviating, document why explicitly. When reviewing, flag surprising-but-correct code with a comment instead of changing it.
