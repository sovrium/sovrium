# parity — the capture host the console boards draw

A Sovrium app whose operator console (`/_admin`) shows, page by page, the
names, rows, counts, statuses and dates the console design boards draw: the
joinery workshop **Atelier Nord** (`displayName`; the `name` is
`atelier-nord`), its quotes, clients, projects, site visits, suppliers and
stock, eight automations, two forms, two agents, four connections, six
decisions and a team of fourteen.

**It never ships.** It is not a template, `sovrium init` cannot scaffold it, and nothing
in the binary reads it. It lives
beside the capture harness, like [`kitchen-sink`](../kitchen-sink/README.md),
and is booted from a temporary copy.

Every person, company, institution and address is invented.

Everything comes from config and seed. Where a board draws something no
config or seed can produce, the host does not fake it: the gap is listed under
[Boards the host cannot reproduce](#boards-the-host-cannot-reproduce-and-why).

## Layout

| Path                                         | What it holds                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------------------------- |
| [`app.yaml`](./app.yaml)                     | Identity (`displayName`, version 3.0.0, description) and a `$ref` to each part below    |
| [`config/`](./config/auth.yaml)              | Auth, design, languages, env, buckets, connections, links, decisions, the assets list   |
| `config/tables/`                             | The six tables                                                                          |
| `config/automations/`                        | The eight automations                                                                   |
| `config/forms/`, `config/agents/`            | The quote request and contact forms; the two agents                                     |
| `config/components/`, `config/pages/`        | Nine reusable components; four app pages (`/`, `/realisations`, `/pipeline`, `/visits`) |
| [`seed/`](./seed/users.yaml)                 | 13 accounts, an invitation, 1 248 rows, `seed/assets/`, R2's CSV in `seed/imports/`     |
| [`templates/`](./templates/quote.html)       | Six document and email templates, five with sample data                                 |
| [`public/logo.svg`](./public/logo.svg)       | The mark `design.logo` points at                                                        |
| [`behaviour-env.json`](./behaviour-env.json) | What the host needs to boot, and what it must never inherit                             |
| [`scenarios.json`](./scenarios.json)         | The setup that lights the runtime state, and one shot per board group                   |

## Dates: the boards' "now" is 2026-10-15

The boards are drawn on Thursday 15 October 2026 ("Today 06:00", "Yesterday",
quote DV-2026-0142 sent Oct 14). Every seeded date is written relative to the
seed day (`{{today-1d}}`), so relative texts match under any clock, and the
absolute ones (Oct 14, Nov 13, the October calendar) match only when the run's
clock is the boards':

```bash
--clock 2026-10-15T10:00:00Z
```

Under the harness's usual `--clock 2026-09-24T10:00:00Z` every date shifts
three weeks earlier.

## Which part reproduces which board

| Boards                                       | Reproduced by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sidebar on every board, 10                   | `displayName: Atelier Nord`, `version: 3.0.0`, `design.logo` → `public/logo.svg`; each table's `labelPlural` (Clients, Projects, Quotes, Site visits, Suppliers, Stock)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Records 02, 02b, 02c, 12, 14, R1, R2, S3, S6 | `config/tables/quotes.yaml` (the columns, five statuses, views All quotes / Open / This month) + `seed/quotes.yaml`: 142 quotes, the nineteen drawn rows DV-2026-0124…0142 verbatim (client, project, amount, status, sent, valid until, owner, files)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Records 03                                   | `config/tables/clients.yaml` (type select, quote count through the reverse link, notes, photos) + `seed/clients.yaml`: 312 clients, the ten drawn ones verbatim with their quote counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Records 04, 04b                              | DV-2026-0142's documents and note; `auth.scopeTables: [quotes]` and the two grants in `seed/users.yaml` (Hugo Renard, Lucas Roux), which the Access tab lists; two site visits linked to it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Records R3                                   | `config/tables/suppliers.yaml` (the six fields); the `empty` dataset draws the empty table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Runs 05, 05b, 05c, 05d, M3                   | `config/automations/`: the eight names, triggers and declared steps; `weekly-pipeline-digest` is `enabled: false`; the setup first updates "Chêne 27 mm" twenty times, so `stock-low-alert` runs twenty times ("2 of 2", the board's oldest row) and the history holds more than one page of 25, then pauses it, and fails `invoice-to-pennylane` ("Delivered" is its trigger condition, not a step) three times so it pauses itself (`SOVRIUM_AUTOMATION_AUTOPAUSE=3`)                                                                                                                                                                                                                                                                                                                                                                                |
| Submissions 06, 06b                          | `config/forms/quote-request.yaml` (path `/devis`, field groups Contact / Project); the setup posts the eleven requests the inbox draws, pausing 61 s before the eleventh because a form takes ten answers a minute from one submitter, and one contact message; `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` (`behaviour-env.json`) lets the console reveal their answers, which a capture-only host may and a shipped app need not                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Files 07, 07d                                | `config/buckets.yaml` (`quote-documents`: PDF and images up to 20 MB; `site-photos`) and the built-in System bucket; the drawn file names are seeded as quote and client attachments                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Conversations 07b, M5                        | `config/agents/`: Quote assistant and Workshop helper, `record.read` / `record.list`; the eight drawn threads, asked through `POST /api/ai/chat` oldest first, each by its drawn person (`signIn` steps): Camille's "Pourquoi le devis 0128…" (6 messages) and Inès's "Visites prévues semaine 43" (4) in `establish-parity-state`; Hugo's "Rédiger un devis pour la Brasserie de la Licorne" (14) in `member-pipeline`; Léa's "Clients sans devis depuis 6 mois" (10), Camille's "Prix moyen d’un escalier…" (8), Basile's "Stock de chêne 27 mm" (4), Léa's "Relance des devis envoyés en septembre" (12) and Camille's "Which quotes expire this week?" (6) in `console-conversations`, whose two first turns the mock answers with a `record.list` then a `record.read` call (`aiMock` steps). The pair opens the newest thread, as the board does |
| Users 08, M4, U1, U2                         | `seed/users.yaml`: the fourteen people (thirteen seeded, Paul Vasseur created by the setup), lucas.petit invited by Camille; `auth.groups` declares the five teams                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Organisation O1–O4                           | Permissions chosen so the console derives exactly three findings: the public quote request, clients read by everyone (the `/realisations` list), and Hugo Renard bridging two teams                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Links 08b, 08d                               | `config/links.yaml` (`avis`, `catalogue` → `public/catalogue-2026.pdf`, source Config); the setup creates `salon-habitat` (campaign salon-2026, Sep 10 → Nov 30, tags, notes), `instagram`, `flyer-octobre` and `noel` (scheduled), and clicks them 156 / 48 / 61 / 23 times                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Analytics 08c, 08e                           | `analytics.excludedPaths`; the setup records page views of `/`, `/realisations`, `/devis`, `/realisations/cuisines` and `/contact` through `POST /api/analytics/collect`, with the board's referrers and campaigns, under the pinned clock                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Templates T1                                 | `config/assets.yaml` + `templates/`: six templates, five with sample data (the quote renders DV-2026-0142's four lines and 12 480,00 €, styled by its own `<style>` as the board draws it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Connections C1                               | `config/connections.yaml`: `pennylane` expired (one user), `google-calendar` expiring soon, `brevo` API key active, `qonto` with no token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Developers D1–D4                             | The tables, which an AI client reaches with its user's role; `auth.apiKeys`; `config/env.yaml` with `PENNYLANE_WEBHOOK_SECRET` required and unset                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Decisions D7, D8                             | `config/decisions.yaml`: ADR-003 to ADR-008, one superseded, one proposed, ADR-007 with its context, decision and consequences                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Design 09, DS1, DS1-dark, DS2–DS5            | `config/design.yaml`: `primary` #7c4a1e, `primary-foreground`, `accent` #f5efe6 with no dark values (so the dark board's fallbacks are measurable), the logo, `design.voice`, two zones; nine components (Page sections 2, Cards 3, Forms 2, Navigation 2), stat-card used on 2 pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Overview Main, 11, 13, S4, FR1               | All of the above, after the setup; S4 signs in as Sarah Lemaire (`admin-viewer`, shown as Viewer); FR1 switches the account to French                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Overview S5                                  | The `seeded` dataset without the setup: no failed run, no new submission (see the last gap below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Sign-in L1, L4                               | The app identity on the sign-in card; `minPasswordLength: 12`; lucas.petit's seeded invitation (the seed prints its link once)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| My profile P1, My data P2, P2b               | Camille Martin's account; P2 is `/_admin/gdpr`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| App A1 `/pipeline`, A2 `/visits`             | Both laid out as drawn: the app header, a title line, and the board's columns. `config/pages/pipeline.yaml`: a toolbar and a facets column, both on `quotes`; Pipeline value, Signed rate (a ratio) and Expiring in 7 days, the weekly chart and the grid subscribing; Sent + Signed sum to € 184 300 over 85 quotes. `config/pages/visits.yaml`: the calendar beside a column holding the weekly chart and the status counts, on `visits`, the crew filter opening on Équipe A (the bar's `conditions`); Équipe A's eighteen October visits, which By status counts (9 planned, 7 done, 2 cancelled). The quote-summary card both boards leave out is on `/` and `/realisations`, the two pages DS4 counts                                                                                                                                            |

## Boot it

Always from a copy: a booted app writes beside its config.

```bash
cp -R scripts/harness/console-capture/behaviour/parity "$TMP/parity"
SOVRIUM_SEED_PASSWORD=<pw> SOVRIUM_DATA_DIR="$TMP/parity/.sovrium" \
  bun run src/cli/index.ts seed "$TMP/parity/app.yaml" --today 2026-10-15
PORT=<free port> RATE_LIMIT_WINDOW_SECONDS=1 SOVRIUM_DEV_CLOCK=2026-10-15T10:00:00Z \
  SOVRIUM_AUTOMATION_AUTOPAUSE=3 STORAGE_MAX_TOTAL_SIZE=52428800 ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true \
  SOVRIUM_SEED_PASSWORD=<pw> AUTH_SECRET=<random> SOVRIUM_DATA_DIR="$TMP/parity/.sovrium" \
  bun run src/cli/index.ts start "$TMP/parity/app.yaml"
```

Sign in at `/_admin/login` as `camille@atelier-nord.example` with the seed password,
replay the `setup` of `establish-parity-state` in `scenarios.json` as Camille,
then that of `member-pipeline` as Hugo Renard and that of `console-conversations`
as Camille, then set the teams and the ban listed in the first gap below.

The conversation turns need an AI provider: under `parity:console` and the
behaviour corpus, pass `--ai mock`. Without one each turn answers 502 and
`parity:console` stops at the setup.

Never set `PENNYLANE_WEBHOOK_SECRET` (the required-and-unset cell goes dark),
`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` or `SOVRIUM_ALLOW_INSECURE`.

## Boards the host cannot reproduce (and why)

Each line is a board correction or an engine row for the review lanes.

**Needs the harness**

- **Teams and the ban.** Membership is runtime state and a ban takes a user
  id; a scenario `request` cannot name a user by email. The intended state:
  bureau = Camille Martin, Léa Bernard, Julie Fontaine; atelier = Hugo Renard,
  Nicolas Petit, Emma Girard; equipe-a = Hugo Renard, Basile Leroy, Inès
  Moreau, Manon Faure; equipe-b = Karim Haddad, Antoine Dubois, Paul Vasseur;
  comptabilite = Sarah Lemaire, Lucas Roux; Manon Faure banned
  (`PUT /api/admin/users/:id/groups`, `POST /api/auth/admin/ban-user`). Without
  Hugo in two teams the third finding does not appear.
- **Comments, and the record drawer by URL.** Quotes is a scope table, so its
  ids are generated on every seed run; neither a comment `request` nor
  `?record=<id>` can address DV-2026-0142 from a fixed file.
- **Password recovery (L2, L3).** `/_admin/forgot-password` and
  `/_admin/reset-password` answer 404 until `SMTP_HOST` is set.
- **The assistant (Main, 13, FR1, S1).** Needs an AI provider (`--ai mock`).

**The engine records it, not the config**

- **Analytics volumes.** Clicks and page views are stamped at
  `SOVRIUM_DEV_CLOCK`, so the setup's thirty views land inside the boards'
  periods; but the board's volumes (1 284 visitors, 4 311 views) and its
  device split are measured, never declared: every setup view comes from one
  visitor on one browser. The Footprint tiles are measured too.
- **Run history (05, 05b, M3).** No config produces a past run, and a cron
  automation cannot be started on demand, so the second page is made of
  `stock-low-alert` runs, stamped at the capture's real time like every run
  (`run-automation.ts` admits a run at `new Date()`, never at `SOVRIUM_DEV_CLOCK`):
  `quote-follow-up`'s failed run
  #4312 (401 from Pennylane, 3 of 5 steps), the successful cron runs, "701
  runs · Page 1 of 29", the retried invoice run and the waiting
  `quote-approval` run are not reproduced. The three runs the setup fails read
  "connection pennylane: user has no stored token".
- **Submission dates, counts and photos (06, 06b).** A submission is stamped
  when it arrives, so every row reads the capture's time; the host posts the
  eleven drawn requests, not 86 + 41, and without photos (a JSON request
  carries no file).
- **Conversations (07b, M5).** No seed writes a conversation, so the setup asks
  the agent, and what it cannot set is the engine's: each thread is stamped at
  the capture's real time, not `SOVRIUM_DEV_CLOCK` (the list reads "in 2 days"
  under the pinned browser clock, where the board draws Today 09:20, Oct 9…),
  because `ai-memory-repository-live.ts` stamps conversations and messages
  with the database default and `Date.now()`; a turn is two messages, so the
  drawn 5 and 7 cannot be reached; and "214" is a count of real use. The mock
  does answer the open thread's two turns with `record.list` and `record.read`
  calls, and the engine runs them, but no collapsed tool-call row is drawn:
  the turn's executed calls are not kept on `ai_messages.tool_calls` (only an
  `ask_user` question is), which is all the console's thread reads.
