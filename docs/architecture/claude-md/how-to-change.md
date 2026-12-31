# How to change X

The contributor entry: for each common change, the files to touch, the gate that proves it,
and the agent that owns it. Where a single file goes is answered by the law in
`.claude/rules/layout.md` and, for one path, `bun run scripts/drift/check-layout.ts --explain
<path>`. Gate contracts: `.claude/rules/quality-gates.md`.

**After any schema change** (rows 1 to 5): regenerate `schemas/app.json` (`bun run src/cli/index.ts
schema --output schemas/app.json`, `Schema Drift`) and the skill catalogues (`bun run
build:skill-references`, `Generated Assets Drift`); give every new option a `description`
written BEFORE its checks (`Doc Annotation Census`). A user-facing change carries its docs
fragment in the SAME commit (`.claude/DOCS-SYNC.md`).

## 1. A table field type

- **Owner**: `product-specs-architect` (schema, spec), then `spec-implementer`.
- **Touch**:
  - first apply the business test ([ADR-069](../decisions/069-schema-declares-business-engine-owns-mechanics.md)): every new option must state something about the app; an option tuning how the engine stores, indexes or computes the field is engine behaviour or an environment variable (§8), and an option switching off a reader's affordance is never added;
  - `src/domain/models/app/tables/fields/field-types/<category>/<x>-field.ts` and its test,
    exported from the category `index.ts`;
  - add it to `FieldUnionSchema` in `src/domain/models/app/tables/fields/field.ts`;
  - add the column to `fieldTypeToPostgresMap` in
    `src/infrastructure/database/sql/sql-type-mappings.ts` (SQLite is derived from it);
  - add an entry to the two total maps: `src/presentation/design/field-type-behavior.ts` and
    `src/presentation/islands/data-table/editors/editor-registry.tsx`;
  - update the category `*.docs.md`.
- **Data loading** (`.claude/rules/data-loading.md` §3a): a new field type stays out of the
  read-set cache until it is in `FOLLOWED_FIELD_TYPES`, with why a write generation follows it; a
  field that reads another table (lookup, rollup, link display) must have that table in the closure.
- **Proved by**: unit tests, `tsc` (the two total maps), E2E in
  `specs/tables/field-types/<category>/`.
- **Trap**: the Postgres map is not total; grep a sibling type literal for the other switches.
- **Trap (a field PROPERTY)**: it reaches a data-table cell only when
  `src/presentation/render/props/resolve-field-cell-meta.ts` lists it, in `DISPLAY_META_KEYS` for
  reading or `EDIT_META_KEYS` for editing. Unlisted, the form honours the option and the grid
  silently ignores it. Add the key with the option, and test the grid as well as the form.
- **Name**: an option whose name tunes the engine (a `*Ms` timer, `cache*`, `refresh*`, `provider`, `model`…) fails `Infrastructure Key Census` unless it is a reasoned `business` row of `scripts/baselines/infrastructure-key-allowlist.json`.

## 2. A page component type

- **Owner**: `product-specs-architect`, then `spec-implementer`.
- **Touch**:
  - first apply the business test ([ADR-069](../decisions/069-schema-declares-business-engine-owns-mechanics.md)): every new option must state something about the app; an option tuning how the engine loads, refreshes, hydrates or paces the component is engine behaviour or an environment variable (§8), and an option switching off a reader's affordance is never added;
  - `src/domain/models/app/pages/components/component-types/<category>/<x>.ts`, exported
    from the category `index.ts`;
  - add it to BOTH `allComponents` and `ComponentTypeSchema` in
    `component-type-union-definitions.ts` (`component-type-union.ts` derives the type unions and
    holds `UNSTYLEABLE_COMPONENT_TYPES`);
  - name it as shadcn/ui names it when shadcn has the component, and give it shadcn's anatomy
    (slots, `data-slot`, states) when it does not ([ADR-045](../decisions/045-shadcn-as-the-design-system.md) D3, D7);
  - add a renderer to `COMPONENT_REGISTRY` in
    `src/presentation/render/registry/component-registry.ts`;
  - write its one-sentence purpose in `COMPONENT_TYPE_PURPOSES`
    (`src/domain/models/app/pages/components/component-types/catalog.ts`), and its specimen under
    `src/domain/models/app/design/catalog-specimens/` (`SPECIMEN_BY_TYPE` is built from these): a
    component to draw, or a `refusal` whose note says why there is none. Then run
    `bun run build:admin-preset`;
  - update the category `<category>.docs.md`.
