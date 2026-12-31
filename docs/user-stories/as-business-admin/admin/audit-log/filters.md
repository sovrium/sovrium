# US-ADMIN-AUDIT-LOG-FILTERS: Narrow the audit feed by resource type

> **Feature Area**: Admin Dashboard API — Audit Log
> **Schemas**:
>
> - API response/query — `src/domain/models/api/admin/audit-log/entry.ts` (`auditLogListResponseSchema`, `auditLogQuerySchema`)
> - API catalog — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`ACTION_CATALOG` → canonical `resource.type` values)
> - API facets — `src/domain/models/api/admin/audit-log/facets.ts` (`auditLogFacetsResponseSchema`)
>
> **API Routes**: `GET /api/admin/audit-log`, `GET /api/admin/audit-log/:id`, `GET /api/admin/audit-log/facets`
> **E2E Specs**: `specs/admin/audit-log/filters.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Activité feed's domain narrowing (`/_admin/activity`) — "show me only the bucket actions", "only the form submissions".

---

## Overview

`GET /api/admin/audit-log` is the read side of the canonical event store. It narrows by `actorId` (who), `action` (what exactly), `transport` (through which channel), and by **`resourceType` — which domain** — the dimension this story is about.

The dimension matters because `action` is too fine and no filter is too coarse.
An operator investigating storage does not want to enumerate
`bucket.list.queried`, `bucket.overview.queried`, `bucket.files.queried` and
`bucket.file.uploaded` by hand; they want every action whose resource is a
bucket. That collapse is exactly what `ACTION_CATALOG` encodes — several action
namespaces deliberately share one singular `resource.type` so a single filter
returns the whole domain.

### Contract: unknown values return 200 with an empty set, never 400

`resourceType` follows the sibling filters on this same endpoint. `actorId` and `action` are free-form strings. `transport` — the one CLOSED-enum filter here — answers 200 with an empty item set for a transport with no entries: an explicit empty state, not an error.

`resourceType` is an **open** set: every `ACTION_CATALOG` row may introduce a type. Validating it against a closed list would break callers the moment a resource type ships, so `auditLogQuerySchema` types it as a string, not an enum. An unrecognised value is a filter that matches nothing.

### Contract: exact match, not prefix

Several catalog types are dotted compounds — `form.submission`,
`automation.run`, `table.record` — deliberately chosen so a sub-resource groups
separately from its parent. `?resourceType=form` must therefore return the
`form` entries and **exclude** `form.submission`; both must remain independently
addressable. A prefix match (`LIKE 'form%'`) would silently merge them, and
would still satisfy a single-type test — which is why this story specs the
parent/compound pair explicitly.

---

## US-ADMIN-AUDIT-LOG-FILTERS: Narrow the audit feed by resource type

**As a** Sovrium operator, **I want to** narrow `/api/admin/audit-log` to a
single resource type, **so that** I can review everything that happened to one
domain — every bucket action, every form submission read — without enumerating
its action names one by one.

**As a** Sovrium auditor, **I want to** combine `resourceType` with `actorId`,
**so that** my SOC2 / GDPR evidence is scoped to exactly one person's activity
against exactly one class of resource, with no unrelated rows to redact.

**As a** Sovrium admin, **I want to** see an empty result when a domain has no
recorded activity, **so that** "nothing happened here" is a readable answer
rather than a full page I have to scan to discover the same thing.

### API Contract

| Endpoint               | Method | Auth                       | Query                                                    | Notes                                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------ | -------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/audit-log` | GET    | admin / operator / auditor | `?actorId`, `?action`, `?transport`, **`?resourceType`** | Returns `AuditLogListResponse` — `{ items, nextCursor }`. Every supplied filter must match (AND semantics), as `buildAuditWhere` composes them. `resourceType` matches `resource.type` EXACTLY (no prefix). Unrecognised value → 200 with `items: []`. Gating is upstream via `requireAdminTier()`; unauthorized callers get 404. |

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-AUDIT-LOG-FILTER-001          | `?resourceType=config` returns only entries whose `resource.type` is `config`; the `form` and `form.submission` entries the same actor emitted are absent from the API's own response set                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUDIT-LOG-FILTER-002          | A catalog resource type with no recorded entries (`bucket`) returns 200 with zero items while the unfiltered log is non-empty: an explicit empty state, not the whole page                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-AUDIT-LOG-FILTER-003          | Matching is exact, not prefix: `?resourceType=form` excludes the dotted compound `form.submission`, and `?resourceType=form.submission` returns the compound entries without any parent `form` rows                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-AUDIT-LOG-FILTER-004          | An unrecognised `resourceType` returns 200 with `items: []` and `nextCursor: null`, never 400, uniform with the sibling `actorId` / `action` / `transport` filters                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-AUDIT-LOG-FILTER-005          | `resourceType` combines conjunctively with `actorId`: given two operators who each emitted `config` and `form` entries, filtering on one actor plus `form` returns only that actor's `form` rows                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-AUDIT-LOG-FILTER-006          | Audit entries survive a server restart: the log is a durable record                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-AUDIT-LOG-FILTER-REGRESSION   | Operator emits a mixed-type audit trail then walks every narrowing: exact type, valid-but-unused type, parent-vs-compound, unrecognised value, and the conjunction with `actorId`                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-AUDIT-LOG-FILTER-007          | On SQLite as on PostgreSQL, the audit log answers 200 once an entry carries details, and a role change reads its details (the previous and the new role) as an object                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-AUDIT-LOG-FILTER-008          | On SQLite as on PostgreSQL, `?action=user.role.changed` answers only the role changes, each with its details as an object. The `config` read by the same operator is absent                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-AUDIT-LOG-FILTER-009          | `?limit=` caps a page of the trail and hands back a `nextCursor`; following each cursor reads the next entries, newest first, none repeated, and the last page answers `nextCursor: null`                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-AUDIT-LOG-FILTER-010          | `GET /api/admin/audit-log/:id` answers one entry exactly as the trail lists it, details included; an id no entry has answers 404, and a member gets the same 404 for an id that exists                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-AUDIT-LOG-FILTER-011          | `actorId`, `action` and a period (`from` / `to`) narrow the log on the server and compose with AND: a calendar day counts whole, in the operator timezone, so `from` and `to` on the same day read that day; a date-time `to` is excluded; a period that ends before it starts answers 400. Asking for one person's record changes on one day answers that change alone, not their other actions that day, not another person's change that day, not theirs on the days around it | ✅     |
| ADMIN-AUDIT-LOG-FILTER-012          | `q` finds entries by the actor email, the action or the resource id, as a case-insensitive substring, and composes with every other filter; a word found only in an entry's metadata finds nothing                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-AUDIT-LOG-FILTER-013          | `GET /api/admin/audit-log/facets` names each actor the log holds (by `actor.id`, labelled by the account email) and each action it holds, each with how many entries carry it, most frequent first, at most 200 of each, and never an action the log does not hold; a member receives 404                                                                                                                                                                                         | ✅     |
| ADMIN-AUDIT-LOG-FILTER-014          | Reads=false leaves the reads out of the list and composes with the other filters, reads=true and no parameter both keep them, and any other value is a 400                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-AUDIT-LOG-FILTER-015          | `?format=csv` answers a CSV of every entry the same filters select, newest first and not cut to a page: narrowed by actor, action and a period over a trail longer than one page, it holds each matching entry once and no other, `cursor` and `limit` are not applied, and a member receives 404                                                                                                                                                                                 | ✅     |
| ADMIN-AUDIT-LOG-FILTER-016          | On SQLite as on PostgreSQL, an app that declares its own table named `audit_log` keeps the operator's trail, and that table holds only the app's rows                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-AUDIT-LOG-FILTER-REGRESSION-2 | An admin reads a role change on the trail, unfiltered and by action, on SQLite as on PostgreSQL (regression)                                                                                                                                                                                                                                                                                                                                                                      | ✅     |