- **Changelog (D5, D6).** One boot is one row; 18 starts, versions 2.7.2 to
  3.0.0 and the 3.0.0 config diff need a boot history.
- **API keys (D3).** Keys are created per account at runtime.
- **File sizes and counts (07, 08e).** The seeded files are small stand-in
  PDFs and AVIF photos (`.jpg` and `.heic` on the boards); 312 files, 1.4 GB
  and the byte figures are measured.

**The boards disagree with the engine**

- Step names must match `^[a-zA-Z][a-zA-Z0-9_]*$` (`findDueQuotes`), and the
  console reads a step by its `label`. The boards draw kebab-case ids
  (`find-due-quotes`, 05b and O4); the host declares readable labels instead
  (Find due quotes, Push to Pennylane), as an operator reads a step — a board
  correction, not a host gap.
- A quote number like DV-2026-0142 is a text field: `autonumber` allocates
  integers (R1 draws "Quote autonumber").
- The console grid opens on its own "All Quotes" view in id order: a table's
  `isDefault` view and its `sorts` and `fields` do not choose the first page
  (02 draws DV-2026-0142 first and ten columns; the grid also shows Notes and
  Site visits, and Clients shows the relationship and its count as two
  "Quotes" columns).
- The sidebar lists tables without counts ("Clients 312").
- Roles and groups read as identifiers (`member`, `equipe-a`; the boards draw
  Member, Équipe A), and the Overview counts every declared role ("Roles 8"),
  not "Accounts · 14 · 3 roles".
