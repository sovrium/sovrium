# US-ADMIN-DASHBOARD-ORGANISATION-GRAPH: one read resolves the access graph the Organisation page draws

> **Feature Area**: Native Admin Dashboard — the Organisation page, the read
> **Schemas**:
>
> - Response (API model) — `src/domain/models/api/admin/organisation/graph.ts` (`adminOrganisationGraphResponseSchema` — the resolved access graph, its findings, and the sources that could not be read)
> - Sibling reference — `src/domain/models/api/admin/overview/attention.ts` (`adminAttentionResponseSchema` — the FLAT companion read; this one may nest, and the contrast is documented in both files)
> - Permission resolution reference — `src/domain/models/app/auth/permission-evaluation.ts` (`evaluatePermissionForRoles`, `classifyPermissionRung`, `resolveInheritedPermissions`, `isOpenToEveryone` — the grant fold lives in the domain; this endpoint puts it on the wire)
> - Principals reference — `src/application/ports/repositories/tables/users-directory-repository.ts` (`listAllUsers` — one unpaginated scan of the account population)
> - Team-membership reference — `src/application/ports/repositories/auth/organization-team-repository.ts` (`listAllTeamMemberships` — the one join across every team; `listTeamMembers(teamId)` is the per-team read and would be the N+1 the bound forbids)
> - Automation-state reference — `src/application/ports/repositories/automations/automation-pause-repository.ts` (`listPausedNames` — one list of names; the graph draws a lane's STATE and never who paused it, so the enriched sibling `listPauses`, which joins `auth.user` for a display name, would resolve a column nothing renders)
>
> **API Routes**: `GET /api/admin/organisation/graph` (admin-tier-guarded under the `requireAdminTier` group; anonymous + non-admin → 404 per S1 anti-enumeration). Read-only (ADR-022): it reflects configuration and never edits it. `Cache-Control: no-store`. The whole body is derived per request from the LIVE app config plus three runtime queries; nothing is stored.
> **E2E Specs**: `specs/admin/dashboard/organisation-graph.spec.ts`
> **Consumed by**: `US-ADMIN-CONSOLE-DASHBOARD-ORGANISATION` (`docs/user-stories/as-business-admin/admin/console/dashboard/organisation.md`) — the console page that binds this read. That page tests the RENDERING only; this file stays the endpoint's sole cover, so the capability survives `src/admin/` being deleted.
> **Related**: `US-ADMIN-DASHBOARD-OVERVIEW` (the console's Welcome page and its two reads — `/api/admin/overview` and `/api/admin/attention`, which carry the pulse strip and the nine count tiles this page deliberately does NOT repeat), `US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT` (the `/_admin` mount), `US-ADMIN-DASHBOARD-DATA-NAV` (the sidebar the Organisation row joins)
> **Status**: `[x]` Complete

---

## Overview

The console's Organisation page answers a question no other admin surface answers: **who can reach what, and through which grant?** It draws five lenses — Map, Matrix, Reach, Processes, Agents — plus a findings list headed "What the map found".

Those five lenses are not five reads. They are five projections of **one** access graph, `principals → grant sources → resources`, plus two side graphs (automations, agents). This story specifies that one read.

### Why the configuration alone is not enough

`GET /api/admin/config/schema` returns the whole redacted config. Three things stand between that and a drawable graph:

- **The config is one opaque blob.** `configSchemaResponseSchema` is `{ app, generatedAt }`; a component cannot walk into `app.tables[3].permissions.read[1]`.
- **Resolution is real work, and it lives in the domain** (`permission-evaluation.ts`): the fold of `tables[].permissions` × `pages[].access` × `buckets[].permissions` against the role ladder, the `group:` prefix and the open rung. A grant is not a field.
- **Half the graph is runtime.** Principals are accounts, not config, and team membership lives only in the Better Auth `team_member` table.

### Where this page sits, and what it deliberately does not carry

The console's `/` is **Welcome**, and it owns the pulse strip and the nine count tiles, bound to `/api/admin/attention` and `/api/admin/overview`. **Organisation is a separate route, `/organisation`**, the first row of the System group. It draws the findings list and the lenses. Two pages must not both answer "how big is this instance?".

One consequence for the contract: this body has **no `since`**. The attention read anchors on the frozen process boot because two of its cells count events after it. Nothing here is windowed, and the config half is resolved LIVE rather than frozen at boot — `tables`, `pages` and `buckets` sit outside the restart set, so they hot-swap under `--watch` and after a draft publish. A boot-anchored timestamp would assert a provenance this body does not have.

### Findings, and what "blast radius" means

Findings are **derived per request and never stored**. Storing them would mean a write on a read-only console (ADR-022) plus per-operator dismissal state. A finding is not an alert: nothing pages, nothing is dismissed from the console, nothing persists. A finding the business chose on purpose is accepted in the configuration instead, by an accepted decision's `accepts`, and is then listed apart in `acceptedFindings` (DEC-1652).

**Blast radius is the number of distinct principals the flagged path exposes**, and the list is ordered by it descending. A finding whose exposure is _anonymous_ carries the string `"unbounded"` and sorts above every finite count — because it is not a larger number, it is the absence of one. A union rather than a count beside a flag, so `{ blastRadius: 7, unbounded: true }` cannot be written.

`severity` is derived from that, mechanically and totally: `"unbounded"` → `critical`, a bounded exposure → `warning`, a structural observation → `notice`. An operator who cannot reproduce the ranking cannot trust it.

The `kind` set is closed at three — `public-write`, `open-rung-read`, `single-bridge` — and widened by a schema change rather than by a producer inventing a fourth.

### Findings the configuration has answered (`-019` .. `-023`, DEC-1652)

**A read narrowed to the caller's own rows is not an open read.** A table read by `authenticated` (or `all`) whose `rowLevelPermissions.read` compares a field with the current user lets each account read only what it owns, the standard way to model per-account data, so `open-rung-read` is not raised for it. The rule must tie every row it admits to the caller: an `eq`, `in` or `contains` on `$currentUser.id`, `$currentUser.email` or `$currentUser.assignments.<table>`, combined so that no `or` branch reads rows tied to no one and no `neq` reads everyone else's. A comparison on a value many accounts share (`$currentUser.role`, `.isUnrestricted`, `.attributes.<name>`) does not tie a row to one person, and a role the read rule exempts (`exemptRoles`) reads every row, so both are reported, the latter naming the role; an exempt `admin`, which reads every row anyway, changes nothing. Which field the rule compares is not judged.

**A finding can be accepted, in the config**: an `accepted` decision of the register lists it under `accepts` (`{ finding: public-write, form: quote-request }`), and the read moves it from `findings` to `acceptedFindings`, carrying `acceptedBy: { decision, title }`. `findings` and its counts mean "what is left to review", which is what the Welcome page's attention count reads. Nothing is stored and nothing is dismissed: the acceptance is a line of the config, reviewed and redeployed like any other (ADR-022), and a proposed or superseded record accepts nothing.

### The cost bound

The config half costs **zero** queries: the decoded app is in process. The runtime half is **three**, and the design exists to keep it three:

| Source           | Query                                          | Why it is not N+1                                                      |
| ---------------- | ---------------------------------------------- | ---------------------------------------------------------------------- |
| Principals       | one unpaginated scan of the account population | `UsersDirectoryRepository.listAllUsers` lists every account            |
| Team membership  | one join over `team_member` × `team`           | replaces "one list-team-members call per team" — the point of the read |
| Automation state | one list of paused names                       | `AutomationPauseRepository.listPausedNames` lists every pause          |

**The bound is independent of the number of teams, tables or principals.** A fourth query per team, per table or per principal is a review failure, not an optimisation opportunity. That is why `ADMIN-DASHBOARD-ORGANISATION-GRAPH-005` asserts invariance under growth rather than only a ceiling: a ceiling alone passes on an instance too small to reveal the fan-out.

### Degradation

A source that cannot be resolved contributes nothing to the graph **and names itself in `degraded`**. An absence produced by an unreadable source is indistinguishable from an absence produced by there being nothing there, and the operator reads calm where the truth is an outage.

Here the stakes are higher than a wrong tile. A missing `team_member` read silently turns "Léa Fontaine is the only bridge between Sales and Office" into _no finding at all_ — the exposure disappears rather than being reported as unknown. `degraded` is empty on a healthy read and never carries an empty name.

### What the lenses need from the body

- **Each edge names both its ends** (`fromLabel` / `toLabel`): a declarative row binding cannot join `edges` to `nodes`, and a `person:` id is an opaque account key where a reader expects a name.
- **Each principal carries its four figures** (`holds` / `reaches` / `writes` / `duplicateRoutes`): a `$record.` path resolves one flat segment, so a consumer cannot compute them from a nested array.
- **A node can be selected** (`?node=`): the shared-filter bus is a REQUEST-PARAM bus, so a subscriber merges a publisher's bag into its own HTTP request.
- **Field and row narrowings are published as `exceptions`**: AppSchema declares them in two places, `tables[].permissions.fields[]` and the sibling key `tables[].rowLevelPermissions`, and the Matrix draws them beneath its grid.

Each of these keys is **optional on the wire**, so a body carrying none of them still decodes.

### The one query parameter, and why it is not a sixth lens

`?node=<id>` does not choose a projection — every lens draws the narrowed graph the way it draws the whole one. It chooses a **subject**.

It is a query parameter rather than a `GET …/graph/nodes/:id` detail read because **a path read cannot satisfy the bus at all**, because the bus merges into a query string and cannot write a path segment. One parameter on the existing route serves both the bus and the drawer, and keeps one route, one response schema, one auth gate and one cost bound where two reads would have had two of each.

It narrows `nodes`, `edges` and `exceptions` — facts about the subject — to the named node together with every node it reaches and every node that reaches it, plus the edges between the survivors. It leaves `findings` and `degraded` whole: those describe the instance and the read's health, and a findings list that shrank when an operator clicked a person would be reporting that the exposure went away.

A well-formed id naming nothing yields an **empty graph and a 200**, never a 404. This route already answers 404 to a caller without the tier, so a second meaning for that status would leave a client unable to tell "you may not read this" from "no such node" — and between an admin and the ids inside their own configuration there is nothing to enumerate. The body **echoes** what it was narrowed to, because without the echo a caller cannot distinguish a server that honoured the filter from one that ignored an unknown parameter, and those two differ by "this subject reaches everything".

### What an exception publishes, and the one thing it does not

An exception is one declared narrowing of a grant, flat because its consumer is the declarative table the Matrix's own story names as its accessible twin. Both AppSchema narrowings map onto one row shape: the resource (addressed by node id, displayed by name), the scope, the operation, the field, and — for a field restriction — the declared rung and role names. `group:<name>` entries survive verbatim, because that prefix is a convention the evaluator decodes at runtime rather than part of the declared type, and stripping it would publish a role that does not exist.

**A row predicate's configured value is not published, in any form.** `rowLevelPermissions` predicates compare a field against a literal or a `$currentUser` reference. An admin-tier caller can already read those literals through `GET /api/admin/config/schema`, so carrying them would widen nothing legally — but it would be the first VALUE on a body whose rule is that every string is a NAME or a sentence about names, and the narrower body is the one to ship. That is the identical argument that keeps `email` off a `person` node. What an operator needs from a row predicate is not the comparison but the scoping: reads of this table are filtered, and they are filtered on these fields.

### Security (S1 + S4)

`GET /api/admin/organisation/graph` mounts under the `requireAdminTier` group, so anonymous and non-admin (`member`) callers receive **404** — never 401/403 — indistinguishable from "no such route". The 404 assertions carry a positive admin control in the same test, or they would pass against an endpoint that simply does not exist.

The body is an allow-list of scalars, closed enums and short rendered strings. Every string is a NAME or a sentence about names. **`email` is deliberately absent from a `person` node**: the users directory already exposes it to admin-tier callers, so carrying it would widen nothing legally — but the graph needs a display name and nothing more, and the narrower body is the one to ship. Every struct is `strictKeys`, so a producer that starts spreading a `DirectoryUserRow` into a node fails its own response gate rather than publishing an address.

No GDPR surface is added (S5): the graph is derived and never stored, so there is nothing to export and nothing to erase that the `user` row does not already own.

### Vision alignment (docs/vision/VISION.md)

Sovrium reads a config file and runs the application it describes. The operator's hardest question about that application is not "how big is it?" but "who can reach what?". Resolving the graph server-side, from the configuration the server is actually running, turns an audit into a glance. It stays a _reflection_: the page explains the configuration and never offers to change it, which is exactly the line ADR-022 draws between the free self-hosted console and the paid Cloud editing plane.

---

## US-ADMIN-DASHBOARD-ORGANISATION-GRAPH: one read resolves the access graph the Organisation page draws

**As a** Sovrium admin, **I want to** read my application's whole access graph — who holds which role or team, what each grant source reaches, and what that exposes — in one bounded request **so that** I can see who can reach what without reading the configuration by hand, and be told when part of the answer could not be computed.

### Behavior contract

| Concern                | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shape                  | `GET /api/admin/organisation/graph` returns 200 with `{ nodes, edges, findings, degraded, generatedAt }` parseable against `adminOrganisationGraphResponseSchema`. Every struct is `strictKeys`, so an excess key is a 500 at the producer's own response gate rather than a published field                                                                                                                                                         |
| Referential integrity  | Every `edges[].from` and `edges[].to` resolves to a `nodes[].id` in the same body; `id` is unique within `nodes`, within `edges` and within `findings`. A schema cannot express a cross-field reference, so this is the graph's defining invariant and is asserted end to end                                                                                                                                                                        |
| Node vocabulary        | `kind` is closed over principals (`person`, `agent`), grant sources (`role`, `team`, `open`), resources (`table`, `page`, `form`, `bucket`, `agent-resource`) and the process graph (`automation`, `step`). `family` is present on exactly the resource kinds; `ops` on exactly the `grant` edges                                                                                                                                                    |
| Read-only (ADR-022)    | No method other than GET is served; nothing is written and nothing is stored. Findings are recomputed on every call                                                                                                                                                                                                                                                                                                                                  |
| Freshness              | `Cache-Control: no-store`; `generatedAt` is per-request and advances between two reads. There is no `since` — the body carries no windowed figure and the config half is read live                                                                                                                                                                                                                                                                   |
| Live config            | The graph reflects the config the server is currently running, not the one it booted with, since `tables` / `pages` / `buckets` hot-swap outside the restart set                                                                                                                                                                                                                                                                                     |
| Cost bound             | Three runtime queries — principals, one team-membership join, automation state — and the count does NOT grow when the instance gains principals, nor when `?node=` is supplied. The config half costs none, and so does the narrowing: it is a fold over a graph already in memory                                                                                                                                                                   |
| Edge endpoints named   | Every edge carries `fromLabel` / `toLabel`, byte-identical to the `label` of the node each id resolves to, so a flat row binding renders a relationship without joining two arrays                                                                                                                                                                                                                                                                   |
| Structural figures     | Every `person` and `agent` node carries `holds` / `reaches` / `writes` / `duplicateRoutes`, and they agree with the edges in the same body. Present on exactly the principal kinds — absent, never zero, on everything else                                                                                                                                                                                                                          |
| Narrowing              | `?node=<id>` narrows `nodes`, `edges` and `exceptions` to the node plus everything it reaches and everything that reaches it; `findings` and `degraded` are untouched. The body echoes the value in `appliedNode`. An id naming nothing yields an empty graph and 200                                                                                                                                                                                |
| Exceptions             | Every declared `permissions.fields` restriction and every `rowLevelPermissions` predicate is published as a flat exception naming its resource, scope, operation and field — and, for a field restriction, its rung and declared roles                                                                                                                                                                                                               |
| Predicate secrecy (S4) | No row predicate's configured VALUE reaches any field of the body, including a rendered `detail`. The scoping is published; the comparison is not                                                                                                                                                                                                                                                                                                    |
| Findings ordering      | Ordered by `blastRadius` descending, with every `"unbounded"` finding above every finite count. `severity` is `critical` exactly when `blastRadius` is `"unbounded"`                                                                                                                                                                                                                                                                                 |
| Findings count         | `findingsCount` equals `findings.length` and `findingsBySeverity` (`critical`, `warning`, `notice`) sums to it, so a page can print the count in its bar without counting rows it may not render. Each finding names the `nodes[].id`s it concerns in `nodes` — the resource for `public-write` and `open-rung-read`, the person and both teams for `single-bridge` — so a lens can highlight them. Under `?node=` all three ride through unnarrowed |
| Findings persistence   | Derived per request, never stored; nothing is dismissed from the console, and no per-operator state exists; acceptance is a line of the config                                                                                                                                                                                                                                                                                                       |
| Degradation            | A source that cannot be resolved contributes nothing AND names itself in `degraded`; the read still returns 200. `degraded` is `[]` on a healthy read, is required rather than optional, and never carries an empty name                                                                                                                                                                                                                             |
| Anti-enumeration (S1)  | Anonymous and `member`-role callers receive **404** on `GET /api/admin/organisation/graph` (never 401/403); an admin call in the same test proves the route exists                                                                                                                                                                                                                                                                                   |
| Admin tier is uniform  | Every admin-tier caller reads the same graph — the built-in `operator` alias and an app-declared top custom role alike                                                                                                                                                                                                                                                                                                                               |
| Secrecy (S4)           | No `label`, `detail`, `message` or `subjects` entry carries an account email, a token or a field value. A `person` node carries a display name only                                                                                                                                                                                                                                                                                                  |
| Dialect independence   | The graph is identical in shape and content on PostgreSQL and on SQLite, the zero-config default. A dialect must never silently drop the team-membership join and report a smaller graph                                                                                                                                                                                                                                                             |

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                                                                                                          | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-001        | `GET /api/admin/organisation/graph` returns 200 for an admin with a body parseable against `adminOrganisationGraphResponseSchema`; the nodes cover the configured tables, pages, buckets and roles; `degraded` is empty and `generatedAt` is a real instant on a healthy read                                                                                      | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-002        | Every `edges[].from` and `edges[].to` resolves to a `nodes[].id` in the same body, and `id` is unique within `nodes`, within `edges` and within `findings`: the referential invariant a schema cannot express                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-003        | Anonymous AND `member`-role callers receive 404 on `GET /api/admin/organisation/graph` (anti-enumeration, S1, never 401/403), while an admin call in the same test returns 200. That is the positive control without which both 404s would pass against an endpoint that does not exist                                                                            | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-004        | Admin-tier read access is uniform: an `operator`-role caller and a caller holding an app-declared top custom role each receive 200 with the same canonical graph shape as the admin                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-005        | The read stays under its query ceiling AND the query count does not grow when the instance gains principals: five more accounts leave the count unchanged, so a per-principal or per-team query is caught rather than hidden by an instance too small to reveal it                                                                                                 | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-006        | `findings` is ordered by `blastRadius` descending with every `"unbounded"` finding above every finite count, and `severity` is `critical` exactly when `blastRadius` is `"unbounded"`                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-007        | A source that cannot be read degrades the graph rather than failing it: the read still returns 200, the unreadable source names itself in `degraded`, and a healthy read carries `degraded: []`, so a missing contribution is never read as an empty one                                                                                                           | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-008        | The graph names people and never their email addresses (S4): the person is on the map by display name, no `label`, `detail`, `message` or `subjects` entry carries that account's email, and `GET /api/admin/users` returns the same address in the same test, the positive control proving the address exists to be leaked                                        | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-009        | Every edge names both of its ends: `fromLabel` and `toLabel` equal the `label` of the node each id resolves to, at least one edge leaves a person and prints a display name rather than an account key, and naming the person names no address                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-010        | A principal carries the four structural figures and they agree with the edges beside them: `holds` / `reaches` / `writes` / `duplicateRoutes` equal what this body's own edges produce, they are present on exactly the principal kinds, and at least one principal holds a source that reaches a resource                                                         | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-011        | `?node=` narrows the graph to one subject and the body says what it was narrowed to: `appliedNode` echoes, the node set is strictly smaller, an unrelated resource is gone, every grant source reaching the subject survives, the referential invariant holds, and `findings` and `degraded` are unchanged                                                         | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-012        | An unknown node is an empty graph and 200 with the echo intact, while a caller without the tier still receives 404 for both a well-formed and a malformed parameter, never the 400 that would confirm the route exists and takes it; the admin receives that 400 in the same test as the positive control                                                          | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-013        | Narrowing to a node costs no extra query: the filtered read issues exactly the count the unfiltered one issues, with the echo and a strictly smaller node set proving the filter was applied rather than ignored                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-014        | A field-level restriction is published as an exception naming the field and the roles, with `resourceNodeId` resolving to a node, ids unique within the list, and a table declaring no narrowing contributing no exception                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-015        | A row-level predicate is published as the field it scopes on and never as the value it compares against: the row exception names the field with no rung and no roles, the literal appears in no field of the body, and the same admin reads that literal back from the config reflection as the positive control                                                   | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-016        | The findings count and the severity totals agree with the findings list: `findingsCount` equals the length of `findings`, and `findingsBySeverity` counts the critical, warning and notice findings and sums to `findingsCount`                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-017        | Each finding names the nodes it concerns, and every one resolves to a node of the graph: a public write and an open-rung read name the resource node, and a single bridge names the person and both teams it joins                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-018        | Under `?node=` the findings count, the severity totals and each finding's nodes ride through unnarrowed, because they describe the instance rather than the node                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-019        | A table read by every signed-in account whose read row rule narrows the rows to the current user raises no `open-rung-read` finding, since each account reads only its own rows; the same grant with no row rule is still reported, and the row rule is still published as an exception                                                                            | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-020        | A finding that an accepted decision names in `decisions[].accepts` is listed apart in `acceptedFindings`, with the decision id and title that accepted it, and is left out of `findings`, `findingsCount`, `findingsBySeverity` and the map marks; a superseded decision accepts nothing                                                                           | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-021        | A read row rule narrows to the current user only when every row it admits is tied to them: a comparison with the current user other than `neq`, an `and` group with at least one such comparison, or an `or` group whose every branch is one. A rule with an `or` branch naming no one, or a `neq` on the current user, still raises `open-rung-read`              | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-022        | A read row rule ties a row to the caller only through a value that identifies one person: a comparison with `$currentUser.id`, `$currentUser.email` or `$currentUser.assignments.<table>` narrows, while one with `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.attributes.<name>`, which many accounts share, still raises `open-rung-read` | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-023        | A role the read row rule exempts reads every row, so a table whose read rule narrows to the caller but exempts a role other than an admin still raises `open-rung-read`, with a message naming that role and the `exemptRoles` key that lets it read every row; exempting `admin`, which reads every row anyway, raises nothing                                    | ✅     |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-REGRESSION | An admin reads the graph on BOTH dialects: the body decodes, the referential invariant holds, `degraded` is empty, the findings are ordered, no email appears, and the non-admin 404 posture holds. PostgreSQL and the SQLite zero-config default must not disagree about who can reach what                                                                       | ✅     |

### Implementation References

- **Wire contract**: `src/domain/models/api/admin/organisation/graph.ts` (`adminOrganisationGraphResponseSchema`, and `adminOrganisationGraphQuerySchema` for the one parameter)
- **Field-level permissions**: `src/domain/models/app/tables/permissions.ts` — `FieldPermissionSchema` is `{ field, read?, write? }`, collected by `TableFieldPermissionsSchema` under `tables[].permissions.fields`. Two verbs, not the table's five: a restriction on updating is spelled `write`
- **Row-level predicates**: `src/domain/models/app/tables/row-level-permissions.ts` — `tables[].rowLevelPermissions.{read,write,create,delete}.when`, a recursive `and`/`or` tree over `{ field, operator, value }` with `operator` in `eq` / `neq` / `in`. Note it is a SIBLING key on the table, not part of `permissions`
- **Grant shape reporting**: `classifyPermissionRung` in `permission-evaluation.ts` — the primitive that labels a grant's shape without a caller, which is exactly what an exception's `rung` publishes
- **Grant resolution**: `src/domain/models/app/auth/permission-evaluation.ts` — `evaluatePermissionForRoles`, `classifyPermissionRung`, `resolveInheritedPermissions`, `isOpenToEveryone`
- **Principals**: `src/application/ports/repositories/tables/users-directory-repository.ts` (`listAllUsers`)
- **Team membership**: `src/application/ports/repositories/auth/organization-team-repository.ts` (`listAllTeamMemberships` — the all-teams read, implemented in `src/infrastructure/database/repositories/auth/organization-team-repository-live.ts`); `listTeamMembers(teamId)` is the per-team read and would be the N+1 the cost bound forbids
- **Automation state**: `src/application/ports/repositories/automations/automation-pause-repository.ts` (`listPausedNames`)
- **Use case**: `src/application/use-cases/admin/organisation-graph.ts` (the three concurrent source reads and their per-source degradation), with `organisation-graph-projection.ts` (config → nodes and edges) and `organisation-graph-findings.ts` (the three finding kinds and their blast radius) beside it
- **Route**: `src/presentation/api/admin/organisation-routes.ts`, chained from `src/presentation/api/admin/routes.ts` beside the other admin families
- **Auth gate**: `src/presentation/api/middleware/admin-route-guards.ts` → `requireAdminTier` (`src/presentation/api/middleware/auth.ts`)
- **E2E Spec**: `specs/admin/dashboard/organisation-graph.spec.ts`

---

## Regression Tests

| Spec ID                                       | Workflow                                                                                                                                                                                        | Status |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-ORGANISATION-GRAPH-REGRESSION | An admin resolves the whole access graph on BOTH dialects: the non-admin 404 posture, the node coverage, the referential invariant, the findings ordering, the cost bound and the no-email rule | ✅     |

---

### Implementation Notes

**Where the resolution belongs.** The grant fold lives in the domain (`permission-evaluation.ts`). The use case composes it with the three runtime reads; it does not reimplement it. A second grant-resolution path would be a second answer to "who can reach what", and the two would drift.

**The endpoint's cover is this file's spec.** The console page has its own specs in `specs/admin/console/dashboard/organisation.spec.ts`, covering the RENDERING alone.

**Why `-004` builds its own app.** The admin-tier uniformity spec cannot reuse the shared fixture. It has to run on an instance with no custom role ladder — the only shape on which the built-in `operator` alias is the admin-tier reading under test — and AppSchema cross-validates `tables[].permissions` against the declared roles, refusing to boot a config whose table names a role no ladder defines. `buildDefaultLadderApp()` in the spec file therefore drops `auth.roles` together with the grants that name those roles.

**`exceptions` uses `withDefault([])` rather than a bare optional**: optional on the WIRE so an older producer keeps decoding, required in the decoded TYPE so a consumer never writes a presence check. The other keys are genuinely absent-or-present, and a zero or an empty string there would be a claim rather than a default.

**The cost bound is three, and `-013` keeps it there.** The narrowing `?node=` performs is a fold over a graph resolved in memory, never a per-principal query, and the spec asserts the filtered read issues exactly the count the unfiltered one issues rather than asserting a ceiling — a ceiling passes on an instance too small to reveal the difference, which is the same reason `-005` asserts invariance rather than a number.

**An exception does not say, as a sortable key, whether a row predicate binds to a fixed literal or to the caller** (`$currentUser`); the rendered `detail` carries that distinction.
