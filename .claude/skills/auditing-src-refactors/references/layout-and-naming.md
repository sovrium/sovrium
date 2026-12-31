# Directory organisation and naming

**Placement is a law, not a judgement call.** Every file in `src/` has exactly one home, derived from
what it depends on and which feature it serves. Read `.claude/rules/layout.md` first; its decision
tree is the answer, and `docs/architecture/layout.md` holds the full text and the generated "File
shapes" table. When two homes survive the tree, ask the gate rather than choosing:

```bash
bun run scripts/drift/check-layout.ts --explain <path>   # prints the one home
```

The heuristics below only tell you a directory is worth looking at.

**Contents:** 1. Directory organisation · 2. Naming and structure · 3. Merging two component types

## 1. Directory organisation

**Three consequences of the law, each overriding any older advice:**

- **Never invent a directory name.** Feature directories come from `SLUGS`, domain property
  directories from `DOMAIN_PROPERTY_SLUGS`, kernel topics from the frozen ten, infrastructure areas
  from the derived list, all in `eslint/layout.ts`. `utils`, `shared`, `helpers`, `common`, `lib`,
  `core`, `internal` and `misc` are banned names under `src/`.
- **A directory needs at least three files.** A two-file extraction is a singleton with a plural name:
  fold it into the topic or slug that owns it.
- **A fold is finished only when the emptied directory is deleted.** `git mv` leaves it behind, and the
  progress script still reads it off disk: `find src/domain -type d -empty -delete`.

**Detection.**

- Bloat: more than 15–20 files directly in one directory
  (`ls -1 <dir>/*.ts <dir>/*.tsx 2>/dev/null | wc -l`). A count is a prompt to re-read the tree for
  those files, never a mandate to subdivide.
- Prefix groups: three or more files sharing a hyphenated prefix (`sql-*`, `lookup-*`), where the
  prefix is doing a folder's job.
- Suffix groups: `*-generators`, `*-repository-live`.

**Analysis.** List the top-level files, group them by prefix (first segment, or two for `sql-column-*`)
and suffix, rank the groups by size, then run `--explain` on each candidate: the proposal is the homes
the gate prints, with the prefix dropped from each moved name. Every file left over still has one home;
"ungrouped" is not an answer.

**Severity.**

| Severity | Shape |
| --- | --- |
| High | 30+ files and 3+ prefix groups of 3+ |
| Medium | 20–30 files and 2+ groups |
| Low | 15–20 files and 1 group |

**Import impact, before proposing a move.** `findReferences` (LSP) per file, or
`grep -rn "from '@/<old/path>" src/` per group, and state it: "moving 9 files touches about 35 imports
in 12 files". Barrels re-export only (below), so a barrel never hides a move's cost.

**Try the move before planning it.** `--explain` answers where a file may live, not who may import it
there, and import boundaries differ by area: a route may import `src/infrastructure/process/` but not
`src/infrastructure/telemetry/`, and a feature model may not read `src/domain/models/process-env/`. So
`git mv` one file, update its importers, and lint the moved file **and its importers**: the refusal
lands on the importers while the moved file stays clean, and the typecheck reports nothing. If a
boundary refuses, undo the move; never widen the policy to fit it.

