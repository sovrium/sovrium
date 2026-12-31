# ADR 185: One App Serves Many Customer Organisations, on Better Auth's Organization Plugin

**Status**: Accepted (founder, 2026-12-22); built, and first shipped in 0.52.0. What exists is under [What is built](#what-is-built).
**Date**: 2026-12-23 · aligned the same day with DEC-2028, written in parallel (D1, D4, D5, D7, D8, D10 and the open points), then with what the first waves built and DEC-2040 (D3, D5, D6, D8, D9); on 2026-12-24 with DEC-2043 and the points DEC-2040 gained since (D3 to D6, D8, D9, D11); on 2026-12-25 with DEC-2065 and DEC-2096, as built
**Decision Makers**: Founder (the rulings below), `product-specs-architect` (the design), `repo-toolchain-architect` (this record and the gate)
**Related**: [ADR-041](./041-sovrium-cloud-fleet-systemd-per-app.md) (one process per app) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) (the one evaluator) · [ADR-070](./070-read-set-cache-and-identity-stamp.md) (fingerprint and identity stamp) · [ADR-014](./014-groups-as-canonical-term.md) (groups) · [ADR-018](./018-table-permissions-as-schema-config.md) (permissions are config) · [ADR-075](./075-licence-grant-permits-applications-restricts-competing-platforms.md) (the licence edge) · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (what may be a config key)

> **How paths and keys are written here.** A path starting with `src/`, `scripts/` or `specs/`
> exists today unless the sentence says which wave adds it. Config keys are written as the design
> writes them; their final spelling belongs to the schema (`src/domain/models/app/`).

---

## Context

An app is one configuration, one process and one database, and without this record it is also one
organisation: every account belongs to the one Better Auth organisation the engine creates
(`sovrium-org`), and an operator with several customers runs one instance for each.

That does not serve an app whose customers are companies that sign themselves up, invite their own
people, and must never see each other.

The founder ruled on 2026-12-22 that each customer company is one Better Auth organisation, as a core
feature; that customers are data in one configuration, and that the restriction on customers creating
configurations stays, ADR-075 saying so.

He also ruled that the owner invites people; that there are two roles, owner and member; that only
the owner touches payment, members and closure; that a person may belong to several organisations;
and that a person with none creates one at sign-up while a further one goes through staff.

## Decision

### D1 — A customer is one Better Auth organisation

One app, one configuration, one process, one database, and as many organisations as the app has
customers. An app opts in by declaring `auth.organizations`; an app without the key keeps its single
organisation (D11).

- People belong to an organisation through `auth.member`. A person may belong to several.
- `session.active_organization_id` says which one she is working in. It is a **preference, never a
  grant**: on every request the engine reads her member row for that organisation, and without a
  live row she has no organisation, whatever her session says. Opening a session writes the reserved
  organisation there today (`session-database-hooks.ts`); in tenant mode it writes the one she last
  worked in, and never the reserved one (T1).
- Membership exists once, in `auth.member`. An organisation's id and display name exist once, in
  `auth.organization`. The business facts about a customer (legal name, VAT number, status) exist
  once, in the record of the table the config names for them. The engine creates that record with
  the organisation, one for one; the records API neither creates nor deletes it.

### D2 — Two axes that never mix

| Axis              | Values                                           | Says                                    |
| ----------------- | ------------------------------------------------ | --------------------------------------- |
| App role          | `admin`, `member`, `viewer`, or the config's own | what a person may do in the app         |
| Organisation role | `owner`, `member`                                | what she may do inside one organisation |

An organisation role never gives an app role, and an app role never opens an organisation. A
permission list names the second axis as `organization:owner` or `organization:member`, beside roles
and `group:` entries, and it is read for the active organisation only.

### D3 — What the engine takes from the plugin

The plugin is `organization` of Better Auth 1.7.31, read in
`vendor/better-auth/packages/better-auth/src/plugins/organization/`.

- **Used as is.** The `organization`, `member` and `invitation` tables, which every app already has;
  the active organisation on the session; the accept step of an invitation (right address, not
  expired, claimed once); the rules that keep a non-owner from touching or naming an owner.
- **Wrapped.** Create, rename, list mine, set active, list members, change a role, remove, leave,
  list invitations, cancel, accept. Each is a Sovrium route that checks membership and role
  first, then calls the plugin on the server. An organisation that does not exist and one the caller
  is not in both answer **404**. The plugin's own routes answer 400 and 403, which tells the two
  apart. 400 stays for a malformed body, 409 for a conflict inside the caller's own organisation,
  such as its last owner leaving.
