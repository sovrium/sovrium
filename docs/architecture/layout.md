# Where a file goes (detail)

The full text of the layout law, read on demand. Its binding core, the part that loads whenever
you work under `src/**`, `scripts/**` or `eslint/**`, is
[`.claude/rules/layout.md`](../../.claude/rules/layout.md): both decision trees, the layer
manifests and one binding paragraph per section below, under the same headings. The core was
split out on 2026-12-04 so the rule fits the harness's per-file budget
(`docs/architecture/patterns/harness-context.md` §3). The two decision trees and the layer
manifest table live **only** in the core; every other section's full text is here. When the two
disagree, the core is stale: fix it from here.

The data behind all of it lives in `eslint/layout.ts` (with its policy rows in
`eslint/layout-policy.ts`), which the ESLint configs and the drift gates both read. For one
path, `bun run scripts/drift/check-layout.ts --explain <path>` prints the one home.

This file is in `.prettierignore`: its "File shapes" table is a generated block that `File
Structure Doc Drift` holds byte-equal to the generator's output, and a formatter padding the
table would fight the generator.

---

## The `src/` decision tree

In the core, [`.claude/rules/layout.md`](../../.claude/rules/layout.md), and only there.

## The `scripts/` decision tree

The tree itself is in the core. Its notes:

`build/` holds two kinds of inputs beside its scripts: the tap stamps (`homebrew/`, `scoop/`)
and the template sources (`template-sources/`, read by `generate-templates.ts`).

The two trees differ in one place, and only one: **`lib/` is banned under `src/` and is THE
shared directory under `scripts/`.** That is not an inconsistency. `scripts/lib/` has a
written membership rule — imported by ≥2 scripts, run directly by none, no
`import.meta.main` — which is exactly what the domain's `utils/` never had. A name is banned
when it accepts anything; `scripts/lib/` does not.

The comparison deliberately names no path: a rule illustrated only by a live path stops
illustrating anything the day the path is fixed — and starts failing `Path Reference Drift`.

---

## Layer manifests

The manifest table is in the core. Its notes:

Rule id: `layer-child-not-in-manifest`; a loose file at a layer root is
`loose-file-in-slug-parent`.

**One level down, `src/domain/models/` has a manifest of its own**: `MODELS_CHILDREN` in
`eslint/layout.ts` — `app`, `api`, `import`, `process-env`, `seed`, and `config-types`, the last
declared ahead of its files (W5-D moves the public config types out of the pinned `src/index.ts`
into `app-config.ts`, `automation-config.ts` and `code-context.ts`; `src/index.ts` keeps
re-exporting them, so `scripts/build/build-types.ts` reads one entry and `sovrium.d.ts` stays
byte-equal). Rule id: `models-child-not-in-manifest` (report-only, see below).

**The manifest FAILS CLOSED, and that is what the last three rows are for.** An
undeclared `src/<anything>/` is a `layer-child-not-in-manifest` finding —
enforcing for `src/`, measured at zero on the commit that closed the fail-open —
so a new top-level tree cannot land without being written here first. `docs`,
`admin`, `library`, `skills` and `templates` ([ADR-035](decisions/035-documentation-co-located-with-code.md),
the last three by its amendments A1, A2 and A4) are DATA trees rather than layers in the dependency
sense: nothing flows through them and the `Presentation → Application → Domain ←
Infrastructure` arrow does not gain a node. Each is `status: 'target'` in `PINNED`
and `DIRECTORY_POLICY` until the change-set that creates it, and
`eslint/layout.test.ts` asserts both halves — an absent layer must carry a
`target` pin, and its "layers exist today" list names every layer on disk, so the
commit that creates a tree fails until it flips its rows and names it there.
Read which rows are still *(target)* off the table above, never off this
paragraph.

