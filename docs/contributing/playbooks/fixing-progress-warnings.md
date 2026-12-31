# Fixing progress warnings

> Generated from [`.claude/skills/fixing-progress-warnings/SKILL.md`](../../../.claude/skills/fixing-progress-warnings/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: `bun run progress --strict` fails.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

`bun run progress` (Tier 2) checks that user stories, schemas and E2E specs agree. The binding
lines live in the `product-specs-architect` prompt; this is how to carry them out.

## Two rules that hold at every step

- **Create, never delete.** A warning means the documentation describes something the tree lacks.
  Fix it by creating the missing artifact. Never remove a spec id, a story row, a reference or a
  test to make a warning disappear. The one exception: a file genuinely renamed or moved, whose
  new location you have verified, gets its path updated.
- **Never edit the validator.** `scripts/progress/check-progress.ts` and
  `scripts/quality/check-quality.ts` are the quality contract. When one reports your work, the
  problem is in your content, even when the warning looks like a false positive: investigate
  deeper. A validator that does not cover a tree you need (the console's app trees) is a coverage
  request to `repo-toolchain-architect`.

## What gates

`bun run progress` fails on errors. `--strict` fails on errors **and warnings**. **Suggestions never
gate**, not even under `--strict` (`progressExitCode` in
`scripts/progress/progress-cli.ts`). Suggestions (`NON_SEQUENTIAL_IDS`, `SHORT_TEST_NAME`) are
advisory: never renumber ids to clear them, since that breaks story-to-spec links. The target is
`--strict` exit 0: 0 errors, 0 warnings.

## The procedure

1. **Generate the report.** `bun run progress --no-error` (always exits 0; rewrites
   `SPEC-WARNINGS.md` and `SPEC-PROGRESS.md`). `SPEC-WARNINGS.md` is generated: never edit it.
2. **Read the size first, not the whole file.** It can run to thousands of lines.
   - the summary: `Read SPEC-WARNINGS.md` with `limit: 15`
   - the categories: Grep `^### ` in `SPEC-WARNINGS.md`
   - one category: Grep `### Regression Coverage` with `-A 20`
   - one feature: Grep its path (`tables/permissions`)
3. **Separate yours from the baseline.** In a worktree or a lane, run the same command on the base
   branch (or read the base's `SPEC-WARNINGS.md`) and fix only what your change introduced, unless
   the brief asks for a drain. A warning that appears while a peer is regenerating a payload may be
   theirs: re-run once their generator has finished before acting on it.
4. **Fix in this order**, a batch at a time (strategies in
   [`references/categories.md`](../../../.claude/skills/fixing-progress-warnings/references/categories.md)):
   1. Orphaned spec ids: link them in the story's criterion table (quickest).
   2. Regression coverage: [regression-test-generator](regression-test-generator.md) on the file.
   3. Spec mirror: the missing spec file, or the missing schema file.
   4. Spec id references: the missing `.fixme()` spec, in its home file.
   5. Variant coverage: the missing variant spec.
   6. User-story path warnings: the file, or a verified path.
   7. Errors and warnings outside these (duplicate ids, missing GIVEN/WHEN/THEN, empty data, schema
      coherence): [`references/categories.md`](../../../.claude/skills/fixing-progress-warnings/references/categories.md) § "Other findings".
5. **A missing spec is written properly.** Any new test this produces follows [writing-e2e-specs](writing-e2e-specs.md):
   home file first, a new file only for one of its four criteria, GIVEN-WHEN-THEN, realistic data,
   `.fixme()` while RED. A warning is never a reason to stamp out placeholder tests.
6. **`bun run license`** if you created a `.ts` file.
7. **Re-run** `bun run progress --no-error` and check the count went down. Repeat 2 to 7.
8. **Finish** with `bun run progress --strict` at exit 0. The code gate is not part of this loop:
   when you touched `.ts` files it runs once, when the whole lane or change is finished (lane:
   `bun run gates:lane`; solo: `bun run quality --skip-e2e --wait`), never per fix batch.

## Commits

One commit per fix batch, staged by name: `test(<area>):` for specs, `docs:` for stories,
`chore(<area>):` for schemas. `bun run progress` rewrites `SPEC-PROGRESS.md` and its siblings:
stage them deliberately (`docs: update spec progress tracking`), never by wildcard, and never in
the same commit as a `src/` path.

## When to run it

Before any spec audit; after creating stories (spec id references), schemas (spec mirror) or spec
tests (regression coverage, story links); before every hand-off to `spec-implementer`; and when
picking specification work back up after a break.

Traps: [`references/gotchas.md`](../../../.claude/skills/fixing-progress-warnings/references/gotchas.md).
