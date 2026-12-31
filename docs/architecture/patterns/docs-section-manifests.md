# Docs section manifests — the conventions and each section's placement decisions

**Status**: in force.

**Why this page exists**: the section manifests under `src/docs/sections/` (ADR-035) carried their
design rationale as docblocks while the largest of them sat at the 400-line manifest ceiling
(`pages.ts` 400, `automation-actions.ts` 398, `cli-api.ts` 391, `forms.ts` 386) — `pages.ts` and
`cli-api.ts` with 34 and 38 lines of section docblock, `admin.ts` with 49. A manifest
is DATA — which articles a section holds, in what order, documenting which schemas and citing
which stories — and its rationale is a decision record. The rationale lives
here, so the manifests can grow. Anything READER-facing among it
belongs in the section's own `*.docs.md`, not here — none of the paragraphs below is, because each
explains a placement or a directive choice to the next author, not a feature to a user.

The manifest SHAPE (`src/docs/sections/define.ts`) and every docs gate are repo-toolchain-architect's;
the `stories:` / `documents:` entries and all prose are product-specs-architect's
(`.claude/DOCS-SYNC.md`).

---

## The conventions every manifest follows

- **`body` is a path, not a string.** Every fragment is imported `with { type: 'file' }`, so the
  value is a PATH and the prose is never loaded until something reads it.
- **`documents` is positional.** Its Nth entry is what the fragment's Nth
  `<!-- sovrium:options … -->` directive expands. Every entry is a VALUE import, so deleting the
  schema fails the typecheck in the manifest rather than at the moment a reader asks for the
  article.
- **A component type is not importable.** A catalogued component type is a field BAG assembled
  inside `buildComponentUnion`, never an exported schema, so its `documents` entry is
  `componentType('<name>')` (`src/docs/sections/component-directives.ts`), which throws on a name
  the catalogue does not hold. `docs-structure.test.ts` asserts the round trip over every
  catalogued type. That module's own docblock — why it exists, why the shared spreads are
  subtracted, why one function decides the `type:<name>` key spelling — explains CODE and stays
  beside it.
- **A story is cited by exactly one article.** Where a manifest carries a comment saying a story
  "is cited by" another article, that is this rule being applied.
- **An article `description` is at most 160 code points** — the enforcing `Doc Description Length`
  gate (`scripts/drift/check-doc-description-length.ts`, no baseline). Trimming a docblock never
  touches a `description`; run the gate before handing back an edit to a manifest.

## Sibling article modules: growing a section past its ceiling

When a section's articles no longer fit its manifest under the 400-line ceiling, the articles
move to a **sibling module**, not to a new section. The reader sees nothing change: the
articles keep their section, their slugs and their order in the rail.

- **The sibling is named `<section-file>-<subject>.ts`** (`tables-views.ts` beside `tables.ts`)
  and exports one `readonly DocArticle[]`, built with `defineArticle`, under a name ending in
  `Articles`. It declares no section of its own and is not registered in `registry.ts`.
- **The parent spreads it** into its `articles` list where the articles should read
  (`...viewArticles`). The `order` values stay unique within the section, as if the articles
  were written inline.
- **The sibling imports its own fragments and schemas**, so the parent loses those imports with
  the rows. Split by subject (one group of articles a reader takes together), never by line
  count alone.
- **A new rail group is a different change.** Splitting a section the reader sees (the
  `cli-api` and Components groups below) moves articles to new sections; a sibling module only
  moves where the rows are written.

The sibling modules today, by parent:

| Parent                       | Sibling module(s)                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.ts`                    | `auth-enterprise.ts` (SSO, passkeys, presence, SCIM)                                                                                            |
| `automation-actions.ts`      | `automation-actions-instance.ts` (the instance actions and releases)                                                                            |
| `automation-integrations.ts` | `automation-integrations-ai.ts`, `automation-integrations-documents.ts`, `automation-integrations-recipes.ts`, `automation-integrations-web.ts` |
| `cli-api.ts`                 | `cli-api-operate.ts` (also declares the `cli-ship` section, see `cli-api` below)                                                                |
| `configuration.ts`           | `configuration-env-vars.ts` (the environment-variable articles)                                                                                 |
| `data-components.ts`         | `data-components-forms.ts` (forms, form layout, endpoint forms)                                                                                 |
| `fields.ts`                  | `fields-derived.ts`, `fields-text.ts`                                                                                                           |
| `pages.ts`                   | `pages-content.ts` (collections, markdown pages)                                                                                                |
| `tables.ts`                  | `tables-postgres.ts`, `tables-record-flow.ts`, `tables-views.ts`                                                                                |

Read the current list off the tree rather than this table:
`grep -n "Articles } from './" src/docs/sections/*.ts`.

## Per-section placement decisions

Each entry is the decision as the manifest recorded it. "The placement rule" is ADR-035's: a
paragraph goes to the narrowest thing it is true of; the SECTION is the reading order, the
DIRECTORY is the placement, and only the second is decided by the placement rule.

### `pages`

Ten articles over ONE property directory, `src/domain/models/app/pages/`, plus one that documents
a sibling property. Fragments are named after the article, not the directory, as `design`'s are:
`pages` is one key of `AppSchema` whose members split several ways a reader cares about —
routing, data binding, layout, metadata — and the tree cannot show that.

- **The one fragment not under `pages/`.** `system-sources` documents the ROOT `systemSources`
  catalogue, which has its own property directory, so its fragment sits there. It is in this
  section because a reader meets it while binding a component, one article after
  `pages-data-binding`.
- **The two articles that arrived from `theming`.** `interactions` documents
  `pages[].components[].interactions` and `interactivity-scripts` documents `pages[].scripts`. The
  published corpus filed both under theming — behaviour that LOOKS like design. Neither is about
  `design`, so both moved here, fragment and row together, keeping their published orders: after
  the rest of the section, since a page must exist before its behaviour matters.
- **Where the SEO articles went.** `seo-meta` and `seo-structured-data` are in `pages-seo.ts`
  (below). `pages-references` and `pages-relative-dates` are splits of `pages-data-binding` — the
  reference families that read what a binding resolved, and the relative filter values — one
  subject per fragment.

### `pages-seo`

Articles about `pages[].meta`, a SECTION of their own rather than the tail of `pages` for one
mechanical reason: a manifest is capped at 400 lines, and `pages` with them read 434. The split
follows the reading anyway — what a machine makes of the page rather than what a visitor does with
it — and the fragments stay beside `pages/`, where the schema is.

`seo-crawlers` documents no `meta` key: it covers the files every app serves beside its pages
(`/sitemap.xml`, `/robots.txt`, `/feed.xml`, the `.md` twins) and cites no story, because the
stories behind those routes are cited by the `pages` articles documenting the options that drive
them. `MetaSchema` at depth 1 is the whole `meta` surface, so the articles' directives overlap by
design: the overview table names every key, and the `openGraph`, `twitter`, `favicons` and hint
tables expand the ones with a shape of their own.

### `theming`

Articles over ONE property directory. `design` is a single key of `AppSchema` with sixteen members,
so the fragments are sub-fragments named after the article: a reader wants colours in one place and
motion in another, and the tree has nowhere to put that split.

- **Why so many articles carry no directive.** The token categories `colors`, `darkColors`,
  `spacing`, `radius`, `elevation`, `breakpoints`, `ramps` and `typeScale.families` are OPEN maps
  (`Schema.Record`, or the guarded-key variant). The walk publishes no row for an open map,
  correctly: its keys are the author's vocabulary, not the schema's. So `theme`,
  `theme-dark-mode` and `responsive-design` carry no table, and the rules those maps decode against
  stay prose. Where a map's VALUE is a struct the directive names that instead — `RampSchema` for a
  ramp, `FontConfigItemSchema` for a face. `principles` and `zones` are arrays, which the walk also
  declines to address, so `zones` is documented through `DesignZoneSchema`.
- **Two articles left.** `interactions` and `interactivity-scripts` — see `pages`.

### `search`

Search has no property of its own (`app.search` does not exist), so each article goes to the
narrowest thing it is true of, and the four fragments sit in three trees:

- `search-overview` documents `dataSource.mode: 'search'` and `searchEngine`, both declared in
  `pages/components/data-source.ts`, so it lands in `pages/` beside `pages-data-binding.docs.md`.
- `search-components` spans three owners — `content/search-input.ts`, `data/list/list-display.ts`
  and `component-search.ts` — and `pages/` is the narrowest directory containing all three.
- `command-palette` documents the root `palette` property and the `command` component that replaces
  the palette it appends, so it sits beside the property in `palette/`.
- `full-text-search` documents `indexed` (`field-types/base-field.ts`) and `fullTextSearch`
  (`long-text-field.ts`, `rich-text-field.ts`), so it sits at the `field-types/` root.

Two of the four carry no directive because an option table belongs beside its property, once:
`DataSourceSchema`, `BaseFieldSchema` and `RichTextFieldSchema` are already expanded by
`pages-data-binding`, `field-types-overview` and `text-fields`, and `SearchEngineSchema` is a scalar
enum the engine refuses to expand. The three directives that do appear are each the only expansion
of their schema in the manual.

### `admin` (Admin & Observability)

Six articles in four trees. The obvious reading — every `admin` article belongs under `src/admin/`
— is wrong for two of them, because "the operator console" is not the subject of all six:

- `admin-dashboard` documents the console's own surface; its pages span
  `config/pages/{,data/,developers/}`, so the narrowest directory is `src/admin/config/pages/`.
- `admin-read-api` documents the `/api/admin/*` read API those pages compose. Split from
  `admin-dashboard` for the fragment ceiling, it stays beside it: the endpoints' subject is the
  console's pages, and their routes span several `src/presentation/api/` directories.
- `design-system-console` documents the eight routes under `/design-system`, exactly the pages of
  `config/pages/design-system/`.
- `admin-customization` documents the `admin` KEY, declared in `src/domain/models/app/admin/`.
- `analytics` documents the `analytics` property; the console is in one paragraph.
- `activity-monitoring` documents `GET /api/activity` (`api/tables/activity-feed-routes.ts`), filed
  beside `record-history.docs.md`, the article a reader arrives from.

Both schema-property homes were among the directories `Doc File Presence` listed as uncovered — an
independent reading of the same placement. Only one directive: `AdminConfigSchema` is a
`Schema.Boolean`, which the walker renders as an empty table the engine refuses to publish, so the
`admin` key is prose (as `NameSchema` and `VersionSchema` are). Everything else these articles
tabulate is a route or an HTTP parameter; `BuiltInAnalytics` is the section's one real option bag.

### `cli-api`

Article-shaped, not verb-shaped: fewer fragments than dispatch keys by design. `stop`, `restart`
and `reload` all find the running process through one lock file and are unreadable apart; `schema`
and `design-system` are both offline exporters. A file per verb would split prose no reader wants
split. Coverage is therefore of the VOCABULARY — the docs coverage check asks whether some fragment
NAMES `sovrium <verb>`, not whether a directory holds a file per verb.

Every `documents` list is empty, correctly: the CLI surface is not `AppSchema`. Its options live in
the flag allowlist (`src/cli/runtime/dispatch.ts`) and the help table
(`src/cli/runtime/command-help.ts`), neither of which the option walk can address. Rather than
transcribe them into a second source of truth, each fragment quotes the `Usage:` line, says what
the options are for, and sends the reader to `sovrium <command> --help`. `cli-flags` keeps the one
cross-command table a single `--help` cannot show; a `sovrium:help <verb>` directive reading the
help table would remove even that. `docs` documents itself: the last article describes the verb
that prints the manual, and absorbed the published LLM-reference page.

**Four rail groups, one tab** (split 2026-11-03). The CLI reference grew to 36 articles in one
group, too long to scan in the rail, so it is now four sections, all on the `platform` tab, ordered
1400–1403. **No rail group holds more than twenty articles**; `specs/cli/docs-command.spec.ts`
pins that ceiling and the old addresses' survival. What moved is only the GROUPING: every article
kept its slug, its tab and its relative order, so `sovrium docs <article>` still resolves. Only
the canonical `section/article` form of an address changed, and the spec holds the old form
working.

| Section         | Title                      | Declared in          | What it holds                                                                     |
| --------------- | -------------------------- | -------------------- | --------------------------------------------------------------------------------- |
| `cli-api`       | CLI                        | `cli-api.ts`         | running and operating an instance: lifecycle, project, dev, migrate, seed, backup |
| `cli-ship`      | Cloud Deployment           | `cli-api-operate.ts` | `bundle`, `login`, `deploy`, `cloud-env`, `preview`                               |
| `cli-migration` | Importing From Other Tools | `cli-api-import.ts`  | the `sovrium import` articles                                                     |
| `cli-tools`     | Developer Tools            | `cli-reference.ts`   | verbs that check, read or print rather than run: validate, docs, skills, report…  |

`cli-api-operate.ts` exports both the `cliShip` section and the `operateCliArticles` array that
`cli-api.ts` splices into `cli-api` (reindex, admin, backup, usage, the two `init` sources), so
one module still owns the operator articles whichever group shows them. The filenames predate
the split and were kept: renaming a manifest moves nothing a reader sees.

### The Components groups: `components`, `components-presentation`, `components-more`

Split on 2026-11-03 for the same twenty-article ceiling, on the `pages` tab, ordered 3200–3202,
slugs and tab unchanged:

| Section                   | Title                   | Declared in                  | What it holds                                                                       |
| ------------------------- | ----------------------- | ---------------------------- | ----------------------------------------------------------------------------------- |
| `components`              | Components              | `components.ts`              | the component model, modules, reusable components, layout, sidebar, structural      |
| `components-presentation` | Presentation Components | `components-presentation.ts` | the types that write, show, navigate, overlay and respond (content … social)        |
| `components-more`         | More Components         | `components-primitives.ts`   | one article per newer primitive (AI chat, bubble, drawer, calendar, questionnaire…) |

`data-components` and `form-controls` were already sections of their own and did not move.

**A consumer that names an article never hard-codes its section.** The Agent Skills reference
generator (`scripts/build/generate-skill-references.ts`) names each article by its slug alone and
asks the registry for the section at generation time (`articleAddress`), failing if no section, or
more than one, holds the slug. The split broke the previous literal `components/<slug>` table in
that generator, and the next regrouping will not. The hand-written Skills prose still writes
`section/article` addresses, which `Skills Reference Drift` resolves against the registry, so a
move there fails the gate rather than shipping a dead address.

### `mcp`

`mcp-config` documents the `sovrium mcp` verb, so its fragment sits beside
`src/cli/commands/mcp.ts` — the command is the narrowest thing the prose is true of. The SECTION is
still `mcp`, because a reader looking for the config tools looks among the MCP articles, not in the
CLI reference. A manifest may import a fragment from any directory; `Doc File Presence` asks only
that it sit in a declared doc-bearing directory, and `src/cli/commands` is one.

### `operations`

Articles about running a deployed instance: policy rather than configuration. Each spans the whole
engine — a migration touches every table, a security header every response — so none is about one
property directory and all sit in the cross-cutting tree. Like every `src/docs/` article they carry
no directive; the env-var tables are HAND-WRITTEN on purpose, because an environment variable is
not an `AppSchema` node and the operator posture is deliberately outside the app config.

### `get-started`

Articles spanning every feature at once, so they belong to none: an installation walkthrough is not
about `tables`, a troubleshooting page is about whatever failed. They sit in the cross-cutting tree
as plain `.md` — the filename is what every docs gate uses to tell a cross-cutting article from a
co-located `*.docs.md`. No article here carries a directive, as a rule: an option table inside a
walkthrough documents the option twice; where one needs an option's values it names the feature
article. `docs-structure.test.ts` asserts the absence.

### The four `guides-*` sections

Task-based walkthroughs, each answering one question with a complete, runnable config. A guide
spans several features, which is why it cannot sit beside any one. The four guide sections share
ONE directory, `src/docs/guides/`: the directory is the placement; the section is the reading
order, which follows the published corpus. None carries a directive.

- **`guides-integrations`** — wiring Sovrium to the services you run; each is an environment
  decision rather than a config one (database, object store, mail transport, model). Its two MCP
  guides are not duplicates: `connect-claude-mcp` exposes a DEPLOYED app's data over HTTP (auth, an
  API key, a running server); `connect-desktop-ai` points a client at a LOCAL project folder over a
  pipe, with no deployment and a different tool set. Merged, every paragraph would have to say which
  it means.
- **`guides-deploy`** — four ways into production: the container, the binary as a service, a managed
  platform, the app beside its database.
- **`guides-ops`** — procedures for running an app long-term, where `operations` is policy: this
  section says which commands to run, that one what the engine guarantees while you run them.

## Enforcement

| Concern                                                      | Held by                                                               |
| ------------------------------------------------------------ | --------------------------------------------------------------------- |
| a manifest's size                                            | `File Size Ceilings` — `src/docs/sections/*.ts` at 400 physical lines |
| an article's `description` length                            | `Doc Description Length` (≤ 160 code points), enforcing               |
| `documents` positional against directives                    | `docs-structure.test.ts`; a VALUE import fails the typecheck          |
| a fragment in an undeclared directory                        | `Doc File Presence`                                                   |
| a story cited twice / a directive in a cross-cutting article | `docs-structure.test.ts`                                              |
| the docblocks pointing here rather than restating it         | review — W5-D trims them                                              |

## Related

- [ADR-035](../decisions/035-documentation-co-located-with-code.md) — documentation co-located with code
- `.claude/DOCS-SYNC.md` — who owns the prose, the shape, and the gates