**`admin/design/` is reference DATA, and the gates step around it by one predicate.**
`design-system/` and `canvas/` are the console's own design-system bundle export
(`adapters/claude-design/`'s project and canvas), written whole by `bun run design:console`
together with `prototype/`, the interactive prototype the same command builds from that canvas
(`scripts/lib/console-prototype/`); all three are two-way synced with claude.ai/design. No code imports them and no embed generator walks them, so `isConsoleDesignReference`
(`scripts/lib/drift/walk.ts`) takes those three folders out of every gate that judges authored
source — this law's walk among them, which is why they carry no `DIRECTORY_POLICY` row. Their
one gate is the report-only `Console Design Reference Drift`. The `README.md` beside them is
authored and governed, pinned for its name.

**The library is reached lazily, by two callers, and never from the boot path.**
Only the `library` commands and the docs renderer may import it, both through
`await import()` of the catalogue; a docs section manifest, a use-case and
anything the server loads may not. The boundary element types that hold this land
WITH the first entry — `Boundary Pattern Liveness` fails an element matching zero
files — and ADR-035 A1 spells them out so that change-set has nothing to invent.

---

## The placement rule (ADR-035)

**A paragraph goes to the narrowest thing it is true of.**

| True of… | Home | Guarantee |
|---|---|---|
| one option | an Effect annotation on that node: `description`, `defaultNote`, `howTo`, `examples` | deleting the node deletes its doc; `Schema Option Census` + the annotation census |
| one feature (a schema property directory, a component/field category, a CLI verb, an admin page) | `<feature>.docs.md` beside the code, with `<!-- sovrium:options XSchema depth=N -->` for its tables | `Doc File Presence` (declared denominator, both directions); a fragment moved or deleted fails `docs-structure.test.ts` and Bun's module load through the manifest import (never `tsc`: the `*.docs.md` shim is a wildcard; ADR-035 A5) |
| a workflow spanning features (get-started, guides, operations policy) | `src/docs/<area>/*.md`, where `<area>` is `get-started`, `guides` or `operations` — the only non-co-located prose, small and named | a guide containing a `sovrium:options` directive is a finding: duplication in its observable form |
| one request a person makes, linked to the config and engine features that answer it | `src/docs/use-cases/<slug>.md`, at most 100 lines (about 2 KB, `Docs Readability`); shape in `docs/architecture/patterns/reference-prose.md` §2a | a use case carrying a `sovrium:options` directive is a finding, as for a guide |
| the project rather than the software | the website | out of the binary |

**Write `description` BEFORE the checks.** In Effect 4 `Schema.Finite` and
`Schema.Int` ARE checks on a `Number`, so an `annotate` piped after one lands on
`ast.checks[0]` and on no node. That still counts as the option's description —
ADR-035 D1a, because a check cannot outlive its node — but it reaches the
published `app.json` unreliably or not at all, so a reader in an editor may not
see it. `Doc Annotation Census` prints the class as `described-via-check: N`.
The surviving order is `description` before the checks, `identifier` after them.

Three properties of a `*.docs.md` that follow from it being a SIBLING rather than
a member of its directory — the same standing `*.test.ts` has:

- exempt from `DIRECTORY_POLICY`'s `require`/`forbid`, and from the ≥3-file floor
- **not** exempt from naming: `_intro.docs.md` is `non-kebab`
- capped at 200 lines, because a fragment documents one thing

Fragment links point only at sibling source files or manifest-guaranteed article
anchors. Fragments are **public prose** — no `DEC-NNN`, no spec IDs, no private
paths, no customer names — held by `Docs Internal Reference Drift`, because they ship
inside every operator's binary.

## Feature slugs

The canonical 23: `tables pages forms auth automations connections ai agents design admin
buckets links redirects languages analytics activity realtime search mcp config seed
server signatures`.

Anything else that names a feature is an **alias** and folds into one of those. Read the
fold table off `SLUG_FOLDS` in `eslint/layout.ts` rather than from prose — it carries the
reason per row, and a list restated here goes stale the first time one changes. Rule ids:
`slug-alias`, `unknown-slug`.

Three things the fold table encodes that are easy to get wrong:

- **"LOGIC only" rows do not delete a directory.** `palette`, `env`, `llms`,
  `system-sources`, `components` and `actions` are **schema-only mirrors**: the directory
  mirrors an `AppSchema` property and `scripts/progress/check-progress.ts` reads it BY NAME, so
  deleting it breaks a Tier-2 gate. Only the logic that grew beside it folds into the owning
  slug. Rule id: `schema-only-mirror-holds-logic`.
- **`markdown` is a KIND, not a slug.** It is correct at `kernel/markdown`,
  `infrastructure/markdown` and `render/markdown` simultaneously, because it names a FORMAT
  at three layers rather than one feature with three homes.
- **`storage` folds to `buckets` as a slug and stays as an infrastructure AREA.** The fold
  is about features; `src/infrastructure/storage/` is an adapter directory, and
  `domain/models/process-env/storage/` holds the `STORAGE_*` env shapes. Both carve-outs are
  the row's `except`, so a `use-cases/storage/` would report (W5-B1 folded the last one into
  `use-cases/buckets/`) and those two do not.

### The wire-contract slug rule (`models/api/`, decided 2026-10-30, W5-A2)

**A child of `src/domain/models/api/` is a canonical slug, with no allow-list.** A route group
whose URL segment is not a slug (`/api/scim`, `/api/session`, `/api/users`, `/api/health`…)
files its contract under the slug that owns its endpoints — the same slug
`src/presentation/api/` already files its route module under. Where each one lives is
`API_ROUTE_FOLDS` in `eslint/layout.ts`: a `slug` and a `home` per segment.

- **Two gates, one table.** `unknown-api-slug` (Layout Drift) refuses a non-slug directory and
  names the row's home in its finding. The Tier-2 validator
  (`scripts/progress/api-schema-structure.ts`, called by `check-progress.ts`) accepts the home
  as satisfying the route group a story's `> **API Routes**:` header names, and treats a slug
  directory a fold lands in as reached, not orphaned. It used to require one directory per URL
  segment — the opposite law, which is why a fold could not be green on both gates at once.
- **The home keeps Tier 2 real.** `/api/scim` is satisfied by `models/api/auth/scim.ts` (or
  `auth/scim/index.ts`), never by `auth/` existing: `auth/` exists for `/api/auth`.
- **Folds flatten.** A group with one or two files lands as a FILE in the slug directory
  (`auth/scim.ts`, `admin/active-scope.ts`); only a group with three files or more keeps a
  directory (`auth/account/`). The singleton exemption covers the direct children of `models/api/`
  and `models/api/admin/` and nothing deeper.
- **Below the slug, a segment is a URL sub-resource** (`admin/design-system/`), which is all
  `SLUG_ALIAS_EXEMPT_PREFIXES` exempts from `slug-alias` there.
- **The root holds the cross-cutting wire envelope** (the error body, pagination, the
  list-search term) as loose files. A root file named after a slug or a route group is a
  contract in the wrong place, and Tier 2 says so. `combinators/` dissolves into it.
- A NEW route group whose segment is not a slug needs an `API_ROUTE_FOLDS` row in the same
  change-set as its contract; `eslint/layout.test.ts` holds each row to a canonical slug and to
  agreement with `SLUG_FOLDS`.
- **A wire shape served by no `/api/` route still lives here** (decided 2026-12-16): the
  transport does not move the contract out of `models/api/<slug>/`. The typed config edit
  operations (`models/api/config/`, ADR-092) are served over stdio and `sovrium op` only,
  because ADR-041 bans a config-mutation transport over HTTP. Tier 2 derives "reached" from
  the stories' `> **API Routes**:` headers, so such a directory carries a
  `NON_HTTP_WIRE_CONTRACTS` row in `scripts/progress/api-schema-structure.ts` naming its
  transport, never a story claiming a route that does not exist. The row is held both ways: a
  row whose directory is gone warns (stale), and a row whose directory a story route reaches
  is an error; every directory without a row is still an orphan when no route reaches it.

