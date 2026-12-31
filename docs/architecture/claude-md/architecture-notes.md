# Architecture principles — detail

> The long form of the root AGENTS.md section Architecture Principles: the presentation/cli/data-tree manifests, what the dependency arrow forbids, and the two layer-enforcement mechanisms.
>
> Moved verbatim out of the root `CLAUDE.md` on 2026-09-26, which keeps only the summary and the standing rules; this is the detail, read on demand. Where the two disagree, the code and the gates win over both.

## Architecture Principles

### Layer-Based Architecture (4 Layers)

1. **Presentation** (UI/API) - React components, Hono routes
2. **Application** (Use Cases) - Effect programs, workflow orchestration
3. **Domain** (Business Logic) - Pure functions, validation, models
4. **Infrastructure** (External) - Database, APIs, file system

**Dependency Direction**: Outer → Inner (Presentation → Application → Domain ← Infrastructure)

> **`src/presentation/`'s children are exactly `{api, design, islands, render}` since W6**, and that is mechanically enforced rather than conventional: `LAYER_CHILDREN` in `eslint/layout.ts` declares the manifest, `Layout Drift`'s `layer-child-not-in-manifest` rule FAILS on anything else — report-only until W8, enforcing for `src/` since — and `Boundary Pattern Liveness` proves every one of them is claimed by an element type. One home for HTTP (`api/`), one tree for everything that produces HTML on the server (`render/{page,resolve,elements,registry,props,styling,i18n,forms,markdown,scripts}/`), one tree for the browser (`islands/`), and a neutral leaf for the class recipes the last two SHARE (`design/`) — which exists because the two may not import each other, so a recipe both need has exactly one place to live. The six trees this replaced (`rendering/`, `ui/`, `utils/`, `styling/`, `translations/`, `scripts/`) took the `layer-child-not-in-manifest` count from 365 to 9, and W8 took the last 9 to zero.

> **`src/cli/`'s children are `{commands, runtime}` since W8**, and the split is the same one the api and island trees already carry: `commands/` holds one file per argv verb, `runtime/` holds what every verb shares BEFORE one is chosen — `dispatch.ts` picks the verb, `command-help.ts` prints the list, `schema-loader.ts` resolves the config each verb operates on. `src/cli/index.ts` stays a LOOSE file at that root and is exempt by `PINNED` rather than by the manifest: it is the binary's argv entry point, so the module system chose both its name and its position, and a rule that flags the one file nobody can move is a rule its reader learns to skip.

> **`src/` holds DATA trees by exception, and the manifest fails CLOSED** ([ADR-035](../../architecture/decisions/035-documentation-co-located-with-code.md)). `LAYER_CHILDREN` declares `docs: {sections, get-started, guides, operations}` (the in-binary manual), `admin: {config, assets}` (the operator console) since ADR-035 A1, `library: {manifest, block, connection, recipe, generated}` (the installable catalogue behind `sovrium library`) and, since A2, `skills: {sovrium-app, sovrium-data-model, sovrium-pages, sovrium-automations, sovrium-seo-geo, sovrium-report-issue, sovrium-design, sovrium-security, sovrium-performance, sovrium-agents, sovrium-translate}` (the Agent Skills `sovrium init` and `sovrium skills` write into a project — the one tree whose children are NAMES rather than kinds, because the format discovers a skill as `<name>/SKILL.md`; that upper-case file name passes `non-kebab` through `EXTERNALLY_NAMED_FILES`, a pattern rather than a pin, and the source carries no product version — the verb stamps it; beside the eleven directories sits one PINNED loose file, `sovrium-config-editor.agent.md`, the Claude Code subagent written to `.claude/agents/` from the same payload, held by `Skills Reference Drift` to `model: inherit` and a 350-line body, A2.9). None is a layer in the dependency sense: nothing flows through them and the `Presentation → Application → Domain ← Infrastructure` arrow gains no node; they are trees of DATA the binary ships. They are declared for a mechanical reason: `layerManifest` in `scripts/drift/check-layout.ts` FAILS on an undeclared `src/<layer>/`, so a new top-level tree cannot land without being written down. A declared tree is `status: 'target'` in `PINNED` and `DIRECTORY_POLICY` until the change-set that creates it, and `eslint/layout.test.ts` holds that ratchet in both directions — a declared-but-absent layer must carry a `target` pin, and its "layers exist today" list names every layer on disk; read which trees are still targets off the rulebook's manifest table, not off this line. **The library is reached lazily and never from the boot path**: only the `library` commands and the docs renderer may import it, by `await import()` of its catalogue, and its boundary element types land WITH its first entry (A1.3 spells them out, A1.4 lists every row that change-set must flip). A `*.docs.md` beside its source is treated exactly as a `*.test.ts` is: exempt from the directory's file-shape contract and from the ≥3-file floor because it is prose ABOUT the file beside it, NOT exempt from kebab naming, and capped at 200 lines.