**Then search the old path everywhere**, hidden folders included: `rg --hidden "<old/path>"`, reading the
hits in `scripts/lib/`, `scripts/drift/`, `scripts/baselines/` and `eslint/`. Several gates name files
one by one (`FIELD_BLOCK_READERS`, a surface's `readsIn`, `no-auth-door-allowlist.json`), so moving code
out of a listed file turns a reviewed site into an unreviewed one. The row follows the code, with its
reason; the rule never changes. Those lists are `repo-toolchain-architect`'s: route the row, or move a
part no list names.

**Do not reorganise** a directory under 15 files, one with no prefix group of three, one in active
development on several branches, or one that already follows a clear pattern (one file per entity).

**Gates that hold the result** (all inside the Global Drift Check of `bun run quality`, each with its
own skip flag): `Layout Drift` (`scripts/drift/check-layout.ts`: names, singletons, depth, manifests,
slugs, suffixes, barrels, ceilings), `Boundary Pattern Liveness`
(`scripts/drift/check-boundary-liveness.ts`), `Path Reference Drift`
(`scripts/drift/check-path-references.ts`: **a rename you make is a dead path in live prose until you
grep the docs for the old path in the same change-set**), and the report-only `Layout Scorecard`.

A worked report shape (historical: this reorganisation of `src/infrastructure/database/` has landed;
never re-raise it, and measure the tree before quoting any count):

```markdown
### Directory organisation: src/infrastructure/database/ (43 files)

| Prefix | Files | Candidates |
| --- | --- | --- |
| `sql-*` | 9 | sql-generators.ts, sql-column-generators.ts, ... |
| `lookup-*` | 5 | lookup-expressions.ts, lookup-view-generators.ts, ... |

Proposed homes (from `check-layout.ts --explain`): `sql/generators.ts` (was `sql-generators.ts`), ...
Import impact: ~35 imports in 12 files. Severity: High.
```

## 2. Naming and structure

Conventions: `docs/architecture/naming-conventions.md` and `docs/architecture/file-naming-conventions.md`.
ESLint (`@typescript-eslint/naming-convention`, `eslint-plugin-check-file`) and `Layout Drift` catch
the mechanical part; the audit looks for the semantic part.

**Files and folders.**

- kebab-case everywhere in `src/`, no exception: a PascalCase file is a `non-kebab` finding, page
  components included;
- `index.ts` barrels **re-export and do nothing else**, in at most 60 lines (`barrel-declares`,
  `barrel-over-60`; `sovrium/no-declarations-in-barrel` fails a new one). Under
  `src/domain/models/app/` a manifest lists schema files only: a `*-validation.ts` or `*-service.ts`
  in it is `manifest-reexports-logic`;
- unit tests `*.test.ts` beside their source, E2E `*.spec.ts` in `specs/`.

**Symbols.**

| Kind | Convention | Flag |
| --- | --- | --- |
| Function | camelCase with an action verb (`get`, `create`, `validate`, `transform`, `handle`); booleans `is`/`has`/`can`/`should` | `userData()`, snake_case, a PascalCase non-component |
| Type, interface | PascalCase, no `I` prefix, no `Type` suffix; component props `<Component>Props` | `IUserProfile`, `UserProfileType` |
| Effect service | tag class PascalCase noun; its tag string equal to the class name; the implementation `<Name>Live` | `Context.Tag('Repo')` on `TableRepository`; a Live layer without the suffix |
| Domain schema | PascalCase + `Schema` (`AppSchema`); inferred type without the suffix | missing suffix, mismatched type name |
| Wire contract (`src/domain/models/api/`) | camelCase + `Schema` (`aggregateRecordsResponseSchema`) | a PascalCase contract |
| Component, hook | component PascalCase in a kebab file (`button.tsx` exports `Button`); hook `useX` in `use-x.ts` | a hook file without `use-` |
| Constant | primitive SCREAMING_SNAKE_CASE; object or array camelCase with `as const` | the reverse |
| Error class | PascalCase + `Error`, `_tag` equal to the class name | missing suffix, `_tag` mismatch |

**Layer-specific file shapes** (the authoritative table is "File shapes" in
`docs/architecture/layout.md`, generated from `DIRECTORY_POLICY` in `eslint/layout-policy.ts`; these are
the rows audits hit most):

| Directory | Shape |
| --- | --- |
| `src/domain/errors/` | `<concept>-error.ts` |
| `src/domain/kernel/<topic>/` | any kebab name; ten frozen topics (`format sanitize identity time url matching config-parsing sql color markdown`); "no slug fits" folds into one of them, never an eleventh |
| `src/domain/models/app/<property>/` | the schema file named after its `AppSchema` property; rules `*-validation.ts`, computations `*-service.ts`, neither re-exported by `index.ts` |
| `src/application/ports/repositories/<slug>/` | `<entity>-repository.ts`; a port serving two or more slugs stays at the `repositories/` root |
| `src/application/ports/services/` | `<capability>-service.ts` or `<capability>.ts`; shared shapes in `src/application/ports/contracts/` |
| `src/infrastructure/database/repositories/<slug>/` | `<entity>-repository-live.ts` |
| `src/infrastructure/layers/` | `*-layer.ts` |
| `src/presentation/islands/hooks/` | `use-<name>.ts` or `<name>-policy.ts`: the only `use-*` home |
| `src/presentation/render/props/` | SSR prop builders (`*-builder.ts`, `resolve-*.ts`); a `use-*.ts` there is a misplaced hook |

Siblings follow one pattern: a `UserRepo.ts` beside `table-repository.ts` is a finding.
`Layout Drift`'s `foreign-suffix` row reports a file matching no shape of its directory's policy row.

**Greps** (from the worktree):

```bash
find src -name "*.ts" -o -name "*.tsx" | grep '[A-Z]'                  # wrong casing
grep -rn "interface I[A-Z]" src/ --include="*.ts" --include="*.tsx"    # I-prefixed interfaces
grep -rnP "function [a-z]+_[a-z]+" src/ --include="*.ts" --include="*.tsx"   # snake_case functions
grep -rn "Layer.succeed\|Layer.effect" src/ --include="*.ts" | grep -v "Live"  # Live suffix candidates
```

`grep` here may be ugrep, which can return silent false negatives on UTF-8 input: when a grep finds
nothing you expected, confirm with `rg`.

**Severity.**

| Severity | Shape |
| --- | --- |
| High | a layer-specific shape broken (a port not `*-repository.ts`), an Effect tag mismatch, a contract named with the wrong convention |
| Medium | siblings named differently, a function without an action verb, an `I`-prefixed interface |
| Low | a slightly imprecise name, a constant cased off-convention |

Report each with the path, the current name, the expected name and the convention it cites. A rename of
a user-facing name also runs [`docs-survival.md`](docs-survival.md).

## 3. Merging two component types

First establish whether they are two names for one shape or two shapes. Each type is a
`[TypeLiteral, fields]` row in
`src/domain/models/app/pages/components/component-types/component-type-union-definitions.ts`:

- **Both rows name the same `Fields` object**: the merge is a deletion. Every key carries over.
- **Two objects**: reconcile them key by key before writing the plan. Two keys that cannot be declared
  together get a row in `component-xor-rules.ts`, or one of them is silently ignored.

Either way, tell the author where the old spelling went: a retired type gets a row in `retired-types.ts`
(`renamed-types.ts` when only the name changes), a retired option value one in `retired-values.ts`, and
a renamed or dropped property one in the `removed-keys.ts` beside its component. Without it the author
reads a bare refusal. The merge is a schema change, so `product-specs-architect` decides it.