- **Written by the engine.** An invitation. The address, the limits and the message are judged before
  anything is stored, and inviting an address again cancels the invitation it had, so one link works
  at a time. The plugin also writes a team column our `auth.invitation` table does not have.
  Accepting and cancelling stay the plugin's, which claims an invitation in one write. Inviting takes
  the lock a closing holds, so an invitation sent while the organisation closes answers 404 and is
  stored nowhere (DEC-2043).
- **Replaced.** Deletion (`disableOrganizationDeletion: true`; D9 closes and erases). The last-owner
  rule, which the plugin decides from a count read before its write, and the engine decides in the
  same transaction. The end of access, which the plugin applies to the acting session only.
  Invitation mail, which goes through the engine's mailer. The slug, which the engine generates,
  since a chosen one tells a stranger whether a name is taken.
- **Switched off in tenant mode.** Every plugin route under `/api/auth/organization/*`; the plugin's
  `admin` role; `dynamicAccessControl`; default teams for new organisations; API keys owned by an
  organisation; `metadata`, which clients can write and the engine therefore never reads as a fact.

**Closing the routes.** Better Auth's `disabledPaths` is an exact-match list, applied to HTTP
requests only, so calls made on the server keep working. The prefix is refused as a whole before the
plugin's router, and the exact list stands behind it. The refusal covers Sovrium's own five team
adapters, which share the prefix (`src/presentation/api/auth/organization-team-routes.ts`) and
forward through the same router: they read the active organisation, which in tenant mode never holds
a group (D7).

**An upgrade cannot add a route unseen.** Every endpoint the installed plugin declares, with
Sovrium's own options, is one reviewed row of `scripts/baselines/organization-plugin-routes.json`. A
route with no row fails the build (`Organization Door Census`, D8).

**From the OAuth provider plugin.** A consent and its tokens are tied to one organisation
(`postLogin`, `consentReferenceId`), stored in their `reference_id`. A person of several is asked each
time a client connects, whatever she consented to before, and the consent screen describes what the
client may do in the organisation named beside "Allow", not in the one she happens to work in
(DEC-2040). The admin and
device-authorization plugins know nothing of organisations; their link to one is the engine's.

### D4 — `OrganizationBoundary`: the limit is a requirement, not a reminder

`OrganizationBoundary` is a service. Every statement on tenant data requires it in its `R` channel,
so a statement that forgets it does not typecheck. Its values:

