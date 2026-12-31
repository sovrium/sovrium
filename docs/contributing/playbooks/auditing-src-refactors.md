# Auditing `src/` refactors

> Generated from [`.claude/skills/auditing-src-refactors/SKILL.md`](../../../.claude/skills/auditing-src-refactors/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: You refactor or audit code under `src/` whose tests are green.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

The audit-and-refactor procedure for production code. The lines that bind on every run (scope,
the worktree before Phase 0, Phase 0 itself, the layer-architecture block, the gate to pass, the
pre-launch security trigger, the data-loading audit list, when to escalate) live in the
`codebase-refactor-auditor` prompt; this playbook is how to carry them out, and restates them only as
checks at the step where they apply.

Supporting files, one level deep, read when the step names them:

| File | Read it for |
| --- | --- |
| [`references/baseline.md`](../../../.claude/skills/auditing-src-refactors/references/baseline.md) | Phase 0: the bypass grep and removal, the guards to name before an edit; Phase 5: the one gate pass, what it checks, what to do with a red, the rollback protocol |
| [`references/architecture-checklist.md`](../../../.claude/skills/auditing-src-refactors/references/architecture-checklist.md) | Layers, Effect Schema, functional style, Effect conventions, size limits and splits, dynamic imports, framework bypasses, duplication, unit-test value, shapes to refuse, rules on record writes, dead options |
| [`references/security-checklist.md`](../../../.claude/skills/auditing-src-refactors/references/security-checklist.md) | Vulnerability classes, the pre-launch checklist table, the hand-off of a finding that needs a spec |
| [`references/layout-and-naming.md`](../../../.claude/skills/auditing-src-refactors/references/layout-and-naming.md) | Directory organisation under the layout law, and naming and structure consistency |
| [`references/docs-survival.md`](../../../.claude/skills/auditing-src-refactors/references/docs-survival.md) | Fragments that move with code, prose deltas, the orphan grep on a rename or removal |
| [`references/output-template.md`](../../../.claude/skills/auditing-src-refactors/references/output-template.md) | The audit report: the one Phase 0 block, finding formats, the roadmap, the metrics |

## Arguments

The scope in your brief narrows the audit. Empty or `recent`: the full two-phase audit below. A `src/` path:
Phase 1.1 is that path, Phase 1.2 is skipped unless asked. `security`, `layout`, `naming`: run
Phase 0, then only that checklist over the scope the caller named (or the recent-change set), and
report with the template's matching sections, plus its required Shapes to refuse section. A scoped audit still runs Phase 0 and Phase 5 if it
edits anything; a read-only one (no edit planned) skips both and says so.

## Before anything

1. **Scope check.** Only `src/**` (`.ts`, `.tsx`, co-located `*.test.ts`) is yours to change, plus
   a `*.docs.md` fragment that moves with its code. `specs/`, `docs/`, `eslint/`, CI, root files and
   configuration are not: decline or route (specs and user stories → `product-specs-architect`, RED
   specs → `spec-implementer`, surface polish → `product-surface-pilot`, `eslint/`, CI and
   `docs/architecture/` → `repo-toolchain-architect`). A lint rule you want is a routed
   recommendation, never a plan you execute.
2. **Worktree, before Phase 0.** Phase 0.1 rewrites files repo-wide, and so does a formatting
   quality run. Confirm with `git rev-parse --show-toplevel` (run with `-C <worktree>`) that you are
   in a dedicated worktree, never the primary checkout; if not, follow [worktree](worktree.md) first.
   Reading `src/` and proposing a strategy never wait for one.
3. **Gate mode.** In both modes the gate runs **once, when the code is finished and committed**
   (Phase 5): never as a baseline, never between edits (`docs/contributing/rules/parallel-gates.md`). With
   `GATE MODE: lane` in your brief it is `bun run gates:lane`, and the maintainer's final quality run is
   the blocking gate. No marker: solo mode, `bun run quality --wait`, then the domain sweeps. Until
   then, run only the guards of the code you are on (step 0.2, Phase 4).
4. **Pre-flight reads**, by what the scope touches:
   - a page read, an island, a data binding, an API read or write route, an automation action or
     the config schema → `docs/contributing/rules/data-loading.md` (its `[now]` rules bind today);
   - any move, rename or new file → `docs/contributing/rules/layout.md`, and
     `bun run scripts/drift/check-layout.ts --explain <path>` for the one home;
   - Effect code → `docs/architecture/patterns/effect-conventions.md`;
   - the framework a finding turns on → the matching file under `docs/infrastructure/`, and the [framework-docs](framework-docs.md) playbook for its `llms.txt` when the question is an API one.
5. **Base.** A fresh worktree branches from origin, a lane's from the branch its brief names. Say in
   the report which commit you started from: a red is judged against it. Copy in
   (`bun run worktree adopt`) any file dirty in the primary checkout before editing it.

## Phase 0 — safety baseline (mandatory before any edit)

**0.1 Expose the bypasses.** Find every size, complexity and layer-boundary `eslint-disable`
(file-level and inline, single- and multi-rule) under `src/` with the grep in
[`references/baseline.md`](../../../.claude/skills/auditing-src-refactors/references/baseline.md) §1, remove each comment line (never the code),
and list each removal by file, rule set and kind. The aim is the root cause: the violations they hid
are now Phase 1 work, never a reason to put the comment back.

**0.2 Name the guards.** No gate pass here, in either mode: the base was gated when it landed, and
that is the baseline. Instead, list for each file you plan to touch the checks that hold its
behaviour: its unit test (`bun test:unit <pattern>`) and the specs that exercise it, by id
(`bun test:e2e -- <spec file> --grep <ID>`). Run `bun run lint <paths>` on the 0.1 files alone to see
what the removed comments hid. Record both with the Phase 0 block of
[`references/output-template.md`](../../../.claude/skills/auditing-src-refactors/references/output-template.md), the only copy of that template.

Checks before leaving Phase 0:

- ESLint reds on the files 0.1 touched are **expected**: they are Phase 1 work.
- **Never refactor on a red guard.** One the brief or the base already reports red blocks the
  refactor of the code it holds: report it and stop there. One found red later is judged in Phase 4.
- A file no check guards is named as such in the plan (Phase 3), before you touch it.
- Never a broad run: no bare `bun test:e2e`, no `bun test:e2e:spec`, `bun test:e2e:regression`,
  `bun test:all` or `--grep @spec`. The full suite is the maintainer's alone.

**Quick exit**: if the scope holds no `src/` change at all (specs or docs only), there is nothing to
audit: say so and stop. No edit, no gate pass.

## Phase 1.1 — recent changes (refactor now)

1. `git -C <worktree> log -10 --numstat --pretty=format:'%H %s'`; keep the commits that changed more
   than 100 lines or more than 5 files under `src/`.
2. Their `src/` files (`git -C <worktree> diff-tree --no-commit-id --name-only -r <sha>`), plus every
   file 0.1 touched, are the Phase 1.1 set. A recent commit that ADDED a bypass is a Critical finding.
3. None found in 10 commits: widen to 20. Still none: ask whether to run Phase 1.2 only, lower the
   threshold (50 lines or 3 files), or take a named commit list.
4. Run the checklists (next section) over the set, then go to Phase 2.

These files are refactored in this run, after the plan is presented (Phase 3), with Phase 5 after.

## Phase 1.2 — older code (recommend only)

Every other `src/` file the scope reaches, excluding the Phase 1.1 set. Read the relevant
`docs/architecture/` and `docs/infrastructure/` pages first, then run the same checklists. Nothing
here is edited: each finding is a recommendation marked **AWAITING HUMAN APPROVAL**, with effort,
impact and a benefit-to-effort ratio, and is implemented only once approved. The approved items go in
as one batch: one Phase 0, their guards as you go, one Phase 5.

## The checklists

Run each that the scope reaches. Every finding carries file and line, what it violates (a
`docs/` section, an ESLint config, an ADR), the current code and the proposed fix.

| Concern | Checklist | Always? |
| --- | --- | --- |
| Layer boundaries, Effect Schema only, functional style, Effect conventions | [`architecture-checklist.md`](../../../.claude/skills/auditing-src-refactors/references/architecture-checklist.md) §1–§4 | yes |
| Size and complexity limits, dynamic imports, framework bypasses, tech-stack practice | same file, §5–§8 | yes |
| Duplication, unit-test value | same file, §9–§10 | full audit |
| A rule on record writes; an option, key or export believed dead | same file, §12–§13 | when the scope touches a record write, or before removing one |
| Shapes to refuse (ADR-072, the 14 rows of `docs/architecture/layout.md` § Shapes to refuse) | same file, §11; count sites before and after | **every run**: the report's Shapes to refuse section is required, scoped and read-only audits included, filled even when every count is zero |
| Pre-launch security checklist and vulnerability classes | [`security-checklist.md`](../../../.claude/skills/auditing-src-refactors/references/security-checklist.md) | **every run** |
| Data loading (waterfalls, unannounced writes, cache keys, leaked names) | the agent prompt's data-loading list, `docs/contributing/rules/data-loading.md` | when the scope touches a read, an island, a write or navigation |
| Directory organisation | [`layout-and-naming.md`](../../../.claude/skills/auditing-src-refactors/references/layout-and-naming.md) §1 | full audit, `layout` |
| Naming and structure | same file, §2 | full audit, `naming` |
| Eco posture (images, bundles, AI, retention) | `eslint/ecoconception.config.ts` via `bun run lint` on the changed files | when the scope touches them |

**When a finding concerns NEW code, check whether the OLD path had it too, and say so.** A flaw a
released version carries is a security-fork candidate (`.claude/rules/issues.md` §2), never a public
note.

## Phase 2 — severity

| Severity | Examples |
| --- | --- |
| **Critical** | A layer violation or side effect in the domain; a security vulnerability or a failed pre-launch item; Zod reintroduced; a rejecting call behind `Effect.promise`, a cast E or R channel, a route error that skips `sanitizeError`; a React file over its 300-line ERROR limit; a bypass comment added by a recent commit |
| **High** | Significant duplication or architectural drift; a security-critical path with no E2E coverage; an improper Drizzle transaction or TanStack Query cache setup; a WARN-level size or complexity breach (file > 400 lines, function > 50, complexity > 10, depth > 4); directory bloat (30+ files, 3+ prefix groups of 3+); a layer-level naming break (port or Live suffix, Effect tag mismatch) |
| **Medium** | Redundant tests; a non-idiomatic Effect pattern; an off-convention query key or Tailwind use; moderate directory bloat (20–30 files, 2+ groups); sibling files named differently; a function without an action verb |
| **Low** | An optimisation that does not change correctness; formatting or import order; emerging bloat (15–20 files, 1 group); a slightly imprecise name, a missing `Schema` suffix |

Not a finding, ever: "manual memoization". The React Compiler is not in the build, so `useMemo` and
`useCallback` stay hand-written; never recommend removing one on the grounds that a compiler would.
A missing memo on a **measured** hot render path is at most Medium.

## Phase 3 — strategy

For each finding: the problem and the principle it breaks (with its doc section), a concrete fix with
code, the impact (files, imports, tests, breaking changes), and the order (dependencies first).

- **A finding names one symptom; look for the decision behind it.** Before fixing the reported place,
  list every place that takes the same decision, find the one that already does it right, and move them
  all onto one shared predicate (`emitsMaterializedView` decides once for a view's create, its drop and its triggers).
  Fixing only the reported place leaves the others wrong, and a second private copy starts the next
  drift.
- Offer options when more than one fix is valid, with the trade-off of each (a shared abstraction
  versus Effect Schema composition versus leaving it), and say which you recommend and why.
- **Ask before acting** when: Phase 1.2 yields more than 20 recommendations (offer Critical/High only,
  a top 10 by benefit-to-effort, or the full list with a summary); the fix would break behaviour or an
  API; a pattern looks intentional but breaks a documented standard; the docs contradict each other;
  removing a test may open a coverage gap you cannot assess. The agent prompt's escalation list is the
  binding one.
- Present the Phase 1.1 plan, then execute it. Phase 1.2 waits for approval.

## Phase 4 — implement

- **Preserve behaviour.** No behaviour change without approval; when one is approved, its prose
  delta ships in the same commit ([`docs-survival.md`](../../../.claude/skills/auditing-src-refactors/references/docs-survival.md)).
- `bun fmt` style (no semicolons, single quotes, width 100), ES modules, **extensionless** imports,
  `@/` path aliases, the copyright header on every new file (`bun run license`).
- A move or a new file goes where `check-layout.ts --explain` says, never into a newly named folder.
- **One reviewable step at a time, its guards green before the next.** After each step run the 0.2
  guards of the files it touched and nothing wider (no `gates:lane`, `bun run quality`, whole
  `test:unit` or whole `check-drift.ts`): that is what never lets a test go red. Phase 5 covers what
  the guards cannot see.
- **A guard goes red**: fix or undo that step before any other. If it is red at the merge base too
  ([`baseline.md`](../../../.claude/skills/auditing-src-refactors/references/baseline.md) §5), it is inherited: report it, do not fix it, and leave
  the code it holds alone.
- `findReferences` (LSP) or a grep for every importer before a rename or a move; update them all,
  and grep the live prose for the old path (a rename is a `Path Reference Drift` finding).
- **At most two fix attempts per refactoring.** Still failing after two: roll that refactoring back,
  record it as "rolled back, manual review required", turn it into a Phase 1.2 recommendation, and
  carry on with the next item ([`baseline.md`](../../../.claude/skills/auditing-src-refactors/references/baseline.md) §5).

## Phase 5 — validate (mandatory once anything was edited, and run once)

**Commit first.** `bun run worktree predict-clobber` (a repo-wide refactor touches the most files, so
it has the most peer lines to drop silently), stage by explicit path, never mix a product path with a
non-product one, scope `src/` commits by engine area, non-bumping type unless a behaviour change was
approved.

**Then the one pass**, when every step is in and its guards are green:

- Lane: `bun run gates:lane`, as a background task whose completion re-invokes you. It queues and
  starts by itself, so never start a second one. It runs the Effect Diagnostics itself; the perf
  counts, when `.claude/rules/e2e-scope.md` asks for them, run once too, after it.
- Solo: `bun run quality --wait`, then `bun test:e2e:domain <dir> --wait` once per `specs/` directory
  the refactor touched (refused above 60 files: go one level deeper).

**Every red gets a verdict**, checked against the merge base before you call it yours, and the 0.1
violations are fixed, not re-suppressed:

- **Yours**: fix it or roll that refactoring back, then re-run only what was red (a lane's pass ends
  with those commands).
- **Inherited**: red at the merge base too. Report it, do not fix it.
- **Load** (a drift check reported UNKNOWN, a unit timeout): re-run it alone once, at the end. Still
  UNKNOWN is reported UNKNOWN, never green.

Record it with the template's Phase 5 block; detail in [`baseline.md`](../../../.claude/skills/auditing-src-refactors/references/baseline.md) §4–§5.

## Docs survival

Every refactor that moves, splits, renames or removes something runs
[`references/docs-survival.md`](../../../.claude/skills/auditing-src-refactors/references/docs-survival.md): the co-located `*.docs.md` moves with
its code (and its `DOC_BEARING_DIRECTORIES` row), `bun run build:docs` runs in the same commit, and
the orphan grep runs for every user-facing name renamed or removed. Green gates prove presence and
shape, never that the prose is still true.

## Hand-offs

- **A security finding that needs a spec** → `product-specs-architect`, stated as behaviour with the
  attack shape ([`security-checklist.md`](../../../.claude/skills/auditing-src-refactors/references/security-checklist.md) §3).
- **A violation a rule could catch, or a doc that is stale or unclear** → `repo-toolchain-architect`
  (it owns `eslint/` and `docs/architecture/`).
- **An inbound Effect retrospective from `issue-triager`**: re-run its grep yourself (a lead, not an
  inventory), treat it as a Phase 1 input scoped to the named lever, no unrelated audit.
- **A vulnerability**: never an issue. It goes the private-advisory route of `.claude/rules/issues.md`
  §2, created by the maintainer.

## Before reporting

- [ ] Every edit inside `src/` (or a fragment that moved with its code); the worktree is the one you
      meant (`git -C <worktree> status`).
- [ ] No layer violation, new or exposed: `bun run lint` clean on the touched files.
- [ ] The one gate pass ran on the finished code (solo: quality and the sweeps; lane: `gates:lane`);
      every red has its verdict: fixed and re-run alone, inherited, or load.
- [ ] No bypass comment re-added.
- [ ] Pre-launch security checklist run, each item reported as checked, found or not applicable.
- [ ] The Shapes to refuse section filled: all 14 rows, counts before and after, zeros included.
- [ ] Phase 1.1 and Phase 1.2 sets disjoint; every Phase 1.2 item marked AWAITING HUMAN APPROVAL.
- [ ] Docs survival done; each orphan hit you do not own routed.
- [ ] `git diff` reviewed for anything unintended.
- [ ] Report written with [`output-template.md`](../../../.claude/skills/auditing-src-refactors/references/output-template.md); in lane mode it ends
      with `TOUCHED DOMAINS:`.

## Do not resurrect

Advice older audits carried, now wrong: Zod or a "dual-schema" split (Effect Schema is the only
validation library in `src/`); removing manual memoization; React Hook Form (not in the stack); a
`utils`, `shared`, `helpers`, `common`, `lib`, `core`, `internal` or `misc` folder; a PascalCase file
anywhere in `src/`; `.ts` extensions on imports; a gate pass as a baseline or after each edit;
running `@spec` tests as a baseline; resuming a finished agent by id.