- **Data loading** (`.claude/rules/data-loading.md` §3 and §4): add its case to the page data plan
  compiler in `src/domain/models/app/pages/data-plan/` and, if it draws
  server-side, a stable region id; its island seeds from the page payload, reads through
  `planned-query` with `meta: { reads, class }` and is a lazy chunk. No loading,
  refresh or navigation option on it, ever.
- **Proved by**: `Component Renderer Drift` (checks both directions and that the two union
  lists match), `Schema Option Census`, `catalog.test.ts` (one purpose per type, both directions),
  `specs/admin/design-system/`, E2E in `specs/pages/<category>/`.
- **Trap**: a type the engine draws no element for goes in `UNSTYLEABLE_COMPONENT_TYPES`.
- **Trap**: a type that draws its content from its own fields, not from `children` or `content`,
  goes in `SELF_DISPLAYING_TYPES` (`src/presentation/render/props/empty-element-styles-builder.ts`).
  Otherwise it counts as empty and gets an inline `display: inline-block`, which silently defeats
  its own flex layout and gap.
- **Name**: an option whose name tunes the engine (a `*Ms` timer, `cache*`, `refresh*`, `provider`, `model`…) fails `Infrastructure Key Census` unless it is a reasoned `business` row of `scripts/baselines/infrastructure-key-allowlist.json`.

## 3. An automation action

- **Owner**: `product-specs-architect`, then `spec-implementer`.
- **Touch**:
  - first apply the business test ([ADR-069](../decisions/069-schema-declares-business-engine-owns-mechanics.md)): every new option must state something about the app; an option tuning how the engine retries, times out or calls a vendor is engine behaviour or an environment variable (§8), and an option switching off a reader's affordance is never added;
  - `src/domain/models/app/automations/actions/<family>/<op>.ts`;
  - in `actions/action-union.ts`, add both the `Schema.Union` member AND the arm of
    `type Action`;
  - write the handler in `src/application/use-cases/automations/action-handlers/<family>.ts`
    and register it in `defaultActionHandlers` (`registry.ts`);
  - update `actions/<family>-actions.docs.md`.
- **Data loading** (`.claude/rules/data-loading.md` §6): a write action commits through the
  primitive that announces to the change feed and propagates the run's mutation id into its
  events; classify it as read or write for the read-only bridge code read models run on.
- **Handler input**: the schema describes the settings as written, where a template is a text; the
  handler receives them filled in. Decode them through `decodedHandler`
  (`action-handlers/decoded-handler.ts`), relaxing with `mapFields` the fields a template may
  fill, as `webhook.ts` does. A service the handler needs goes in `StepRequirements`
  (`run/step-requirements.ts`) and in `AutomationRuntimeLayer`, and in `RunRequirements` when the
  run itself uses it.
- **Proved by**: `action-union-parity.test.ts` (the two unions are joined by a cast, so `tsc`
  cannot), `registry-schema-coverage.test.ts`, E2E in `specs/automations/actions/`.
- **A new way to START an automation** gates, at the moment it fires, on
  `isAutomationOperationallyEnabled` with the paused names loaded
  (`src/application/use-cases/automations/paused-automation-names.ts`), never on `enabled` alone.
  An operator can pause an automation without touching the config; a path that reads only the
  config keeps firing while the console says it is paused.
- **Name**: an option whose name tunes the engine (a `*Ms` timer, `cache*`, `refresh*`, `provider`, `model`…) fails `Infrastructure Key Census` unless it is a reasoned `business` row of `scripts/baselines/infrastructure-key-allowlist.json`.

## 4. An API route

- **Owner**: `product-specs-architect` (wire schema, spec), then `spec-implementer`.
- **Touch**:
  - `src/presentation/api/<slug>/routes.ts` (a `chain<X>Routes` function) and its
    `openapi.ts`;
  - the wire schemas in `src/domain/models/api/<slug>/`;
  - chain it in `src/presentation/api/compose-api-routes.ts` (never `.route()`: RPC breaks);
  - register the OpenAPI group in `src/presentation/api/openapi/group-registry.ts`.
- **Rules**: authenticate with `requireSession` (`api/runtime/auth-helpers.ts`), check object
  access, and return 404 when access is denied (S1). Shape every response through the wire
  schema (S4). Send every error through `sanitizeError` (E5).
