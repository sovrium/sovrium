# User Stories

> User stories organized by role, describing real needs and behaviors when building and managing applications with Sovrium.

## Scope

Every user story here describes the **Sovrium binary** — the configuration-driven platform itself:

| Category           | What it covers                                                                | Folders                                                                     | Feature contract             |
| ------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------- |
| **Sovrium binary** | The configuration-driven platform itself — what ships in the `sovrium` binary | `as-business-owner/`, `as-developer/`, `as-end-user/`, `as-business-admin/` | [FEATURES.md](./FEATURES.md) |

> **Apps built with Sovrium live elsewhere.** Sovrium's own website (sovrium.com, which also serves the
> documentation) is built _with_ Sovrium, in its own repository, on a released binary like any other
> app. The operator console is engine source (`src/admin/`), so its stories stay here under
> `as-business-admin/admin/console/`.

## Roles (Sovrium binary)

| Role                                       | Description                                                                                                                      | Folders                                                                                                                                                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [**Developer**](./as-developer/)           | Technical builders creating apps with Sovrium                                                                                    | 25: Accessibility, Account, AI, Analytics, API, App Schema, Assets, Authentication, Automations, Buckets, CLI, Design, Design System, Forms, Infrastructure, i18n, Links, Migrations, Pages, Records API, Security, Signatures, Tables, Templates, Theming |
| [**End User**](./as-end-user/)             | People using apps built with Sovrium (runtime behaviors)                                                                         | 2: Pages (runtime views, CSV import/export, clipboard, analytics opt-out), Signatures (the signing surface)                                                                                                                                                |
| [**Business Admin**](./as-business-admin/) | Administrators managing users, activity, and operations                                                                          | 5: Activity Monitoring, Admin (the read API and the operator console), Analytics, Ecoconception, User Management; plus `bootstrap-no-config.md` at the role root                                                                                           |
| [**Business Owner**](./as-business-owner/) | **The primary user**: a non-technical owner or team lead who builds and uses an app by describing it to an AI in the desktop app | 3: AI (changing an app by describing the change), Computer (the app acting on the computer it runs on), Desktop (the AI chat editor)                                                                                                                       |

A folder is not a feature domain. [FEATURES.md](./FEATURES.md) groups the stories into numbered
domains, and one domain can read several folders (and the reverse). Count the folders with
`ls -d docs/user-stories/as-*/*/`, never from this table.

## Structure

```
docs/user-stories/
├── README.md               # This file
├── FEATURES.md             # Product contract for the Sovrium binary, by feature domain
├── decisions.md            # Product decision log (DEC-NNN), newest first
├── REVIEWS.md              # How a recorded review becomes stories, specs and issues
│
├── as-developer/           # 25 folders, one per area a developer configures
│   ├── accessibility/      # RGAA criteria and the automated sweep
│   ├── account/            # Account lifecycle, GDPR export and erasure
│   ├── ai/                 # AI config, speech-to-text, chat, agents, RAG, memory, MCP
│   ├── analytics/          # The unified event model and its reader
│   ├── api/                # Health, OpenAPI, error contract
│   ├── app-schema/         # App metadata, JSON Schema, unknown-property refusal
│   ├── assets/             # Private template, font and image files beside the config
│   ├── authentication/     # Sign-up, sign-in, 2FA, SSO, passkeys, sessions
│   ├── automations/        # Triggers, actions, connections, pause, safety
│   ├── buckets/            # File storage: S3, local, bytea fallback, transforms
│   ├── cli/                # Every `sovrium` command, init and the templates it scaffolds, import
│   ├── design/             # The `design` key: component classes, parts, ramps, density
│   ├── design-system/      # Component types and field types on shadcn's anatomy, baselines
│   ├── forms/              # Top-level forms, the submission ledger
│   ├── infrastructure/     # Database, email, cache, observability, packaging
│   ├── internationalization/ # Languages and translations
│   ├── links/              # Short links, click analytics, QR codes
│   ├── migrations/         # Schema evolution, versioning, boot-time repair
│   ├── pages/              # Routes, components, data views, SEO, search
│   ├── records-api/        # CRUD, batch, filtering, soft delete
│   ├── security/           # Pre-launch security baseline (SSRF, CSRF, XSS, headers…)
│   ├── signatures/         # Signing flows, evidence chain, sealing
│   ├── tables/             # Table definitions, field types, permissions
│   ├── templates/          # The templates' public-page baselines
│   └── theming/            # Tokens, dark mode, responsive, animations
├── as-end-user/            # 2 folders: runtime behaviour of people using a built app
│   ├── pages/              # Runtime views, CSV, clipboard, analytics opt-out
│   └── signatures/         # The signer's surface
├── as-business-owner/      # 3 folders: the primary user, who describes the business to an AI
│   ├── ai/                 # Changing an app by describing the change: the typed edit operations
│   ├── computer/           # The app acting on the computer it runs on: files, printing, messages
│   └── desktop/            # The desktop AI chat editor: start, edit live, go back, put online
├── as-business-admin/      # 5 folders
│   ├── activity-monitoring/ # Activity logs, audit trail
│   ├── admin/              # Admin read API by resource, and console/ (the operator console and its VISION.md)
│   ├── analytics/          # Privacy-first page analytics
│   ├── ecoconception/      # Footprint telemetry
│   ├── user-management/    # Admin bootstrap, user CRUD, roles, sessions, impersonation
│   └── bootstrap-no-config.md # First admin with no config (see "Placement notes" below)
│
└── template-apps/          # The demo templates' stories, method and design targets (their source is src/templates/)
```