| Value                                              | Reads                                          | Writes                            |
| -------------------------------------------------- | ---------------------------------------------- | --------------------------------- |
| One organisation (its id, the caller's role in it) | that organisation                              | that organisation                 |
| Staff read                                         | every organisation                             | none                              |
| Instance job                                       | every organisation                             | each write names its organisation |
| None                                               | nothing: lists are empty, a record answers 404 | none                              |
| Neutral, for an app without the key                | everything, as today                           | as today                          |

- The value is chosen **once per request or run**, where the caller is resolved, and provided there
  (`Effect.provideService`). It is never a Layer of the domain runtime: it differs per request.
- Only an app whose config lacks the key may be given the neutral value. In tenant mode, asking for
  it is a defect, not a default.
- **An administrator who also belongs to an organisation** (DEC-2028): the surface and her membership
  decide, never the statement. On the app's pages and API she works in her organisation, with its
  one-organisation boundary, as anyone of it does. In the console she has the staff boundary. One who
  belongs to none has the staff boundary in both.
- **Where the app asks its administrators for a passkey** (`auth.passkeys.requireForAdmin`), the routes
  of organisations ask for it too, before each act she may do only because she administers the app:
  opening one for somebody else, opening one where only staff may, setting a role in one she does not
  own. What she does as an owner or a member is judged on her membership, however she signed in. One
  function answers for all of them, `standsAsStaff` (DEC-2040).
- An instance job is an automation that says `organizations: all`. It acts as the system, and a write
  without an organisation is refused at decode when the config shows it, and fails the step otherwise.
- A run started by a person or a key carries her organisation to its end, retries and delayed steps
  included. A run started again reaches what the first one did, so a retry by staff of a run that read
  every organisation reads every organisation too (DEC-2040).
- **A credential that names one organisation has the one-organisation boundary everywhere**, whoever
  holds it, the console included. What the console shows it falls in three kinds (DEC-2040):
  - _narrowed_: every list and figure that has an organisation on its row, the runs, the records, the
    files, the answers of a form, what waits for attention. A page of the console is drawn from the
    same reads, so it is narrowed the same way;
  - _withheld_, 404: what counts or names the people of the whole app (accounts, invitations to the
    app, roles, groups, the access graph), the audit log, the engine's tables with no organisation,
    the size of a table on the disk. A number is withheld with the names;
  - _writes, withheld by exclusion_: a change made in the console that names no record or run of the
    key's organisation answers 404. It is a rule on the route and not a list of routes, so a route
    added later is withheld until it is judged.

### D5 — One column, one statement builder

**App tables.** Every table is a tenant table unless the config lists it in `sharedTables`. A tenant
table has an engine-managed `organization_id`, holding the Better Auth organisation id, filled on
insert and never changed. A body that names an organisation is refused, except on an instance job's
step. `organization_id` is a reserved field name beside `organization`: the first is the column, the
second what a record shows. Unique rules hold inside one organisation unless the config says
`across: all-organizations`.

**Links.** A record of a tenant table links to a record of its own organisation only; any other is
refused as an unknown id is, on every road that writes a record (create, change, batch, upsert, import,
a step), and a `foreignKeys` entry is a link like another. So a lookup or a rollup cannot cross. The
check is one statement for each table linked to, on the writes that name a link and on no other. A
link the record already holds is kept when the same value comes back. A record in the trash takes no
new link. A link to a shared table is open to whoever reads it (DEC-2043, DEC-2040). A link stored
before the app served several customers may still join two of them: D9 says what an erasure does
with it.

**The builder.** One module turns a table name into something a statement can read or write, and it
requires the boundary. It hands out the _limited relation_, never the bare name, so a join, a
subquery or a count over a second table is limited as the first one is. It is the only module allowed
to name a tenant table (D8).

**Shared tables** have no column, and the app's own permissions decide who reads them. Each goes **one
way**: either staff write and customers read (a price book, the plans), or customers and visitors add
and only staff read (a withdrawal request sent without an account). Never both, or one customer would
read what another wrote. Changing, deleting and commenting stay with staff and instance jobs,
whichever way the table goes. No key says which: decode judges it from the table's `permissions`,
where `read` becomes required, and from the forms filing into it, and refuses a table going both ways.

**Files.** A file a job makes belongs to the organisation of the record it is attached to: the step that
writes the record names the organisation, and the file follows. Until then, and when nothing attaches
it, it is a file of nobody, which staff alone read, whatever its bucket lets a signed-in person
download. Four stay open, because something other than the bucket says so: a file of a public bucket,
one a record of a shared table names, a person's picture, and one opened by a signed link (DEC-2043).
They are open to be read. But for a person's own picture, staff alone replace or remove a file of
nobody, a public bucket's included. And a person working in no organisation may name the file she
uploaded herself in a record she creates in a shared table, since a page sends the file first and the
record next (DEC-2040).

**Engine tables.** Every table the engine keeps was judged on 2026-12-23. The verdicts, with a reason
each, are `scripts/baselines/organization-engine-tables.json`; the gate holds the file to both
databases.

| Verdict    | Means                                        | Examples                                                                            |
| ---------- | -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `own`      | carries `organization_id`                    | runs, files, comments, shares, activity, form answers, notifications, conversations |
| `through`  | reached by one parent, held by a foreign key | run steps, file bytes, messages                                                     |
| `record`   | the state of one record, read with it        | computed values, translations, read marks                                           |
| `person`   | follows a person across her organisations    | account, passkey, session                                                           |
| `instance` | the engine's machinery, or staff's           | migrations, declared connections, links                                             |
| `identity` | the plugin's own tables                      | organisation, member, invitation                                                    |

Some `own` verdicts are not obvious. Each of these names a wrong answer the column prevents:

- **`user_access`**: a grant gives a role beside the app role. Without the organisation, a role
  given on records of one customer would follow the person into another.
  A grant made before the app served several names none: it counts where its records are, or
  everywhere when every organisation shares them, and `sovrium organizations assign` files it.
- **`automation_state`** is keyed by automation and key, and **`template_runs`** by table, template
  and minute. Two organisations using the same key would share a value or a slot. The organisation
  joins the unique key, not only the row.
- **`automation_digest_buckets`** has no unique key: a key opens a new bucket after each release. The
  open one is looked up by key and organisation, through a plain index on the two.
- **`calendar_feed_tokens`**: a feed answers with no session, so nothing but the row can say which
  organisation it is for. Its unique key is one feed per person and table, so it takes the
  organisation too.
- **`form_clocks`** hold one clock per person and form: without the organisation in the key, a person
  of two would find the second form's time already running.
- **`automation_approval_tables`** is not `own` but `through`, and still names the organisation it
  freezes for (`freeze_scope`, in the unique index of waiting freezes): the approval of a whole table
  freezes the records of the organisation that asked, and each may have its own request waiting on the
  same table. On a shared table, and for a run of no organisation, the freeze holds for everybody.
- **`ai_facts` and `ai_embeddings`**: what an agent learned or indexed in one organisation must not
  surface in another, for the same person too.

So four unique keys change with the column (`automation_state`, `template_runs`,
`calendar_feed_tokens` and `form_clocks`), and one lookup, that of the digest buckets.

**PostgreSQL 15 is the oldest version served, with or without organisations** (founder, 2026-12-24). The
column is empty in an app of one organisation, and those keys must still refuse a second row there:
they are declared `NULLS NOT DISTINCT`, which PostgreSQL 14 does not know. The app refuses to start on an
older server before it writes anything, in one sentence naming the version found and the version
needed. SQLite counts two empty values as different too, and folds them in the index instead.

**A row says whose it is when it is written.** The column is nullable, so a writer that forgets it is
accepted by the typecheck and by the database, and its row is nobody's: its customer does not see it, and
an erasure passes it by. Every insert into an `own` table therefore goes through one of three helpers of
`owned-rows.ts`: the organisation of the caller (`organizationOfOwnedRow`), that of the record it stands
beside (`organizationBesideRecord`), or one it was given (`organizationColumnSql`). Part D of the census
(D8) finds the insert that does not.

**Existing rows.** The app does not start while a tenant table holds a row with no organisation. The
refusal names each table, how many rows, and the commands that open an organisation and give it the
rows (`sovrium organizations create`, `sovrium organizations assign`). It runs once the tables are
migrated, since the command needs the column, and it landed with the commands: before them it would
have named a way out that did not exist.

### D6 — Remembering who may read what (ADR-070)

- **Fingerprint.** It gains the active organisation's id and the caller's role in it. They are part
  of the form that leaves the account out too: two people with the same role and groups may share an
  answer inside one organisation, never across two.
- **Identity stamp.** `auth.member` becomes a table the evaluator reads about the caller, so it
  becomes a stamp source: triggers on insert, update and delete, deferred constraint triggers on
  PostgreSQL, row triggers on SQLite. The closing state of an organisation (D9) is one too.
- **Cost.** The membership is a statement of its own, read when the caller is resolved. With the key, a
  caller's first request costs one more statement. The answer is then remembered under her identity
  stamp, like her role and her groups, so the following ones cost none until the stamp moves: a
  membership withdrawn, a role changed or an organisation closed is read again on her next request.
  Without the key nothing is asked. Joining it to the session read would have saved that one
  statement and made every app carry the join.
- **Live connections.** The organisation is not in the key of the channel. A change is announced once
  per table, with the organisation of its row, and each connection is judged before it is sent: the
  row's organisation must be one the holder reaches, and her membership, her role and her active
  organisation must still stand. A judgement answers a burst of 250 milliseconds, and longer while the
  stamp has not moved. The key adds at most three reads per connection per judgement (the organisation
  her session works in, her role, her membership) and none while nothing moved, over what the same app
  without the key reads. That is a measured contract, not a design estimate: `bun run perf:check`
  compares the two apps on PostgreSQL and fails above it. On the server where the change of standing
  was made, her connections close at once; another server judges them again at the next request of hers
  it serves and at its periodic re-check. Putting the organisation in the key was rejected: a holder who
  changes organisation would have to be moved between channels on every server, and the judgement
  before delivery would still be needed for her role.
- **A page left open after a switch.** What she sends from a page drawn in one organisation is never
  filed in another. The page carries a mark of the session and of the organisation it was drawn for
  (`session-mark.ts`), what it sends names that mark, and a request whose mark names another
  organisation answers 409 and stores nothing. A form the app draws carries the mark in a hidden input as
  well, so it is judged without scripts: it is refused, and the page comes back with what she typed. The
  mark is a promise of the page and never a condition of the request, so a key, a connected program or a
  call by hand is not judged. After a switch no tab shows a page kept from the first organisation
  (DEC-2043, DEC-2040).

### D7 — Groups stay instance-wide

Groups are the config's, and staff give them. They stay Better Auth teams of the reserved
organisation `sovrium-org`, which in tenant mode holds groups only: it is never active, never listed,
and no customer is it. A group grants inside the caller's boundary and never across it. Group changes
go through the console's `PUT /api/admin/users/:userId/groups`, which names the reserved organisation
itself.

Every account therefore keeps a member row in the reserved organisation. `ensureMembership`
(`org-team-seeder.ts`) asks about that organisation, so someone who joined a customer first gets the
row too, and her groups.

`auth.scopeTables` and `user_access` stay too, for groupings inside one customer, such as a member
limited to two projects. A grant narrows or adds inside the organisation it was given in. It never
widens the organisation.

### D8 — The gate: `Organization Door Census`

`scripts/drift/check-organization-door-census.ts`, enforcing. A **door** is a module that reads or
writes tenant data on behalf of a request or a run. Five parts, each catching what the type of D4
does not.

**Part A, engine tables (built).** Every table of either database is one judged row (D5): both
Drizzle barrels, plus the raw `CREATE TABLE` statements of tables a config opts into. An `own` row
says `owed` until its column exists on both databases, then names it, and the check fails in both
directions, so the owed count can only fall. A `through` row must have its foreign key, a `record` row
its record columns. No column is owed any more; the count is on the gate's first line.

**Part B, plugin routes (built).** Every endpoint of the plugin is one judged row (D3).

**Part C, read and write doors (built).** The registry is
`specs/tables/permissions/organization-doors.ts`, beside `row-level-doors.ts` and shaped like it. A
row names its module, its surface, and its coverage:

- `matrix`: its criterion opens a step of one of the two matrix specs, which drive the door with two
  organisations, assert 404 or an empty list across them, and a positive control inside:
  `specs/tables/permissions/organization-isolation.spec.ts` for the wide doors,
  `specs/tables/permissions/organization-door-matrix.spec.ts` for the narrower ones. A criterion its
  own domain already drives need not be written twice: `provenElsewhere`, in the baseline, names the
  spec, which must open the step in a live `@regression`, start an app of several organisations and
  hold no fixme for it. A criterion of the two matrix specs may be proven the same way in a spec beside
  them, when its story is split, and by that spec alone;
- `outside`: the module names a table but is no door (a migration, the schema build), or it is held
  another way, which the row says.

A statement through the builder is given its boundary. A module that names an app table by itself, or
an engine table judged `own` or `through`, is a row of the registry, or stands in a directory that only
builds the database, listed with its reason. Going through the builder with no organisation
(`beyondOrganizations`), or running a program for none (`NEUTRAL_REACH`), is declared in the same file,
counted, with its reason.

**Part D, writers.** Every INSERT into an `own` table says whose the row is, through a helper of
D5 or by naming the column with a value it was given. The rest are rows of
`scripts/baselines/organization-writers.json`: nobody's on purpose, with the reason, or handed whole by
another module, named there.

**Part E, the limit of a write.** `tenantRelation` answers a relation already limited, so a read holds
its limit by construction. An `UPDATE` or a `DELETE` names the bare table (`tenantTarget`), so every
statement on it must hold the condition `andWritableWithinReach`, for the same table, in its own
`WHERE`, beside no `OR` and in no sub-query. An `INSERT` has no condition: it is on a reasoned list
naming the function that puts the organisation in the row.

**Doors above the statement** name no table. Each is a row of the registry, driven by its own step, and
its reason says how it is held:

| Door                                           | Held by                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| File download, signed address, image transform | the organisation on the file's row, read before any byte                                   |
| Live connections                               | the organisation of the changed row and the holder's standing, judged before delivery (D6) |
| Who is on a page, who is written to            | the people of the organisation of the page, record or run, and staff                       |
| What a page sends                              | the mark of the organisation it was drawn for (D6)                                         |
| Calendar feeds, share links                    | the organisation on the token's row                                                        |
| Remembered answers                             | the fingerprint (D6), and a unit test holding its inputs to what the evaluator reads       |
| Webhooks and mail                              | the organisation on the queued row                                                         |

**So that a broken instrument throws.** Floors on what was _read_: tables per database, foreign keys,
plugin endpoints, modules walked, and for Part C the importers of the builder and the steps of each
matrix spec, for Part E the writes. Never on failures, which shrink on success. Canaries in
both directions for each part: a table with no row, a route an upgrade
adds, a module joining a bare table, a use of the builder under another name; and silent ones for the
finished shapes. An `own` table no INSERT was read for is a finding. Part C also proves itself on the
real tree: every registry row whose module it sees reaching a table must fail the build when the row is
taken away.

### D9 — The life of an organisation

- **Creation**: at sign-up once the address is verified, by members, or by staff, as the config says.
  The plugin writes the organisation and the engine the customer record, in two transactions: if the
  second fails the organisation is removed, and `sovrium organizations list` reports any incomplete
  pair.
- **Export** is one ZIP of the organisation's records, files, members and history, the same for its
  owner (`GET /api/organizations/:id/export`) and for the operator (`sovrium organizations export`).
- **Closing** ends access at once, in one transaction held under the lock every change of the
  organisation's people takes, so nobody joins while it closes. It writes a row of
  `system.organization_closures` and deletes the keys, the consents and tokens, the device sign-ins and
  the calendar feeds that name the organisation, with its waiting invitations. The signing requests
  still open end `cancelled`, and a file of a public bucket is served to staff alone (DEC-2040). Its line
  in the audit log is part of the same write; the word `cancelled` on each signed record may follow, and
  is owed until it is written. A signing request opens under the same lock, so none is left open by one
  sent meanwhile. The
  organisation row has no state column and its `metadata` is not a fact (D3), so that table is the
  closing state: the boundary reads it with the membership, and it is a source of the identity stamp.
- **A closing ends the runs of the organisation.** Nothing starts there any more, no run does a further
  step, and one waiting for a date, an answer or a retry is not taken up again: each ends `cancelled`,
  the closure as its reason. The app's own automations, those declaring `organizations: all`, still work
  there. A closing made by another process reaches a run at its next step, so one step at most ends after
  it (DEC-2040).
- **Nobody is moved to an organisation she did not choose** (DEC-2040). When hers closes, or she is
  removed from it, she works in none until she chooses. A page still open on the first may send its
  form at any moment, and would file it with another customer. The one exception is the first
  organisation opened for a person who works in none.
- **Erasing** is for a closed organisation. It never deletes, nor stops at, another customer's record: a
  link stored before the app served several customers may still point at what goes, and it is emptied
  first, whatever the link says should happen. When its table requires it, the erasure refuses before it
  deletes anything, and names the table and how many records hold it (DEC-2043). A store of files its
  settings do not reach is refused the same way, and so is an export
  from the command, whose ZIP would miss them all (the one an owner asks for over HTTP names each missing
  file instead). It is not said to be erased while a delete is still owed for one of its files, nor
  while one is still being replaced, whose new bytes may land after everything else went. One count
  covers both, read in one statement since a replacement that ends turns its hold into an owed delete,
  and a file in both counts once. The mark a stopped server left is released first, so it holds nothing
  back for good. The ledger of those deletes (`owed-ledger.ts`) names the organisation
  in a column of its own, as does the hold a replacement takes (`replace-hold.ts`), and a delete owed
  again for nobody keeps the name. A delete owed for no organisation does not hold it back, and the daily
  sweep makes it (DEC-2040). It then hard-deletes everything the verdicts of D5
  attach to it: its records, its files, its signing requests, then every engine row naming it, in batches. Who
  belonged to it and the organisation itself go in a last transaction, under the same lock, and only
  there is it said to be erased. An erasure that stops halfway leaves it closed and empty of people,
  and running it again finishes it.
- **Kept by law.** A table stating `legalKeep` (a number of years, and the field they count from) keeps
  its records and their files past the erasure. Staff alone read them, until their date, when the daily
  sweep that applies `retention` deletes them. They stay whoever asked for an erasure, the organisation or
  the person who filed them, so such a table may not require a person on its records: the config is
  refused at decode. A kept record keeps its entry in the search index of its
  own table, since an archive nobody can search is not one; the entry holds nothing the record does not.
  No other index keeps a word of the erased organisation (DEC-2040).
- `sovrium organizations list | create | assign | export | close | erase` does each from the server;
  `seed` and `import` take `--organization`.

**Keys and the sign-in from the binary.** A key works in one organisation, may be limited to some
records of one table and to some automations, and stops when its owner leaves. The approval page of a
sign-in from the binary names the organisation, or asks when there are several, and the key it yields
carries it. Changing organisation means approving again. A key or a connected client naming an
organisation is narrowed to it on every surface (D4): reading every organisation belongs to a person
signed in, never to a credential naming one (DEC-2040).

**Approvals.** One list says who may answer a request, and three things read it: the count of the answers
required, the mail that asks, and the decision itself (`approval-electorate.ts`). In a run of one
organisation it is that organisation's people holding the role or listed, with the staff the approvers
name; in a run of none, staff alone. Who leaves the organisation leaves the count, and an answer she gave
stays counted (DEC-2040, DEC-2043).

**Shared by every organisation, and stated.** The concurrency of an automation and the failures in a row
that alert or pause it are counted over all of them: the first delays and never refuses, the second says
that the automation is broken. Flood protection counts and asks in each (DEC-2040).

### D10 — What the first release refuses at decode

- **Author code that could reach records outside an instance job.** A code step behind a customer's act
  is allowed when it only computes on its input. One that names `actions` is refused, through a loop
  or a reusable action too, and whatever its code asks for, the run gives it no `actions`. Code that
  touches records goes in an `organizations: all` automation, started by the record she adds.
- An agent holding the tool `code.runTypescript`, and a scheduled agent holding a tenant table.
- A database function customers may call, and a database trigger on a tenant table.
- An outside source used as a tenant table.
- A public page or an anonymous form on a tenant table.
- A link from a shared table to a tenant table.
- A schedule or an inbound call that touches a tenant table without `organizations: all`.
- `organizations: all` on anything a customer can start or call directly.
- `runAs` beside `organizations: all`.
- A shared table going both ways, or not saying who reads it (D5).

SQL views and read models written by the author need no refusal: no route serves a view, and a read
model reads as its reader.

Each is a place where the builder cannot see the statement, where nobody's organisation is known, or
where one customer would read another's words.
A refusal can be lifted later; an app that relied on a silent gap could not be repaired.

### D11 — An app without the key does not change

Its tables gain no column, its reads and writes no condition, its server no route and its config no
refusal. One thing reaches it: the PostgreSQL floor of D5. `sovrium-org` stays its one organisation, the plugin's routes stay served, and
administrators stay its owners. The neutral boundary adds nothing, and a test compares the text of
every statement on app tables before and after.

The engine's own tables are the exception, because their schema and migrations are the same for every
app. They gain the nullable column, which stays empty, and `auth.member` gains its stamp triggers.
An insert into one of those tables may therefore name the new column, so the comparison covers app
tables and not these.

## The licence edge

Customers of one app are data in one configuration the operator wrote. That is an application offered
as is, which [ADR-075](./075-licence-grant-permits-applications-restricts-competing-platforms.md)
permits. Letting a customer create or change a configuration stays restricted, and nothing here
offers a way to do it: an organisation has no configuration, and there is no transport to change one.

## Non-goals

- A database, a schema, a process or a configuration per organisation.
- Roles created at run time.
- Seat limits or billing inside the engine. Ceilings on organisations per person and members per
  organisation are environment variables, with no limit by default.
- Sign-in providers, directory provisioning or custom domains per organisation.
- A second store of memberships.
- Config keys for the switcher, the member list, the column or the checks: engine behaviour
  (ADR-069).

## Alternatives rejected

1. **An organisation as a record of a scope table, with `user_access` grants** (the design of
   2026-12-09). It needed no plugin and reused shipped code. Overruled by the founder on 2026-12-22.
   It would have made the engine own invitations, roles and the last-owner rule a second time, and a
   grant _adds_ access, where a customer boundary must _limit_ it: forgetting one hides a record, and
   forgetting the other shows it. None of it was built. Scope tables keep their use inside one
   customer (D7).
2. **PostgreSQL row policies.** SQLite is the default database and has none, so a second mechanism
   would be needed and the two would have to agree. Policies also read a setting of the connection,
   which a pooled connection carries from one request to the next.
3. **A database per customer.** It separates best, and costs one connection pool, one migration run
   and one backup per customer. An instance job would open every database, and a person in two
   organisations would need an account in both. An operator who wants it runs one instance per
   customer, which still works.
4. **Leaving the plugin's routes open behind a guard.** A guard names the routes it knows. A closed
   prefix refuses the ones an upgrade adds.

## Consequences

**Good.** One deployment serves every customer. Identity needs no new store. Forgetting the limit
fails the typecheck in statements, and the census elsewhere.

**Costs.**

- **The plugin moves.** Every upgrade re-judges its routes, and the build stops until it is done.
- **Shared limits** (an agent's daily allowance, admission) are the instance's, not one organisation's.
- **Automatic numbers** run across the instance.
- **A value unique across organisations** is one the config opts in to.

## Settled in the stories

DEC-2028 settles the code step behind a customer's act (D10), the anonymous form filing into a shared
table (D5), and which boundary an administrator gets who also belongs to a customer (D4). Closing and
erasing with nobody present are steps of an `organizations: all` automation (`auth/closeOrganization`,
`auth/eraseOrganization`), and erasing an open organisation fails. Any member approves her own sign-in
from the binary and picks the organisation. DEC-2040 settles the words of the commands, the answers of
the routes, who is moved where when an organisation closes, and what a kept record leaves in an index.
The engine keeps after a closure what a table states, and nothing by default.

## What is built

The whole of this record is built, as of 0.52.0: identity and membership, the statement builder and the
doors, the limits of a key, the life of an organisation and its commands (D9), the census (D8), the
blocks `organization-switcher`, `organization-people`, `organization-settings` and
`organization-api-keys`, the console's pages about customers, and the pages a person is sent to:
`/choose-organization`, `/open-organization`, `/device` and the invitation (DEC-2065). An app that
declares `auth.organizations` does not start on a PostgreSQL older than 15 (D5).

**A page opened with an API key draws no fact of an organisation.** A key reads records and manages no
organisation. One test says that a key opened the session, `isKeySession`
(`src/domain/models/app/auth/api-key-scope-service.ts`); the facts of a session carry its answer as
`byKey`. So `organizationsOfPageReader`
(`src/application/use-cases/auth/organizations-of-page-reader.ts`) answers nothing and the four blocks
draw nothing, whatever the holder may do. The pages to choose, to open and to approve a sign-in take a
key for a visitor. The records of a page follow the key, as before (DEC-2065, Amendment 1, point 7). In
the console the parts of a page marked for somebody signed in are not drawn for one either (point 22).

**What one organisation is told of another (DEC-2096).**

- _What is about the person_, not about an organisation: a key naming one organisation gets 404 for the
  copy of her data and for the programs she connected, asked in one place (`aboutHerself`,
  `src/presentation/api/auth/organization-caller.ts`). A key naming none gets them as before. Any key is
  a visitor on the consent screen and on the page of connected programs.
- _A repeat_ is one within one organisation: the same idempotency key sent in the other one is a new
  request (`src/presentation/api/runtime/idempotency-caller.ts`).
- _A call an assistant holds_ for an organisation is answered only while the database still has it, so
  an erasure made by the command, beside a running server, needs no restart
  (`src/application/use-cases/agents/kept-approvals.ts`).
- _A named browser session_ is one per organisation. The operator's runs share one more under the same
  name: an `organizations: all` automation, staff working in none, a schedule, a webhook checking a
  secret. Any other run of no organisation starts signed out and keeps nothing
  (`src/domain/models/app/auth/organization-start-service.ts`, ADR-043 D5).

**What a run keeps of its start.** The first start decides, for every retry, every step taken up later
and every automation it calls. The trigger data of a run carries `inOrganization`, which a step reads at
`{{trigger.organization}}`, and three facts no step reads: `startedAsStaff`, where the app asks its
administrators for a passkey; `startedByOperator`, for a schedule or a webhook's secret; and
`firstStartedBy`, on a retry. They widen no reach: a run the operator's clock started reads
no customer record unless its automation declares `organizations: all`.

**Where the end of an organisation lives.** The modules that close, erase, sweep and count what belongs
to one are in `src/infrastructure/database/organizations/`.

**Migrations.** 0.52.0 brought seven per dialect, in this order: `organization_column`,
`organization_lifecycle`, `signature_request_organization`, `approval_freeze_scope`,
`owed_delete_organization`, `device_key_name`, `browser_session_organization`.
Their own tests are `organization-column-migration.test.ts`,
`identity-stamp-triggers.test.ts`, `approval-freeze-scope-migration.test.ts`,
`owed-delete-organization-migration.test.ts`, `device-key-name-migration.test.ts` and
`browser-session-organization-migration.test.ts`, beside `migrate-upgrade-path.test.ts`. The last
rebuilds its table on SQLite and copies its rows.