> **What that arrow does and does not forbid.** Read literally it says Application never names Infrastructure — but `Effect.provide(XRepositoryLive)` names an infrastructure Layer, and that is _how_ a port gets its implementation. The enforced rule is narrower and more useful: **application logic must not reach infrastructure for BEHAVIOUR.** An application file may name an infrastructure **Layer at a composition seam**, plus **error types**, **logging**, and **pure utilities**; it must not hold a live database handle or call infrastructure to do work. Presentation carries the same distinction — its `presentation-api-route` allowances in `eslint/boundaries.config.ts` are each labelled "Composition root", because a route wiring Live Layers is legitimate and the violation there is inline data access, not the import. Counting `@/infrastructure/**` import specifiers therefore measures nothing on its own: the specifier cannot tell a Layer from a query.

### Functional Programming (Core Principles)

**Enforcement**: FP patterns automatically enforced via ESLint (`eslint-plugin-functional`) in the domain and application layers; the imperative zones (infrastructure, CLI, API routes, islands, the library entry) run none of the `functional/*` rules — see `docs/architecture/functional-programming.md` → Scope by Layer. See `docs/infrastructure/quality/eslint.md#functional-programming-enforcement`

**Layer Enforcement**: Enforced by **two** complementary mechanisms in `eslint/`, because neither suffices alone:

- `eslint-plugin-boundaries` (`boundaries.config.ts`) gates layer→layer reach by **element type**, i.e. by directory. The application layer's permitted infrastructure areas are enumerated in `APPLICATION_INFRASTRUCTURE_ALLOWLIST`; an area absent from that list is closed to use-cases. Add a port rather than widening the list.
- `no-restricted-imports` (`infrastructure.config.ts`, Block C1) gates by **exact specifier**, catching what a directory match cannot: `src/application/**` may not import the `@/infrastructure/database` barrel or `drizzle/db-bun`, since those hand a use-case the live database client — while the `*-repository-live` Layers on deeper paths stay allowed.

Details: `docs/architecture/layer-based-architecture.md#enforcement`. Note that a `message:` on a `boundaries` **allow** rule does not reach the developer — a fall-through violation reports the plugin's generic "no rule allowing … type X to type Y", so actionable guidance belongs in config comments.

**Test Naming Convention (Cross-Layer Pattern)**: Test separation by file extension, not directory structure:

- **Unit tests**: `*.test.ts` (Bun Test) - Co-located with source in src/ and scripts/
- **E2E tests**: `*.spec.ts` (Playwright) - Located in specs/ directory
- **Pattern-based filtering**: `bun test .test.ts .test.tsx` excludes `.spec.ts` files automatically
- **ESLint enforcement**: Prevents wrong test runner usage (see `docs/architecture/testing-strategy/06-test-file-naming-convention.md`)

## `schema.ts` per-component composers

Files named `schema.ts` in `src/domain/models/app/pages/components/component-types/data/{calendar,form,kanban,table}/` are deliberate **per-component composers**, not duplicates. Each `schema.ts` is the directory's entry point that combines its sibling files (e.g. `columns.ts`, `summary.ts`, `toolbar.ts`) into the exported `<Component>Schema`. The repeated filename across siblings is convention, not duplication — renaming would force longer import paths without benefit.

The brace list is the four directories that **currently** hold a `schema.ts`, and it is not a rule — the other `data/` siblings (`chart`, `gallery`, `kpi`, `list`) compose differently. Re-derive it rather than trusting this line; it named a `data-table/` directory for some time after that directory became `table/`. The **schema type literal** is `table`, and only the literal was renamed: the island directory `src/presentation/islands/data-table/` keeps its name deliberately (the island payload ceilings are file-keyed), as does the `data-fallback="data-table"` marker in the low-data-mode middleware.

```bash
ls -d src/domain/models/app/pages/components/component-types/data/*/ | while read -r d; do [ -f "$d/schema.ts" ] && basename "$d"; done
```

## Layer manifest and the file-structure doc (moved from the root `CLAUDE.md`, 2026-12-04)

- `src/presentation/` children are exactly `{api, design, islands, render}`; `src/cli/` children
  are `{commands, runtime}`; `src/` holds declared DATA trees (`docs`, `admin`, `library`,
  `skills`, `templates`) by exception. The manifest is `LAYER_CHILDREN` in `eslint/layout.ts`, and
  `Layout Drift` fails closed on anything undeclared.
- Layer enforcement is `eslint-plugin-boundaries` (`eslint/boundaries.config.ts`, by directory)
  plus `no-restricted-imports` (`eslint/infrastructure.config.ts`, by exact specifier). A `message:`
  on a boundaries allow rule never reaches the developer.
- The functional rules run in the domain and application layers only; the imperative zones
  (infrastructure, CLI, API routes, islands) run none of them (`IMPERATIVE_ZONES`,
  `eslint/infrastructure.config.ts`).
- Where a new file goes is derivable: the decision tree, slugs, kernel topics, island tiers and
  pinned exceptions live in `.claude/rules/layout.md` (detail: `docs/architecture/layout.md`;
  [ADR-034](../decisions/034-placement-architecture-one-derivable-home-per-file.md)). The tree is
  GENERATED into [`13-file-structure.md`](../layer-based-architecture/13-file-structure.md) and held
  byte-equal by `File Structure Doc Drift`: never hand-edit either generated block.
