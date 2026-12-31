---
name: classifying-a-commit
description: Use before committing when the type, the scope or the split is not obvious - a change touching `src/`, `desktop/`, `figma-plugin/`, `scripts/build/` or `drizzle/`, a schema option without its behaviour, a fix that is really a refactor, or staged files from both product and toolchain trees. Decides the conventional-commit type, the engine-area scope, how to split the paths, and a description a stranger can read, then checks it with the changelog dry run.
argument-hint: '[<worktree path>]'
---

# Classifying a commit

The binding lines are in the root `AGENTS.md` ("Commit Messages"); the long form, with the
history of each rule, is `docs/architecture/claude-md/commits-and-releases.md`. This skill is the
judgement in between. The mechanical half (which staged path is a product path) is read off the
code, never off prose: `PRODUCT_PATH_PREFIXES` and `PRODUCT_PATH_FILES` in
`scripts/release/analyze-commits.ts`.

**Two cases are hook-enforced** (`scripts/hooks/enforce-commit-classification.ts`, on a
`git commit` run through Claude Code's `Bash`): a staged set mixing product and non-product paths,
and a `feat`/`fix`/`perf` subject with no product path staged. The hook reads the index, so it
lets through what it cannot see: `-a`, a pathspec, `--amend`, `--fixup`, `-C` and a staging step
it cannot replay. For those, step 1 below is the only check. The type, the scope and the
description no hook can judge.

## 1. What is staged, and is any of it product?

In the worktree (an explicit path: `git -C <worktree> diff --cached --name-only`), split the list
into **product** (matches `PRODUCT_PATH_PREFIXES`/`PRODUCT_PATH_FILES`) and **everything else**.

- **Both non-empty → split into two commits**, each leaving the tree green. Two exceptions, both
  inside the product side: a `specs/` change moves with the `src/` it covers (one commit, or the
  bisect point is red), and a generated template moves with its `scripts/build/template-sources/`
  overlay. `desktop/` or `figma-plugin/` with a toolchain file (`.gitignore`, `knip.config.ts`,
  `eslint/`) is still a mix: split it.
- **Regenerated payloads** (`src/infrastructure/assets/*.generated.*`) are product paths: after a
  toolchain or dependency change they go in their own `chore(assets):` commit.

## 2. Which type?

Ask in this order and stop at the first yes:

1. **Does it break an existing config, CLI call or API answer?** `!` and a `BREAKING CHANGE:` footer
   that says, for a stranger, what breaks and how to adapt. Missing the marker cannot be repaired
   by amending a pushed commit: the remedy is a `!` follow-up plus an exclusion of the original
   (long form, "When a breaking change shipped WITHOUT its marker").
2. **Can a user now do something they could not before?** `feat:`. A schema option whose behaviour
   another commit implements is `chore(<area>):`; the implementing commit is the `feat:`.
3. **Was shipped behaviour wrong, and is it right now?** `fix:`. A better error message, a cleanup,
   a dependency bump or a preventive guard is not one.
4. **Is it faster, at the same behaviour?** `perf:`.
5. Otherwise the non-bumping type that names the work: `refactor:`, `test:`, `docs:`, `style:`,
   `ci:` (workflows), `build:` (build scripts, packaging), `chore:` (everything else, dependencies
   and regenerated assets included).

`feat:`, `fix:`, `perf:` and `!` bump the version and, on a product path, publish a line: **use one
only when the user confirms the bump**; when unsure, propose the non-bumping type and say why.
Never write `release:` or `chore(release):` unless the maintainer asks; in a contributor's clone
never, and a hook denies it there.

## 3. Scope and description

- **Scope by engine area**, never by app, customer or programme: `fix(tables):`,
  `feat(automations):`. A component type or its catalogue category is always a valid scope; any
  other new area on a releasable product commit is one word added to `PUBLIC_SCOPES` (`scripts/release/public-scopes.ts`) in the same
  change-set (prefer an existing name).
- **Describe it for a stranger** on a product path: what now works, in the reader's words. No
  `DEC-`/`GD-` ids, US or spec ids, customer names, batch labels or agent names.
- **`Closes #N`** in the body names a GitHub issue of this repository, and closes it on `main`.

## 4. Check

```bash
bun run scripts/release/analyze-commits.ts --dry-run
```

Read the public side: your line appears only if it should, reads well to a stranger, and the
computed bump is the one the user agreed to. A line that is already committed and false is not
edited: its full SHA goes into `PUBLIC_CHANGELOG_EXCLUSIONS` with a reason (long form).
