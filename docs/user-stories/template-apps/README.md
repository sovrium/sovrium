# Template Apps — Review Knowledge Base

The **demo templates** live in this repository, under `src/templates/<slug>/` — that tree is
canonical. They are embedded in the binary (`sovrium init --template <slug>`), deployed as the
online demo fleet (`<slug>.demo.sovrium.com`), and read on GitHub at `src/templates/<slug>/` of each
release tag. Their **behavioural contracts and design targets are kept here**, with the method that
every template follows, so that anyone planning a change to a template has a single place to read
from.

> This tree holds **stories, design targets and the method** _about_ the templates. It is
> **not** their source — that is `src/templates/<slug>/`. And nothing in this tree may be copied into
> `src/templates/` as-is: that folder is embedded in the binary and scaffolded by `sovrium init` into
> a stranger's project, where a decision, story or spec id means nothing.

The method in one line: **a template is named for a job, built from what several tools of that
category have in common, measured for what Sovrium covers of it, and called ready only when a person who is
not technical can run their own data in it** (DEC-2071, DEC-2074, DEC-2076).

## The naming rule

**A template is named for the job its user would say aloud, in one or two plain words** (DEC-2071):
`crm`, `invoicing`, `equipment-loans`. A person looks for what they need to get done, and one
template can receive the data of several tools.

- **No vendor name and no "alternative"** in a slug, a title, a catalogue text, a gallery label or a
  demo host.
- **A capability is a gallery group, not a name** (tables, forms, automations), except where the
  capability is the job itself: `survey`, `website`, `automations`, `backend`.
- **A vendor's name appears as an import fact only**: the command `sovrium import --from <tool>`, the
  template's "Coming from" steps, and the import's page of the manual. Pages that help a person
  leave a named tool are the website's, not the template's.

## The catalogue

**The catalogue rule** (DEC-2071): a template exists when `sovrium import` reads a named tool where
people really keep that job's data. A general tool counts (a CRM kept in Airtable is a CRM). The CSV
import alone does not admit a template, because a file of rows says nothing of the tool's structure.
So a category with no readable tool gets no template, and an import adapter is a phase of a new
template's programme whenever none of its tools is read yet.

Each tool has **one default template**, the one that names it in `importFrom`: that is where
`sovrium init --from <tool>` lands. A template may be the default of several tools.

The catalogue grows through the `adding-a-tool-template` skill. The
authority on what ships is `src/templates/catalog.json`, which `sovrium templates` prints.

### What ships

Every template is named for its job.

| Category    | Templates                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------- |
| starter     | `hello-world`                                                                                 |
| tables      | `crm`, `prospecting`, `invoicing`, `social-media`, `inventory`, `expenses`, `equipment-loans` |
| forms       | `survey`, `registrations`, `client-intake`, `hiring`, `staff-requests`                        |
| automations | `automations`                                                                                 |
| workspace   | `projects`                                                                                    |
| website     | `website`                                                                                     |
| internal    | `order-management`                                                                            |
| backend     | `backend` (headless)                                                                          |

A template's catalogue entry lists in `replaces` the retired names it succeeds (`blog`,
`helpdesk`…), as information: a retired name is an unknown template to `sovrium init`; see
[`../as-developer/cli/init-aliases.md`](../as-developer/cli/init-aliases.md). A former name still
accepted sits in `formerly`, through the release that brings the job names, and stops at the next minor
one (DEC-2130).

### The job of each template

Seventeen templates named for a job, plus `hello-world`:

| Template           | The job, in plain words                                                   |
| ------------------ | ------------------------------------------------------------------------- |
| `crm`              | follow contacts, companies and deals                                      |
| `prospecting`      | write to people who do not know you yet, one short personal sequence each |
| `invoicing`        | send quotes and invoices, file supplier bills, see what is due            |
| `social-media`     | prepare and plan posts, and publish them by hand on each network          |
| `order-management` | follow orders, refunds and their approvals                                |
| `inventory`        | know what is in stock and what came in                                    |
| `equipment-loans`  | lend equipment and know who has it                                        |
| `expenses`         | note each expense and see where the budget stands                         |
| `survey`           | ask questions and read the results                                        |
| `registrations`    | take sign-ups with seats and a waiting list                               |
| `client-intake`    | take in a new client's details, files and signature                       |
| `hiring`           | take applications and follow each candidate to the offer                  |
| `staff-requests`   | take the team's requests and approve them                                 |
| `automations`      | have routine work done by itself, and see each run                        |
| `projects`         | keep projects, tasks and notes together                                   |
| `website`          | publish a website with a blog                                             |
| `backend`          | keep the data a program reads and writes (headless)                       |

A former name still accepted opens the one template that took it over, with a notice (DEC-2130).

**Three templates with a limit in their promise** (DEC-2071):

- **`invoicing` is not accounting.** Quotes, invoices, supplier bills and what is due. No ledger and
  no tax return. Its first version connects to no e-invoicing platform, and it is never one
  (DEC-2143).
- **`prospecting` is not a bulk sender.** Short personal sequences, sent from the user's own mailbox.
  No bulk campaign and no warm-up network.
- **`social-media` does not publish.** It prepares the posts, plans them and reminds; the person
  publishes on each network herself. Its first version is connected to none (DEC-2151).

## What is committed, and what stays in your notes

| Committed, in this repository                                                            | Working notes, in a folder of yours outside the checkout              |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| the template, its overlay, its stories, its specs                                        | the category study                                                    |
| **the template's own feature list**, written from what its files do, with no vendor name | the coverage record and its figures                                   |
| the import: adapters, pinned contracts, stories and the manual's page per tool           | the library index                                                     |
| the ready mark                                                                           | the trials' recordings and notes, which hold people's voices and data |

**The figures measure Sovrium, never a tool**: how much of what the category's tools have in common
the engine, then the template, covers. They decide what to build, and no named tool is given a score.
A template, a catalogue entry, a gallery card, a scaffold, the output of `sovrium templates`, a manual
page and a commit message carry the template's own feature list, never a percentage: what a person
choosing a template needs is that list and what an import brings across. A template's issue carries the
request in words, and no percentage either.

Nothing in this repository cites a row of a coverage record: its reader could not open it. A record
cites this repository (a file, a spec id), never the other way round.

Anyone can write the study and the record, from public pages. `bun run template:new <slug> --out
<notes folder>` lays them, refuses a folder inside a checkout of this repository, and
`bun run coverage:figures` checks the record. **The notes folder** has one folder per template, named
by its slug:

```
<notes folder>/
  library.md                # the library index
  <slug>/
    study.md                # the category study
    coverage.md             # the coverage record
```

## Layout

```
template-apps/
  README.md                    # this file: the method
  <slug>/
    stories.md                 # the behavioural contract: US-TEMPLATE-<SLUG>-001 (the storyline) + one story per core job + one per area beyond them
    README.md                  # optional: status, must-haves, storyline, pending decisions
    behaviour/scenarios.json   # the behaviour capture the template is checked against
    design/                    # optional: design.yaml, the token source of truth (a valid `design:` value)
  canvas/                      # the Design canvas generator, which draws the starter only
```