### The domain slug rule (amended 2026-09-14, W4)

**Under `src/domain/models/app/`, a top-level directory IS an `AppSchema` property.** That
is a narrower vocabulary than the 23 slugs, and the two are not interchangeable. The
property list is `DOMAIN_PROPERTY_SLUGS` in `eslint/layout.ts`, reconciled against the real
`AppSchema` and against the real tree by `eslint/layout.test.ts`; the eight slugs that are
not properties are DERIVED there as `NON_PROPERTY_SLUGS`.

Seven of those eight — `ai search activity realtime config server mcp` — are fold targets
for `application/`, `presentation/api/` and `infrastructure/` **only**. Inside the domain
their logic folds into the property that owns it: `ai-chat` and `rag` to `agents/`,
`ai-compute` to `tables/`. The eighth is `seed`, which needs no fold because
`src/domain/models/seed/` is a SIBLING of `app/` rather than a child of it.

Only **sub**directories of a property directory may carry a non-property name —
`design/catalog-specimens/` is the worked example. Rule id: `unknown-slug`, reported by
`Layout Drift` and explained by `--explain`.

Why it is a gate and not a style: `validateSchemaStructure` in
`scripts/progress/check-progress.ts` iterates every top-level entry of `models/app/` READ FROM
DISK and consults no barrel — a non-property directory there is an ERROR (`missing index.ts
entry point`) plus a WARNING (`does not correspond to any AppSchema property`), however the
parent barrel treats it. **Never add an `index.ts` to green it**: that asserts an `app.<name>`
property that does not and must not exist.

**A fold includes deleting the emptied directory.** `git mv` leaves the source directory
behind once its last file has gone, and check #5 still reads it off disk — so an otherwise
complete fold fails the gate on an empty folder. Finish with:

```bash
find src/domain -type d -empty -delete
```

### The `models/app` root (decided 2026-10-30, W5-A3)

A FILE at the root of `src/domain/models/app/` is legitimate in exactly five cases:

| Class | Examples |
|---|---|
| A scalar `AppSchema` property | `name.ts`, `version.ts`, `description.ts` |
| The `app*` composer family (with `index.ts`) | `app.ts`, `app-json-schema.ts`, `app-semantic-checks.ts` |
| A cross-property rule (a validation reading two or more properties) | `component-placement-validation.ts`, `grant-action-validation.ts` |
| A whole-config predicate | `requires-ai.ts`, `requires-storage.ts`, `removed-key-hints.ts` |
| Shared vocabulary read by two or more properties | `table-option-source.ts`, `component-style.ts`, `tailwind-class-list.ts` |

**A root file that exactly ONE property directory imports moves into that property** — it is
that property's file. The test is the importer set, never the name: `table-option-source.ts`
starts with `table` and is read by `forms/` and `pages/`. No gate measures the importer set
today (`property-file-at-models-root` was retired, see "Report-only verdicts" below);
`--explain` prints the classification for any root path.

## Kernel topics and infrastructure areas

**Kernel topics are FROZEN at ten**: `format sanitize identity time url matching
config-parsing sql color markdown`. Frozen deliberately — a kernel that accepts new topics
on demand is a `utils/` directory with a better name, and the point is that "no slug fits"
has a *bounded* answer.

A topic must clear the three-file floor on its own dependency-first merits: redaction helpers
live in `sanitize` (they make a value safe to emit), and a merge can never rescue a topic under
the floor, because a merge removes files. `eslint/layout.ts` carries the reason per topic.

**Infrastructure areas** are derived, not hand-written: today's `src/infrastructure/*`
minus the retired `utils`, `schema` and `search`, plus `egress`, `process`, `layers` and
`server`. `errors` was dissolved on 2026-10-30: pure tagged errors live in `src/domain/errors/`,
and an error that needs an infrastructure type lives in the area that raises it.
`browser` (ADR-043) was declared ahead of its directory and is now in the measured list, since
`src/infrastructure/browser/` exists. `computer` (ADR-115) is declared ahead of its directory the
same way, with its files as `target` rows of `PLANNED_FILES`; the change that creates
its `infrastructure/computer/` directory moves it to the measured list, which derives its `boundaries`
element. `eslint/layout.test.ts` compares the measured list against
the real tree, so a divergence is a failing test rather than a silently wrong constant.

## Island tiers

`runtime` < `hooks` < `parts` < `<type>/`. An island file imports **down** a tier,
never up. The three names replace three grab-bags (`_shared`, `shared`, `components`) whose
only distinction was an underscore; a strict order is what makes "where does this shared
island helper go?" answerable — one tier below every island that needs it.

**There is no `bus` tier.** The event bus and any helper read by island groups in more than
one subtree are cross-island runtime and live in `runtime/`; promoting modules to clear a
floor would be inventing a tier.

**The direction is ENFORCED, not conventional.** `eslint/boundaries.config.ts` declares one
element type per tier — `presentation-island-{runtime,hooks,parts}` — ahead of the
`presentation-island` catch-all, and gives each a `to:` list holding its own tier and the ones
below it, so an up-edge is a `boundaries/dependencies` error. `ISLAND_TIERS` in
`eslint/layout.ts` is the single spelling of the order; the element patterns and the rules are
generated from it, and adding a name there without adding a directory leaves a pattern
`Boundary Pattern Liveness` reports. Same-tier imports are legal (`runtime/` holds
twenty-five modules that legitimately read each other), and so is one component-type
directory reaching another — that is composition, not a rung.

## File shapes