- **Data loading** (`.claude/rules/data-loading.md` §3 and §5): a WRITE route commits through the
  announcing primitive (`Change Feed Write Coverage`), accepts the mutation id and returns
  the write receipt filtered by table and row (`Write Receipt Coverage`); a READ route
  is reachable through the batch endpoint `POST /api/reads`, and its contract sits under
  a canonical slug, never a new `api/reads/` directory.
- **Proved by**: `openapi-emission.test.ts`, `specs/api/`, the domain's spec directory.
- **Trap**: a cross-slug `api/` import must be declared in `API_CROSS_SLUG_EDGES`.

## 5. A CLI verb

- **Owner**: `product-specs-architect`, then `spec-implementer`. The manual page itself is always `product-specs-architect`'s.
- **Touch**:
  - `src/cli/commands/<verb>.ts`;
  - add a key to `exitCommands` or `persistentCommands`, and a `HELP_TEXT` line, in
    `src/cli/index.ts`;
  - add per-command help to `COMMAND_HELP` in `src/cli/runtime/command-help.ts` (that file sits
    at its line ceiling, so a new help text usually lives in a sibling such as
    `src/cli/runtime/reference-help.ts` and is spread into `COMMAND_HELP`);
  - add new flags to `src/cli/runtime/flag-vocabulary.ts` — `KNOWN_BOOLEAN_FLAGS` or
    `KNOWN_VALUE_FLAGS`, or they are rejected; a value flag ALSO goes in `FLAG_VALUE_OPTIONS`, or
    its value is read as the positional config path; a `<noun> <verb>` command joins
    `NOUN_VERB_COMMANDS`;
  - write `src/cli/commands/<verb>.docs.md`, then in `src/docs/sections/cli-api.ts` both
    **import** it (`import <verb>Body from '@/cli/commands/<verb>.docs.md' with { type: 'file' }`)
    **and** give it a `defineArticle({ …, body: <verb>Body })` — a fragment that is written but
    not imported never reaches the manual;
  - regenerate `bun run build:docs`, `bun run build:skill-references` (the `cli-verbs`
    catalogue lists every dispatch key), `bun run build:skills` and `bun run build:css-assets`
    (new string literals in `src/` are Tailwind candidates);
  - a verb an agent runs while editing a project (as `sovrium dev` and `sovrium validate` are)
    is named in the config-editor agent file `src/skills/sovrium-config-editor.agent.md`
    (ADR-035 A2.9), whose prose is `product-specs-architect`'s: `build:skills` re-embeds it, and
    `Skills Reference Drift` resolves its `sovrium docs` addresses and holds its frontmatter
    (`model: inherit`) and its 350-line body.
- **Proved by**: `Docs CLI Command Drift`, `CLI Voice Drift`, `Generated Assets Drift`, E2E in
  `specs/cli/commands/`.
- **Trap**: a command stops by throwing `CliExit` or `CliRefusal`; only the runner
  (`src/cli/runtime/run-command.ts`) ends the process. A `catch` around internal code can therefore
  swallow a stop, and the command ends with code 0. Call `rethrowCliStop(error)` first in that
  `catch`, or use `tryCommandPromise`.

## 6. A library connection or recipe

- **Owner**: `product-specs-architect`, then `spec-implementer`.
- **Touch**:
  - `src/library/connection/<provider>.ts` or `src/library/recipe/<a>-to-<b>.ts`;
  - add a LITERAL lazy `import()` to `src/library/manifest/catalogue.ts`;
  - generated operations need three more steps: pin the vendor spec under
    `scripts/library/sources/<provider>/`, run `bun run build:library-operations`, and add an
    import line in `src/library/manifest/operations.ts`. Read the vendor's licence first: no
    set from a description whose terms forbid redistribution; `"retrieval": "fetched-at-build"`
    in the manifest when no licence is found, or when the URL names one commit;
    `"retrieval": "no-pinned-address"` when the URL serves whatever is current; a `licenceNotice` beside it and a `licenses/`
    asset row when the licence requires its notice to travel (founder ruling 2026-12-18).
- **Proved by**: `Library Entry Validity` (decodes, `env` read in both directions, manual
  article, https docs link, `verifiedOn`) and `Library Operations` (sha and byte-equal
  regeneration).

## 7. A docs fragment

- **Owner**: `product-specs-architect`. The console's fragments are `product-surface-pilot`'s.
- **Touch**:
  - write `<topic>.docs.md` beside the code;
  - import it with `with { type: 'file' }` in its `src/docs/sections/<section>.ts`;
  - run `bun run build:docs`;
  - a fragment in a NEW directory also needs that directory in `DOC_BEARING_DIRECTORIES`
    (`scripts/drift/check-doc-coverage.ts`).
