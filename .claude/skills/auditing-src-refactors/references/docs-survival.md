# Docs survival

The manual lives in the tree you refactor (ADR-035): the schema annotations, the co-located
`*.docs.md` fragments and `src/docs/**` are the documentation, and the published site, which lives in a
separate repository, is generated from them. A refactor that moves, splits, renames or removes
something is the likeliest way to strand that prose. Contract: `.claude/DOCS-SYNC.md`.

**A `*.docs.md` is never dead code.** It is prose about the file beside it, exempt from its
directory's file-shape contract and from the three-file floor. Never flag one as an orphan or a
deletion candidate because nothing imports it.

## 1. Yours to do

These are mechanical consequences of a move, not editorial calls:

- **A doc-bearing directory that moves or is renamed takes its `*.docs.md` with it**, and its row in
  `DOC_BEARING_DIRECTORIES` (`scripts/drift/check-doc-coverage.ts`) changes in the same commit.
  `Doc File Presence` checks both directions, so a move that updates neither half fails twice. The row
  is a declaration; the gate stays `repo-toolchain-architect`'s.
- **A refactor that changes user-observable behaviour or an option's default ships the prose delta
  with it**, in the same commit. A changed default whose `description` or `defaultNote` still states
  the old one is live misinformation. When the new wording is an editorial call rather than a
  mechanical one, route it to `product-specs-architect`, and say so loudly in the report. Before writing
  any of that prose, invoke the `writing-sovrium-docs` skill.
- **Regenerate in the same commit**: `bun run build:docs` (byte-gated by `Generated Assets Drift`).
- **Fragments are public prose**: no decision or spec ids, internal hosts or customer names.

## 2. Yours to detect and route

When the audit renames or removes a **user-facing** name (a config key or enum value under
`src/domain/models/app/`, a CLI command, an API route, an error code, an env var; not an internal
symbol), grep the manual for the old name before reporting:

```bash
grep -rn "<old-name>" --include='*.docs.md' <worktree>/src/
grep -rn "<old-name>" <worktree>/src/docs/ <worktree>/src/domain/models/app/
```

Report each hit as a finding (file, line, what the prose now claims that is false) routed to
`product-specs-architect`, which owns the manual's content. A fragment that moved with your own code is
the exception: fix it yourself (§1). Never chase a hit into the website repository; note in the report
that the rename will reach its French twins, which that repository updates.

`scripts/drift/check-docs-cli-commands.ts` catches a documented CLI invocation that no longer
dispatches. It catches nothing else: config keys, routes and behaviour descriptions are yours to spot.

## 3. The question no gate asks

Does the co-located fragment still describe the module as reshaped? A split, merge or re-scope of a
feature directory routinely leaves a fragment describing a shape that no longer exists, and no gate can
see it: the file is present, non-empty and in a declared directory. `bun run quality` checks presence
and shape (every option has a `description`, every declared directory a fragment, links resolve, cited
CLI commands dispatch, the generated tree is byte-equal); **nothing checks whether a description is
still true.** Read the fragment against the code before you report.