<!-- generated:begin suffix-table -->

Derived from `DIRECTORY_POLICY` in `eslint/layout-policy.ts`, and rendered by
`scripts/build/generate-file-structure-doc.ts`. Rows marked *(target)* describe a directory
that does not exist yet, and are not matched against files until it does. A file
whose name matches no `require` shape of a `current` row is `foreign-suffix`.

| Directory | Accepts | Ceiling |
|---|---|---|
| `src/*.ts` | `index.ts` | 400 |
| `src/cli/commands/*.ts` | `*.ts` | 400 |
| `src/cli/commands/{client,design-system,import,init,library,organizations,seed}/*.ts` | `*.ts` | 400 |
| `src/cli/runtime/*.ts` | any kebab name, never `*-live.ts` / `*-routes.ts` / `*-island.tsx` | 400 |
| `src/domain/kernel/*/*.ts` | `*.ts` | 400 |
| `src/domain/errors/*.ts` | `*-error.ts`, `create-tagged-error.ts`, `config-rejected.ts`, `driver-failure.ts`, `index.ts` | 400 |
| `src/domain/models/app/*/*.ts` | `*.ts`, `*-validation.ts`, `*-service.ts`, `index.ts` | 800 |
| `src/domain/models/api/*/*.ts` | `*.ts` | 800 |
| `src/domain/models/process-env/*.ts` | `*.ts` | 800 |
| `src/domain/models/import/*.ts` | `*.ts` | 400 |
| `src/domain/models/import/flow/*.ts` | `*.ts` | 400 |
| `src/domain/models/import/formula/*.ts` | `*.ts` | 400 |
| `src/domain/models/import/form/*.ts` | `*.ts` | 400 |
| `src/domain/models/import/vendors/*.ts` | `*.ts` | 400 |
| `src/domain/models/config-types/*.ts` | `*.ts` | 400 |
| `src/application/use-cases/*/*.ts` | `*.ts` | 400 |
| `src/application/ports/*/*.ts` | `*.ts` | 400 |
| `src/application/errors/*.ts` | `*-error.ts`, `index.ts` | 400 |
| `src/infrastructure/*/*.ts` | any kebab name, never `*-routes.ts` | 400 |
| `src/infrastructure/layers/*.ts` | `*-layer.ts`, `index.ts` | 400 |
| `src/infrastructure/database/repositories/*/*.ts` | `*-repository-live.ts` | 400 |
| `src/infrastructure/server/*.ts` | `*.ts` | 400 |
| `src/presentation/api/runtime/*.ts` | any kebab name, never `routes.ts` / `*-routes.ts` / `*-live.ts` | 400 |
| `src/presentation/api/middleware/*.ts` | any kebab name, never `routes.ts` / `*-routes.ts` / `*-live.ts` | 400 |
| `src/presentation/api/openapi/*.ts` | any kebab name, never `*-live.ts` | 400 |
| `src/presentation/api/*/*.ts` | any kebab name, never `*-live.ts` / `*-repository-live.ts` / `*-adapter.ts` / `*-layer.ts` | 400 |
| `src/presentation/render/**/*.{ts,tsx,js}` | any kebab name, never `*-island.tsx` / `*-live.ts` / `*-adapter.ts` / `*-layer.ts` / `*-routes.ts` | 400 |
| `src/presentation/design/*.{ts,tsx}` | any kebab name, never `*-island.tsx` / `*-routes.ts` / `*-live.ts` / `*-adapter.ts` / `*-layer.ts` | 400 |
| `src/presentation/islands/*.{ts,tsx}` | `*-island.tsx`, `client.ts`, `island-client.tsx`, `island-registry.ts`, `view-type-islands.ts` | 250 |
| `src/presentation/islands/runtime/*.{ts,tsx}` | any kebab name, never `*-island.tsx` / `*-routes.ts` / `*-live.ts` | 400 |
| `src/presentation/islands/hooks/*.ts` | `use-*.ts`, `*-policy.ts` | 400 |
| `src/presentation/islands/parts/**/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` | 400 |
| `src/presentation/islands/admin/*/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` | 250 |
| `src/presentation/islands/**/*.tsx` | `*.tsx`, `*.ts` | 250 |
| `src/docs/sections/*.ts` | `*.ts` | 400 |
| `src/docs/get-started/*.md` | `*.md` | 400 |
| `src/docs/guides/*.md` | `*.md` | 400 |
| `src/docs/operations/*.md` | `*.md` | 400 |
| `src/docs/use-cases/*.md` | `*.md` | 100 |
| `src/admin/config/**/*.ts` | `*.ts` | 800 |
| `src/admin/assets/**/*` | any kebab name, never `*.png` / `*.jpg` / `*.jpeg` | 400 |
| `src/library/manifest/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` / `*.tsx` | 400 |
| `src/library/kit/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` / `*.tsx` | 400 |
| `src/library/block/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` / `*.tsx` | 400 |
| `src/library/connection/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` / `*.tsx` | 400 |
| `src/library/recipe/*.{ts,tsx}` | any kebab name, never `*-routes.ts` / `*-live.ts` / `*.tsx` | 400 |
| `src/skills/*/*` | `SKILL.md` | 500 |
| `src/skills/*/references/*.md` | `*.md` | 400 |
| `src/skills/*/evals/**/*` | `*.md`, `*.yaml`, `*.json`, `*.jsonl`, `*.sh` | 400 |
| `src/templates/*/**/*` | `*.md`, `design.json` | 800 |
| `scripts/quality/*.ts` | `check-*.ts`, `*.test.ts` | 820 |
| `scripts/drift/*.ts` | `check-*.ts`, `*.test.ts` | 820 |
| `scripts/progress/*.ts` | `*.ts` | 820 |
| `scripts/build/*.ts` | `*.ts` | 820 |
| `scripts/build/template-sources/**/*` | `*.md`, `*.yaml`, `*.yml`, `*.json`, `*.svg`, `*.avif`, `*.png`, `*.jpg`, `*.pdf`, `*.ico`, `*.txt`, `*.css`, `*.html`, `.gitkeep` | 800 |
| `scripts/release/*` | `*.ts`, `*.sh` | 820 |
| `scripts/dev/*` | `*.ts`, `*.sh` | 820 |
| `scripts/harness/**/*.ts` | `*.ts` | 820 |
| `scripts/hooks/*.ts` | `*.ts` | 820 |
| `scripts/test/*.ts` | `*.ts` | 820 |
| `scripts/baselines/*.json` | `*.json` | — |
| `scripts/lib/**/*.ts` | `*.ts` | 820 |

