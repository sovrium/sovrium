# Where a file goes

> Generated from [`.claude/rules/layout.md`](../../../.claude/rules/layout.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `src/**`, `scripts/**`, `eslint/**`.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.

**Every file has exactly one home, derivable from two facts: what the file depends on, and
which feature it serves.** Each rule is the generalisation of a measured defect, held by a named
gate. This is the binding core; the full text of every section (rationale, worked cases, rule
ids, open items, history) is [`docs/architecture/layout.md`](../../architecture/layout.md),
under the same headings; read a section before changing its area.

The data is `eslint/layout.ts` and `eslint/layout-policy.ts`, read by both the ESLint configs
and the drift gates. The law governs `src/` and `scripts/`; `specs/` is outside it. For one
path: `bun run scripts/drift/check-layout.ts --explain <path>`.

---

## The `src/` decision tree

Read top to bottom; the first line that matches decides.

```
1. Process entry? src/index.ts (Live composition) | argv command → src/cli/commands/<verb>.ts (its private helpers, once a family → src/cli/commands/<verb>/, named after the verb)
2. DATA the binary ships rather than code that runs? → the manual: a paragraph true of ONE feature is <feature>.docs.md BESIDE that code; one spanning features is src/docs/{get-started,guides,operations}/*.md; a use case is src/docs/use-cases/<slug>.md; its manifest is src/docs/sections/<section>.ts. The operator console is src/admin/{config,assets}/; its Claude Design reference (generated + synced, never imported or embedded) is src/admin/design/{design-system,canvas,prototype}/ beside a README.md. An installable library entry is src/library/{block,connection,recipe}/<slug>.ts (its shape + catalogue: src/library/manifest/; the builder code blocks compose with: src/library/kit/). An Agent Skill Sovrium ships to its users → src/skills/<name>/SKILL.md; detail it loads on demand → src/skills/<name>/references/; the one Claude Code subagent projecting the whole set → the pinned src/skills/sovrium-config-editor.agent.md; never a *.docs.md, and `sovrium docs` never renders one. A shipped template `sovrium init --template` scaffolds → src/templates/<slug>/ (config, seed/, public/, content *.md, template.yaml — config data, never code; the scaffold's CLAUDE.md/.env.example/README are generated from template.yaml); its index → src/templates/catalog.json and the pinned src/templates/README.md. ASKED BEFORE 3, because a manifest imports schema modules and the dependency question would send it to DOMAIN.
3. Imports no driver/framework (hono, drizzle, better-auth, react-dom/server, markdown-it, Bun.*, node:fs, fetch)? → DOMAIN (4). Else → 5.
4. DOMAIN: names a feature concept? → domain/models/app/<slug>/ (schema = property name; rule → *-validation.ts; computation → *-service.ts; never re-exported by index.ts).
   Feature-free helper? → domain/kernel/<topic>/. Wire shape? → domain/models/api/<slug>/. Process env? → domain/models/process-env/.
   Migration importer? → domain/models/import/ (shared core) or import/{flow,formula,form,vendors}/ (one cluster). The TYPES a config is authored against (sovrium.d.ts)? → domain/models/config-types/. models/ children are exactly {app, api, import, process-env, seed, config-types}.
5. Orchestrates ports in an Effect program? → application/use-cases/<slug>/ (never loose at use-cases/; no Effect, port, infrastructure or driver import means it was DOMAIN at step 3). Declares a port? → application/ports/{repositories/<slug>,services,contracts}/.
6. Answers an HTTP request? → presentation/api/<slug>/ (≥2-slug helpers → api/runtime/; app-wide middleware → api/middleware/; document assembly → api/openapi/).
7. Produces HTML on the server? → presentation/render/{page,resolve,elements,registry,props,styling,i18n,forms,markdown,scripts}/.
8. Runs in the browser? → presentation/islands/<component-type>/; cross-island code goes DOWN a tier: parts → hooks → runtime. An up-edge is a lint error.
9. A class recipe used by BOTH render and islands? → presentation/design/.
10. Otherwise it adapts an external system or is a port Live → infrastructure/<area>/ (*-live.ts, *-repository-live.ts); Layer composition → infrastructure/layers/*-layer.ts; Hono assembly → infrastructure/server/compose-hono-app.ts (the ONE file).
11. <slug> is from the canonical list; never coin a spelling. No slug fits → kernel (domain) or runtime (api/islands). Never utils/shared/helpers/common/lib/core/internal/misc.
12. A dir needs ≥3 files; index.ts = re-exports only ≤60 code lines; a file ≤400 PHYSICAL lines (schema DATA ≤800, *-island.tsx ≤250, *.docs.md ≤200, SKILL.md ≤500, scripts/ ≤820, tests, *.generated.ts and skill references/*.generated.md exempt). A *.docs.md does not count toward the ≥3.
13. Two candidates left? `bun run scripts/drift/check-layout.ts --explain <path>` prints the one home.
```

## The `scripts/` decision tree

```
1. Run by a registry? → the dir named after WHY it runs: quality/ (check-quality steps), drift/ (check-drift CHECKS), progress/, build/, release/, dev/ (developer commands, database tooling included), harness/ (measurement/dev tools with no gate), hooks/, test/.
2. Imported by ≥2 scripts and never run directly? → lib/ (lib/effect/ for Context.Service services, lib/drift/ for the check kit). A lib file has no import.meta.main.
3. A JSON baseline or manifest a gate reads/writes? → baselines/.
4. Reachable from no registry and imported by nothing? → delete (knip's entry list = the 6 registries: package.json scripts, .github/workflows/*.yml, check-drift CHECKS, check-quality steps, bunfig.toml, .claude/settings.json).
5. Never a .ts at scripts/ root; never PascalCase; kebab everywhere.
6. Spawns a process, does network egress, or holds a scoped resource? → it is an Effect program over lib/effect/ services. Otherwise a plain-TS DriftOutcome producer.
```

`lib/` is banned under `src/` and is THE shared directory under `scripts/`, because
`scripts/lib/` has a written membership rule (step 2).

---

## Layer manifests

Each layer's children are **exact**: an unlisted child is how a second home for one concern
appears.

| Layer | Children |
|---|---|
| `domain` | `models`, `kernel`, `errors` |
| `application` | `use-cases`, `ports`, `errors` |
| `presentation` | `api`, `render`, `islands`, `design` |
| `infrastructure` | one directory per area (see below) |
| `cli` | `commands`, `runtime` |
| `docs` | `sections`, `get-started`, `guides`, `operations`, `use-cases` |
| `admin` | `config`, `assets`, `design` |
| `library` | `manifest`, `kit`, `block`, `connection`, `recipe`, `generated` |
| `templates` | the shipped template slugs (`hello-world`, then one per job; the list is `LAYER_CHILDREN.templates`) — one directory per template, named by its `--template` slug; plus `catalog.json` and ONE pinned loose file, `README.md` (ADR-035 A4). Shares its NAME with the `templates` infrastructure area (the Handlebars engine); a layer is `src/<layer>/` and an area `src/infrastructure/<area>/`, so no rule reads them as one |
| `skills` | `sovrium-app`, `sovrium-data-model`, `sovrium-pages`, `sovrium-automations`, `sovrium-seo-geo`, `sovrium-report-issue`, `sovrium-design`, `sovrium-security`, `sovrium-performance`, `sovrium-agents`, `sovrium-translate` — one directory per skill, named by the playbook; plus ONE pinned loose file, `sovrium-config-editor.agent.md` (the Claude Code subagent projecting the whole set, ADR-035 A2.9) |

Rule id: `layer-child-not-in-manifest`; a loose file at a layer root is
`loose-file-in-slug-parent`.

`src/domain/models/` has its own exact manifest, `MODELS_CHILDREN` in `eslint/layout.ts`. The
manifest FAILS CLOSED: a new top-level `src/<tree>/` lands only after its row is written here and
its `PINNED` / `DIRECTORY_POLICY` rows flip from `target`. `src/admin/design/` is generated
reference data no gate judges as authored source. The library is reached lazily (`await
import()`), never from the boot path.

---

## The placement rule (ADR-035)

**A paragraph goes to the narrowest thing it is true of**: one option → an annotation on its
node (`description` BEFORE the checks); one feature → `<feature>.docs.md` beside the code (≤200
lines, kebab, outside the ≥3-file floor); a workflow spanning features →
`src/docs/{get-started,guides,operations}/*.md`; the project → the website. Fragments are public
prose: no `DEC-NNN`, spec ids, private paths or customer names.

## Feature slugs

The canonical 23: `tables pages forms auth automations connections ai agents design admin
buckets links redirects languages analytics activity realtime search mcp config seed
server signatures`. Anything else naming a feature is an alias: read the folds off
`SLUG_FOLDS` in `eslint/layout.ts`, never from prose. A schema-only mirror directory is never
deleted; only its logic folds. `markdown` is a format, not a slug.

- **`models/api/`**: a child is a canonical slug; a route group whose URL segment is not a slug
  files under its `API_ROUTE_FOLDS` home, in the same change-set as its contract.
- **`models/app/`**: a top-level directory IS an `AppSchema` property (`DOMAIN_PROPERTY_SLUGS`).
  Never add an `index.ts` to green a non-property directory. Finish a fold with
  `find src/domain -type d -empty -delete`.
- **The `models/app` root** holds a scalar property, the `app*` composers, a cross-property
  rule, a whole-config predicate, or vocabulary read by ≥2 properties. A root file only ONE
  property imports moves into that property.

## Kernel topics and infrastructure areas

Kernel topics are FROZEN at ten: `format sanitize identity time url matching config-parsing sql
color markdown`. Fold into one, or argue for another in the ADR. Infrastructure areas are
derived from the real tree (`eslint/layout.ts`); pure tagged errors live in `src/domain/errors/`.

## Island tiers

`runtime` < `hooks` < `parts` < `<type>/`. An island file imports DOWN a tier, never up (a
`boundaries/dependencies` error). There is no `bus` tier: cross-island code is `runtime/`.
`ISLAND_TIERS` is the single spelling of the order.

## File shapes

Each directory's accepted names and line ceiling are `DIRECTORY_POLICY` in
`eslint/layout-policy.ts`, tabled in the detail document's "File shapes". A name
matching no `require` shape is `foreign-suffix`. Under `presentation/design/` a recipe is
`<family>-default-classes.ts` (the CSS safelist collects by that suffix); under
`presentation/api/<slug>/` the entry point is `routes.ts` and the fragment `openapi.ts`.

## Barrels and manifests

An `index.*` re-exports and does nothing else, in ≤60 lines; a declaring barrel is fixed by a
SPLIT. Under `models/app/` a manifest re-exports schema files only. Rule ids:
`barrel-declares`, `barrel-over-60`, `manifest-reexports-logic`.

## Capabilities

| Capability | Only in |
|---|---|
| Hono route registration | `presentation/api/**`, `infrastructure/server/compose-hono-app.ts`, `infrastructure/server/route-setup/**` |
| `react-dom/server` | `presentation/render/**` |
| `Bun.spawn*` / `execSync` | `scripts/lib/effect/`, `scripts/hooks/` |
| `readdirSync`, `ts.createSourceFile`, baseline JSON I/O, `interface Canary`, an unasserted `MIN_*` | `scripts/lib/` |

A row binds ONE tree; tests are exempt. Rule id: `capability-outside-home`.

## Pinned files

`PINNED` in `eslint/layout-policy.ts` is the complete list of exceptions, each with its reason.
A `target` row must not exist on disk and a `current` row must: the change-set that creates a
pinned or `PLANNED_FILES` path flips its row. A name an outside format decides (`SKILL.md`) is
`EXTERNALLY_NAMED_FILES`, not a pin.

## What is enforced by which gate

`Layout Drift` (per tree: read the census off its first line), `File Size Ceilings` (physical
lines, shrink-only), `Boundary Pattern Liveness`, `Path Reference Drift`, `File Structure Doc
Drift`, the report-only `Layout Scorecard`, ESLint. Contracts: `quality-gates.md`.

## Adding a slug, a topic or an area — the five places

1. `eslint/layout.ts`: the vocabulary constant.
2. `eslint/layout-policy.ts`: a `DIRECTORY_POLICY` row if the name brings its own file shapes.
3. `eslint/boundaries.config.ts`: the captured pattern, **before** the files land.
4. `docs/architecture/layout.md`: the fold table note, if the name retires a spelling.
5. Run `eslint/layout.test.ts`.

A kernel topic is not added this way: the list is frozen.

Detail only: open items, report-only verdicts, rules learned the hard way, history.

## Shapes to refuse

Before writing a route, use-case, repository, renderer or island, read the detail document's
§ Shapes to refuse (ADR-072): each row names its gate and doc.
Never `try { JSON.parse }` / `try { new URL }`: the kernel parsers (`prefer-kernel-parse`).