- **Proved by**: `Doc File Presence`, `Docs Link Drift`, `Generated Assets Drift`.
- **Trap**: fragments are public prose (no internal ids, no customer names), ≤ 200 lines.

## 8. An environment variable

- **Owner**: `product-specs-architect`, then `spec-implementer`.
- **Touch**:
  - `src/domain/models/process-env/<area>.ts` (a `…EnvSchema` plus `parse…EnvConfig`) and its
    test, exported from `index.ts`;
  - document it in `src/cli/commands/env-vars*.docs.md`;
  - add it to `ENV_EXAMPLE_CONTENT` (`src/cli/commands/env-example-template.ts`) and, when a
    template reads it and the generated block does not cover it, to that template's `env[]` in
    `src/templates/<slug>/template.yaml` (a template's `.env.example` is generated by
    `sovrium init`, ADR-035 A4.3). Not to the root `.env.example`: that file lists only the
    variables for working on this repository, and `bun run setup` writes the ones you need.
- **Moved from the schema** (a key removed under ADR-039 D2r whose value genuinely differs per instance, [ADR-069](../decisions/069-schema-declares-business-engine-owns-mechanics.md) D3): add the variable as above, then in the SAME change-set as the key's removal give the key's refusal hint the variable's name (its area's `removed-keys.ts`), name the variable in the `Replace with` cell of the upgrade guide's `Removed | Replace with` row, and let the variable's default equal the value most configs had, so an operator who set nothing sees no change. When one value is right for everyone, add a constant instead and no variable.
- **Read it through the env services, never ambiently** (ADR-072): a use-case reads
  `yield* ProcessEnv` (`application/ports/services/process-env.ts`) and parses with the area's
  `parse…EnvConfig`; the server's decoded values (base URL, port, origin) come from
  `yield* ServerEnv`; a domain function takes the decoded value or the env record as a
  parameter, never a `process.env` default. A route or renderer gets the value from the
  use-case it calls; a route helper holding only the Hono context reads `requestEnv(c)`
  (`presentation/api/runtime/request-env.ts`), the one env seam of a request, never a scope or
  a default parameter (its sibling `requestRealtime(c)`, in `request-realtime.ts`, hands a live
  connection its realtime ports). `process.env` / `Bun.env` are read only at a composition root and in
  `domain/models/process-env/` parsers given the record. A test overrides with
  `Effect.provideService(ProcessEnv, { … })`, never by mutating `process.env`. Held by
  `sovrium/no-ambient-env` over application, domain, `presentation/api` and `render` (a
  `process.env` default parameter counts), at zero baseline: no suppression may be added.
- **Proved by**: the unit test, and `check-env-secrets.ts` (placeholders only).
- **Trap**: no gate ties the schema to the docs; the docs update is on you.

## 9. A drift check

- **Owner**: `repo-toolchain-architect`.
- **Touch**:
  - `scripts/drift/check-<x>.ts` and a co-located test;
  - add a `CHECKS` entry with its `skipFlag` in `scripts/quality/check-drift.ts`, and to its
    header lists. That file sits at its File Size Ceiling, so register through a sibling list
    under `scripts/lib/drift/` (`docs-prose-checks.ts`, `harness-checks.ts`, `id-checks.ts`) and
    keep the registry line-neutral;
  - add the flag to the Tier 1 flags paragraph in
    `docs/architecture/claude-md/quality-pipeline.md`;
  - add a contract paragraph to `docs/architecture/quality-gates.md` whose bold lead names the
    gate in backticks (`> **\`<Gate Name>\` …**`), so `scripts/lib/gate-contract.ts` points a red
    run at it;
  - put any baseline in `scripts/baselines/`.
- **Proved by**: `check-drift.test.ts` (fails when a flag is undocumented) and `Layout Drift`
  (`registered-check-without-test`).
- **Design** (enforcing or baseline or report-only, floors, canaries, traps): the `adding-a-drift-check` skill.
- **Rules**: plain TypeScript returning a `DriftOutcome` (SC1). Use the kit in
  `scripts/lib/drift/` (walk, baseline, floors, canaries). A floor plus canaries must make an
  empty walk throw. Turn enforcement on only in a commit where the count is already zero, or
  behind a shrinking baseline.

## 10. A demo template

- **Owner**: `product-surface-pilot` (loop owner). Its specs and stories are `product-specs-architect`'s;
  the generator, its gates and the archetype machinery are `repo-toolchain-architect`'s.