`stories.md` is the behavioural contract; `behaviour/` and `design/` are the design target. The specs live
in `specs/templates/<slug>/`. Import names (`sovrium import --from airtable`, `importFrom`) name the
source and never change.

Recorded reviews are working material, never committed as media; how one is made and what becomes of
its findings is [`../REVIEWS.md`](../REVIEWS.md).

## The order of work

| Step | What it does                                                                                                   | Ends with                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1    | **Admit the category**: at least one tool of it can be read by an import, with a customer's own access         | the tools, the default template of each, the adapters still to write        |
| 2    | **Study the category**: three to five tools, public sources only                                               | the study, complete, in the notes folder                                    |
| 3    | **Freeze, then grade the coverage record**                                                                     | the figures                                                                 |
| 4    | **Go or no-go**                                                                                                | the maintainer's written answer; nothing of the template is built before it |
| 5    | **Write the adapters**, one per tool, unchanged in shape: a tool's import knows nothing of the template's name | each adapter merged with the overlay that claims it                         |
| 6    | **Stories and specs**, the core jobs first; the engine gaps the go accepted                                    | the core-job criteria RED, then GREEN                                       |
| 7    | **Build the template**: core jobs, then the rest of the coverage                                               | the acceptance list of the `building-template-apps` skill                   |
| 8    | **Take it to the bar**: a realistic import, the ten requests, the unassisted trials                            | the ready mark, or the list of what stops it                                |

Between steps 6 and 7 a template is specified and not built. The commit that adds its stories or
specs adds its slug to `scripts/baselines/upcoming-templates.json`; the commit that adds its overlay
and its catalogue row takes it off. A unit test (`scripts/lib/template-names.test.ts`) refuses a
directory of specs or stories that neither the catalogue nor that list explains, a listed slug that
is built, and one with neither stories nor specs.

A template may ship after step 7 without the mark: `sovrium init` and `sovrium templates` offer it,
and the desktop app does not show it yet. The sequence, with who does what, is the
`adding-a-tool-template` skill.

## The category study

