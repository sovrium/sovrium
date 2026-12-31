# ADR-034: Placement Architecture — One Derivable Home Per File

**Status**: Accepted. Amended by [ADR-035](./035-documentation-co-located-with-code.md).
**Date**: 2026-09-14
**Decision Makers**: Founder, `repo-toolchain-architect`
**Supersedes**: [ADR-002](./002-domain-feature-isolation.md), [ADR-004](./004-presentation-layer-feature-based-structure.md)
**Amends**: [ADR-019](./019-eslint-architectural-exceptions.md) §1.5, §1.7
**Amended by**: [ADR-035](./035-documentation-co-located-with-code.md) (2026-09-22) — the layer manifest gains two DATA trees by exception (`docs`, `admin`), and the `src/` decision tree gains a step 2 for them, so it is now THIRTEEN lines. The tree reproduced below is the one W8 left; `.claude/rules/layout.md` is the live copy and the one a reader should act on. Amended again by ADR-035 [A1](./035-documentation-co-located-with-code.md#a1-2026-09-23--srclibrary-is-a-third-data-tree) (2026-09-23): a THIRD data tree, `library`, declared as a target; step 2 of the live tree names it.

---

## Context

The criterion the founder set: an AI agent must never have to think about where a piece of code goes,
so there is one dedicated place per file and a consistent tree. Measured against it, the four-layer
skeleton is real and enforced, naming is kebab-case and domain tests sit beside their subjects, but
the tree is **non-deterministic**: ten measured properties under which the same file can be argued
into several homes, each defensible, none derivable.

| #   | Finding                                                                                                                                              | What it costs an agent                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 1   | 14 grab-bag directories (`utils`, `helpers`, `shared`, `_shared`); `domain/utils/` is 97 flat files                                                  | any file can be defended anywhere                           |
| 2   | Domain logic in four homes: `domain/utils`, `domain/services`, `domain/validators`, `models/app/*-validation.ts`                                     | "service vs util vs validator" is a judgement call          |
| 3   | HTTP routes in two layers (`presentation/api/routes` 182 files, `infrastructure/server/route-setup` 77) with seven reverse imports                   | the dependency arrow runs both ways; one concern, two homes |
| 4   | SSR in three trees with a real `rendering ↔ ui` cycle                                                                                                | two answers to "where does SSR go"                          |
| 5   | One concern scattered (translation across 12 files in 5 directories); `automation` beside `automations`                                              | no feature-slug parity across layers                        |
| 6   | 184 `index.ts` holding 15,969 lines; the five largest DEFINE schemas and re-export nothing                                                           | a barrel cannot be trusted to be a barrel                   |
| 7   | 11 files over 1,000 lines                                                                                                                            | no place _inside_ the file either                           |
| 8   | 11 dead boundary patterns still named by allow rules; ADR-002 and ADR-004 describe a tree that no longer exists; 574 dead `src/` paths in live prose | stale enforcement reads as evidence                         |
| 9   | 59–65 singleton directories; `presentation/cli/` beside `src/cli/`                                                                                   | clicks that yield nothing                                   |
| 10  | Depth 10; the `schema.ts` composer convention holds in 4 of 8 siblings; 32 PascalCase files                                                          | unwritten, uneven conventions                               |

The pattern across all ten is the same: **every one of them started as a directory nobody
objected to.** No individual decision was wrong. The absence of a rule saying which
decision was available is what accumulated.

`scripts/` was reviewed on 2026-09-12 against the same criterion and scored the same way
for the same reason: 153 of 244 files flat at the root, no written membership rule for
`lib/`, and reachability spread over seven registries rather than one.

## Decision

**Every file has exactly one home, and that home is derivable from two facts: what the file
depends on, and which feature it serves.**

Four commitments follow, and each exists because the absence of it is a measured finding
above.

### 1. Placement is a decision TREE, not a taxonomy

Twelve lines for `src/`, six for `scripts/`, read top to bottom, first match wins. They are
written once, in `.claude/rules/layout.md`, which loads automatically under `src/**`,
`scripts/**` and `eslint/**`. A tree answers "where does this go?" in one pass; a taxonomy
answers it with a list of categories a reader has to rank by hand, which is finding #2.

The `src/` tree, as the rulebook states it — reproduced here because an ADR a reader cannot
act on is a memo:

```text
1. Process entry? src/index.ts (Live composition) | argv command → src/cli/commands/<verb>.ts
2. Imports no driver/framework (hono, drizzle, better-auth, react-dom/server, markdown-it, Bun.*, node:fs, fetch)? → DOMAIN (3). Else → 4.
3. DOMAIN: names a feature concept? → domain/models/app/<slug>/ (schema = property name; rule → *-validation.ts; computation → *-service.ts; never re-exported by index.ts).
   Feature-free helper? → domain/kernel/<topic>/. Wire shape? → domain/models/api/<slug>/. Process env? → domain/models/process-env/.
4. Orchestrates ports in an Effect program? → application/use-cases/<slug>/. Declares a port? → application/ports/{repositories/<slug>,services,contracts}/.
5. Answers an HTTP request? → presentation/api/<slug>/ (≥2-slug helpers → api/runtime/; app-wide middleware → api/middleware/; document assembly → api/openapi/).
6. Produces HTML on the server? → presentation/render/{page,resolve,elements,registry,props,styling,i18n,forms,markdown,scripts}/.
7. Runs in the browser? → presentation/islands/<component-type>/; cross-island code goes DOWN a tier: parts → hooks → runtime. An up-edge is a lint error.
8. A class recipe used by BOTH render and islands? → presentation/design/.
9. Otherwise it adapts an external system or is a port Live → infrastructure/<area>/ (*-live.ts, *-repository-live.ts); Layer composition → infrastructure/layers/*-layer.ts; Hono assembly → infrastructure/server/compose-hono-app.ts (the ONE file).
10. <slug> is from the canonical list; never coin a spelling. No slug fits → kernel (domain) or runtime (api/islands). Never utils/shared/helpers/common/lib/core/internal/misc.
11. A dir needs ≥3 files; index.ts = re-exports only ≤60 lines; a file ≤400 lines (schema DATA ≤800, *-island.tsx ≤250, *.generated.ts exempt).
12. Two candidates left? `bun run scripts/drift/check-layout.ts --explain <path>` prints the one home.
```

The `scripts/` tree is six lines and lives beside it. The two differ in exactly one place:
`lib/` is a banned name under `src/` and is THE shared directory under `scripts/`. That is
not an inconsistency — `scripts/lib/` has a written membership rule (imported by two or
more scripts, run directly by none, no `import.meta.main`), which is precisely what the
domain's `utils/` never had. A name is banned when it accepts anything.

### 2. The vocabulary is CLOSED and lives in ONE data module

`eslint/layout.ts` (with `eslint/layout-policy.ts`) holds 22 feature slugs, 11 frozen
kernel topics, the infrastructure area derivation, four island tiers, the layer manifests,
the banned directory names, the directory policy rows, the pins and the ceilings. The
ESLint configs and the drift gates both import it.

They import it rather than each carrying a copy because they used to carry copies, and the
copies disagreed — which is how a tree can be green on every gate simultaneously and still
be non-deterministic to place a file in. Closed rather than open because a kernel that
accepts a new topic on demand is a `utils/` directory with a better name.

### 3. Feature isolation survives; the TREE it was written against does not

ADR-002's rule — a feature model may not import another feature model — is right and is
kept. Its implementation is not: it named directories `table/`, `page/`, `automation/` and
a `common/` directory for shared code, and none of those exists. The tree is
`models/app/<slug>/` with a 22-entry slug list, `common/` is a banned name, and the rule
generalises to:

> `domain-feature(S) → S | auth | kernel | api | app-root | explicit measured edges`

`auth` is in that list because permission shapes are genuinely cross-feature; `kernel` is
the bounded answer to "no slug fits"; the explicit edges are measured at cut-over and then
frozen, so a NEW cross-feature import is a red build and a deliberate decision rather than
a silent one.

ADR-004's rule — group presentation code by feature rather than by `utils/` — is likewise
right and likewise written against four `utils/` directories that were consolidated into a
different four. The presentation layer's children become exactly `api/`, `render/`,
`islands/`, `design/`, which is the same instinct applied to the same layer eleven months
later with more evidence.

### 4. The law is HELD, and what is not held is SAID

| Concern                                                                                                   | Held by                                                                  |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| banned names, singletons, depth, kebab, layer manifests, slugs, suffixes, barrels, ceilings, capabilities | `Layout Drift` (`scripts/drift/check-layout.ts`)                         |
| a boundary pattern matching no file; a rule naming an undeclared type; a dead pin                         | `Boundary Pattern Liveness` (`scripts/drift/check-boundary-liveness.ts`) |
| a dead `src/` or `scripts/` path in live documentation                                                    | `Path Reference Drift` (`scripts/drift/check-path-references.ts`)        |
| how far the programme has got                                                                             | `Layout Scorecard` (`scripts/drift/check-layout-scorecard.ts`)           |
| an `index.*` that declares                                                                                | `sovrium/no-declarations-in-barrel`                                      |
| layer→layer reach                                                                                         | `eslint-plugin-boundaries`                                               |
| names, suffixes, ceilings                                                                                 | `eslint-plugin-check-file`, `max-lines`                                  |

Three blind spots are stated rather than hidden, because a gate with an unstated blind spot
is worse than no gate:

- **Depth and singletons inside `src/domain/models/app/**` are reported and will never be
  gated.** `scripts/progress/check-progress.ts` owns that subtree's shape and requires
  one-file directories this law would call singletons. Two gates with opposite opinions
  about one tree is worse than one gate with a written exception.
- **`specs/` is outside the law entirely.**
- **The `rendering ↔ ui` cycle is preserved inside `render/`** rather than broken. One
  tree, no cross-layer edge; the internal order
  `page → registry → elements → props | styling | i18n → design` is WRITTEN and not gated.
  Gating it would need a second import-graph reader for a cycle that is now internal to one
  directory, which is a cost without a corresponding failure mode.
- **`use-case → use-case` and `island → island` imports stay any-to-any.** The island TIERS
  are gated downward (`parts → hooks → runtime`, an up-edge is a lint error), and that is
  the edge that carried a real defect. Within a tier, and between use-cases, no measured
  defect justified a rule, and a rule with no measured defect behind it is a rule the next
  wave argues with rather than obeys.
- **Eight `render → islands` imports are PERMANENT pins, not a drain.** `RENDER_TO_ISLAND_PINS`
  (`eslint/boundaries.config.ts`) carries a `why` per entry and deliberately no `exit`. W7
  closed the one entry that had a real exit (`select-default-classes` moved to `design/`)
  and measured the rest to be structural: the design-system catalogue renders HYDRATED
  island markup, `fields.tsx` drags five crud-form siblings, the popups drag their island
  bodies, and `query-client` is runtime behaviour closable only by inverting it. A drain
  list whose entries never drain is a promise; a pin list with a reason is a decision.
- ~~**`scripts/lib/ts-ast-reader.ts` parses every file as `ScriptKind.TSX`**~~ — **CLOSED
  by S3.** A generic arrow (`const f = <V>(…) =>`) opened a JSX element and silently
  truncated the AST; 42 `.ts` files across `src/ scripts/ eslint/` mis-parsed, three of them
  modules of the drift kit itself. The dialect now comes from the file EXTENSION and a
  syntax diagnostic THROWS, so the class is unrepresentable rather than merely fixed. The
  Effect Span Census moved 286 → **288** as a result (both newly visible exports were
  already spanned), and no other gate's census moved. Kept struck through rather than
  deleted: the shape of the failure — a detector that loses a file reports a SMALLER census
  rather than throwing, and its own corpus floor does not catch it because the reduced
  number still clears the floor — is the part worth re-reading.

## Consequences

### What gets better

An agent asked to place a file reads twelve lines and gets one answer. A directory rename
becomes mechanical, because nothing is declared in a file named `index.ts` where it cannot
be found by name. A new grab-bag directory is a failing gate rather than a code review
someone has to win. And the enforcement stops lying: eleven dead boundary patterns and a
`SpecMappingService` selector pointing at a directory that never existed were both
_invisible_ before the gates that now watch them, and both read as coverage while
providing none.

### What it costs

Roughly 1,100 files move across eight serial waves, plus two `scripts/` waves either side.
Every wave is a rebase hazard for concurrent work, which is why they are strictly serial
and each is one revertible merge commit. Path-keyed configuration — 82 `src/` literals in
the boundaries config alone, 44 size-ceiling overrides, the island payload ceilings, the
suppressions file, the spec `Source:` headers — moves WITH its files or breaks silently;
that is what the migration engine's ten pre-flight checks exist for.

The honest residual: a move is a rename to git and a _deletion plus an addition_ to `git
log --follow` in some tooling. History is preserved by content, not by path.

### What this does NOT claim

It does not claim the resulting tree is optimal, only that it is **derivable**. Two
placements can both be reasonable and the law still has to pick one; where it picks, it
picks by rule rather than by taste, and the rule is written down with the finding that
produced it.

It also does not claim the gates are complete, and W8 is the wave that has to say so with
numbers rather than with a promise. Twelve of the sixteen `src/` rules are ENFORCING as of
this acceptance — `banned-dir-name`, `non-kebab`, `depth-over-7`, `unknown-slug`,
`foreign-suffix`, `schema-only-mirror-holds-logic`, `manifest-reexports-logic`,
`api-cross-slug-edge`, `layer-child-not-in-manifest`, `loose-file-in-slug-parent`,
`barrel-declares` and `barrel-over-60`, each measured at zero on the commit that turned it
on. `Path Reference Drift` is green with a baseline of ONE entry, down from 302.

### The `src/` rules that are not enforced, and why

They are `SRC_DEFERRED` in `eslint/layout-policy.ts`, which is the machine-readable half of
this section; the live counts are on the scorecard, not here.

- **`singleton-dir`** — eight directories. Thirty-four of the original fifty-six were
  members of a KEYED SET (`use-cases/<slug>/`, the port/repository pairs,
  `models/api/<endpoint-group>/`) where the floor asks the wrong question: the set of
  children is decided by the feature vocabulary or the URL surface, so every key gets a
  directory whether its feature is large or small, and a thin slug filed flat beside fat
  slugs filed in directories is the two-homes defect this law exists to remove. Those became
  `SINGLETON_EXEMPT_PARENTS`. What is left is eight grouping directories inside mostly-flat
  parents, each a real placement call in a tree this agent does not own.
- **`slug-alias`** — forty-seven. Seven hundred and forty-four of the original 791 were a
  CATEGORY ERROR rather than misplacements: under `src/domain/models/app/` every segment is
  an AppSchema property path or a discriminant value, under `src/infrastructure/database/`
  `schema` means the SQL schema, and under `src/domain/models/api/` a directory name is a
  URL segment of the endpoint whose wire contract it holds. Those are
  `SLUG_ALIAS_EXEMPT_PREFIXES`. A further ten were carve-outs the fold table had ALREADY
  written in prose ("`islands/comments/` stays — islands are keyed by TYPE") that the rule
  could not read; `SlugFold.except` makes them readable. The rest are genuine.
- **`file-over-ceiling`** — one. `islands/overlays/record-drawer-content.tsx` at 415 against 400. It was offered to W8 as an approved pin and DECLINED: a pin carries a written reason,
  and the honest reading of that file is three jobs in one (structured-value rendering,
  field controls, footer actions), so the reason would have been "not done yet". A backlog
  recorded as an exception stops being a backlog.
- **`capability-outside-home`** — one. `infrastructure/server/middleware/low-data-opt-out.ts`
  registers `GET /__sovrium/eco/low-data-opt-out`, a real route with a real handler, from
  the infrastructure layer. It is the reverse-arrow finding this rule was written for.

`Layout Scorecard --strict` therefore stays OFF in the pipeline. The mechanism landed in
W8 (the table is scored PER ROOT) and S3 finished it by adding `scripts/` to the gated set,
so `--strict` now fails on ALL THREE sections — a finish-line flag that skips a section is
a section whose numbers nobody answers for. Turning it on in the pipeline is one line in
`scripts/quality/check-drift.ts` on the day the remaining rows reach zero. It is not on
today because it would fail today, and a flag that has to be skipped is worse than one that
has not been set.

### The `scripts/` rules that are enforced, and the two that are not

S3 converted the process-spawning scripts to Effect programs, drove `scripts/`
`capability-outside-home` from 79 findings to 1, took `barrel-over-60` and
`registered-check-without-test` to 0, drained the `effect-invariants` suppressions baseline
for `scripts/**` to zero, and flipped seven more rules to enforcing — `scripts/` went from 6
enforcing rules to **13**, and its scorecard section from 11 of 15 rows at target to 13 of 15.

The two it did not, with owners, are in the table beside `ENFORCED_RULES` in
`eslint/layout-policy.ts`. One of them is worth naming here because it is a DECISION rather
than unfinished work:

- **`file-over-ceiling`** — `scripts/progress/check-progress.ts` is over its ceiling and is
  founder-reserved: its validation logic may not be edited by an agent. There is no
  ceiling-exemption mechanism: an exemption list whose only entry is the single thing blocking a row
  is a way of switching the row off while appearing to close it.

### What the progress gate reads

`scripts/progress/check-progress.ts` follows this tree: `EXEMPT_FILENAMES` holds `'app.ts'`,
`API_SCHEMA_EXEMPT_DIRS` holds `'combinators'`, and `acceptedCompositionNames` accepts the file that
defines a directory's own node. Schema files mirror their schema keys (founder ruling, 2026-09-18).

## Alternatives considered

**Leave it, and rely on review.** Rejected on the evidence: every one of the ten findings
passed review at the time. Reviewers approve a plausible directory; they do not hold a
whole-tree invariant in their heads, and an agent holds even less of one.

**Write the conventions as prose without gates.** Rejected because this repository has
already run that experiment twice. ADR-002 and ADR-004 are both correct, both prose, and
both describe directory trees that stopped existing without either document changing — and
`13-file-structure.md` renders a tree that has not matched `find src -type d` for months.
Prose that nothing checks becomes fiction at a rate this codebase has measured.

**One big-bang refactor.** Rejected. 1,100 files in one merge is unreviewable, unrevertible
in practice, and collides with every concurrent branch at once. Eight serial waves each
leave `main` green and each `git revert -m 1` cleanly until the next one lands.

**Enforce everything from day one.** Rejected: the gate would fail on thousands of findings
that are the programme's WORK rather than its regressions, and a gate that is red by design
gets skipped. Instead the INSTRUMENT is enforcing from day one — the floors and canaries
throw on every run — while the findings are report-only per rule until the wave that closes
it. A report-only check whose instrument can die silently reports a clean tree forever, and
that is the failure this split avoids.

**Machine-generate the tree from the schema.** Considered for `domain/models/app/` only,
where the directory structure genuinely mirrors `AppSchema`. Rejected as a generalisation:
the other three layers have no such source, and a generator for one quarter of the tree
would be a fifth convention rather than a unification.

## Amendments to ADR-019

ADR-019 sanctions architectural exceptions to ESLint rules. Two of its provisions are
narrowed:

- **§1.5 — inline boundary disables.** No new `eslint-disable` for a `boundaries/*` rule.
  An exception is a row in `PINNED` (`eslint/layout-policy.ts`) carrying its reason, or a
  drain entry carrying its EXIT CONDITION. The difference is that a pin list can be
  audited and an inline comment cannot: `Boundary Pattern Liveness` asserts that every pin
  names a path that exists, and nothing can assert that about a disable comment.
- **§1.7 — per-file size exceptions.** No new per-file `max-lines` override. Ceilings come
  from `CEILINGS`/`DIRECTORY_POLICY` by directory, and a file that cannot fit its ceiling
  is SPLIT. A per-file exception moves the ceiling to wherever the file already is, which
  is a measurement of the past rather than a limit.

Existing exceptions under both sections stay until the wave that dissolves them; the
narrowing is a ratchet against new ones.

## Review

**Review date**: 2027-03-14, or the day `Layout Scorecard --strict` first goes green — the
latter is the real trigger, and the date is the backstop.

## References

- `.claude/rules/layout.md` — the law itself: both decision trees, the manifests, the fold
  table, the pins, and the waves-pending table
- `eslint/layout.ts` + `eslint/layout-policy.ts` — the vocabulary, read by ESLint and by
  the gates
- `.claude/rules/quality-gates.md` — each gate's contract and skip flag
- [ADR-002](./002-domain-feature-isolation.md), [ADR-004](./004-presentation-layer-feature-based-structure.md) — superseded
- [ADR-019](./019-eslint-architectural-exceptions.md) — amended, §1.5 and §1.7
- [ADR-010](./010-testing-trophy-strategy.md) — unchanged; the test-file-presence invariant
  is orthogonal to placement