- A grant needs a role `auth.roles` declares, so the Access tab reads
  `quote-collaborators` and `accounting-read` as roles.
- "Connections to reconnect" counts a never-connected OAuth connection: it
  reads 2 (pennylane · qonto) where the boards draw "1 token expired ·
  pennylane". The host cannot show an expired token at all: the engine seeds
  none, and only the E2E harness writes token rows (for specs).
- The bridge finding is "one person standing in two teams that each have
  other members"; O1's "the only member of Atelier, the only team that writes
  Stock" is not a rule the engine has.
- `PENNYLANE_WEBHOOK_SECRET` reads "Unused": no config key references a
  connection's webhook secret. D4's engine variables (`DATABASE_URL`,
  `STORAGE_PROVIDER`, `AI_PROVIDER`, `SMTP_URL`, `ECO_IMAGE_QUALITY`) are not
  app-declared variables.
- `system` is reserved for the built-in bucket; the host declares two of its
  own.
- A1's facets are the engine's own publishing controls, so they read
  differently from the board: Status is a vertical multiple toggle group with
  no per-status counts, Amount a one-thumb ceiling (a range has no two-thumb
  slider), the period trigger prints ISO dates, and "Only quotes I own" has no
  equivalent (a condition cannot name the signed-in user). "Send a reminder to
  4 clients" acts on a grid selection the page cannot preselect, so it is not
  staged.
