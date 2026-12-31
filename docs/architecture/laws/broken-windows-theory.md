# Broken Windows Theory

> Don't leave broken windows (bad designs, wrong decisions, or poor code) unrepaired. Fix each one as soon as it is discovered.

**Attribution**: Criminology theory by Wilson and Kelling (1982); applied to software by Andy Hunt and Dave Thomas in _The Pragmatic Programmer_ (1999).

## What it says

In a building with one broken window, the rest will follow — visible disorder normalizes more disorder. In codebases, one accepted hack legitimizes the next. The first `// TODO: fix this` is a permission slip for ten more.

## When it applies

- Codebases under active development, especially with multiple contributors.
- Coding standards, linting, formatting — every uncorrected violation invites more.
- Documentation: stale docs train readers to distrust all docs.

## When it does NOT apply

- Code about to be deleted (no point fixing what's leaving).
- Genuinely vendored / generated code you can't modify.

## Examples

- **Generic**: A team accepts one `eslint-disable` for "just this one case." Six months later, a grep shows 47 of them.
- **Sovrium**: ESLint and Prettier are enforced in CI precisely so broken windows can't accumulate. The two-tier `bun run quality` pipeline is designed to make bad code visible (broken windows visible → fixable).

## Related laws

- [Boy Scout Rule](boy-scout-rule.md) — the antidote — fix things you walk past.
- [Technical Debt](technical-debt.md) — broken windows are the visible form of debt.
- [Sturgeon's Law](sturgeons-law.md) — explains the gravitational pull toward bad code if unchecked.

## How agents should apply this

When you spot a small, fixable problem in code you're touching (typo, dead import, broken comment, missing type), fix it inline. When a TODO says "fix this someday," ask whether someday is now. Resist normalizing exceptions — every `eslint-disable` or `@ts-expect-error` should be justified in a comment.