<!-- generated:end suffix-table -->

**Conventional names under `src/presentation/design/`, which its suffix row deliberately
does NOT enforce either.** A class recipe is `<family>-default-classes.ts` — NOT
`<family>-recipes.ts`, which W6 proposed and measurement refused:
`src/infrastructure/css/arbitrary-var-safelist.ts` collects recipes by
`entry.name.endsWith('-default-classes.ts')`, so the rename would have emptied the CSS
arbitrary-value safelist with no error anywhere. A token catalogue is `*-tokens*.ts`.
Everything else in the directory is a recipe INPUT or a recipe HELPER (`class-merge.ts`,
`css-var.ts`, `field-display.ts`, the four `.tsx` glyph modules) and is named after what it
holds.

**Conventional names under `src/presentation/api/<slug>/`, which the suffix row
deliberately does NOT enforce.** `routes.ts` is the slug's entry point — the file
`compose-api-routes.ts` imports — and `openapi.ts` is its document fragment. Everything else
is named after what it holds (`oauth-flow.ts`, `webhook-dedup.ts`, `signed-urls.ts`), exactly
as the rest of this law asks. W5a measured an allow-list of seven shapes against the real
tree and it rejected 88 legitimately-named files across 10 slugs, so the row now forbids what
it can decide — infrastructure and island shapes in the HTTP surface — and the convention
lives here, in prose, where a rule a machine cannot adjudicate belongs.

## Barrels and manifests

An `index.*` **re-exports and does nothing else**, in at most 60 lines. A declaration in a
barrel cannot be found by name, which is how 184 `index.ts` files came to hold 15,969 lines
and the five largest came to define schemas with zero re-exports. Under
`src/domain/models/app/`, a manifest additionally lists **schema files only** — a
`*-validation.ts` or `*-service.ts` in the re-export list is `manifest-reexports-logic`.

The `schema.ts` per-component composer convention is unrelated to this rule and is described
in the root `CLAUDE.md`; it moves here in the final wave, not before.

Rule ids: `barrel-declares`, `barrel-over-60`, `manifest-reexports-logic`.

`barrel-declares` is held twice over, by one definition. `sovrium/no-declarations-in-barrel`
(`eslint/barrels.config.ts`) fails a NEW declaration on the commit that introduces it;
Layout Drift's row counts the standing ones. The rule is armed over both roots; the
`scripts/` half matches nothing today, deliberately — a deny rule over an empty set.
Both call `isBarrelPassThrough` in `eslint/layout-policy.ts` — the rule walks an ESTree
`Program.body`, the gate walks a TypeScript `SourceFile.statements`, and only the ADAPTER
differs. A declaring barrel is fixed by a SPLIT — the declarations move into siblings named
after what they hold, behind a re-export barrel. The five island ENTRY POINTS spelled
`index.tsx` are PINNED rather than split: each is a mounted component the module system named
`index`. Their `exit` is a rename to `<name>-island.tsx`, which is not a bare `git mv`:
`islandChunkKey` derives a chunk key from the BASENAME and `ISLAND_MOUNT_CEILINGS`
(`scripts/lib/drift/island-mount-ceilings.ts`, read by `check-island-payload-budget.ts`) is
keyed by that string, so the rename and the budget re-key land together or each island
silently loses its mount ceiling. `EXEMPT_BARRELS` in
`eslint/rules/no-declarations-in-barrel.ts` is DERIVED from `PINNED` — one pin list, one
meaning.

Three refusals that look like false positives the first time. `export { x }` with no `from`
is refused — it reads like a re-export and is not one, since the binding must be imported or
declared first. `export default` is refused: a default export of an expression is a
declaration with no name at all. A bare expression statement is refused, because a side
effect in a barrel runs for every importer of anything in the directory. A type-only
re-export (`export type { T } from './t'`) is ALLOWED, and the text-scanning detector this
replaced got that one wrong in seven files.

## Capabilities

Some things a file DOES decide which layer it belongs to, whatever it is named:

| Capability | Only in | Because |
|---|---|---|
| Hono route registration | `presentation/api/**`, `infrastructure/server/compose-hono-app.ts`, `infrastructure/server/route-setup/**` (build-artefact serving only) | HTTP handling has one home |
| `react-dom/server` | `presentation/render/**`, the two renderer layers | server rendering has one home; a second closes an import cycle |
| `Bun.spawn*` / `execSync` | `scripts/lib/effect/`, `scripts/hooks/` | SC2 — a child started elsewhere is a child nobody kills on timeout |
| `readdirSync`, `ts.createSourceFile`, baseline JSON I/O, `interface Canary`, an unasserted `MIN_*` | `scripts/lib/` | SC6 — the kit exists so these have one implementation each |

Two scoping rules that are part of the law rather than concessions. **A capability row binds
ONE tree**: SC2 is a rule about tooling, and applied to `src/` it would report
`src/cli/commands/update.ts`, whose whole job is to spawn the installer. **Tests are exempt**: a
test's home is decided by its subject, not by what it exercises, so a route test building a
Hono app is coverage rather than a violation.