- **A template is named for the job it does** (`crm`), never for a tool, and may receive data from
  several. The method is `docs/user-stories/template-apps/README.md`; the sequence is the
  `adding-a-tool-template` skill.
- **Start one** with `bun run template:new <job-slug> --tools <key,key,key> --archetype
<tables-base|forms|automations> --category <category> --out <directory> [--dry-run]`
  (`scripts/dev/template-new.ts`). It lays the category study's skeleton and a draft coverage record
  under `<directory>/<job-slug>/`, and prints the ordered pending list, with one import adapter per
  tool, MISSING when `sovrium import` does not read it. `--out` has no default and is refused
  inside any checkout of this repository. It writes no `stories.md`
  (`progress --strict` refuses an empty one), no overlay and no catalogue row (either breaks
  `build:templates` or ships the template early).
- **Read and check a coverage record** with `bun run coverage:figures <coverage.md, library.md or a
directory> [--check]` (`scripts/dev/coverage-figures.ts`): the six figures recomputed, ready to
  paste, then everything the method refuses. It is a command and not a drift gate.
- **Where a template's specs and stories are**: `specs/templates/<slug>/` and
  `template-apps/<slug>/`. For a template whose directories still carry a tool's name,
  `scripts/lib/template-names.ts` finds them from the catalogue (`formerly`, `importFrom`); nothing
  reads a tool off the text of a slug.
- **Touch**:
  - an overlay under `scripts/build/template-sources/overlays/<slug>/`: `overlay.yaml` (index
    data: `archetype`, `name`, `description`, `category`, `topics`, optional `headless`,
    `jobs`, `importFrom`, `replaces`, `formerly`, `drop`, `substitutions`), `template.yaml` (the manifest, copied
    verbatim; the scaffold's `AGENTS.md` takes its tagline from it, `.env.example` and README are generated from it —
    ADR-035 A4) and a `tree/` holding only the files that differ from the archetype's (a file
    there replaces the archetype's whole; there is no YAML merge);
  - add the slug to `order` in `scripts/build/template-sources/catalog.yaml`, then run
    `bun run build:templates` (writes `src/templates/<slug>/` and `src/templates/catalog.json`)
    and `bun run build:template-design-records`; commit sources and output together as
    `chore(templates):` (founder ruling, 2026-11-08). Never edit the generated tree in place;
  - add the slug to `src/templates/README.md` and to `LAYER_CHILDREN.templates` in
    `eslint/layout.ts` (a `repo-toolchain-architect` one-liner);
  - write `docs/user-stories/template-apps/<slug>/stories.md` and
    `specs/templates/<slug>/<slug>.spec.ts`;
  - preview it with `bun run app:template <slug>`; `bun run dev:import-vendor` serves the fake
    vendor API for a migration walk-through.
- **Which file each part goes in** is the one project layout, `src/domain/models/app/app-file-layout.ts`
  (ADR-273): each member of a listed key in a file named exactly as the thing is stored, each single
  key in one file, the lists in the root file, and what `sovrium library add` installs under
  `library/`.
- **The generator refuses** (and writes nothing): a slug that is not kebab-case; an archetype
  outside `tables-base`/`automations`/`forms`/`none`, or one with no `archetypes/<a>/tree/`; an
  unknown key in `overlay.yaml` or `catalog.yaml`; a slug both overlay and `handWritten`; an
  `order` that is not exactly the overlays plus the `handWritten` entries; a slug in two
  overlays' `replaces`, or a `replaces` slug still live; an `importFrom` name `sovrium import`
  does not read, or one tool claimed by two overlays; an `importFrom` tool with no entry in
  `template.yaml`'s `migrate` (one mapping, or a list with one entry per tool); with
  `requireFetchOwners: true`, a fetch scheme no overlay owns; a `template.yaml` missing, undecodable, or inside a `tree/`; a `drop`
  entry matching nothing. The full key reference is
  `scripts/build/template-sources/README.md`.
- **Hand-written templates** stay as they were: a tree under `src/templates/<slug>/` and a verbatim
  entry under `handWritten` in `catalog.yaml` (never in `catalog.json` directly — it is generated).
- **Data loading**: a template carries no loading, refresh or navigation key (`refreshMode`,
  `refetch`, `clientSideNavigation`, `trackNavigation` are removed keys), and a read
  model is a declarative `readModels` entry, never a new webhook
  automation read by a page.