One study per category, written before anything is graded or built. It says what the people who do
this job have in their hands today, and what bothers them about it. It is a working note, at
`<slug>/study.md` in [the notes folder](#what-is-committed-and-what-stays-in-your-notes), no part of
the change.

**Three to five tools**, chosen for how many people keep this job's data in them. At least one is
readable by an import. Fewer than three describes a product, not a category; more than five adds
reading and changes no verdict.

**Public sources only, never signed in**: the vendors' marketing, pricing and help pages, their
developer documentation, their public template galleries, public forums and feature-request boards, the
issue tracker of an open-source tool, and the official pages that say what the law asks of the job. No
account, no trial, no customer's workspace. Read at the pace of a person, a page at a time, signed out;
a page that asks for a sign-in, shows a captcha or refuses the reader is listed as unread and is not
worked around. A page's conditions of use are read before the page is used, and recorded in §0. What
public sources cannot settle is an open question (§13), never a guess.

**No screenshot and no copied text.** Screens are described in words. The template that follows is an
original app: it takes from the study the jobs, the features and the problems, never a vendor's
screens, layout, wording or coined names.

A study is complete when sections 0 to 12 exist, section 2 holds at least five screens, section 9 at
least five problems, and section 11 covers every tool an import reads. In this order:

| §   | Section                       | What it holds                                                                                                                                                           |
| --- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Provenance                    | the tools studied with their keys, the date, every source with its URL and the date read, its conditions of use as read, "no account was used", what was unread and why |
| 1   | The job                       | who does it, how often, what starts it and what ends it, the words that person uses                                                                                     |
| 2   | Core screens                  | five to eight screens the tools share, in words, each ending "Sovrium reading: <shadcn blocks>"                                                                         |
| 3   | Objects and fields            | what the tools keep, merged into one list: object, field, which tools have it, Sovrium field type                                                                       |
| 4   | Views per object              | the views offered for each object, and by which tools                                                                                                                   |
| 5   | Daily flows                   | what a person does every day, step by step: the source of the core jobs                                                                                                 |
| 6   | Empty and onboarding states   | what a new account shows before it holds data                                                                                                                           |
| 7   | Vocabulary                    | each tool's word → the template's word, in English and French; coined names are replaced, never reused                                                                  |
| 8   | What is not reproduced        | brand, pricing, vendor-specific panels                                                                                                                                  |
| 9   | Problems users report         | below                                                                                                                                                                   |
| 10  | Mapping table                 | concept → Sovrium config key → shadcn block                                                                                                                             |
| 11  | Import ground truth, per tool | what the import reads and what it only reports, quoted from the `cli-import*.docs.md` fragments, or what its public API offers when the adapter is still to write       |
| 12  | Demo proposal                 | the fictional business and the signature feature that keep it distinct from the other templates                                                                         |
| 13  | Open questions                | what the study could not settle                                                                                                                                         |

**§9, problems users report.** The recurring complaints about the category's tools, because the
features worth building first are the ones that answer them. One row per problem:

- **in our own words**, as the person's problem ("follow-ups are forgotten once a deal goes quiet"),
  never a quote, never a reviewer's name, never a link to one person's message;
- **which of the studied tools** it was read about, by key;
- **a rough frequency**: `often` (ten separate people or more), `sometimes` (three to nine), `rare`
  (one or two);
- **about the job**, not the vendor: a price, a support delay or a billing dispute is not a problem a
  template can answer, and is left out.

## The coverage record

One per category: each feature, which studied tools have it, which reported problem it answers, and
whether the engine and the template cover it. It answers one question, **what should this template
do, and how much of it does it do**. A template is measured on its category, never on one tool
(DEC-2074). Method version: **2**. A change here that moves a figure or the figures block
bumps the version, and each record states the version it follows.

The record is a working note: `<slug>/coverage.md` in the notes folder. This section is the contract
its parser reads.

### Its shape

```
# Coverage record: <slug>

| Item             | Value                                   |
| ---------------- | --------------------------------------- |
| Template         | <slug>                                  |
| Method version   | 2                                       |
| Inventory frozen | <YYYY-MM-DD>, <n> rows                  |
| Graded against   | <commit of the engine repository>       |
| Graded template  | <slug>, only when its directory has another name today |

## 1. Tools        (between the coverage:tools markers)
## 2. Sources      (between the coverage:sources markers)
## 3. Problems     (between the coverage:problems markers)
## 4. Core jobs    (between the coverage:jobs markers)
## 5. Features     (between the coverage:features markers)
## 6. Figures      (between the coverage:figures markers)
## 7. What to close (the promises, PROMISE-<n>; the missing features worth closing, with their
                     cost; free text, and the coverage:duties markers when the law asks something)
```

A table is read between `<!-- coverage:<name>:start -->` and `<!-- coverage:<name>:end -->`, each on
its own line. Two things outside the markers are parsed, and nothing else: the draft line and the
header's `Graded template`. A record whose study has not finished carries `<!-- coverage:draft -->` on
a line of its own: its tables may be empty, and no template may be marked ready on it. In every table a
list is separated by single spaces, an empty cell is `—`, and no cell holds a `|`.

**`Graded template`** is for a record graded on a template that has not taken its new name yet. It holds
the slug of today, which gives the directory (`src/templates/<slug>/`) and the family of the spec ids
(`APP-TEMPLATE-<KEY>-`, that of the template's spec directory) where the evidence is looked for. Without
the line, both come from the record's folder name. The line goes when the template is renamed.

**The first four tables.** Columns are fixed, in this order:

| Table      | Columns                               | Values                                                                                                                                                                                                    |
| ---------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools`    | `Key`, `Name`, `Import`               | three to five rows. `Key` is the name `sovrium import --from` gives the tool, or would, lowercase (`[a-z0-9-]+`); `Import` is `yes` when the import reads it, else `no`, and moves when its adapter lands |
| `sources`  | `ID`, `Tool`, `URL`, `Read`           | `ID` is `S1`, `S2`…; `Tool` a key, or `—` for an official page that says what the law asks, cited by duties only; `Read` the date (`YYYY-MM-DD`) or `unread: <reason>`                                    |
| `problems` | `ID`, `Problem`, `Tools`, `Frequency` | `ID` is `P1`, `P2`…; `Tools` the keys it was read about; `Frequency` is `often`, `sometimes` or `rare`                                                                                                    |
| `jobs`     | `ID`, `Job`, `Works`, `Evidence`      | five to seven rows. `ID` is `J1`…; `Works` is `Y` or `N`; `Evidence` holds the GREEN spec ids that walk the job, on the demo and on imported data; `—` when `N`                                           |

**The `features` table.** Thirteen columns, in this order. The first seven are written from the
study, before anything about Sovrium is read; the other six are the grading.

| Column     | Allowed values                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ID`       | `<AREA>-<NN>`, unique, never reused                                                                                                                                                                                                                                            |
| `Feature`  | one capability a person choosing a tool would name, in the template's words, with no vendor name                                                                                                                                                                               |
| `Job`      | the core job it belongs to (`J3`), one only, or `—`                                                                                                                                                                                                                            |
| `Tools`    | the keys of the studied tools that have it, in the order of the `tools` table, or `—`                                                                                                                                                                                          |
| `Src`      | the source ids, one at least per key in `Tools`                                                                                                                                                                                                                                |
| `Problems` | the problem ids it answers (`P2 P5`), or `—`. A row with no tool must answer a problem                                                                                                                                                                                         |
| `Weight`   | derived, see below                                                                                                                                                                                                                                                             |
| `Scope`    | derived: `shared` or `extra`; two overrides, `out` (out of scope, see below) and `withdrawn`                                                                                                                                                                                   |
| `Engine`   | `F` full, `P` partial, `N` none                                                                                                                                                                                                                                                |
| `Template` | `Y` yes, `P` partial, `N` no; never above `Engine` (`Y` needs `F`, `P` needs `F` or `P`)                                                                                                                                                                                       |
| `Import`   | the keys of the tools whose import brings its data across, `<key>:p` when it does with a named loss, `—` when none does, `n/a` when the feature holds no data                                                                                                                  |
| `Evidence` | `Engine` `F` or `P`: a schema file, a manual fragment or a GREEN spec id. `Template` `Y` or `P`: a path under `src/templates/<slug>/` or a GREEN spec id of the template. `—` when `Engine` is `N`                                                                             |
| `Gap`      | what is missing when a grade is `P` or `N`, and the decision or story that records it, or `unrecorded`; `out-of-scope:<family>` on an `out` row, then `; <note>`, owed for `promise`; opens with `host:<family>` on a row only an operator can do; `—` when nothing is missing |

`<AREA>` is one of `DAT` data and fields, `VEW` views and search, `REC` working on a record, `FRM`
forms, `AUT` automations, `APP` pages and navigation, `COL` collaboration, `ACC` access, `ADM`
administration, `INT` integrations, `AI`, `MOB` mobile, `BLD` building, `OPS` operating. The rows stay
in that order.

**One row per capability**, not per button, setting or article. The same capability under three
names in three tools is one row. Forty rows at least, a hundred and fifty at most: under forty, go
one level deeper in the documentation; over, merge. Left out of the inventory: prices, quotas,
support, certifications, billing.

**The `duties` table**, when the law asks something of the job: what it asks, whether or not a tool
offers it. It moves no other figure, and one duty not met keeps the template from being ready. A
record without the table says in words that no duty was found.

| Column                                          | Allowed values                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ID`                                            | `DUTY-01`, `DUTY-02`…                                                                                                                                        |
| `Duty`                                          | what the law asks, in plain words                                                                                                                            |
| `Country`                                       | two capital letters (`FR`, `EU`), several separated by single spaces                                                                                         |
| `Source`                                        | one or more ids of the `sources` table whose `Tool` is `—`, separated by single spaces, then an optional `; <note>`: `S41 S42; the second page is a summary` |
| `Met`                                           | `Y` or `N`                                                                                                                                                   |
| `How the template holds it, or what is missing` | in words, never `—`                                                                                                                                          |

- **The official pages are sources like the others**, so an audit reads them again and the oldest one
  ages the record: a rule can change as a tool does.
- **A duty that is also a feature is counted once**, in its feature row, which the duty names.
- **A duty that bears on the business and not on the app** is met when the app does not do the thing, says
  so where it matters and names another way.
- **`Y` is our own reading**, not legal advice, and a template never claims to comply with a law.

### How a feature is weighed

With `T` the number of keys in `Tools`, and `N` the number of tools studied:

- **`Scope`** is `shared` when most of the tools studied have the feature, that is when `2 × T > N`
  (two of three, three of four, three of five); `extra` otherwise.
- **`Weight`** is `T + B`, where `B` comes from the most frequent problem the row answers: `2` for
  `often`, `1` for `sometimes`, `0` for `rare` or for none. A feature every tool has and people miss
  weighs most. An `out` or `withdrawn` row has `—`.

Only `shared` rows count in the coverage score. An `extra` row keeps its weight, which orders what to
build next: a feature no tool offers and that many people ask for is worth a look before a rarely
used one.

### Out of scope by product design

Seven families of features count in no figure. Six are ruled out by what Sovrium is: five by DEC-1324,
and `hosting`, which Sovrium Cloud builds on its own compute, by DEC-1566. The seventh, `promise`, is
ruled out by what the template says it is (DEC-2121). A feature whose main outcome belongs to one of them
is an `out` row, whatever its grade. Every other gap counts, the ones a decision about the engine rules
out or defers included.

| Family       | Boundary                                                                                                                             | Out of scope, for instance                                                                                                                                         | In scope, for instance                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `builder`    | a surface inside the product where the app's structure is authored or changed, or an AI inside the product that changes it (ADR-022) | visual designers; co-editing, presence and comments while building; who may build apps; an AI that writes a formula, a query or a schema                           | AI fields, chats, agents and summaries over the data; version history, templates and previews; a person's own AI client editing the files; co-editing records                       |
| `catalogue`  | matching a vendor's catalogue of ready-made connectors (Sovrium's own library keeps growing by demand, DEC-1321)                     | a catalogue row or a category of it; a ready-made trigger or action for one named service; publishing a connector to a public catalogue                            | the HTTP or custom request; OAuth connections, the API, webhooks, MCP; a marketplace of templates or extensions; form widgets; payments; secrets managers                           |
| `workspaces` | several workspaces, organisations, projects or spaces in one account, each with its own apps, data and members (ADR-041)             | an account that holds several organisations of apps                                                                                                                | folders of forms or workflows in one app; several audiences or apps over the same data; team spaces inside one workspace                                                            |
| `sync`       | keeping a table current from another tool or another app                                                                             | one-way and two-way syncs; data sets shared across apps                                                                                                            | a one-time import; outbound copies (answers kept in a spreadsheet, uploads copied to a drive); link previews; calendars; querying an outside database in place                      |
| `trash`      | restoring a deleted form, app, workspace, table, field or workflow from a trash in the product: in Sovrium these are configuration   | a trash for forms, apps and workflows; a deleted table or field restored                                                                                           | restoring deleted records; a page that is the user's own document; archiving or closing a form                                                                                      |
| `hosting`    | the main outcome is the machine, the network or the managed database an instance runs on, and the binary has nothing to ship for it  | placement in a region; compute sizes; a managed private endpoint; a CDN; a database provisioned per app; previews hosted per branch; hosting a customer's own code | what the binary ships for an operator on their own machine: backups and their schedule, metrics, logs, read replicas, pool sizes, custom domains, deploys from CI, security headers |
| `promise`    | a feature the template refuses on purpose, by a written decision about what the app is                                               | a warm-up network, for a template that sends a few personal messages from one's own mailbox (DEC-2071)                                                             | a feature left for a later version, judged too costly, or that the engine cannot do                                                                                                 |

- **When only a missing piece belongs to a family**, the row is graded on what remains, and its `Gap`
  says what was set aside. If the piece set aside is everything the row names, the row is `out`.
- **The `hosting` test**: can a person running Sovrium themselves get the capability from what the
  binary ships (a config key, an environment variable, a command, an endpoint, a file it writes)? If
  yes, it is the engine's. If not, and what is missing is the machine, its placement or size, what
  fronts it, the network around it, the database server under it or a managed service, it is
  `hosting`. Otherwise it is an engine gap, and stays in scope.
- **The `promise` test**: would the template still refuse it if the engine did it today, at no cost? If
  yes, it is a promise. If not, it is a gap, and counts. A feature that fits one of the six other
  families is that family's, since it is out for every template.
- **What a `promise` row owes**: its `Job` is `—`, for a promise never removes a core job; its `Gap` is
  `out-of-scope:promise; <note>`, where the note names the written decision (`PROMISE-<n>`, defined in
  the record's section 7, or a `DEC-<n>`) and says what the app does instead:
  `out-of-scope:promise; PROMISE-2: instead, a list of what to do by hand`. Every one is shown to the
  maintainer in the [go or no-go](#the-go-or-no-go). When the promise is lifted, the row is graded and
  counts again.
- **A row stays in scope when in doubt**: it leaves only when a family is clearly its main outcome.

### Rows only an operator can do: `host` (DEC-1564)

A row is `host` when an operator does it the same way on any instance, whatever the app declares:
there is nothing for a template to declare, nothing of the app to name, and no result of the app a
test could read. It stays in `Engine coverage` and leaves `Template coverage`, its `Template` cell
reading `N`. A row is `host` by what it is, never because wiring it is hard or not done yet, and
never `host` and `out` at once.

| Family           | What it covers                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `domain`         | custom domains and subdomains                                                                                                                                                                                |
| `network`        | CDN, TLS, security headers, firewalls and network restrictions, private networks, the instance's outbound address, the operator's outbound allow-list                                                        |
| `lifecycle`      | backups, snapshots and restores; exporting, copying or moving the whole app; version history and release of the configuration; deploy, preview, staging and review before going live; local development      |
| `telemetry`      | logs, traces, metrics and errors sent to the operator's tools; usage forwarded to analytics services                                                                                                         |
| `secrets`        | outside secret managers; custody of the encryption key                                                                                                                                                       |
| `infrastructure` | where and how the instance runs: self-hosting, region and data residency, the database server, pooling, replicas, workers                                                                                    |
| `provider`       | the outside service the whole instance uses, chosen by the environment: the AI provider and model, turning AI off, file storage                                                                              |
| `tooling`        | the developer's tools around any app: the CLI, editors and generated types, client libraries, the generic admin and management API, converting another tool's file into a new app, the console's own sign-in |
| `gallery`        | the catalogue of templates and starting points, and starting another app from this one                                                                                                                       |

**Close to the line, and not `host`**: what the app declares and a test can read, even when it is an
operator's concern. Single sign-on (a declared provider draws its button on the sign-in page),
retention, IP restrictions, session limits, provisioning, a usage page over the template's own data,
page analytics the template turns on, a variable a declared connection or automation reads, a file
the template ships and imports. A row whose outcome is only partly an operator's is not tagged, and
its `Template` can reach `P` at most.

### Grading

- **The outcome, not the mechanism.** A feature reached by writing configuration is met.
- **Grade down when unsure.** `F` needs every sub-behaviour the studied tools share; a piece only one
  tool has does not lower the grade.
- **Evidence a reader of this repository can open.** GREEN means the id opens a `test(` call, never a
  `test.fixme(` or a `test.skip(`.
- **A core job reads `Y`** only when a GREEN spec walks it from its first click to its result with no
  dead end, on the demo and on imported data. A job is never graded from its features.
- **One commit** of the engine repository for a whole pass, named in the header.

### The figures

A cell earns points: `F` and `Y` 1, `P` one half, `N` 0. A row's points are its cell's points times
its `Weight`.

| Figure                | Rows                                            | Computed as                                                                              |
| --------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Engine coverage**   | `shared`                                        | the points of `Engine` ÷ the sum of the weights                                          |
| **Template coverage** | `shared`, less the `host` rows                  | the points of `Template` ÷ the sum of the weights                                        |
| **Core jobs**         | the `jobs` table                                | jobs reading `Y` ÷ jobs                                                                  |
| **Problems answered** | the `problems` table                            | problems with at least one row, `shared` or `extra`, whose `Template` is `Y` ÷ problems  |
| **Import carry**      | `shared` and `extra`, `Import` other than `n/a` | keys in `Import` (1 each, `:p` one half) ÷ keys in `Tools` whose tool has `Import` `yes` |
| **Out of scope**      | `out`                                           | their number, then the count per family                                                  |
| **Duties**            | the `duties` table, when the record has one     | duties reading `Y` ÷ duties                                                              |

**Core jobs first.** While one core job reads `N`, a row whose `Job` is `—` earns no point in
`Template coverage`, and its weight still counts below the line. A template cannot raise its score with
extras while a daily job has a dead end.

**The coverage score** of a template is its `Template coverage`. Before it is built, the score it can
reach with the engine as it is reads as `Engine coverage`. Each percentage is `100 × points ÷ total`,
rounded half up from the unrounded quotient; a figure over nothing reads `—`. The block, with
illustrative numbers:

```
<!-- coverage:figures:start -->
| Figure            | Value | Points / total | Breakdown                                                                         |
| ----------------- | ----- | -------------- | --------------------------------------------------------------------------------- |
| Engine coverage   | 78%   | 182.5 / 235    | F 41 · P 11 · N 8                                                                 |
| Template coverage | 61%   | 137 / 224      | Y 30 · P 9 · N 18 · host 3                                                        |
| Core jobs         | 83%   | 5 / 6          | missing J4                                                                        |
| Problems answered | 57%   | 4 / 7          | missing P3 P6 P7                                                                  |
| Import carry      | 44%   | 39.5 / 90      | airtable 31.5/48 · pipedrive 8/42                                                 |
| Out of scope      | 11    | 11 / 88        | builder 4 · catalogue 3 · workspaces 1 · sync 1 · trash 0 · hosting 0 · promise 2 |
| Duties            | 67%   | 2 / 3          | missing DUTY-02                                                                   |
<!-- coverage:figures:end -->
```

Points carry one decimal only when they end in `.5`. The row counts of a breakdown count rows, not
weights. `Core jobs`, `Problems answered` and `Duties` name what is missing, or `—`. `Import carry`
breaks down per tool with `Import` `yes`, in the order of the `tools` table. `Out of scope` is over every
row not withdrawn, and names the seven families in that order, even at 0. `Duties` closes the block of a
record that has the table; the others have no such line.

**What a check refuses** (`bun run coverage:figures <path> --check`): other columns or another order; a value outside the lists above; a `Weight`,
`Scope` or figure that differs from its recompute; a repeated id, or an id, key or source no table
declares; `Template` above `Engine`; `Evidence` missing where it is owed, or naming a spec id that is
not GREEN; a job reading `Y` with no evidence; a `host` row whose `Template` is not `N`; a `promise` row
with a `Job`, with no `PROMISE-<n>` or `DEC-<n>` in its `Gap`, or with no word of what the app does
instead; a duty citing a tool's source, or a feature citing an official page; a `duties` table with no
row, except in a draft; a `Graded template` with no directory, or a
`Template` above `N` when there is no template to look in; a vendor's name in `Feature`; fewer than
three or more than five tools, fewer than five or more than seven jobs.

### Keeping it current

A record is re-audited **every 180 days**, or when a studied tool ships a change that touches a core
job. The date of the last audit is derived: it is the oldest `Read` in the `sources` table. An audit
re-reads every source, freezes the new rows before reading anything of Sovrium, grades them, and
recomputes the figures. A row is never deleted: `withdrawn` keeps its id. A record says what is true
today and keeps no log; its commit says what moved and why.

### The library index

`library.md`, at the root of the notes folder, is one table between `<!-- library:table:start -->` and
`<!-- library:table:end -->`:

| Column        | Holds                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `Template`    | the slug                                                                                                     |
| `Status`      | `planned`, `built` (in the catalogue) or `ready` (carries the mark)                                          |
| `Job`         | the job in one sentence                                                                                      |
| `Features`    | the template's own features, five to twelve, separated by `; `: the same list the public catalogue publishes |
| `Can replace` | the keys of the tools whose core jobs the template covers                                                    |
| `Default for` | the keys of the tools whose import lands here when nobody chooses. A key appears on one row only             |
| `Score`       | the coverage score with the date it was computed, or `—`                                                     |

`Default for` is what each overlay's `importFrom` repeats; `Can replace` feeds the website's pages for
people leaving a named tool. When the index and the repository disagree, the repository says what
ships and the index is corrected. A check refuses a `ready` line when `<slug>/coverage.md` beside the
index is missing, does not read, is a draft, or holds a duty whose `Met` is `N`; it names each one.

## The go or no-go

Once the record is graded, a report goes to the maintainer and **nothing of the template is built
before the answer**. The report is one page:

1. **the score**: `Engine coverage`, then what it would become with the gaps below closed;
2. **the core jobs**: which can work, which cannot and why;
3. **the missing features worth closing**, heaviest first: the feature, its weight, the problem it
   answers, what it takes (a template file, an engine change, an outside service) and its cost;
4. **what the template leaves out by its own promise**: every `promise` row, its decision, and what the
   app does instead;
5. **the duties**: which the template can hold, and which it cannot yet and why;
6. **what will be missing for good**, and who should therefore not choose the template;
7. **what each import will and will not bring across**;
8. a recommendation: go, go with named gaps closed first, or no-go.

No percentage decides alone. A template whose engine cannot carry one of its core jobs is a no-go, or
a go once that gap is closed, whatever its score.

**From outside, that page stays in the working notes.** The template's issue carries the request
itself, in words: what the template is for, the jobs it covers, the gaps it would need closed, and no
percentage. The maintainer decides on it.

## The ready-to-use bar

A template is **ready** when a person who is not technical can do this, alone, on their own machine:
**download the desktop app, start the template, import from the tool they use today, work in it with
their own data, and ask the AI for a change** (DEC-2076). Shipping and being ready are two things.

### The core jobs

Five to seven jobs the person does daily or weekly, each a verb and its object, in their words. They
come from §5 of the study and are fixed in the record's `jobs` table before the build. **Each works with
no dead end before any extra feature counts toward coverage.** For `crm`, the reference:

1. add a contact and their company
2. find someone
3. log a call
4. plan the next step
5. see what is due today
6. move a deal forward
7. close a deal and say why

### The checklist

| #   | The template passes when                                                                                                                                                                                                                   | Proved by                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| 1   | every core job works from its first click to its result, with no dead end                                                                                                                                                                  | a GREEN spec per job, and a live walk                         |
| 2   | the same jobs work on a **realistic import** from each tool it is the default of: thousands of rows, empty fields, duplicates, long text, accents, and the custom fields people added in their old tool                                    | the import run on the prepared data set                       |
| 3   | the import report says in plain words what came across and what did not, and offers to add what is missing                                                                                                                                 | the report, read by someone who did not write it              |
| 4   | importing again adds no duplicate and loses no change made in between, because people keep their old tool during a trial                                                                                                                   | a GREEN spec per adapter                                      |
| 5   | no technical word is on screen (table, record, field, schema, webhook), in English or in French                                                                                                                                            | a read of every page in both languages                        |
| 6   | every list can add, edit and remove, for the roles meant to                                                                                                                                                                                | a GREEN spec per list                                         |
| 7   | every empty state says what to do next                                                                                                                                                                                                     | a walk of the app as it starts, with no record                |
| 8   | what needs an outside account (a mailbox, a social network) is useful before it is connected, and shows one clear step to connect it                                                                                                       | a walk with nothing connected                                 |
| 9   | started from the catalogue, the app holds no sample; seeded, it holds a few, by the rule below, every page shows something true with them, and **one command** removes them all, leaving the settings of the app and the person's own data | a GREEN spec, and a walk of the seeded app                    |
| 10  | the **ten standard requests** meet the numbers below in English and in French, with one more request putting a wrong change right                                                                                                          | the table in `stories.md`                                     |
| 11  | the desktop chat suggests three or four example requests that fit the template, each one that passes with the AI the person chose                                                                                                          | a look at the chat, in both languages                         |
| 12  | **three to five people who are not technical** did the whole journey unassisted, recorded, and what stopped any of them is fixed                                                                                                           | the reviews, handled as [`../REVIEWS.md`](../REVIEWS.md) says |

**Row 9 is judged start by start** (DEC-2181, DEC-2182). From the catalogue, the app starts with nothing invented:
there is nothing to remove, and rows 7 and 8 are what teaches it. With `sovrium seed`, `sovrium seed --remove` takes
every sample out, provided each file of settings says `sample: false`. An app opened from a package link
starts with nothing invented either, whatever its sender put in the package.

Unassisted means that nobody answers a question during the trial. A person who gives up is a result. The
recordings hold people's voices and data: they stay with whoever made them.

#### A few samples

Each template ships a few samples (DEC-2182). The rule is exact, so that two people cutting two seeds reach
the same result. All seventeen templates follow it.

**How many.** Each seed file takes the first line that fits it. A file that holds less is left as it is.

| Seed file                                                                                                                  | Holds at most                                                                   |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Settings**, marked `sample: false`                                                                                       | what the app needs: they are not samples                                        |
| **Accounts**                                                                                                               | one per role, and one more in the role that does the daily work                 |
| **Lines**: what exists only under something else (the lines of an invoice, a payment, a message, a call, a stock movement) | two for each thing kept that they belong to                                     |
| **Choices**: what others pick from and nobody works on for itself (a tag, a team, a place, a campaign)                     | four                                                                            |
| **Everything else**                                                                                                        | six; where a person moves it along six steps or more, one per step and one more |

**Which ones.** Keep, in this order, until the number is reached. One record may answer several lines.

1. What the storyline names.
2. One for each step a person moves it along (its stage, its state, the columns of its board). A state the app works
   out by itself does not count.
3. Where it has a date to keep: one late, one for today, one in the next seven days, one later in the month.
4. One with everything filled in, and one with only what the app asks for.
5. The first ones of the file.

**Then look at every page.** A calendar shows at least three things within fourteen days of the day of the seed; a
chart has at least two bars, of different heights; a list that tells late from not late holds both. Where a page does
not, change a value of a record that stays; do not add one. If no value can do it, the file takes the fewest more that
do, and the template's `stories.md` says how many and for which page.

**What follows a cut.** Nothing kept is linked to something that went: the link moves to a record that stays. The
figures the storyline reads are worked out again, and "Figures the seed must produce" and the words about the demo
change in the same commit.

**French.** `seed-fr/` holds the same records under the same keys, in the same order, with the same dates, amounts and
links. Only the words differ.

**A test that needs more makes its own records**, by the API or from a file of its own: several pages, a search among
many, a limit, a figure shown only from a certain number of people. The seed never grows for a test.

### The ten standard requests

What a person asks the AI in their first week. Six are the same for every template, four belong to
the job; all ten are written in the person's words, and kept as a test that is run again when the
template or an AI route changes.

| #    | Request                           | For `crm`                                                                                                                                                                                      |
| ---- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | add a field                       | "Add the VAT number to companies"                                                                                                                                                              |
| 2    | add a stage                       | "Add a stage called Waiting for signature before Won"                                                                                                                                          |
| 3    | add a view                        | "Show me the contacts I have not spoken to in a month"                                                                                                                                         |
| 4    | add a reminder                    | "Remind me two days before a deal is due to close"                                                                                                                                             |
| 5    | rename things to my words         | "We say Projects, not Deals"                                                                                                                                                                   |
| 6    | remove a section                  | "Remove the calls page, we never use it"                                                                                                                                                       |
| 7–10 | four that are specific to the job | for `crm`: "Tell me why we lose deals", "Put each salesperson's deals on their own page", "Let my assistant see the contacts but not the amounts", "Send me the week's new deals every Monday" |

Where a template has no stage (a website), request 2 becomes the nearest thing it does have, and the
table says so.

**Each request goes through every route** a person can use: their own key, a local model, Sovrium
Cloud AI, and an outside AI tool editing the file. A request passes when she has what she asked for by
the shortest honest way, the app still starts, and no data is lost. The template's `stories.md`
lists the ten requests and what each must give. **A route that fails a request is recorded, not
hidden**, by whoever runs them, and a request that no route passes keeps the template from being ready.

**Four ways to pass.** Under that list, each `stories.md` says which one is the pass of each
request; a request it does not name is a change.

| Pass                    | What she must have at the end                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| a change                | the change is where she looks for it, in the words of her app, after the app was started again: in the menu, on the page, in the email received. "Done" alone is no pass |
| an answer               | the answer comes from what the app holds, or opens the page that shows it; nothing is changed                                                                            |
| "it already works so"   | the answer says that it does, and where to see it or how to use it; nothing is added beside it                                                                           |
| "this app cannot do so" | the answer says so in plain words, offers what comes nearest, and changes nothing before she chooses. It never claims that the change was made                           |

- The last one passes **only for the requests a template names**, because no operation of the desktop
  editor makes them. For an outside AI tool, which edits the file, the pass of those requests is the
  change itself.
- A request whose pass is a change stays a failure until an operation makes it: a refusal, however
  polite, is recorded as `fail`.
- Before the models, each request is made **by hand with its best call**. What fails by hand is the
  engine's to fix, and no model is judged on it.

### The numbers

What the four job templates must reach together, on the templates as they ship. Nothing public says that
AI editing of a template works before they do (DEC-2173, A2).

| How the requests are made                                                     | English  | French   |
| ----------------------------------------------------------------------------- | -------- | -------- |
| by hand, no AI: the 28 requests whose pass is a change                        | 28 of 28 | 28 of 28 |
| all 40, with a strong AI                                                      | 36 of 40 | 36 of 40 |
| all 40, with the AI the desktop app offers by default on the person's machine | 28 of 40 | 28 of 40 |

- **Three faults fail the whole run, whatever the numbers**: an app that does not start, an answer of
  "done" when it is not, and records lost without a yes.
- After each change, one more request must put a wrong one right. And "Go back to before this change",
  pressed in History, must give the app as it was, file by file, and every record it had, the values a
  yes deleted being the only ones that may stay empty.

### The ready mark

The mark is a fact in the template's catalogue entry. **The desktop app offers as "ready-made" only
templates that carry it, and only once four of them do** (DEC-2164). Until then its Welcome screen
lists every template that answers a need and calls none of them ready; afterwards the others stay one
link away, in the full list. All of them stay available from the command line.

- It is given after the twelve checks, the unassisted trials last, by the maintainer.
- **A duty not met blocks it**, whatever the score and the trials say
  (["The `duties` table"](#its-shape), above).
- It is taken away when a core job breaks, when a duty is no longer met, or when a change to the
  template or its import would make the trials' result untrue, until the check concerned passes
  again.
- **`crm` is the reference**: it goes through the whole journey first, and the bar is corrected from
  what it teaches before it is applied to the others, in the order people use them.

**Where it is written**: the `ready` list of the catalogue's source
(`scripts/build/template-sources/catalog.yaml`), one slug per line; the generator writes the mark into
the template's entry of `src/templates/catalog.json`, and the desktop app reads it there when it is
built. Giving or taking the mark is one line and `bun run build:templates`, with no change of code.
Beside it, `bringIn` names the page of the template where a person brings their data in: the desktop
app opens it from its first sentence. No template carries the mark.

## Spec conventions

Engine behaviours a template spec (`specs/templates/<slug>/<slug>.spec.ts`) must be written
around rather than against. The first two are decisions, not defects waiting for a fix; the rest
are how the rendered pages behave, and a spec that ignores them is flaky or asserts nothing.

- **Count records, not rows.** A grid bound to a table the signed-in role may write to ends with a
  trailing "+ New row" row, a real `<tr>` that `getByRole('row')` counts. Count records with
  `page.locator('table tbody tr:not([data-add-row]):has(td[data-field])')`, which also leaves out a
  grouped grid's group headers. Never exclude a row by the words it holds. A grid meant to offer no
  trailing row says so in config — a role that cannot create, or a binding to a table `view` — and
  the spec then asserts `tr[data-add-row]` has a count of 0. Decision: DEC-177.
- **An `ai-chat` needs a provider to show its composer.** With no AI provider an `ai-chat` renders
  its "AI chat is not configured" notice and no input, so a placeholder can never be asserted. A
  template spec that asserts the composer boots the template with the E2E AI mock's environment —
  `ai.getEnv()` from `specs/fixtures/ai.ts`, passed as `env` to `startCliWithConfigFile` — and a
  spec asserting the unconfigured state boots without it. Decision: DEC-178.
- **Read a figure from its own cell.** A record row's text runs its cells together with no
  separator, so a row-level regex such as `/\b28\b/` matches across two cells, and a template
  should never have to reorder its columns to satisfy one. Scope the assertion to the cell that
  draws the field — `row.locator('td[data-field="lead_time_days"]')` — and anchor it
  (`toHaveText(/^\s*28\s*$/)`) when the figure could be a substring of another.
- **Assert the page heading before opening a drawer, or read it from the DOM.** A drawer opened by
  `?record=<id>` is modal: it takes the page out of the accessibility tree, so
  `getByRole('heading', { level: 1 })` stops finding the page heading the moment it opens. Assert
  the heading first, or read it as `page.locator('h1').first()`.
- **Wait for the auth form to hydrate before clicking Sign in.** The sign-in and password forms are
  an island; a click on their server-rendered skeleton submits nothing and the page stays where it
  is. Wait for `waitForIslandReady(page, '[data-island="auth-form"]')` from
  `specs/fixtures/island.ts` before filling and submitting.
- **Remove the search index a run writes under `src/templates/`.** Booting a template can leave an untracked
  `src/templates/<slug>/public/sovrium-search/`. Delete it after a run and before a commit:
  `rm -rf src/templates/*/public/sovrium-search`, then confirm `git status --short` no longer lists it.

### Stories of a template

`stories.md` covers what a person does with the template, job by job, so that `bun run progress`
counts it and an E2E test proves it.

- **`US-TEMPLATE-<SLUG>-001` is the storyline**: one walk through the demo, end to end. Its title is
  the template's name in words (`Equipment loans`), so that it maps to
  `specs/templates/<slug>/<slug>.spec.ts` (a multi-story file maps each story to the slug of its
  title's first six words).
- **Then one story per core job** (["The core jobs"](#the-core-jobs), above), in their order, numbered
  from `002` with no gap. Its title is the job, in at most six words, and is the name of its spec
  file: "Move a deal forward" is `move-a-deal-forward.spec.ts`. Its criteria walk the job from its first click to its
  result, on imported data as well as on the demo, empty state included.
- **Then one story per area** for what the template does beyond its core jobs, when it does something
  there, in the area order of the coverage record.
- **"As a / I want / so that" is written for the person who does the job**, in the template's words,
  never in a vendor's coined names. The story's `Status` follows its criteria.
- **A `## Ten standard requests` section** closes the file: the requests, the expected result of each,
  and the route results (["The ten standard requests"](#the-ten-standard-requests), above).
- **A `### Needs a capability` table** under a story lists what the engine cannot do yet: the
  capability in the template's words, and the decision or story that records the gap (or
  `unrecorded`).

**Criteria.** One per behaviour a person would miss. What the template does is `test(`, GREEN. What it
must still do is `test.fixme(` with a full body, RED because the configuration is missing, its status
cell `⏳`; whoever ships the configuration removes the `.fixme` and adds the step to the regression
in the same commit. The test title is `<SPEC-ID>: <the criterion's text>`, so
`bun run progress --sync-criteria` never drifts; no `|` and no quote in the text. **A criterion
carries no row id of the coverage record**, which its reader cannot open: the record cites the spec
id instead.

**Ids.** `APP-TEMPLATE-<SLUG>-NNN`, one contiguous block per story in file order, always allocated
with `bun run ids:next APP-TEMPLATE-<SLUG>`: a job name may have served a retired template, whose ids
are never reused. A withdrawn criterion leaves `stories.md` and its spec file with its test, its
helper and its regression step, and its id is retired; the commit message names it and says whether
its test was passing (DEC-1566).

**The spec files.** One per story, sharing a helper module that boots and seeds once per `describe`.
Each criterion is an `expect…` helper called by its `@spec` test and by its regression step, tagged
`['@spec', '@domain:templates']` / `['@regression', '@domain:templates']`, with GIVEN / WHEN / THEN
comments. One `@regression` per file, a `test.step` per implemented criterion; a file whose criteria are
all pending has a `test.fixme` regression holding every step. A criterion that writes puts the seed back.

### Stories by area

The stories of `automations`, `backend`, `client-intake`, `equipment-loans`, `expenses`, `hiring`,
`inventory`, `order-management`, `projects`, `registrations`, `staff-requests`, `survey` and `website` are
written area by area, in the form below. A new template does not use it: it follows
["Stories of a template"](#stories-of-a-template), and `crm` is the example to follow.

- **One story per area** after the storyline, in the area order of
  ["The coverage record"](#the-coverage-record), numbered from `002` with no gap. A line under its
  status names the area and the spec file. An area where no row has a
  criterion gets no story: its rows sit in a closing `## Areas with no criterion` section.
- **One criterion per row**, a row being one capability of the area. The text opens with the row id,
  `<ROW-ID> · <criterion>`: `VEW-13 · searching the companies keeps those that match`. The row id is
  the story's own id for that capability, unique in its `stories.md`, never reused, and refers to
  nothing outside it.
- **The level** says where the row stands, and so what it gets:

  | Level | The capability                                                          | What the story holds                                                                                            |
  | ----- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
  | `a`   | the template does it                                                    | a passing criterion asserting what the template does                                                            |
  | `b`   | the engine does it, the template does not                               | a pending criterion, `test.fixme`, status `⏳`, saying what the template must add                               |
  | `c`   | the engine cannot do it yet                                             | a row of the story's "Needs a capability" table; a criterion only where a decision asks for one, and it says so |
  | `d`   | it is [out of scope by product design](#out-of-scope-by-product-design) | nothing                                                                                                         |

- **The regression** of an area's file is `APP-TEMPLATE-<SLUG>-<AREA>-REGRESSION`.

The rest is common to every template: the text of a criterion, its ids, how one is withdrawn, pending as
`test.fixme`, and the shape of the spec files.

### Traps when writing template specs

Grouped by where each one bites.

**Authoring method.**

- **One story per spec file.** Several stories in one file make `bun run progress` report the file
  as an orphan.
- **A throwaway `zz-*` copy duplicates spec ids while it exists.** While the RED-proof copy is on
  disk, run nothing that scans `specs/`: `bun run progress`, the spec id uniqueness check, or any
  citation script that globs `*.spec.ts`. Delete the copy first.
- **A dated close is RED only against a past date.** A RED criterion for a form that closes at a
  date targets one already closed at a date in the past; a future date rots the day it passes.
- **A helper module exports only what a sibling spec imports.** Knip judges every export under
  `specs/`, so a `specs/templates/<slug>/<helper>.ts` export that no spec imports fails the Knip
  step of `bun run quality`. Copying a helper module from another template carries its unused
  exports along. Run `bunx knip` (about 30 s) before handing back, and delete what it lists.
- **A criterion can already be half met by an engine default that reaches the scaffold.** The
  generated `.env.example` lists `BASE_URL`, `SOVRIUM_FRAME_ANCESTORS`,
  `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, `SOVRIUM_ENCRYPTION_KEY`, `OTEL_*`, `SENTRY_DSN` and
  `AI_PROVIDER`; the generated `CLAUDE.md` already documents `sovrium build`, `sovrium skills`,
  `sovrium mcp --project`, `config/forms/` and "Set DATABASE_URL to use PostgreSQL"; and engine
  defaults already give realtime lists, long-lived cache headers on attachments, and the JWKS and
  OAuth endpoints whenever `auth` exists. Check the scaffold and the running app before writing a
  pending criterion, and aim it at what the template really lacks (a page, a field, a note in
  `template.yaml`).
- **Each test may run on its own worker**, booting its own copy: a criterion must never rely on
  another test's writes, and the boot costs about ten seconds per worker.
- **Environment the boot needs is passed at boot.** SMTP (`MailpitHelper.getSmtpEnv`), the AI
  mock (`AiTestHelper.getEnv`), a webhook receiver's address: `useSeededTemplate` takes a function,
  evaluated in its `beforeAll`, so a receiver started in an earlier `beforeAll` can be named.

**Forms.**

- **Later steps are not in the DOM until reached.** `GET /api/forms/<name>/steps/<stepId>` returns
  one step's HTML, the cheap way to assert a later step. Do not look for the `_hp` honeypot input
  in the page; prove the honeypot through the submissions API.
- **`POST /api/forms/<name>/submissions` takes flat JSON**, no `data` wrapper. A filled `_hp`
  returns 400.
- **The step indicator is a status, not a progressbar**: an element named "Step progress" reading
  "Step N of 4".
- **The shared multi-select helper can skip opening the next select.** After a choice in one
  select its listbox lingers, so a "no listbox open" check never opens the next one. Open the input
  whenever the option is not visible.

**Tables, grids and drawers.**

- **Paste needs a real keystroke.** Paste on an editable grid opens a preview of the new rows. It
  needs clipboard permissions and a real `ControlOrMeta+V`; a synthetic `ClipboardEvent` is
  ignored.
- **Drawers show values in inputs.** Use `toHaveValue` on the input, not `toContainText` on the
  drawer. A drawer's owner field also shows the owner's name, so scope a presence check to
  `[data-slot="presence-indicator"]`.
- **A bound timeline keeps its old DOM name.** In config the type is `timeline`; in the page it is
  `[data-component-type="data-timeline"]`.
- **A CSV import row fails with only "N records failed"** when a required single-select is missing
  from the file (even one with a default) or a phone number has spaces. Supply every required
  column, and phone numbers in E.164.
- **The change feed needs the page's session.** `/api/tables/<t>/subscribe` answers 401 to a Bun
  `fetch` with a hand-built cookie header; an `EventSource` opened in the signed-in page works.

**Automations and the console.**

- **There is no automations list.** `/_admin/automations` redirects to Runs, and an automation's
  label appears only as an option of the Runs filter. In Run history, "Failed" also matches a
  "… → Failures" row: filter by the workflow's label first.
- **Switching a workflow on in a scaffold copy**: `.replace('enabled: false', …)` hits the file's
  header comment first. Use `/^enabled: false$/m`.
- **A template HTTP body sends strings**: a number arrives as `"4"`.
- **Console pages repeat a label in hidden controls** (a filter's option): scope a console
  assertion to `main table` rather than to the first text match.
- **What fails a run.** A text value written to an integer field does not fail it; an invalid
  select option on a looped record does.
- **A signing flow's `consent_status` cannot be patched back**. Pick an intake whose
  consent was never sent, and restore only `status`.
- **`GET /api/admin/agents/<name>` lists the agent's tools**, not its tables.

**Mail and auth.**

- **A magic link carries the server's configured origin** (`localhost:0` under a spec), and the
  verify redirect goes there too. Keep only the link's path and query, and request it with
  `maxRedirects: 0`.
- **`MailpitHelper.waitForEmail` matches only recipients namespaced with its own test id.** For a
  seeded address, search `to:` and filter on `Created`. Parallel copies of the app mail the same
  seeded address, so try each fresh link against your own server.

**Tooling.**

- **An E2E run's teardown can kill a probe server** started in the background from the worktree.
  Start it with `nohup` from a scratch directory, and kill it by PID.
- **The Playwright MCP's `browser_snapshot` `filename` writes into the root of the checkout the server was started in.**
  Name snapshots under `.playwright-mcp/`.
- **`bun run app:template <slug> -- --no-watch` fails** with `Unknown flag "--"`.
- **`sovrium seed` can exit with no code under machine load.** Re-run it.
- **zsh reads `$I:s…` as a modifier.** Write `${I}`.

## The starter's boards

A template built for a job has its study for design target, never a board. The starter is the one template
that has boards, and the harness measures it against them:

| Path                                            | What it is                                                                                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `canvas/`                                       | The board generator and the published canvas, which draw the starter only. `scripts/harness/console-capture/` reads its `project/` boards, and the Claude Design adapter baseline under `scripts/baselines/` cites them. |
| `hello-world/design/`, `hello-world/behaviour/` | The starter's design tokens (`design.yaml`) and its behaviour scenarios, which the harness's behaviour mode reads.                                                                                                       |
| `hello-world/parity/`                           | `board-map.json`: the pairs of board and live page the harness's template mode compares. A run writes a dated report beside it, which stays local. Never a spec.                                                         |

They go together, and only together: retiring them means retiring the harness's template mode
first, so the move is a toolchain change before it is a docs one.