### An app table named like the trail (DEC-1685)

The engine keeps the trail under its own namespace, beside the app's tables, so the name `audit_log` stays free for an app to use. An app that declares a table of that name has its own table and its own rows, and the operator's trail keeps every entry (criterion 016).

### Why these criteria are falsifiable

An ignored filter returns the full page, so a test that narrows `items` in
JavaScript before asserting on it passes either way. Every criterion above is
therefore asserted over **the set the API returned**, and every scenario seeds
entries of at least **two** distinct resource types from a single actor — without
that decoy, "returns only X" holds trivially and proves nothing.

ADMIN-AUDIT-LOG-FILTER-002 is the most direct catch: ignoring the filter yields
a non-empty page where the contract requires an empty one.

### Durability Is Part Of The Filter Contract (ADMIN-AUDIT-LOG-FILTER-006)

The filter criteria above are only meaningful over a log that still holds the entries being filtered. The log is durable: a restart removes nothing from it ([`boot-retention.md`](./boot-retention.md)).

ADMIN-AUDIT-LOG-FILTER-006 reads the `audit_log` **table** through `executeQuery` rather than `GET /api/admin/audit-log`, because an API-only assertion could not tell "the rows are gone" from "the reader is filtering them". It also asserts the row is present **before** the restart: the positive control.

### The Trail Reads The Same On Both Engines (ADMIN-AUDIT-LOG-FILTER-007, -008)

On PostgreSQL `audit_log.metadata` is `jsonb` and the driver hands back an object. On SQLite — the default engine of a self-hosted install — the same column is `TEXT` holding the serialised document. The store parses the stored text with the one shared JSON-cell reader (`parseJsonObjectCell`, `src/domain/kernel/sql/sqlite-json-cell.ts`) before the wire schema sees the entry (DEC-488), and the criteria that read entries with details loop both engines, SQLite first. The MCP admin tool (`<app>_admin_audit_log_list`) reads through the same store.

### `reads`: leave out what only records someone looking (`-014`)

`reads=false` leaves out the actions ending `.queried` or `.read`; `reads=true` keeps them; any other value is a 400, as `routine` is on the runs list. **Leaving the parameter out keeps every entry**: API and MCP callers read those entries, and a trail that silently stopped returning them would break them. The console asks for `reads=false` itself.

### `format=csv`: export what the filters select (`-015`)

The list endpoint answers a CSV over the same filters, so an export is the whole selection and not only the rows a grid has loaded:

```
GET /api/admin/audit-log?format=csv&actorId=<id>&action=user.role.changed&from=2026-10-27&to=2026-10-27
```

Every filter of the list applies, with the same AND and the same day rule; `cursor` and `limit` do not, so the file is the whole selection, newest first. The columns are the list's: time, actor email, action, resource type, resource id, result, transport, with a leading `'` on a text cell that would open as a spreadsheet formula, as the records export writes it. The gate is the list's: a member gets 404. Downloading the file is itself recorded as a read.

### Implementation References

- **API Schema**: `src/domain/models/api/admin/audit-log/entry.ts` — `auditLogQuerySchema`
- **Route handler**: `src/presentation/api/admin/audit-log-routes.ts` — `handleGetAuditLog`
- **Query builder**: `src/infrastructure/audit-log/drizzle-store.ts` — `buildAuditWhere`, over the indexed `audit_log.resource_type` column
- **Catalog**: `src/domain/models/api/admin/audit-log/action-catalog.ts` — the canonical action → `resource.type` mapping this filter selects over
- **E2E Spec**: `specs/admin/audit-log/filters.spec.ts`
