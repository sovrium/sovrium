# The Boy Scout Rule

> Always leave the code better than you found it.

**Attribution**: Robert C. Martin (Uncle Bob), adapted from the actual Boy Scouts of America campsite rule.

## What it says

When you touch a file for any reason, make a small improvement before you leave: rename a confusing variable, extract a duplicated block, fix a typo in a comment, tighten a type. The codebase improves continuously without dedicated "cleanup sprints."

## When it applies

- Every PR that modifies an existing file.
- Especially valuable in long-lived, multi-author codebases.

## When it does NOT apply

- Critical hotfix PRs where the smallest change is the safest change. Save cleanup for the follow-up.
- Files you don't have permission to refactor (vendored code, generated files).

## Examples

- **Generic**: While fixing a bug, you notice an adjacent function has a misleading name. You rename it in the same PR. Reviewers approve; the next reader thanks you.
- **Sovrium**: While implementing a TDD spec, you notice a related test file has duplication. The codebase-refactor-auditor agent's role is exactly this — clean as you go, after tests are GREEN.

## Related laws

- [Broken Windows Theory](broken-windows-theory.md) — the inverse — small unfixed problems compound.
- [Technical Debt](technical-debt.md) — Boy Scout Rule is continuous repayment.
- [DRY](dry-principle.md) — common cleanup target.

## How agents should apply this

When editing a file, scan it for low-cost improvements: bad names, dead code, missing types, stale comments. Bundle them with the main change unless the diff is hotfix-critical. Never make structural changes "while you're there" — small surface-level improvements only, larger refactors warrant their own PR.
