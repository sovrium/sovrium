# YAGNI (You Aren't Gonna Need It)

> Don't add functionality until it is necessary.

**Attribution**: Ron Jeffries, Extreme Programming community (late 1990s).

## What it says

Speculative features cost time to build, time to maintain, and time to remove when (almost always) they're not needed. The cost of adding a feature later when actually required is typically less than the cumulative cost of carrying a speculative feature.

## When it applies

- Almost always, in product code.
- Especially: configuration options, plugin systems, extension points, "future flexibility."
- API design — every parameter not yet needed will have to be deprecated later.

## When it does NOT apply

- Architectural decisions that are expensive to reverse (database choice, primary auth model). Some up-front investment is justified.
- Genuine known requirements arriving in the next iteration.

## Examples

- **Generic**: A team adds a `currency` field to every monetary value "in case we go international." Three years later, they're still single-currency, but every model carries the field and every form handles it.
- **Sovrium**: The CLAUDE.md "Doing tasks" section explicitly codifies YAGNI: "Don't add features, refactor, or introduce abstractions beyond what the task requires. Don't design for hypothetical future requirements."

## Related laws

- [Premature Optimization](premature-optimization.md) — sibling principle for performance.
- [KISS](kiss-principle.md) — what falls out when YAGNI is followed.
- [Second-System Effect](second-system-effect.md) — what happens when YAGNI is forgotten in a rewrite.
- [Zawinski's Law](zawinskis-law.md) — what unbounded YAGNI violation looks like at the program level.

## How agents should apply this

When writing code, ask "is this required by the current task?" If no, omit it. When asked to "add flexibility for the future," push back: ask for the concrete future requirement and defer the work until it exists. When reviewing, flag "just in case" code as a YAGNI violation.