- **Proved by**: `Generated Assets Drift` (the generated trees and `catalog.json`, then the
  design records and the embedded templates), `Template File Layout` (each part in its file),
  `README Drift` (catalogue agreement),
  `Sovrium Specifier Surface Drift`, `bun run progress`.
- **E2E selection**: any file under `src/templates/<slug>/` selects that template's own specs and
  `specs/templates/catalogue-on-both-databases.spec.ts`. **Trap**: a template with no spec directory
  gets that one alone, silently.
- **A formula field** (in a template, a spec or a manual fence) is pinned by `Formula DDL Parity`
  (`src/infrastructure/database/formula/formula-ddl-parity.baseline.json`). Add its row with
  `FORMULA_DDL_BASELINE=write bun test src/infrastructure/database/formula/formula-ddl-corpus.test.ts`,
  which only appends rows for new formulas and drops gone ones. When a table you own grew, add
  `FORMULA_DDL_REFRESH=src/templates/<slug>/` to re-freeze that tree's rows and no other's (the
  refresh variable implies the write on its own). Commit
  the file with the formula; never hand-edit another tree's rows.

## 11. A dependency's license notice

- **Owner**: `repo-toolchain-architect`.
- **Most dependencies need nothing**: every production npm package the binary ships, and every
  Rust crate and front-end package of the desktop shell, is attributed from its OWN license file
  (copyright lines + text, identical texts printed once). Run `bun run build:licenses` (binary)
  or `bun run build:desktop-notices` (desktop; needs cargo and `bun install --cwd desktop`) after
  a dependency change, and commit the regenerated file.
- **A dependency that ships no license file**: put the upstream repository's license file under
  `licenses/supplements/<owner>-<repo>.txt` (lowercase — the gate compares names exactly, macOS
  does not), or, when the repository has none, reuse `spdx-<id>.txt` with the manifest's
  `holder`; add the row to `scripts/lib/third-party-license-supplements.ts`.
- **A license that needs a hand-written notice** (MPL, OFL, EPL, CDDL, (L)GPL, AGPL, PSF, CC-BY,
  EUPL, an Apache `NOTICE`, an inlined font, the runtime): the text in `licenses/<SPDX>-<name>.txt`,
  headed by what Sovrium uses and where the source lives, and its row in `THIRD_PARTY_NOTICES`
  (`scripts/build/generate-embedded-licenses.ts`; `covers` for per-platform native packages,
  `embeddedIn` for a font).
- **Reaches users through**: `sovrium licenses` (the embedded payload), `licenses/` in the
  repository, and the desktop bundle's resources (`licenses/desktop/THIRD-PARTY-NOTICES.txt`).