Rule id: `capability-outside-home`.

## Pinned files

`PINNED` in `eslint/layout-policy.ts` is the complete list of sanctioned exceptions, each
with its reason in the row. `src/index.ts` and `src/cli/index.ts` are composition roots that
happen to be SPELLED `index.ts` — the module system chose the name, not this law — so they
are exempt from the barrel rules and from every ceiling.

Rows carry `status: 'current' | 'target'`, and `eslint/layout.test.ts` asserts that
`current` rows exist on disk and `target` rows do not. **The second half is a ratchet, not
pedantry**: the wave that creates `compose-hono-app.ts` must flip its row in the same
change-set or the test fails and says so. A pin that silently landed without being adopted
is what makes a pin list decorative.

**A file planned ahead of time is not a pin either.** `PLANNED_FILES`, beside `PINNED`, names
files a programme has decided to create (today the shadcn sidebar split: three
`sidebar-*-default-classes.ts` recipes and three `islands/parts/sidebar-*.tsx` wrappers). A
row is the law applied early, not an exemption from it: `check-layout.test.ts` runs each path
through the real audit and its ceiling, and `eslint/layout.test.ts` holds the same
`target`/`current` ratchet as the pins.

**A name an outside FORMAT decides is not a pin.** The Agent Skills format discovers a skill
as `<name>/SKILL.md` — upper case, in every skill directory — so each skill's entry file
would fail `non-kebab`. A pin per file would be one reason copied per skill, and a pin also
lifts the ceiling, which is wrong here: the format itself caps an entry file at ~500 lines.
So `EXTERNALLY_NAMED_FILES` in `eslint/layout-policy.ts` lifts the kebab check for the FILE
NAME only, by an anchored, case-exact pattern with its authority in the row. Directory
segments are still checked (a `X_Y/` skill directory reports), the pattern names one tree (a
`SKILL.md` under the manual's tree reports), and `Skill.md` reports — no host would find it.
The second entry is the same allowance for the `claude plugin eval` mocks a skill's `evals/`
carries: a mock file is named by the raw MCP tool name (`browser_snapshot.md`) or the
format's `_server.md`, while case, grader and server directory names stay kebab.
`eslint/layout.test.ts` fails a pattern that matches no file on disk, so an entry cannot
outlive the files it was written for. (The skills tree was declared one change-set ahead of
its first file under a placeholder `'target'` pin; that pin was deleted, not flipped, when the
tree landed.)

**A skill's source carries no product version.** A literal in a skill's `SKILL.md` or in a
generated reference would go stale on every release and turn `Generated Assets Drift` red, so
neither holds one. The version belongs to the COPY a user receives: `sovrium skills` stamps
`metadata.product-version` from the running binary when it writes a skill, through
`stampProductVersion` in `src/infrastructure/assets/embedded-skills.ts`, and the MCP
`prompts/get` answer strips the frontmatter altogether.

## What is enforced by which gate

| Concern | Held by |
|---|---|
| banned names, singletons, depth, kebab, layer manifests, slugs, suffixes, barrels, capabilities, the `scripts/` manifest | `Layout Drift` (`scripts/drift/check-layout.ts`, `--skip-layout`) — enforcement is **per tree**: read how many rules fail for each tree off the gate's first line (`N enforcing for scripts/ and M for src/`), never off prose. The rules enforcing in neither tree are named with their count and owner in the deferral tables beside `ENFORCED_RULES` in `eslint/layout-policy.ts`. Every line of the gate's output names the tree it fails on. |
| file-size ceilings (rule 12) | `File Size Ceilings` (`scripts/drift/check-file-size-ceilings.ts`, `--skip-ceilings`) — ENFORCING, in PHYSICAL lines, against a per-file baseline that only shrinks (`scripts/baselines/file-size-ceilings.json`): a baselined file may not grow, a new file may not be born over its ceiling, `--update-baseline` lowers and drops but never raises. The standalone run prints the total overage last. `Layout Drift`'s `file-over-ceiling` row reports the same files by the same measure and gates nothing. |
| a boundary pattern matching no file, a rule naming an undeclared type, a dead pin, a shadowed pattern, **a governed file no element claims**, an element descriptor that is not a plugin-v7 folder (`partialMatch: false`, no `mode`), a single-file category sitting inside a foreign element | `Boundary Pattern Liveness` (`scripts/drift/check-boundary-liveness.ts`, `--skip-boundary-liveness`) — ENFORCING, all seven assertions, together with `boundaries/no-unknown-files: 'error'`. Neither has an ignore list, and neither may get one. |
| dead `src/` and `scripts/` paths in live documentation | `Path Reference Drift` (`scripts/drift/check-path-references.ts`, `--skip-path-references`) — ENFORCING, drain-only baseline |
| an `api/<slug> -> api/<slug>` import no row of `API_CROSS_SLUG_EDGES` declares | `Layout Drift`'s `api-cross-slug-edge` row — ENFORCING for `src/`. `boundaries` already FAILS an undeclared edge; this reads the real import graph and asks the other question, whether the declared list still describes the tree. |
| how far the programme has got | `Layout Scorecard` (`scripts/drift/check-layout-scorecard.ts`, `--skip-layout-scorecard`) — report-only in the pipeline: one row per rule PER TREE, and `--strict` gates every section. It stays out of `bun run quality` while rows are above target, each named with an owner in `DEFERRED` or beside `ENFORCED_RULES`; wiring `--strict` in is one line in `check-drift.ts` on the day they reach zero, and it is deliberately NOT staged as a commented-out line. |
| layer→layer reach, by element type | `eslint-plugin-boundaries` (`eslint/boundaries.config.ts`) |
| exact forbidden specifiers | `no-restricted-imports` (`eslint/infrastructure.config.ts`) |
| names, suffixes, an editor-time ceiling preview | `eslint-plugin-check-file`, `max-lines` (`eslint/file-naming.config.ts`, `eslint/size-limits.config.ts`). `max-lines` counts CODE lines against the same numbers, so it is strictly weaker than `File Size Ceilings` and can never fail a file that gate passes. |

Each gate's full contract: `.claude/rules/quality-gates.md`.

## Adding a slug, a topic or an area — the five places

1. `eslint/layout.ts` — the vocabulary constant (`SLUGS`, `KERNEL_TOPICS`, or the infra
   derivation).
2. `eslint/layout-policy.ts` — a `DIRECTORY_POLICY` row if the new name brings its own file
   shapes.
3. `eslint/boundaries.config.ts` — the captured pattern, **before** the files land.
4. This document — the fold table note, if the new name retires a spelling.
5. `eslint/layout.test.ts` — nothing to write, but run it: it is what proves the new name is
   kebab, unique, and not a banned or aliased spelling.

Adding a **kernel topic** is different: the list is frozen. Fold into an existing topic, or
make the case for a twelfth in the ADR — do not add one to the constant and move on.

---

## Open items

Re-measure off disk before planning one.

- **The deferred sibling readers**, held by `W5C_DEFERRED_SIBLING_READERS` in
  `eslint/boundaries.config.ts`, each with its exit written in the row.
- **The `ai` / `agents` / `mcp` slug line.** ADR-046 D6 keeps three
  slugs and draws the line by what runs a loop: `ai` is one model call, `agents` is anything
  with a loop or a conversation (the chat turn included), `mcp` is Sovrium's MCP server.
- **The `file-over-ceiling` and `capability-outside-home` rows** are named with their owners in
  the deferral tables beside `ENFORCED_RULES`; the ceiling backlog drains through
  `File Size Ceilings`.

A `status: 'target'` row in `eslint/layout-policy.ts` is a defect unless its comment names the
change that creates its directory. `eslint/layout.test.ts` fails a target row whose directory
exists, so the creating change-set flips it.

## Report-only verdicts

A `Layout Drift` rule that reports work still to do cannot fail. Such rules live in
`scripts/lib/drift/layout-advisories.ts`, are printed as report-only in the gate's report and
in `--explain` (as a `VERDICT` line), and are scored by `Layout Scorecard`. `PENDING_FLIPS` in
`eslint/layout-policy.ts` is the data; the change that drains a rule adds `src` to its
`ENFORCED_RULES` set and deletes its `PENDING_FLIPS` row in the same change-set.

| Rule id | Reports |
|---|---|
| `pure-logic-in-application` | a use-case importing no Effect, port, infrastructure, driver or host API — domain logic by step 3 (advisory: flips only at zero) |

`models-child-not-in-manifest` (a `domain/models/<x>/` outside `MODELS_CHILDREN`, a
loose `models/` file), `import-subarea` (a `models/import/` root file a cluster claims, an
undeclared sub-area), `unknown-api-slug` (a `models/api/<dir>/` that is not a canonical slug) and
`loose-use-case` (a file directly in `application/use-cases/`) are ENFORCING for `src/`.

Vocabulary read by two or more properties (`table-option-source*`, `component-style`,
`tailwind-class-list`) stays at the `models/app` root ("The `models/app` root" above).

Read the counts off the gate, never off this table.

## Rules learned the hard way

Each line is a rule the next move would otherwise rediscover at the same price.

- **A validator's normalisation is checked at EVERY comparison site, not at one.** A
  `camelToKebab` applied at the nested sites and at neither top-level one reported one folder
  twice over, as missing and as orphan.
- **A test fixture under `scripts/**` names a SYNTHETIC path, never a real one.**
  A sweep that rewrites paths reads `scripts/**/*.ts`, so a fixture spelling a real move
  collapses into an identity row.
- **Kernel membership is decided by the IMPORT GRAPH, not by a list.** A file belongs in
  `domain/kernel/` when it imports only other kernel files, `effect` and `node:` builtins —
  measure that first, then write the table.
- **A topic under the floor cannot be rescued by a later merge** — a merge removes files.
- **Where one tool writes what another verifies, they share ONE predicate**
  (`scripts/lib/drift/dated-records.ts`). Two copies disagree, and everything in the difference
  is changed without being checked.
- **Before arguing a directory is invisible to a gate, name WHICH reader you mean.**
  `check-progress.ts` mirrors the schema tree with three readers and only one consults a
  barrel.
- **A "duplicate" is proved byte-equivalent BEFORE it is merged.** Diff the bodies; drop the
  merge when they disagree rather than picking a winner.
- **`git mv` leaves the emptied directory behind**, and the schema-structure check still reads
  it: finish a fold with `find src/domain -type d -empty -delete`.
- **A deferral can re-open a reverse edge by moving the importee.** When you defer a file,
  enumerate what it IMPORTS as well as what imports it, and buy any edge explicitly with an
  exit condition.
- **A path assembled by a JOIN is invisible to every rewriter.** Grep for the LAST SEGMENT as
  well as the full path, and read every `join(`/template-literal construction among the moved
  set's importers.
- **A config test asserts on REPO-RELATIVE paths**, never on a `@/`-only spelling the
  rewriter cannot see — such a test passes when it should fail.
- **An ESLint `files:` glob that matches nothing raises nothing, ever** — it is an exemption
  over the empty set. `ESLint Files Liveness` reads the literals; nothing reads a computed glob.
- **A budgeted-unreadable selector needs a HAND-CHECK TABLE**, not a sentence
  (`KNOWN_UNREADABLE_SELECTORS`'s docblock).
- **Rebuild the island manifest from a COLD `dist/`** after any move that touches an
  island-reachable module, and commit the regenerated file WITH the moves:

  ```bash
  rm -rf dist \
    && bun run scripts/build/build-runtime-assets.ts \
    && bun run scripts/build/generate-embedded-runtime-assets.ts
  ```

### Shapes to refuse

The architecture audit of 2026-12-05 ([ADR-072](decisions/072-thin-routes-and-ports-for-route-behaviour.md)):
one row per shape, its gate, and the one doc that holds the rationale and the fix. Every row is
gated: stage A landed with the record, stage C on 2026-12-06 after the `aiAccess` removal merged.
A frozen gate fails on a NEW site only; its existing sites drain lane by lane. A zero-baseline
gate has no suppression left and may not get one.

| Refuse | Write instead | Gate | Doc |
|---|---|---|---|
| A private email regex (validator or finder) | `isValidEmail`, `isBareMailbox`, `findEmailAddresses` | `sovrium/no-email-regex` (zero baseline) | [`kernel-parsers.md`](patterns/kernel-parsers.md) § Email |
| A second kernel helper under a name another topic already exports | import the one helper from its topic | `Kernel Duplicate Names` (drain-only baseline, empty) | [`kernel-parsers.md`](patterns/kernel-parsers.md) |
| `try { JSON.parse(…) }` or `try { new URL(…) }` | the kernel parsers (`@/domain/kernel/format/json-text`, `@/domain/kernel/url/parse-url`) | `sovrium/prefer-kernel-parse` (frozen) | [`kernel-parsers.md`](patterns/kernel-parsers.md) |
| A second `canonicalJson` anywhere in `src/` | import it from `kernel/format/canonical-json.ts` | `Canonical JSON Single Definition` (drain-only baseline, empty) | [`kernel-parsers.md`](patterns/kernel-parsers.md) |
| `new Date()` / `Date.now()` in `src/domain/` | "now" as a parameter, from `serverNow(env)` | `sovrium/no-domain-clock` (zero baseline) | [`domain-clock.md`](patterns/domain-clock.md) |
| A hand-written read `fetch(` in an island | `usePlannedQuery`, or the server-drawn props | `sovrium/no-island-read-fetch` (frozen) | [`islands-data-fetching.md`](patterns/islands-data-fetching.md) § Hand-written fetch |
| `as Record<string, unknown>` in `src/presentation/render/` | the decoded schema type | `sovrium/no-record-cast-in-render` (frozen) | [`coding-standards.md`](claude-md/coding-standards.md) § Decoded config props |
| `dialect.kind === 'sqlite'` in a `table-queries/` builder | a `dialect.sql` (`DialectSqlStrategy`) method | `sovrium/no-inline-dialect-branch` (frozen) | [`database-access-strategy.md`](patterns/database-access-strategy.md) § The dialect seam |
| `dialect.kind === 'sqlite'` in a repository | a `dialect.sql` (`DialectSqlStrategy`) method | `sovrium/no-inline-dialect-branch` (zero baseline) | [`database-access-strategy.md`](patterns/database-access-strategy.md) § The dialect seam |
| A `src/domain` unit test with fewer than two assertions | assert the behaviour: accepted and refused inputs, each branch, the edge a caller relies on | `Domain Test Substance` (drain-only baseline, empty) | [`quality-gates.md`](quality-gates.md) |
| A boundaries comment saying "type-only" over a value allowance | `dependency: { kind: 'type' }`, or name the value sites | `Type-Only Allowance Truth` | [`quality-gates.md`](quality-gates.md) |
| `process.env` / `Bun.env` in application, domain, api or render (a `process.env` default parameter included) | `yield* ProcessEnv` / `ServerEnv`, or a parameter | `sovrium/no-ambient-env` (zero baseline) | [`how-to-change.md`](claude-md/how-to-change.md) §8 |
| `yield* <X>Repository` in a route (or `.use`, `Effect.service`, `Effect.flatMap` of the tag) | one use-case, run by `runHandlerEffect` + `respondWith` | `sovrium/no-repository-in-route` (zero baseline) | [`use-case-conventions.md`](patterns/use-case-conventions.md) § Thin routes |
| A value import from `infrastructure/` for behaviour in a route | a port (`Context.Service`) yielded by a use-case | boundaries: `infrastructure-auth` by `kind: 'type'` for routes and `api/middleware/` (no value site left); storage, realtime and AI refused for every route, by value and by type (no site left, nothing re-allowed) | [`ports-for-route-behaviour.md`](patterns/ports-for-route-behaviour.md) |

Allowances for `sovrium/no-ambient-env`: the two env services themselves,
`application/ports/services/process-env.ts` (its `defaultValue` is the live environment) and
`server-env.ts` (decodes it on each read). The render seam needs none: `render-env.ts` in
`src/presentation/render/page/` falls back to `ProcessEnv.defaultValue()`, and its binding
(`withRenderEnv`) sits in `src/infrastructure/layers/page-renderer-layer.ts`, outside the rule.
The request seam needs none either and is the only one: a route helper that holds only the Hono context reads
`requestEnv(c)` (`src/presentation/api/runtime/request-env.ts`, the `ProcessEnv` of the services
the request published), never a scope of its own or a `process.env` default parameter. Its
sibling `requestRealtime(c)` (`src/presentation/api/runtime/request-realtime.ts`) hands a live
connection its realtime ports (`RealtimeChannels`, `LiveConnections`, `OnlinePeople`), read once at
the handshake from the same published services, because socket callbacks run outside any Effect
fiber and cannot `yield*` a port.

The rationale of each gate, its exact contract and its fix are in
[`quality-gates.md`](quality-gates.md); a red lint names its doc in the message.

## History

The law and its reasons are [ADR-034](decisions/034-placement-architecture-one-derivable-home-per-file.md);
this file keeps the rules.
