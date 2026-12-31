# Template sources

The templates `sovrium init --template <slug>` scaffolds live under `src/templates/<slug>/`.
Some of them are written by hand there. The others are **generated** from this folder by
`bun run build:templates` (`scripts/build/generate-templates.ts`), and their output is never
edited in place: change the source here, regenerate, and commit both.

```
template-sources/
├── catalog.yaml                     the catalogue: order + hand-written entries
├── vendors.yaml                     the vendors no template is named after
├── archetypes/<archetype>/tree/**   a tree several templates share
└── overlays/<slug>/
    ├── overlay.yaml                 the template's index data
    ├── template.yaml                the template's manifest, copied verbatim
    └── tree/**                      files that replace the archetype's, file for file
```

## How a template is composed

```
archetype tree  ⊕  overlay tree (the overlay's file wins whole)  −  drop
```

Then every text file (`.yaml .yml .md .json .svg .txt .css .html`) has its line endings
normalised to LF and goes through `substitutions`, applied in sorted key order. Other files
are copied byte for byte. `template.yaml` is copied as it is, with no substitution. There is
no YAML merge: to change one line of an archetype file, the overlay carries the whole file.

The result is written to `src/templates/<slug>/`, only where the bytes changed. A file there
that the run did not produce is deleted, except the design records (`DESIGN.md`,
`PRODUCT.md`, `.impeccable/**`, written by `bun run build:template-design-records`) and
`.sovrium/**` (data a local run leaves behind).

The run is byte-stable: walks are sorted, and nothing reads a clock or a version. Two runs
on the same sources produce the same bytes.

The images here (logos, favicons, covers, illustrations) were all made for this repository with AI
tools, under the maintainer's direction.

## `catalog.yaml`

| Key                  | Type                           | Meaning                                                                                                                                                                                                     |
| -------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `order`              | list of slugs                  | Every template, in the order `src/templates/catalog.json` lists them. Must equal the overlays plus the `handWritten` keys, each once.                                                                       |
| `handWritten`        | map slug → entry               | Catalogue entries copied verbatim, for the templates still written by hand under `src/templates/<slug>/`. Their trees are never touched. Each carries `jobs`.                                               |
| `requireFetchOwners` | boolean, default `false`       | When `true`, every source `sovrium import fetch` reads over the network must be claimed by one overlay's `importFrom`. Turned on once the catalogue is complete.                                            |
| `ready`              | list of slugs, optional        | The templates that passed the ready-to-use bar. The desktop app calls apps ready-made once four are listed, and then those alone. Giving or taking the mark is one line here and `bun run build:templates`. |
| `bringIn`            | map slug → page path, optional | The page of the template where a person brings their own data in. The desktop app opens it from the first sentence of a new app.                                                                            |

Both are for a template whose `jobs` names a `need`, and are written into its catalogue entry
(`ready: true`, `bringIn: "/path"`), absent when nothing is said here. `sovrium templates` prints
neither.

## `overlay.yaml`