- R2's headers are fixture data, not a design decision: the board draws a
  French export (Numéro, Client, Montant HT, Statut, Date envoi, Commercial,
  Remarques, Code interne), and `seed/imports/devis-2025.csv` carries those
  headers verbatim, `;`-separated, with the board's first row (DV-2025-0418)
  and values (Signé / Envoyé). It is read by the pair's `upload` step, never by
  `sovrium seed` (which reads only the folder's top-level YAML and JSON). So
  the headers can map, the quotes fields Quote, Amount, Status, Sent, Owner,
  Files and Notes carry `$t:field.quotes.<name>` labels: English as before, and
  in French Numéro, Montant HT, Statut, Date envoi, Commercial, Fichiers and
  Remarques. The importer matches a header to a field's label in any declared
  language, so every drawn column maps as the board draws it (re-checked
  2026-10-18). The bucket `quote-documents` has no label: the bucket schema
  declares none.
- R2's value step lists Signé and Envoyé under "Values of Status with no
  matching option" already set to Signed and Sent, as the board draws them:
  the five quote statuses carry `$t:option.quotes.status.<value>` labels
  (English as the values; in French Brouillon, Envoyé, Signé, Refusé, Expiré),
  and the importer matches a file value to an option's label in any declared
  language, case and accents aside (re-checked 2026-10-18 with the pair's two
  `select` steps removed). The two steps stay in the map; they now re-select
  the option the dialog pre-selects.
- A2's calendar publishes no visible range on its channel, so a chart cannot
  follow the month it shows: By status bounds October with its own `filter`
  (`$today-14d` to `$today+17d`), as the weekly chart bounds its five weeks.
  The crew is the bar's, so removing the chip widens both charts and the
  calendar together.
- The profile's password rule reads "At least 8 characters" whatever
  `minPasswordLength` says.
- Short links resolve at `/l/<slug>`, not `/go/<slug>`.
- The record drawer shows no Comments tab, even with a comment on the record.

**The boards disagree with each other**

- Quotes: 02 and 04 draw DV-2026-0141 Signed, 02b Sent; 02b's "54 open
  quotes" against A1's 18 draft + 24 sent. The host follows A1.
- Clients: 03's groups (124 + 151 + 124) add up to 399, not 312; the host
  seeds 124 / 151 / 37. 03 is "Name A–Z" yet lists Lefèvre before Garnier.
- Suppliers: every sidebar draws 41, R3 draws the table empty. The host seeds
  41; the `empty` dataset draws R3.
- Site visits: 04 links "Oct 21 · métré" and "Oct 28 · pose" to DV-2026-0142,
  A2 draws "Lefèvre — métré cuisine" on Oct 1 and "Lefèvre — pose cuisine" on
  Oct 21. The host follows A2. A2 draws Équipe A's eighteen; the host's
  nineteenth October visit, on Oct 14, is Équipe B's and the crew chip hides it.
- Users: 08 puts Hugo in Atelier only; O1 says Atelier has one person. O1
  counts two Viewers; Sarah Lemaire is the console's read-only tier
  (`admin-viewer`), Lucas Roux the app's `viewer`. U1 draws two invitations
  (one expired), every Overview one; the host seeds one, and an invitation's
  expiry cannot be seeded.
- T1 names `render-quote`, and 05 runs `quote-approval`; no Automations board
  lists either.
- S5 "All clear" also needs no unset variable and no waiting invitation,
  which this host declares: a correction for the board, or a second, smaller
  host.