- **Proved by**: `Third-Party License Drift` (classification, a notice for every package, the
  supplements, per-platform packages, the desktop file's input hashes, the shipping sites),
  `Generated Assets Drift` (binary payload freshness), `build-binary.ts` (`--check`).

## 12. An issue label, domain, kind or form field

- **Owner**: `repo-toolchain-architect` (the taxonomy, forms, workflow and scripts). Filing
  and picking up issues, and what is a public issue: `.claude/rules/issues.md`.
- **Touch**, always starting from the source:
  - `.github/labels.yml` — the value under its axis (`domain`, `bug`, `feature`, `status`,
    `source`) with a description; a `domain:` with no `specs/` directory also goes under
    `extras` with its reason, and a `specs/` directory that is not a scope goes under
    `excluded` with its reason;
  - the forms in `.github/ISSUE_TEMPLATE/` whose dropdown draws on that axis (every form's
    `domain` dropdown; `bug.yml`'s `bug-kind`);
  - the `DOMAIN_VALUES` / `BUG_KIND_VALUES` lists in `.github/workflows/issue-triage.yml`;
  - a renamed label of a field the workflow reads a body's form from (`bug.yml`'s
    `bug-kind`, `feature-config-option.yml`'s `schema-node`, `feature-engine-primitive.yml`'s
    `why-not-composable`, `feature-recipe.yml`'s `primitives`, `task.yml`'s
    `definition-of-done`) changes its `*_HEADING` value in the workflow too; a new form or
    `feature:` kind adds a heading only that form asks, its branch in the workflow's shape
    `if` chain, and its row in `SHAPE_HEADINGS` (`scripts/drift/check-issue-taxonomy.ts`);
  - a renamed or removed label also gets a `legacyMap` entry, so `sync-labels.ts` renames it
    and `relabel-issues.ts --draft-legacy` can migrate the issues carrying it;
  - a form field id is a public contract (prefilled by URL): change it in the form AND in the
    engine's `ISSUE_FORM_FIELD_IDS` in the same change-set, and say so in the commit; a
    fixed-choice dropdown option (`install-channel`, `database`, …) likewise changes in the
    form AND in `ISSUE_FORM_DROPDOWN_OPTIONS`, byte for byte and in the same order.
- **Proved by**: `Issue Taxonomy Drift` (`--skip-issue-taxonomy`), which names every file
  still disagreeing.
- **Reaches GitHub**: the label with `bun run issues:sync-labels -- --apply` (founder go),
  BEFORE the forms that use it reach `main` — GitHub drops a
  form label that does not exist yet, silently.

## 13. An audit-log action

- **Owner**: the engine change (`spec-implementer`, with the spec from
  `product-specs-architect`) adds the action; the console LABEL is `product-surface-pilot`'s
  and is owed in the SAME programme, before the lane merges, never as a later fix.
- **Touch**:
  - the `ACTION_CATALOG` entry (action → resource type) and its `AUDIT_ACTIONS` constant in
    `src/domain/models/api/admin/audit-log/action-catalog.ts`, then the emit site, resolving
    `resource.type` through `resolveResourceType`;
  - `src/admin/config/pages/dashboard-audit-log.page.json`: the label in BOTH the Action
    column's `valueLabels` and the action filter's `dataSource.valueLabels` (the two maps hold
    the same keys), plus a `resource.type` column label and a resource filter option when the
    action brings a new resource type;
  - the `$t:admin.auditLog.action.<action>` key in `src/admin/config/i18n/console.ts` AND
    `src/admin/config/i18n/fr-console.ts` (a `-` segment is camelCased in the key);
  - `bun run build:admin-preset`, then commit the regenerated preset;
  - a new transport or result (`auditTransportSchema`, `auditResultSchema` in `entry.ts`) owes
    the same labels on the Transport or Result column and the transport filter.
- **Proved by**: `Audit Log Label Drift` (`--skip-audit-log-labels`), which names the missing
  key, the map and the fix, and runs in `bun test:unit` too, so an engine lane that never
  touched `src/admin` still sees it; `action-catalog.test.ts` (the code's shape);
  `Generated Assets Drift` (the preset); E2E `specs/admin/console/dashboard/audit-log.spec.ts`.
- **Trap**: the label lives in another owner's tree. An engine lane runs the unit suite, sees
  the red, and asks `product-surface-pilot` for the copy; it does not invent the French.

## 14. A data binding kind or a planned read

- **Owner**: `product-specs-architect` (the shape and its spec), then `spec-implementer`;
  `repo-toolchain-architect` owns the compiler's contract and the gates.
- **Touch**: a case in the page data plan compiler (`src/domain/models/app/pages/data-plan/`);
  the read through the read use-cases, as the caller, with a stated width, a timeout and an
  `Effect.fn` span; a region id when it draws server-side; the batch-read registry entry; a query
  count spec through the `X-Sovrium-Db-Queries` seam; the perf-check shape that exercises it.
- **Proved by**: Data Plan Coverage, `perf:check --counts` (requests after load, SQL statements,
  plan depth), the no-loopback lint rule.
- **Trap**: anything the engine cannot see change (an outside source, a SQL view, `$now`, a run
  that called `http` or AI) is never cached; do not add a way around it.

## 15. An island

- **Owner**: `spec-implementer` (the island), `product-surface-pilot` for console chrome polish.
- **Touch**: `src/presentation/islands/<component-type>/`; shared code goes down a tier (parts,
  hooks, runtime). Start from the seeded answer; read through `planned-query` with
  `meta: { reads, class }`; write through `applyWrite`; keep previous data on
  screen during interaction reads; lazy chunk.
- **Proved by**: `Island Payload Budget` (eager closure, mount ceilings), the island lint rules
  (planned queries only, no hand cache writes, no `location.reload()`), `perf:check`.
- **Trap**: a `useEffect` + `fetch` for data is a second fetch path the plan cannot see
  (`docs/architecture/patterns/islands-data-fetching.md`).

## 16. A write path (route, form, action, import, upload)

- **Owner**: `product-specs-architect` (spec: the concerned elements and their refresh targets),
  then `spec-implementer`.
- **Touch**: commit through the announcing write primitive; accept the mutation id; return the
  write receipt; in the browser, end in `applyWrite`; no document load after
  the write except a language change; Undo only where restore exists and never on an erasure.
- **Proved by**: `Change Feed Write Coverage`, `Write Receipt Coverage`, the
  `perf:check` write-refresh scenario for that write kind (document loads = 0), the E2E spec under
  `specs/pages/data-loading/`.
- **Contract**: `docs/architecture/patterns/write-refresh-contract.md`.

## 17. A read-model kind

- **Owner**: `product-specs-architect` (schema, spec), then `spec-implementer`;
  `repo-toolchain-architect` for the `read-models` property, the route-fold row in
  `eslint/layout.ts`, any cross-feature edge in `eslint/boundaries.config.ts`, the
  `DOC_BEARING_DIRECTORIES` row and the spec-mapping row, in the same change-set as the schema.
- **Touch**: the property under `src/domain/models/app/read-models/` (a new kind is one more member
  of `ReadModelSchema`'s union), the binding `src/domain/models/app/pages/components/read-model-source.ts`,
  the runner under `src/application/use-cases/tables/read-models/`, the contract
  `src/domain/models/api/tables/read-models.ts`, the fragment `read-models.docs.md`; the query
  kind compiles through the records read plan; the code kind runs on the read-only bridge with
  `reads` declared as a check and no freshness key; every kind runs as the caller behind the
  404 ladder of ADR-071 D5.
- **Proved by**: both-engine specs (row rules and field permissions respected, same answer on
  SQLite and PostgreSQL), the statement-count assertion, `perf:check`.
- **Contract**: [ADR-071](../decisions/071-declarative-read-models.md),
  `docs/architecture/patterns/declarative-read-models.md`.

## 18. A schema key: adding, widening, tightening

- **Owner**: `product-specs-architect`, then `spec-implementer`.
- **A key whose value is an in-app path** joins `NAVIGATION_KEYS`
  (`src/domain/models/app/admin/mount-hrefs.ts`). The walk that prefixes `/_admin` goes by key
  name, so without the row a console link leaves the console and answers 404, with nothing logged.
  For the same reason, do not reuse a name that holds something other than a link elsewhere.
- **Widening**: add an optional key rather than turn a scalar into a union. A consumer that reads
  the old shape breaks, or drops the feature without a word. After widening a union or a
  `Schema.Literals`, typecheck the whole repository before committing: handlers hold `Record`s
  keyed on the vocabulary, far from the schema.
- **Tightening**: first search `specs/`, `src/templates/`, `src/admin/` and the YAML fences of the
  manual (`*.docs.md`, `src/docs/`): each declares configs that would stop booting. Several schemas
  share a key with different terms: `operator` is `equals` in a view and `eq` in a data source. So
  classify each hit by the schema that encloses it, not by its spelling.
- **Proved by**: `bun run typecheck`, `Schema Drift`, `Docs Config Fence Drift` (fences decode),
  the domain's specs.

## 19. A console page

- **Owner**: `product-surface-pilot` (loop owner). An endpoint change is `product-specs-architect`'s
  spec, then `spec-implementer`.
- **Touch**: `src/admin/config/pages/<page>.page.json`, its strings in
  `src/admin/config/i18n/console.ts` and `fr-console.ts`, then `bun run build:admin-preset`; its
  specs in `specs/admin/console/`.
- **Check the data first.** An endpoint must already return the exact value the page prints. On a
  `system` source `kpiAggregate` is ignored, `rowsKey` names one top-level key of the answer, and
  `$record.` reads a field, not a path. A list nested in a row is drawn by a second `system`
  binding inside that row, whose endpoint takes the outer row's id (two levels at most). A derived
  count needs an endpoint change first.
- **Links**: write a literal mount-relative path with the field in it
  (`/changelog/$record.id`), never a bare `$record.href`. The `/_admin` prefix is added once, when
  the console is built, before any row exists, so a path that comes from a row misses it and
  answers 404. A link to a public route starts with `$app.origin`.
- **A page-level `dataSource.system`** says the page means nothing without that record: an absent
  or refused record answers 404 for the whole page. To gate one control, wrap it in a container
  with its own `dataSource.system`, `rowsKey` and `query: { limit: '1' }`, as
  `dashboard-data-forms-form.page.json` does: no row, no control, and the page stays.
- **Moving or renaming a page** is not a config-only change. Engine code spells console paths
  (search results, the redirect after a connection action) and several spec files assert on one
  page: search `src/` outside `src/admin/` and `specs/` for the old path, and `CONSOLE_PATH`, first.
- **Proved by**: `Generated Assets Drift` (the preset), `Admin Config Only`, E2E in
  `specs/admin/console/`.