| Key             | Type                                            | Meaning                                                                                                                                                                                 |
| --------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `archetype`     | `tables-base`, `automations`, `forms` or `none` | The shared tree to start from. `none`: the overlay's `tree/` is the whole template.                                                                                                     |
| `name`          | string                                          | The catalogue name.                                                                                                                                                                     |
| `description`   | string                                          | The catalogue description.                                                                                                                                                              |
| `category`      | string                                          | The catalogue category.                                                                                                                                                                 |
| `topics`        | list of strings, not empty                      | The catalogue topics.                                                                                                                                                                   |
| `headless`      | boolean, optional                               | `true` for a template with no pages a person browses.                                                                                                                                   |
| `importFrom`    | list, optional                                  | The `sovrium import --from` names this template is the destination for. One template may take several; each tool belongs to one template and has its entry in [`migrate`](#migrate).    |
| `replaces`      | list of slugs, optional                         | Retired template slugs this one took over. Information only: `init` refuses them as unknown templates. A retired name that comes back as a template leaves every `replaces` list first. |
| `formerly`      | list of slugs, optional                         | Former slugs of this template, several after a merge. Each scaffolds it, with a notice, until the next minor release, where all of them stop together and move to `replaces`.           |
| `jobs`          | mapping, required                               | What the template does, by need: see [`jobs`](#jobs) below.                                                                                                                             |
| `drop`          | list, optional                                  | Archetype paths to leave out, relative to the template root. A path ending in `/` drops a whole folder.                                                                                 |
| `substitutions` | map string → string, optional                   | Literal text replaced in every text file, keys applied in sorted order.                                                                                                                 |

The catalogue entry written for an overlay holds `name`, `description`, `category`, `topics`,
`headless` when true, `archetype`, `importFrom`, `replaces` and `formerly` when not empty,
`ready` and `bringIn` when `catalog.yaml` says them, and `jobs`, always the last key. A
`handWritten` entry is copied as written, with its `jobs` moved to the last key.
`sovrium templates` lists only the slugs; its `--json` rows carry `replaces` and never `formerly`:
every former slug opens its template in the release that brings the job names, and all of them stop
together at the next minor release.

## `jobs`

Every catalogue entry, overlay or `handWritten`, says what the template does in the words of the
person choosing one, in English and French:

```yaml
jobs:
  need: sell # optional
  en:
    name: 'Customers and orders'
    does: 'Follow each customer and order, and approve refunds.'
  fr:
    name: 'Clients et commandes'
    does: 'Suis chaque client et chaque commande, et valide les remboursements.'
```

| Key    | Type                    | Meaning                                                                                                                                                                                               |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `need` | one of the list, absent | The need the template answers: `sell`, `hire`, `plan`, `collect-answers`, `keep-track`, `automate`, `publish` (`TEMPLATE_NEEDS`, `src/cli/commands/templates-needs.ts`). Absent: not offered by need. |
| `en`   | `{ name, does }`        | The English name (at most 32 characters) and one sentence (at most 110, ending with `.`).                                                                                                             |
| `fr`   | `{ name, does }`        | The same in French, addressing the reader as `tu`.                                                                                                                                                    |

The checks live in `scripts/build/template-jobs.ts`; the engine decodes the same shape in
`src/cli/commands/templates-catalog.ts`.

## `migrate`

`migrate`, in the overlay's `template.yaml`, says how to bring in the data of each tool. It is one
mapping, or a list with one entry per tool, no tool twice; each entry becomes a "Coming from
<tool>" section of its own in the scaffolded notes, in the list's order:

```yaml
migrate:
  - tool: Google Forms
    fetch: 'gforms:<formId>' # optional: the source `sovrium import fetch` reads
    tokenEnv: GOOGLE_TOKEN # optional: the variable holding the tool's token
    steps: ['…']
    notes: '…' # optional: what the import reports instead of converting
  - tool: Tally
    steps: ['…']
```

Every tool of `importFrom` needs its entry. `tool` is the vendor's name in `vendors.yaml`, one entry
covering all its `importTools`; a file format goes by its own name. An entry for a tool `importFrom`
does not hold is fine. A person reads the section of her own tool and stops there, so each one is
complete, and none says "as above".

## `vendors.yaml`

A template is named for the job it does, never after the tool its data comes from. The list holds
each vendor's `name`, the `importTools` (`sovrium import --from` names) that read its data, and
`onlyAs`, the forms that mean the vendor in running prose when its name is an everyday word
(`Make`: `make.com`). `fileFormats` holds the import tools no vendor owns, such as `csv`. Every tool
`sovrium import` reads is placed once, so a new import tool adds its row in the same change.

The generator refuses a listed name in `jobs`. The `Competitor Name Drift` check refuses it, and the
word "alternative", in a slug, a catalogue name, description or topic, a `template.yaml` title, a
`jobs` label and a demo host. The desktop's Rust tests refuse it in the words of an app offered by need;
they read `name` and `onlyAs` line by line, so each stays on one line. `importFrom`, `template.yaml`'s `migrate` and its positioning may name a
vendor.

## What the generator refuses

It writes nothing when any of these holds:

- a slug (an overlay, a `handWritten` key, a `replaces` or a `formerly` entry) that is not kebab-case;
- an overlay naming an archetype outside the list, or one with no `archetypes/<archetype>/tree/`;
- an unknown key in `overlay.yaml` or `catalog.yaml`;
- a slug that is both an overlay and a `handWritten` entry;
- `order` listing a slug twice, missing one, or naming one that is neither;
- a slug in two overlays' `replaces`, or a `replaces` slug that is a live template
  (the message names the list to take it out of);
- a `formerly` slug that is a live template, or that sits in another overlay's `formerly` or in
  any overlay's `replaces`;
- an `importFrom` name `sovrium import` does not read, or one tool claimed by two overlays;
- a tool of `importFrom` with no entry in the `migrate` of `template.yaml`;
- with `requireFetchOwners: true` and at least one overlay, a fetch source no overlay claims;
- a `template.yaml` that is missing or does not decode as a manifest, or one placed inside a `tree/`;
- a `drop` entry that matches nothing in the composed tree;
- a slug listed twice in `ready`;
- a `ready` or `bringIn` slug that is no template, or whose `jobs` names no `need`;
- a `bringIn` page the template does not declare, or one with a parameter (`/clients/:id`);
- `ready` or `bringIn` written inside a `handWritten` entry;
- an entry with no `jobs`, an unknown key in it, or an `en` or `fr` without a non-empty `name` and `does`;
- a `need` outside the list;
- a `name` over 32 characters, or a `does` over 110 characters or not ending with `.`;
- a digit, `€`, `$` or `£` in a `name` or a `does`;
- a `vendors.yaml` that is missing or malformed, or that lists a vendor or an import tool twice;
- a vendor's name (`vendors.yaml`) in a `name` or a `does`, as a whole word and case-sensitive, so
  `Make` is refused and `make` is not;
- `vous`, `votre` or `vos` in the French `name` or `does`, in any case, as a whole word (a
  hyphenated compound such as `rendez-vous` is not the pronoun).

## Adding a template

1. Create `overlays/<slug>/` with `overlay.yaml`, `template.yaml` and the `tree/` files that
   differ from the archetype.
2. Add the slug to `order` in `catalog.yaml`. If its stories and specs came first, it is listed in
   `scripts/baselines/upcoming-templates.json`, "specified, not built yet": take it off that list in
   the same commit. The generator never reads the list.
3. Run `bun run build:templates`, then `bun run build:template-design-records`, and commit the
   sources and the generated output together.

## Renaming a template

A template is named for the job it does; a tool's name is an import fact. `bun run template:rename
<old-slug> <job-slug>` does the mechanical half:

- it moves the overlay, the generated tree, the specs and the stories with `git mv`;
- it adds the old slug to `formerly`, takes the job slug out of the `replaces` that holds it, and
  edits `order` and `scripts/baselines/vendor-named-templates.json`;
- it rewrites every tracked reference that can only mean the template: the slug, the paths, the id
  prefixes.

Start with `--dry-run`: it prints the whole plan and writes nothing. `--skip <path>`, repeatable,
leaves a file somebody else is editing and lists the lines still to do there. A real run ends with
the regeneration commands, in order, the lines left to a person (the catalogue `name`, the
positioning, the prose that calls the template by the tool, and the tables of former and retired
names), and the desktop's Rust tests, which `bun run gates:lane` does not run.

A job slug that is already a template is a merge. The command refuses it and prints the steps.

## Archetype slots: `tables-base`

The shell every tables template shares: linked tables behind a sign-in, a page per way of
looking at a table, and a drawer that opens a record in place. On its own it validates and
boots with no table: a home page saying so, and the sign-in page.

What the archetype supplies, and an overlay normally keeps:

| Path                        | What it holds                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config/auth.yaml`          | Email and password sign-in, sign-up closed, roles `admin` (deletes) and `member` (creates and edits).                                                                                                                                            |
| `config/design.yaml`        | shadcn's neutral palette (`baseline: extend`, no colour declared), compact density, outlined option chips, and the zones: `/sign-in` public, everything else product, so a page `sovrium import --pages` adds later is covered with no new line. |
| `config/pages/sign-in.yaml` | The sign-in card, naming the app.                                                                                                                                                                                                                |
| `public/favicon.svg`        | A neutral table mark.                                                                                                                                                                                                                            |

What an overlay is expected to supply, file for file:

| Path                         | What it holds                                                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.yaml`                   | The entry point, with the overlay's `tables`, `pages`, `forms`, `automations` and `components` `$ref`s. The archetype's lists only the home and sign-in pages.                                                                                   |
| `config/tables/*.yaml`       | The tables, each with field `label`s, its views (a grid lists them in its Views switcher) and its `permissions`.                                                                                                                                 |
| `config/pages/_shell.yaml`   | The sidebar: one group per table, one entry per page over it (grid, board, calendar, gallery).                                                                                                                                                   |
| `config/pages/home.yaml`     | What `/` shows: the archetype's is an empty state; an overlay's is its overview.                                                                                                                                                                 |
| `config/pages/<table>*.yaml` | A grid page per table at `/<table>` (the path `sovrium import --pages` skips when it exists), and any board, calendar or gallery page under it. A table's drawer is a sheet with id `<table>-record`, the id the import's starter pages use too. |
| `library/block/*.yaml`       | Installed blocks only (`sovrium library add`), such as `block/data-table-toolbar` per table, never hand-edited.                                                                                                                                  |
| `seed/*.yaml`                | The demo. `seed/users.yaml` replaces the archetype's two placeholder accounts. The whole `seed/` folder is what `init --no-demo` leaves out when `template.yaml` declares `demo: { seed: true }`.                                                |
| `substitutions`              | In `overlay.yaml`: `Tables Base App` → the app's display name, `tables-base-app` → its `name`.                                                                                                                                                   |

## Archetype slots: `forms`

The shell every forms template shares: public forms that need no account, and behind a
sign-in the pages where the team reads the responses. On its own it validates and boots with
no form: a home page saying so, and the sign-in page.

What the archetype supplies, and an overlay normally keeps:

| Path                        | What it holds                                                                                                                                                                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/auth.yaml`          | Email and password sign-in, sign-up closed, roles `admin` (deletes) and `member` (reads every response, edits the follow-up records). Answering a form needs no account.                                                                                                            |
| `config/design.yaml`        | shadcn's neutral palette (`baseline: extend`, no colour declared), cozy density (a form is read on a phone), outlined option chips, and the zones: `/sign-in` and `/forms/*` public, everything else product, so a form or a responses page `sovrium import` adds later is covered. |
| `config/pages/sign-in.yaml` | The sign-in card, naming the app.                                                                                                                                                                                                                                                   |
| `public/favicon.svg`        | A neutral form mark.                                                                                                                                                                                                                                                                |

What an overlay is expected to supply, file for file:

| Path                             | What it holds                                                                                                                                                                                                                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.yaml`                       | The entry point, with the overlay's `tables`, `forms`, `automations`, `pages` and `components` `$ref`s. The archetype's lists only the home and sign-in pages.                                                                                                                                         |
| `config/forms/*.yaml`            | The forms, each answering at `/forms/<name>` with `access: { require: all }`. Keep to what `sovrium import` carries from the tool (steps, forward rules as `visibleWhen`/`requiredWhen`, hidden fields filled by `prefill: $query.<name>`, one `onSuccess`), so a migrated form behaves like the demo. |
| `config/tables/<form>_responses` | One table per form, named `<form>_responses` as the import names it: a column per question with its `label`, the views (all, a filtered one, a grouped one) and `permissions` (team reads, admin deletes; the form writes for anyone). A score worked out from the answers is a `formula` column.      |
| `config/tables/*.yaml` (others)  | Any follow-up table the storyline needs (a panel, a queue), linked to the responses.                                                                                                                                                                                                                   |
| `config/pages/_shell.yaml`       | The sidebar: the summary, then one group per form (its responses grid, and a link to the public form itself), then any follow-up table.                                                                                                                                                                |
| `config/pages/home.yaml`         | What `/` shows: the archetype's is an empty state; an overlay's is its summary (`kpi` figures and a `chart` per question worth counting, a `list` of open answers), each with its own empty message.                                                                                                   |
| `config/pages/<table>*.yaml`     | A grid page per responses table at `/<table>`, with the drawer: a sheet with id `<table>-record`. Any board or calendar of a follow-up table under its own path.                                                                                                                                       |
| `config/automations/*.yaml`      | What happens on a submission: a follow-up record, a confirmation, a routing on the score.                                                                                                                                                                                                              |
| `library/block/*-toolbar.yaml`   | Installed blocks only (`sovrium library add block/data-table-toolbar`), one per table page, never hand-edited.                                                                                                                                                                                         |
| `seed/*.yaml`                    | The demo: `seed/users.yaml` replaces the archetype's placeholder accounts, then the responses (each with a `key`) and the follow-up records. The whole `seed/` folder is what `init --no-demo` leaves out when `template.yaml` declares `demo: { seed: true }`.                                        |
| `substitutions`                  | In `overlay.yaml`: `Forms App` → the app's display name, `forms-app` → its `name`.                                                                                                                                                                                                                     |

Two things the import does not carry and a forms overlay should not lean on: a ranking question
(kept as text) and a second thank-you screen. The `one-question` layout is not used yet: it draws no
Next button for a text, number or checkbox question and offers a multi-select as a single choice,
so a one-question-per-step survey is a `multi-step` form with one field per step.

## Archetype slots: `automations`

The shell every automations template shares: workflows that run on the server, each a trigger
and the steps after it, and behind a sign-in the pages where the team reads what they did. On
its own it validates and boots with no workflow: a home page saying "No workflow yet." and
naming `config/automations/` and `sovrium import`, and the sign-in page.

What the archetype supplies, and an overlay normally keeps:

| Path                        | What it holds                                                                                                                                                                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/auth.yaml`          | Email and password sign-in, sign-up closed, roles `admin` (deletes, reads the workflows and their runs) and `member` (reads and edits the records the workflows write). A webhook or a schedule starts a workflow with no session.                                                                                          |
| `config/design.yaml`        | shadcn's neutral palette (`baseline: extend`, no colour declared), compact density, outlined option chips, and the zones: `/sign-in` public, everything else product. An overlay with a public form carries the whole file with a `/forms/*` public line added: Brand Zone Drift refuses a zone line that matches no route. |
| `config/pages/sign-in.yaml` | The sign-in card, naming the app.                                                                                                                                                                                                                                                                                           |
| `public/favicon.svg`        | A neutral two-step flow mark.                                                                                                                                                                                                                                                                                               |

What an overlay is expected to supply, file for file:

| Path                                       | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.yaml`                                 | The entry point, with the overlay's `env` (the NAMES the workflows read, never a value; a webhook token `required: true`), `tables`, `automations`, `connections`, `pages` and `components` `$ref`s. The archetype's lists only the home and sign-in pages.                                                                                                                                                                                                                                                                                               |
| `config/automations/*.yaml`                | The workflows, each one file: a trigger (`webhook` behind `auth: { type: bearer, token: $env.… }`, `cron` with a `timezone`, `record`, `automation-failure`), then its steps in the order they run, its comment reading them top to bottom. Keep to what `sovrium import` writes (`filter/continue`, `path/branch`, `record/*`, `http/request`, `delay/wait`, `connection/call`), so an imported workflow reads like the demo. One shipped `enabled: false`, with the variable to set in its comment, teaches the state every imported workflow lands in. |
| `config/automations/` failure handler      | A workflow on `trigger: { type: automation-failure }` that writes each failed run (`trigger.data.body.automationName`, `error`, `attempt`, `runId`) to a table members read. The platform already emails the admins; the handler puts the failure where the team works.                                                                                                                                                                                                                                                                                   |
| `config/tables/*.yaml`                     | The tables the workflows write to (an orders, leads or activity table, a digests table, a failures table with a `status` single-select Open/Resolved so the toolbar facet has a field), each with field `label`s, views and `permissions`.                                                                                                                                                                                                                                                                                                                |
| `library/connection/*`, `library/recipe/*` | Connections and recipes installed with `sovrium library add` (then `bun fmt`), never hand-edited; each connection's variable NAMES go to `app.yaml` `env` and to `template.yaml` `env`.                                                                                                                                                                                                                                                                                                                                                                   |
| `config/pages/_shell.yaml`                 | Two sidebars, `visibility: { roles: [admin] }` and `[member]`: the admin's lists the overview, Workflows, Run history and one entry per table; the member's leaves out the two admin pages.                                                                                                                                                                                                                                                                                                                                                               |
| `config/pages/home.yaml`                   | The overview: `kpi` figures over the tables the workflows fill, and a `list` of what needs a person (records to act on, open failures), each with its own empty message.                                                                                                                                                                                                                                                                                                                                                                                  |
| `config/pages/workflows.yaml`              | `/workflows`, `access: { require: [admin] }`: a `table` over `dataSource.system: { endpoint: /api/admin/automations, rowsKey: items, idKey: name }` with the `label`, `name`, `triggers`, `state` (valueLabels On, Paused, Off) and `placeholders` (what an imported workflow still needs) columns. Never a hand-written list: it reads the declared workflows, imported ones included.                                                                                                                                                                   |
| `config/pages/runs.yaml`                   | `/runs`, admin only: a `table` over `dataSource.system: { endpoint: /api/admin/automations/runs, rowsKey: items, idKey: id, totalKey: total, pollIntervalMs: 15000 }` with `automationLabel`, `triggerLabel`, `status` (valueLabels for the stored statuses), `startedAt`, `durationMs`, `error`, and `onRowClick` navigating to `/_admin/runs/$record.id` for the run step by step. The runs live in the app's own database; `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=36500` keeps them for as long as the server lives.                                   |
| `config/pages/<table>*.yaml`               | A grid page per table at `/<table>` with the drawer, a sheet with id `<table>-record`, and any board under `/<table>/board`.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `library/block/*-toolbar.yaml`             | Installed blocks only (`sovrium library add block/data-table-toolbar --as <table>-toolbar --no-wire`), one per table page with a single-select facet, never hand-edited. A table with no single-select field gets no toolbar.                                                                                                                                                                                                                                                                                                                             |
| `seed/*.yaml`                              | The demo: `seed/users.yaml` replaces the archetype's placeholder accounts, then the records the workflows would have written (each with a `key`, dates relative to the day you seed, none later than the moment you seed). The whole `seed/` folder is what `init --no-demo` leaves out when `template.yaml` declares `demo: { seed: true }`; the workflows stay.                                                                                                                                                                                         |
| `template.yaml` `env`, `migrate`           | `env`: the webhook token, every connection variable, `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` with `example: '36500'`. `migrate`, for each tool: the export to make, the dry run, `--write --apply`, then "each imported workflow lands disabled with a TODO list: set the variables, switch it on"; a `fetch` line only where `sovrium import fetch` reads the tool.                                                                                                                                                                                      |
| `substitutions`                            | In `overlay.yaml`: `Automations App` → the app's display name, `automations-app` → its `name`.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

What the import does that an automations overlay should expect: every workflow lands with
`enabled: false`, a connection per app per source account with its variable NAMES in `env`, a
`{{todo.<name>}}` placeholder for every required input the export did not carry (the Workflows
page's `placeholders` column lists them), and code steps as stubs keeping the original as
comments. Paths from one tool are all-matching branches, routers from another may be
first-match: write the demo's branch with an explicit `mode`.