### Index files are optional

A domain folder may open with a `README.md` or an `index.md` (`account/`, `forms/`, `links/`,
`security/`, `ai/index.md`, `design-system/index.md`, `automations/actions/index.md`…), and most do
not. Nothing requires one: `bun run progress` reads the story files themselves, and the per-role
`README.md` files are the indices a reader starts from. Write one when a folder holds enough
stories that their order needs explaining; keep it short, because an index restating its folder's
files goes stale with every story added.

### Working material is not kept here

This tree holds what describes the product as it is: stories, the feature contract and
decisions. Competitive analyses, tool and category studies, dated audits and recorded reviews are
read while a feature is designed, and what they settle is written into the stories, the decisions and
the specs. The material itself is not committed.

A template is the one case where the material exists and is kept apart: it is built from a **category
study** and measured in a **coverage record**, both working notes. What is committed and what is not is
in [`template-apps/README.md`](./template-apps/README.md#what-is-committed-and-what-stays-in-your-notes).

`parity/` holds one committed file, `board-map.json`: the pairs of canvas board and live page that the
`scripts/harness/console-capture/` harness compares, for the starter and for the console. A run writes
a dated folder beside it, which stays local.

### Placement notes

- `as-business-admin/bootstrap-no-config.md` sits at the role root and its spec at
  `specs/bootstrap-no-config.spec.ts`. By subject it belongs in `user-management/`, but the story
  id is derived from the path, so a move renames `US-BOOTSTRAP-NO-CONFIG` everywhere it is cited
  and needs a spec-path remap. It stays until that rename is worth doing on its own.
- `decisions.md` stays one file. `bun run ids:next` and the `Decision Id Drift` check read it
  whole, so splitting it is a tooling change, and its newest-first order already puts the live
  decisions at the top.

## User Story Format

Each user story follows this format. US IDs are derived from the file path (uppercased segments after the role directory). Single-story files omit the number suffix. Multi-story files use `-NNN`. Top-level abbreviations: `authentication`→`AUTH`, `internationalization`→`I18N`, `user-management`→`USER-MGMT`, `activity-monitoring`→`ACTIVITY`.

````markdown
## US-{PATH-SEGMENTS}[-NNN]: {Title}

**As a** {role},
**I want to** {goal/desire},
**so that** {benefit/value}.

### Configuration

```yaml
# Example YAML configuration
```

### Acceptance Criteria

| Spec ID       | Criterion               | Status |
| ------------- | ----------------------- | ------ |
| {SPEC-ID-001} | {Criterion description} | [ ]    |
````

### Spec ID Prefixes

Spec IDs in acceptance criteria tables use a prefix indicating their execution context:

| Prefix       | Context                | Example                  |
| ------------ | ---------------------- | ------------------------ |
| `APP-`       | Application runtime    | `APP-AUTH-SIGN-UP-001`   |
| `API-`       | API endpoint tests     | `API-RECORDS-CRUD-001`   |
| `CLI-`       | CLI command tests      | `CLI-FLAGS-001`          |
| `MIGRATION-` | Migration system tests | `MIGRATION-CHECKSUM-001` |
| `ADMIN-`     | Admin panel tests      | `ADMIN-USER-MGMT-001`    |
| `STATIC-`    | Static build tests     | `STATIC-BUILD-001`       |

### Cross-Cutting Stories

Two valid patterns for cross-cutting concerns:

1. **Dedicated file** with `-CROSS-` in the US ID (e.g., `US-AI-RAG-CROSS-001` in a cross-cutting file)
2. **Index umbrella** with regular numbering (e.g., `US-AUTOMATIONS-ACTIONS-001` in `actions/index.md`)

### Citing Copy

**The prose cites the key, not the string.** When a story refers to a piece of shipped copy, name
its address and let the reader resolve it:

| Write this                                                                           | Not this                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| the hero headline (`$t:home.hero.title`)                                             | the hero headline "Own the system that quietly runs your company." |
| the crm template's contacts heading (`src/templates/crm/config/pages/contacts.yaml`) | the contacts page heading, transcribed in full                     |

A key stays correct forever because it makes no verbatim claim. This is not a better way to detect
drift — it is a way not to create it.

> The right-hand column quotes the **stale** wording on purpose (`company`, replaced by
> `organization` in 2026-08). It is a dated example, so it stays correct without maintenance — which
> is the rule demonstrating itself.

**Where the copy is not keyed, cite the config path** — row 2 above. An app that routes its copy
through `$t:` has a key for every string; one that carries literal strings inline does not, and
there the stable address is the file. The rule is **cite the address, not the payload**; `$t:` is
simply the address when one exists.

**When the exact words are the point, quote them _and_ anchor the key.** A criterion about tone or
phrasing sometimes needs the words on the page. Quoting is fine — quoting without the address is
not, because it leaves the next reader nothing to check the quotation against.

**A design config may cite the string, and nothing defends it.** A `design.voice.prefer[]` entry
quotes copy verbatim on purpose: an agent drafting new copy needs the exemplar, and a key would teach
it nothing.

> **This convention is editorial. Nothing enforces it.** No check reads user stories for stale
> quotations, and none reads `voice.prefer[]`. The guarantee here is authorial
> discipline, not tooling.

**Exception — dated records are never converted.** A decision entry, a Stage-N record, or an ADR that
quotes a headline is recording a historical fact, not making a live claim. The old wording is the
point, and rewriting it falsifies the record. This is also why a repo-wide grep was rejected as the
enforcement mechanism: nothing mechanical separates a live claim from a dated one.

**Why this rule exists.** One word changed in a headline strands every story that quoted it, and no
check reports it: prose that no assertion depends on is prose that nothing defends.

## Performance criteria

A criterion about speed or load states **what the reader gets and what it costs, in counts**. The
rules it serves are `.claude/rules/data-loading.md` §9 and `.claude/rules/server-capacity.md`;
the decision is ADR-073. Use these words, and only these:

| Say                                                                                                                                 | Means                                                                                                                                            | Never                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| "shows **the first rows** and **the true total**" ("50 of 1,240")                                                                   | the window the server sends, and the total the database counted                                                                                  | "shows up to N rows", a cap                                |
| "**counted by the database** over every record the reader may read"                                                                 | a count, total, group, badge or "+N more" is asserted against a fresh database query in the spec, never against what the page loaded             | "the badge shows the number of cards"                      |
| "**0 requests after load**"                                                                                                         | nothing reaches the server between the page's load and the reader's next action                                                                  | "no extra fetch", "fast"                                   |
| "**1 request, at most 4 statements**"                                                                                               | one answer for one interaction, and the statements the database ran for it (`X-Sovrium-Db-Queries`), counted warm against warm                   | a wall-clock bound in a functional spec                    |
| "**does not grow per row**"                                                                                                         | the statement count of a 100-row batch equals that of a 2-row batch                                                                              | "is efficient", "is batched"                               |
| "**within 300 ms**"                                                                                                                 | a timed target, measured by `bun run perf:check --timed`, written in the criterion and never asserted                                            | `expect(ms).toBeLessThan(300)`                             |
| "**focus stays on** the control", "**announces** 'Updated'", "**the cursor stays on** row, column", "**the scroll position holds**" | after a server redraw: focus, a polite announcement, the cell and the scroll are where the reader left them, asserted with roles and `aria-live` | "the page is refreshed"                                    |
| "**answers busy** with `Retry-After`"                                                                                               | past the instance's capacity: `503` with `Retry-After` before the queue, a "busy" page that tries again, a browser that never asks sooner        | "returns an error", "slows down"                           |
| "**the server stops** the read"                                                                                                     | a read whose reader left is cancelled; a write already started always completes                                                                  | "the request is aborted" (that is the browser's half only) |
| "**when opened**"                                                                                                                   | a closed tab, dialog, sheet or collapsible is read and drawn when the reader opens it                                                            | "loaded lazily", "deferred" (engine words)                 |
| "**at least once**, **with its event key**, **in no set order**"                                                                    | automation delivery and ordering                                                                                                                 | "exactly once", "after the previous automation"            |
| "**the engine picks** how many"                                                                                                     | a number the author does not configure                                                                                                           | any proposed key                                           |
| "**on both engines**"                                                                                                               | the same answer, and the same counts, on SQLite and on PostgreSQL                                                                                | a PostgreSQL-only criterion without its reason             |

Four habits go with the words:

- **Counts, never clocks.** A spec asserts statements, requests, rows, document loads and `503`s.
  A duration belongs to `perf:check --timed` and to the promise, never to a functional spec.
- **A parity criterion is a specification.** When the engine changes how it reads (a join in place
  of a view, a window before the computed columns), the story says the answers stay exactly what
  they were, on both engines, under field and row permissions; the spec compares values, never SQL.
- **Say what an engine cannot do yet.** SQLite cannot stop a statement that is already running
  until ADR-074 lands: a criterion promises only what each engine does, and names the engine.
- **Every story that draws rows** states the window, the true total, how the reader reaches the
  rest, and what a static build shows.

## Product Decisions

Product feature decisions are logged in [decisions.md](./decisions.md) using an ADR-style format.
Each entry captures context, decision, rationale, alternatives considered, and impacted user stories.

## Traceability

- Each acceptance criterion links to an E2E spec ID
- E2E specs are located in `specs/` directory
- Schema definitions are in `src/domain/models/app/`
- Product decisions are logged in `decisions.md`
- Spec coverage is counted by `bun run progress`, which writes `SPEC-PROGRESS.md` at the repository root; read the number there
