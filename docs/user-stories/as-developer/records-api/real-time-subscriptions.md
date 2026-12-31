# Real-Time Subscriptions

> **Feature Area**: Records API / Pages
> **Schema**: `src/domain/models/app/pages/components/system-source.ts` (a `system` read's `pollIntervalMs`); a binding to a table follows it with no key (DEC-1674)
> **API Routes**: `GET /api/tables/:tableSlug/subscribe` (WebSocket upgrade), `GET /api/tables/:tableSlug/subscribe/sse` (SSE fallback), `GET /api/realtime/subscribe` (global WebSocket), `GET /api/users/directory` (carries `online` and `lastSeen` under `auth.presence`)
> **Competitive Research**: Supabase Realtime (PostgreSQL logical replication + WebSocket), Directus WebSocket subscriptions (collection-level subscribe/unsubscribe with field selection), Notion live page updates (transparent background sync)

---

## Overview

Every committed record change is sent to the page clients that may read it. Which refresh a component gets follows from what it is bound to, with no key to declare:

- **A binding to a table** follows its changes: the server pushes them to subscribed clients via WebSocket, with Server-Sent Events as a fallback.
- **A binding to a system endpoint** (`dataSource.system`) has no change feed to follow; `pollIntervalMs` re-reads it on an interval.

### Competitive Analysis

| Platform | Implementation                                           | Pros                                         | Cons                                              |
| -------- | -------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------- |
| Supabase | PostgreSQL logical replication + Elixir WebSocket server | Database-level change capture, very reliable | Requires WAL configuration, Elixir dependency     |
| Directus | WebSocket subscriptions per collection with field select | Field-level granularity, uid-based routing   | No presence, no SSE fallback                      |
| Notion   | Transparent background sync via proprietary protocol     | Seamless UX, automatic conflict resolution   | Closed source, no self-hosted option              |
| NocoDB   | Polling-based with manual refresh button                 | Simple to implement                          | No true real-time, poor UX for collaborative apps |

### Sovrium Approach

- **No key to declare**: a component bound to a table follows it (DEC-1674)
- **Self-Hosted**: Uses PostgreSQL LISTEN/NOTIFY (no external service), WebSocket via Hono upgrade
- **Graceful Degradation**: WebSocket -> SSE -> poll fallback chain managed by connection manager
- **Minimal Dependencies**: No Elixir/Phoenix. Bun native WebSocket support + PostgreSQL LISTEN/NOTIFY

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-002: Poll Mode

**As a** developer,
**I want to** have a component reading a system endpoint read it again on an interval,
**so that** a change made elsewhere shows without a reload; an endpoint has no change feed to follow.

### Configuration Example

```yaml
dataSource:
  system:
    endpoint: /api/admin/users
    rowsKey: users
    pollIntervalMs: 10000 # Re-read every 10 seconds
```

### Acceptance Criteria

| Spec ID          | Criterion                                                                                                                                                         | Status |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-112 | A component reading a system endpoint (`dataSource.system`) with `pollIntervalMs` re-reads it on that interval, so a change made elsewhere shows without a reload | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` (`pollIntervalMs`)

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-003: Real-Time Mode via WebSocket

**As a** developer,
**I want to** enable real-time record change broadcasting via WebSocket,
**so that** page components update instantly when records are created, updated, or deleted.

### API Endpoint

```
GET /api/tables/:tableSlug/subscribe
Upgrade: websocket

# Server sends messages:
{ "type": "change", "event": "insert", "record": { ... } }
{ "type": "change", "event": "update", "record": { ... }, "oldRecord": { ... } }
{ "type": "change", "event": "delete", "recordId": 42 }
{ "type": "heartbeat", "timestamp": "2026-04-05T12:00:00Z" }
```

### Acceptance Criteria

| Spec ID          | Criterion                                                                     | Status |
| ---------------- | ----------------------------------------------------------------------------- | ------ |
| APP-REALTIME-015 | WebSocket endpoint accepts connection at `/api/tables/:tableSlug/subscribe`   | ✅     |
| APP-REALTIME-016 | Server broadcasts `insert` event when a record is created in subscribed table | ✅     |
| APP-REALTIME-017 | Server broadcasts `update` event when a record is updated in subscribed table | ✅     |
| APP-REALTIME-018 | Server broadcasts `delete` event when a record is soft-deleted                | ✅     |
| APP-REALTIME-019 | Insert/update events include full record data (respecting field permissions)  | ✅     |
| APP-REALTIME-020 | Delete events include only `recordId` (not full record)                       | ✅     |
| APP-REALTIME-021 | Server sends heartbeat every 30 seconds to keep connection alive              | ✅     |
| APP-REALTIME-022 | Returns 401 for unauthenticated WebSocket upgrade requests                    | ✅     |
| APP-REALTIME-023 | Returns 404 for non-existent table slug                                       | ✅     |
| APP-REALTIME-024 | Respects field-level read permissions (omits fields user cannot read)         | ✅     |
| APP-REALTIME-025 | Changes from all sources are broadcast (API, admin, direct DB, automations)   | ✅     |

#### Unit-level contracts (DEC-1426, covered by unit tests, not E2E)

- A delivery that throws while a change is being sent closes that one connection and never blocks, delays or drops a later message, on that connection or another.
- A connection's pending deliveries are bounded: when a slow database lets them pass the bound, the connection is closed rather than queued further, and its client reconnects and reads afresh.

### Implementation References

- **API Route**: `src/presentation/api/tables/subscribe-handlers.ts`
- **Infrastructure**: PostgreSQL LISTEN/NOTIFY on record trigger channel

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-004: Subscription Filtering

**As a** developer,
**I want to** receive only changes that match the data source's current filter and sort criteria,
**so that** clients are not flooded with irrelevant change events.

### Acceptance Criteria

| Spec ID          | Criterion                                                                              | Status |
| ---------------- | -------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-026 | Subscriptions apply the `dataSource.filter` to change events server-side               | ✅     |
| APP-REALTIME-027 | Insert events are only sent if new record matches active filter                        | ✅     |
| APP-REALTIME-028 | Update events are sent if record enters OR exits the filter (for add/remove from view) | ✅     |
| APP-REALTIME-029 | Delete events are sent for all deletes in the subscribed table (no filter applied)     | ✅     |
| APP-REALTIME-030 | Client re-sorts the local data set when an update changes a sorted field value         | ✅     |
| APP-REALTIME-031 | Subscription filter is sent as part of the WebSocket handshake message                 | ✅     |

### Implementation References

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: Presence Awareness

**As a** developer,
**I want to** show which users are currently viewing the same page or table,
**so that** teams have awareness of who else is active, reducing accidental conflicts.

### Configuration Example

```yaml
pages:
  - name: Order Management
    path: /orders
    presence: true # Enable presence tracking for this page
    components:
      - type: table
        dataSource:
          table: orders
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-032                   | Page schema accepts `presence: true` to enable presence tracking                                                                                                                                                                                                            | ✅     |
| APP-REALTIME-033                   | Presence is disabled by default when `presence` is not set                                                                                                                                                                                                                  | ✅     |
| APP-REALTIME-034                   | Connected users receive a list of other users currently viewing the page                                                                                                                                                                                                    | ✅     |
| APP-REALTIME-035                   | Presence payload includes user name, avatar URL, and join timestamp                                                                                                                                                                                                         | ✅     |
| APP-REALTIME-035a                  | When the same user holds multiple connections (e.g. two browser tabs), the indicator renders one chip per `user.id` (most recent `joinedAt` wins)                                                                                                                           | ✅     |
| APP-REALTIME-036                   | `join` event is broadcast when a user opens the page                                                                                                                                                                                                                        | ✅     |
| APP-REALTIME-037                   | `leave` event is broadcast when a user navigates away or disconnects                                                                                                                                                                                                        | ✅     |
| APP-REALTIME-038                   | Stale presence entries are automatically cleaned up after 60 seconds                                                                                                                                                                                                        | ✅     |
| APP-REALTIME-039                   | Presence data is scoped per page path (not global)                                                                                                                                                                                                                          | ✅     |
| APP-REALTIME-040                   | Maximum 50 concurrent presence entries per page (oldest evicted)                                                                                                                                                                                                            | ✅     |
| APP-REALTIME-091                   | A member who may not open a page gets the same 404 for its presence as for a path no presence page answers, and learns nothing of who is on it                                                                                                                              | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-2 | Presence follows the page audience                                                                                                                                                                                                                                          | ✅     |
| APP-REALTIME-092                   | On a record page, a member who may not read the record gets the same 404 for its presence as for a path that is no page, and learns nothing of who is on it                                                                                                                 | ✅     |
| APP-REALTIME-093                   | Two people on two different records of the same page do not see each other                                                                                                                                                                                                  | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-3 | Presence on a record page follows the record                                                                                                                                                                                                                                | ✅     |
| APP-REALTIME-094                   | A member demoted to a role the page refuses has her presence stream ended at once, and her colleague is told she left                                                                                                                                                       | ✅     |
| APP-REALTIME-095                   | On a record page, a member whose record moves out of her row-level rule has her presence stream ended at once, and her colleague is told she left                                                                                                                           | ✅     |
| APP-REALTIME-096                   | A member who signs out has her presence stream ended at once, and her colleague is told she left                                                                                                                                                                            | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-4 | Presence on a page ends with the role and the session it was opened with                                                                                                                                                                                                    | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-5 | Presence on a record page ends when the record leaves its reader                                                                                                                                                                                                            | ✅     |
| APP-REALTIME-097                   | A member may hold ten presence streams open at once; her eleventh is refused 429, and another member is not affected                                                                                                                                                        | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-6 | One member cannot hold presence streams past the per-user cap                                                                                                                                                                                                               | ✅     |
| APP-REALTIME-098                   | On SQLite, a member gets the same 404 for the presence of a record a checkbox rule `neq true` hides from her as for a path that is no page, and learns nothing of who is on it                                                                                              | ✅     |
| APP-REALTIME-099                   | On SQLite, a member sees who is on a record a checkbox rule `eq true` shows her                                                                                                                                                                                             | ✅     |
| APP-REALTIME-PRESENCE-REGRESSION-7 | On SQLite, presence on a record page follows a boolean rule as the records API reads it                                                                                                                                                                                     | ✅     |
| APP-REALTIME-107                   | On a record page, a reader gets the same 404 for the presence of a record his list of the table does not return as for a path that is no page, and learns nothing of who is on it                                                                                           | ✅     |
| APP-REALTIME-114                   | Under `auth.presence`, a member shows online to a colleague while one of her pages is open, and offline with her last-seen time once she leaves                                                                                                                             | ✅     |
| APP-REALTIME-115                   | While a member types in a channel composer, a colleague on the channel sees that she is typing, until she sends or stops                                                                                                                                                    | ✅     |
| APP-REALTIME-116                   | An anonymous visitor is sent no presence at all, while a member on the same page is                                                                                                                                                                                         | ✅     |
| APP-REALTIME-117                   | A role outside `visibleTo` reads people without any online status or last-seen time, while a role inside it reads both                                                                                                                                                      | ✅     |
| APP-REALTIME-118                   | On a record page whose route parameter names no column, such as `/shelves/:shelf`, presence is served for the record the page shows by its id, and a shelf that does not exist answers as a path that is no page                                                            | ✅     |
| APP-REALTIME-119                   | On a record page addressed by a column its reader cannot read, such as `/people/:email` with the email read by admins only, presence answers a value a record holds exactly as one no record holds and as a path that is no page, while a reader of that column is admitted | ✅     |

### Presence is shown only to those who may open the page (`-091`)

The rule: **a caller sees presence on a page, and is shown there, only when the page declares `presence: true` and its `access` admits her**. Any other path — a page she may not open, a page without presence, a path that is no page — answers the same 404, and names nobody.

### Presence on a record page follows the record (`-092`, `-093`)

On a page that shows one record (`/orders/:id`), each address is a presence of its own.

The rule: **presence on a record page is the presence of that record** — it is keyed by the address actually open, and served only when the caller may also read that record through the records API (its table's `read`, then its row-level rule). A record she may not read, or one that does not exist, answers exactly as a path that is no page.

The rule: **a missing record and a hidden one take the same reads, in the same order** — for instance one read that both finds the record and evaluates the rule on it — so how long the 404 takes says nothing about which it was.

### On SQLite, presence follows a boolean rule as the records API reads it (`-098`, `-099`)

The rule: **the record a presence stream watches is judged as the records API reads it**, booleans included.

### Presence ends when the access it was granted on ends (`-094` to `-096`)

The rule: **a presence stream ends with the access it was opened on**, as a record subscription's Server-Sent-Events stream does. A change to her role, her groups, her per-record assignments or a ban, a change that moves the record she watches out of her row-level rule, and the end of the session the stream was opened with each end her stream at once; the others on the page receive her `leave`, and a reconnect is judged afresh — `404` without access, `401` without a session.

### Presence on a record page follows the rows a list returns (`-107`)

The rule: **the record a presence stream watches is one the reader's list of its table returns**; any other answers exactly as a path that is no page.

### App-wide presence, last seen and typing (`-114` to `-117`)

Page presence answers "who is on this page or this record". `auth.presence` answers "is this person online anywhere in the app", when she was last seen, and who is typing in a conversation:

```yaml
auth:
  presence:
    visibleTo: [admin, member] # roles that see it; never an anonymous visitor
    lastSeen: true # keep the time each person's last connection closed
    typing: true # carry typing events in conversation frames
```

A person is online while one of her realtime connections is open; `lastSeen` is written when her last connection closes, never per heartbeat. `online` and `lastSeen` are read-only facts on a person resolved from a `user` field (the user directory), filterable and sortable, for a reader whose role is in `visibleTo` only: any other reader receives neither key, and is not told the feature exists. An anonymous visitor receives none of it, whatever `visibleTo` says. Typing events travel over the presence channel of one parent record, throttled to one send every three seconds per person and expiring after six, to readers of that record only. Last seen is personal data: listed in the account export and deleted with the account.

### Implementation References

- **Schema**: `src/domain/models/app/pages/page.ts` (`presence`)
- **Schema**: `src/domain/models/app/auth/presence.ts` (`auth.presence`)

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-006: Conflict Resolution

**As a** developer,
**I want to** handle concurrent edits gracefully with optimistic UI and server-wins resolution,
**so that** users get instant feedback while data integrity is maintained.

### Acceptance Criteria

| Spec ID          | Criterion                                                                                                   | Status |
| ---------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-041 | Client applies optimistic updates immediately on user action                                                | ✅     |
| APP-REALTIME-042 | Server broadcasts the authoritative record state after write completes                                      | ✅     |
| APP-REALTIME-043 | Client reconciles optimistic state with server state (server wins)                                          | ✅     |
| APP-REALTIME-046 | Record `updated_at` is compared to detect stale writes (optimistic locking)                                 | ✅     |
| APP-REALTIME-047 | API returns 409 Conflict when `updated_at` does not match (stale write detected)                            | ✅     |
| APP-REALTIME-102 | A row changed by someone else while the reader has no pending edit on it is redrawn with no conflict notice | ✅     |

#### The conflict notice is about a pending edit (APP-REALTIME-044, -045, -102)

A pending edit is an inline editor the reader has open on a row, with a value typed and not yet saved. The notice "Your pending change … was overwritten by another user" says that such an edit was lost, so it appears only when another writer changes a row on which the reader has one (`-044`). A row the reader is only looking at is redrawn with the new values and nothing else (`-102`): an automation moving a due date, or a colleague editing a record, is not a conflict for someone who was not editing it. The notice names the fields a person edits and never a system timestamp the write moved, such as `updatedAt` (`-045`).

### Implementation References

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-007: Connection Management

**As a** developer,
**I want to** have robust connection management with auto-reconnect, backoff, and fallback,
**so that** real-time features work reliably across network conditions.

### Acceptance Criteria

| Spec ID          | Criterion                                                                                     | Status |
| ---------------- | --------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-048 | Client automatically reconnects on WebSocket disconnection                                    | ✅     |
| APP-REALTIME-049 | Reconnection uses exponential backoff (1s, 2s, 4s, 8s, max 30s)                               | ✅     |
| APP-REALTIME-050 | Client falls back to SSE if WebSocket upgrade fails                                           | ✅     |
| APP-REALTIME-052 | Fallback chain is transparent to the page section (same data refresh behavior)                | ✅     |
| APP-REALTIME-053 | SSE endpoint available at `/api/tables/:tableSlug/subscribe/sse`                              | ✅     |
| APP-REALTIME-054 | SSE sends the same event format as WebSocket (`insert`, `update`, `delete`)                   | ✅     |
| APP-REALTIME-055 | Connection status is exposed to page components (`connected`, `reconnecting`, `disconnected`) | ✅     |
| APP-REALTIME-056 | Maximum 10 concurrent WebSocket connections per authenticated user                            | ✅     |
| APP-REALTIME-057 | Server closes idle connections with no subscriptions after 5 minutes                          | ✅     |

### Implementation References

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008: Records API Subscription Endpoint

**As a** developer,
**I want to** subscribe to table changes programmatically via the Records API,
**so that** external integrations and custom clients can receive real-time updates.

### API Example

```
# WebSocket
GET /api/tables/orders/subscribe
Upgrade: websocket
Cookie: better-auth.session_token=<session-token>

# Initial handshake message from client:
{
  "action": "subscribe",
  "filter": [{ "field": "status", "operator": "eq", "value": "processing" }],
  "fields": ["id", "customer", "total", "status"]
}

# Unsubscribe:
{ "action": "unsubscribe" }
```

The subscription endpoints are auth-gated like every other `/api/*` route, and the **session
cookie** (`better-auth.session_token`, issued by `/api/auth/sign-in/email`) is the only
credential form Sovrium accepts on that surface, for the WebSocket upgrade and for the
`/subscribe/sse` fallback alike. An `Authorization: Bearer` token authenticates **nothing**
here: an upgrade carrying it is refused with `401` rather than completing the handshake.

A non-browser client must therefore send the cookie explicitly — most WebSocket libraries
expose a `headers` option on the handshake for exactly this.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                               | Status |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-058          | Subscription handshake accepts optional `filter` array                                                                                                                                                                                  | ✅     |
| APP-REALTIME-059          | Subscription handshake accepts optional `fields` array for field selection                                                                                                                                                              | ✅     |
| APP-REALTIME-060          | Client can send `unsubscribe` action to stop receiving events                                                                                                                                                                           | ✅     |
| APP-REALTIME-061          | Server confirms subscription with `{ "type": "subscribed", "table": "..." }`                                                                                                                                                            | ✅     |
| APP-REALTIME-062          | Server confirms unsubscription with `{ "type": "unsubscribed" }`                                                                                                                                                                        | ✅     |
| APP-REALTIME-063          | Multiple subscriptions on the same connection are multiplexed via `uid`                                                                                                                                                                 | ✅     |
| APP-REALTIME-064          | Each subscription can have independent filters and field selections                                                                                                                                                                     | ✅     |
| APP-REALTIME-065          | Rate limit: maximum 100 change events per second per connection                                                                                                                                                                         | ✅     |
| APP-REALTIME-REGRESSION   | Full real-time subscription workflow                                                                                                                                                                                                    | ✅     |
| APP-REALTIME-066          | A member whose read grant comes from a `user_access` role is admitted to the subscription of a row-rule table, as the records API admits her                                                                                            | ✅     |
| APP-REALTIME-067          | A subscriber receives the changes of the rows the table's row-level read rule shows them, and never a change of a row it hides                                                                                                          | ✅     |
| APP-REALTIME-131          | When an update takes a row out of a subscriber's row-level read rule, each of her connections receives a bare delete of its id and only the writing session its mutation id, while a reader who still reads the row receives the update | ✅     |
| APP-REALTIME-REGRESSION-2 | A subscription admits and delivers exactly what the records API reads                                                                                                                                                                   | ✅     |
| APP-REALTIME-100          | On SQLite, editing a row a checkbox rule `neq true` hides sends the subscriber nothing, not even a delete of its id                                                                                                                     | ✅     |
| APP-REALTIME-101          | On SQLite, editing a row a checkbox rule `eq true` shows reaches the subscriber as an update carrying its previous version                                                                                                              | ✅     |
| APP-REALTIME-REGRESSION-6 | On SQLite, a subscription delivers exactly the changes a boolean rule shows, as the records API reads it                                                                                                                                | ✅     |
| APP-REALTIME-103          | A reader a table admits to no row is refused its subscription, over SSE and over a WebSocket, exactly as for a table that does not exist                                                                                                | ✅     |
| APP-REALTIME-104          | Over SSE, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row                                                                                      | ✅     |
| APP-REALTIME-105          | Over a WebSocket, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row                                                                              | ✅     |
| APP-REALTIME-108          | A change reaching a reader who reads a count over a link narrowed by her grants carries no stored figure of that count, neither on the record nor on its previous version                                                               | ✅     |
| APP-REALTIME-109          | Over SSE, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row, on the record and on its previous version                                                                          | ✅     |
| APP-REALTIME-110          | Over a WebSocket, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row, on the record and on its previous version                                                                  | ✅     |
| APP-REALTIME-111          | On a table with a row-level rule, a role a reader holds through a grant on a row of another table opens no field of its changes that her list of the table does not return                                                              | ✅     |

A subscription answers to the records API's read rules on both ends: it admits exactly the callers a
list of the table admits (their groups and, on a table with a row-level rule, their `user_access`
roles), and it delivers a change only when the changed row passes the subscriber's row-level read
rule. A row that leaves their view arrives as a delete of its id, never with its fields, on every connection of the person it left (`-131`): a hand-over under "assignee is me" reaches her other tab and her other device as a delete too, and only the session that made the write receives its mutation id.
Decision: DEC-240.

**On SQLite, a boolean rule (`-100`, `-101`).** The rule: **both rows of a change are judged as the records API reads them**, booleans included.

**The rows a list returns (`-103` to `-105`).** The rule: **a subscription opens on, and carries, exactly the rows a list of the table returns its reader** — no admitted row answers as a table that does not exist, and a reader admitted to the rows a grant names receives the changes of those rows only.

### Implementation References

- **API Route**: `src/presentation/api/tables/subscribe-handlers.ts`
- **API Schema**: `src/domain/models/api/realtime/realtime.ts`

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009: Grant Revocation

**As a** developer running an app whose people change roles, lose access or leave,
**I want to** have an open subscription stop delivering the moment its subscriber's access changes,
**so that** withdrawing someone's access to a table also withdraws its live stream, not only its next page load.

A subscription is judged when it opens: whether the caller may read the table, which columns they
may read, and what their row-level rule shows them. A change to any of those afterwards closes the
subscriber's open connections, and the client reconnects and is judged again at the handshake:

- **Through the engine's own doors, at once.** Setting a user's role, banning them, changing their
  group memberships, removing them from the organisation, deleting or renaming a group they belong
  to, granting them a `user_access` role, revoking their sessions and erasing their account each
  close that user's live connections. A WebSocket is closed with code `4001`
  (`REALTIME_TRANSPORT_CONFIG.grantChangedCloseCode`); an SSE stream simply ends, and the browser's
  `EventSource` reconnects on its own.
- **A connection ends with its session.** Signing out, a revoked session, a ban and an expired
  session close the connections that session opened — and only those, so the same person's other
  devices keep theirs. A WebSocket is closed with code `4401`
  (`REALTIME_TRANSPORT_CONFIG.sessionEndedCloseCode`): a reconnect would be refused with `401`, so
  the client signs in again instead of retrying.
- **Outside them, within 30 seconds.** A grant changed directly in the database is caught by a
  re-judgement of every open connection each `grantRecheckIntervalMs` (30 s): a connection whose
  grant now reads differently is closed the same way, and one whose session has expired or no
  longer exists is closed as a session end. An SSE stream is in any case never older than
  its 25-second lifetime.
- **A refused handshake says nothing about the table.** It answers exactly as a table that does not
  exist — the same `404` and the same body — including when the grants cannot be read.

**A plain read follows the same rule, on the very next request.** The engine remembers who a
signed-in reader is between her requests, so a repeat read does not look her up again, and it
still forgets her the moment anything about her access changes, whoever made the change: the
engine, an automation, or an operator writing directly in the database. Her next read after the
change is judged on the new facts:

- **Withdrawn access answers as a missing table.** A demoted role, leaving a group, a renamed or
  deleted group, an assignment (`user_access`) removed, re-roled or moved to another record: the
  next read answers `404`, exactly as for a table that does not exist, or lists only the rows the
  new facts admit. A change her row rules compare, such as her email, applies the same way.
- **An ended session answers `401`.** Signing out, sessions revoked, a session deleted in the
  database, and a session reaching its expiry, even when nothing was written at that moment.
- **A ban in force refuses every request**, with `401`, whatever wrote it, even when her session
  row is still there. A ban with an end date lapses on its own: her next request after that date
  is admitted again with the session she still holds.
- **What a direct database write guarantees.** A write to the account, group, membership,
  assignment or session tables is seen on her next request, on PostgreSQL and on SQLite. A bulk
  load that switches database triggers off (a restore with triggers disabled, a PostgreSQL session
  in replica mode) is seen within five minutes at most; restart the server after such a load to
  apply it at once.
- **What it costs.** When nothing about her changed, knowing who she is costs one statement: a
  read of one record issues at most 2 SQL statements, a page of a table's records at most 3 (its
  rows and its total).

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                            | Status |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-068          | A WebSocket subscriber whose role is demoted is disconnected with the grant-changed code and receives no later change                                                                                                | ✅     |
| APP-REALTIME-069          | An SSE subscriber whose role is demoted has the stream ended at once and receives no later change                                                                                                                    | ✅     |
| APP-REALTIME-070          | A WebSocket subscriber who is banned is disconnected with the session-ended code and receives no later change                                                                                                        | ✅     |
| APP-REALTIME-071          | A WebSocket subscriber whose `user_access` grant is removed outside the engine is disconnected at the next grant re-check                                                                                            | ✅     |
| APP-REALTIME-072          | A refused subscription handshake answers exactly as a missing table, even when the grant store cannot be read                                                                                                        | ✅     |
| APP-REALTIME-REGRESSION-3 | A live subscription is closed when the subscriber's grant changes                                                                                                                                                    | ✅     |
| APP-REALTIME-083          | A WebSocket subscriber who signs out is disconnected with the session-ended code, while the socket of her other session stays open                                                                                   | ✅     |
| APP-REALTIME-084          | An SSE subscriber who signs out has the stream ended at once and receives no later change                                                                                                                            | ✅     |
| APP-REALTIME-085          | A WebSocket subscriber whose session expires is disconnected with the session-ended code at the next re-check                                                                                                        | ✅     |
| APP-REALTIME-086          | A WebSocket subscriber whose session is deleted outside the engine is disconnected with the session-ended code at the next re-check                                                                                  | ✅     |
| APP-REALTIME-087          | An SSE reconnect carrying an expired session is refused for want of a session                                                                                                                                        | ✅     |
| APP-REALTIME-088          | A WebSocket subscriber removed from the organisation is disconnected with the grant-changed code at once                                                                                                             | ✅     |
| APP-REALTIME-089          | Deleting a group disconnects its members' WebSockets with the grant-changed code at once                                                                                                                             | ✅     |
| APP-REALTIME-090          | Renaming a group disconnects its members' WebSockets with the grant-changed code at once, and the reconnect is judged under the new name                                                                             | ✅     |
| APP-REALTIME-REGRESSION-5 | A live subscription ends with the session it opened with, and every group change closes it at once                                                                                                                   | ✅     |
| APP-REALTIME-106          | A WebSocket subscriber whose grant on the one row he may read is removed outside the engine is disconnected at the next grant re-check and receives no later change                                                  | ✅     |
| APP-REALTIME-120          | A reader demoted through the engine is refused on her very next read, and admitted on the very next read once promoted back                                                                                          | ✅     |
| APP-REALTIME-121          | A reader taken off a group through the engine is refused on her very next read of what the group reads                                                                                                               | ✅     |
| APP-REALTIME-122          | A reader banned through the engine has her very next read refused for want of a session                                                                                                                              | ✅     |
| APP-REALTIME-123          | A ban written directly in the database refuses her very next read though her session remains, and once the ban lapses her next read is admitted with nothing written                                                 | ✅     |
| APP-REALTIME-124          | A reader whose sessions are revoked through the engine is refused on her very next read                                                                                                                              | ✅     |
| APP-REALTIME-125          | A session that reaches its expiry, with nothing written, refuses the very next read                                                                                                                                  | ✅     |
| APP-REALTIME-126          | An assignment granted, moved to another record or removed through the engine takes effect on the reader's very next read                                                                                             | ✅     |
| APP-REALTIME-127          | On PostgreSQL, every change an operator writes directly in the database takes effect on the reader's very next read                                                                                                  | ✅     |
| APP-REALTIME-128          | On SQLite, every change an operator writes directly in the database takes effect on the reader's very next read                                                                                                      | ✅     |
| APP-REALTIME-129          | A repeat read with nothing changed about the reader costs one statement to know who she is, on PostgreSQL and SQLite                                                                                                 | ✅     |
| APP-REALTIME-130          | A WebSocket subscriber whose stored role becomes one the app does not declare is disconnected at the next grant re-check and receives no later change, as the records API already answers her as for a missing table | ✅     |
| APP-REALTIME-133          | A WebSocket subscriber whose record leaves a read rule using `contains` on a list, or one following a relationship, is disconnected at the next grant re-check and receives no later change                          | ✅     |

Decisions: DEC-243, DEC-245, DEC-1665, DEC-1666.

**A plain read and the remembered reader (`-120` to `-129`).** The engine remembers the reader between requests and forgets her on any change to her access, whoever writes it.

**A role the app no longer declares (`-130`).** The rule: **a stored role the app does not declare grants nothing on every path**, the re-check included, so the change closes the connection like any other change to the grant.

**The rows a subscriber is admitted to (`-106`).** The rule: **the rows a subscriber is admitted to are part of what the re-check compares**, so a change to them closes the connection like any other change to the grant.

### Implementation References

- **API Route**: `src/presentation/api/tables/subscribe-handlers.ts`
- **Connection registry**: `src/infrastructure/realtime/connection-counter.ts`
- **API Schema**: `src/domain/models/api/realtime/realtime.ts`

---

## US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010: Change Completeness

**As a** developer building a live grid, board or dashboard,
**I want to** have every committed change to the rows my users may read reach their subscription, whichever door wrote it,
**so that** the screen never silently drifts from the table.

A change is announced whether it comes from a single-record route, a batch, an upsert, a restore
from the trash, a form submission, an automation step, a cascade from a related record's delete or
the AI write-back:

- **One `change` event per row**, of the same shape as a single-record write's, judged for each
  subscriber exactly as one is — their row-level read rule, their filter, their readable columns. A
  restored record arrives as an `insert`; an upsert announces an `insert` for each new row and an
  `update` for each matched one.
- **A large write is one resync.** A write that changes more rows of a table than
  `maxChangeEventsPerWrite` (100) is announced as a single `{ "type": "resync", "table": "…",
"reason": "bulk-change" }` instead of one event per row. It carries no row; a subscriber receives
  it when at least one of the changed rows passes their row-level read rule, and answers it by
  reading the table again.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                         | Status |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-REALTIME-073          | A batch create announces one insert per created row                                                                                                               | ✅     |
| APP-REALTIME-074          | A batch update announces one update per changed row                                                                                                               | ✅     |
| APP-REALTIME-075          | A batch delete announces one delete per removed row                                                                                                               | ✅     |
| APP-REALTIME-076          | Restoring a record from the trash announces it as an insert                                                                                                       | ✅     |
| APP-REALTIME-077          | An upsert announces an insert for each new row and an update for each matched row                                                                                 | ✅     |
| APP-REALTIME-078          | A form submission announces the row it creates                                                                                                                    | ✅     |
| APP-REALTIME-079          | A row an automation step writes is announced like any other                                                                                                       | ✅     |
| APP-REALTIME-080          | Rows a cascading delete removes are announced on their own table                                                                                                  | ✅     |
| APP-REALTIME-081          | Each row of a batch is judged against the subscriber's row-level read rule                                                                                        | ✅     |
| APP-REALTIME-082          | A write of more than one hundred rows is announced as a single resync                                                                                             | ✅     |
| APP-REALTIME-132          | An update that changes only a record's many-to-many links announces one update of that record, carrying the values it computes from its links as they stand after | ✅     |
| APP-REALTIME-REGRESSION-4 | Every write a subscriber could see reaches the subscription                                                                                                       | ✅     |

Decision: DEC-243.

### Implementation References

- **Publisher**: `src/infrastructure/realtime/record-change-publisher.ts`
- **API Schema**: `src/domain/models/api/realtime/realtime.ts` (`realtimeResyncEventSchema`)

---

## Realtime API Schema Contract

All realtime messages (WebSocket frames and SSE `data:` events use the
**identical** format) are validated against the Effect Schema definitions in
`src/domain/models/api/realtime/realtime.ts`. The discriminated union
`realtimeMessageSchema` (discriminator: `type`) enumerates every message a
transport connection can carry.

| Schema                           | `type`              | Purpose                                                                                  |
| -------------------------------- | ------------------- | ---------------------------------------------------------------------------------------- |
| `realtimeChangeEventSchema`      | `change`            | `insert` / `update` / `delete` mutation; `record` / `oldRecord` use `{ id, fields }`     |
| `realtimeConflictEventSchema`    | `conflict`          | Concurrent edit overwrote a pending optimistic change — drives the conflict toast        |
| `realtimeResyncEventSchema`      | `resync`            | One write changed more than `maxChangeEventsPerWrite` rows — read the table again        |
| `realtimeHeartbeatSchema`        | `heartbeat`         | Keep-alive emitted every `heartbeatIntervalMs`                                           |
| `realtimeSubscribedSchema`       | `subscribed`        | Handshake confirmation; echoes resolved `filter` / `fields` / `subscriptionId`           |
| `realtimeUnsubscribedSchema`     | `unsubscribed`      | Unsubscription confirmation                                                              |
| `realtimePresenceJoinSchema`     | `join`              | A user opened a `presence: true` page                                                    |
| `realtimePresenceLeaveSchema`    | `leave`             | A user navigated away / disconnected / was reaped (scoped by `pagePath`)                 |
| `realtimePresenceSyncSchema`     | `presence-sync`     | Full presence snapshot sent once on join                                                 |
| `realtimeConnectionStatusSchema` | `connection-status` | Transport connectivity exposed via `data-connection-status` (`connected`/`reconnecting`) |

**Supporting schemas:**

- `realtimeRecordPayloadSchema` — `{ id, fields }` record payload, mirroring
  the Records API response envelope so a `change` event applies to a
  data-bound cache with no shape translation. `fields` is already
  field-permission filtered server-side.
- `subscriptionHandshakeSchema` — the `{ table, subscriptionId?, filter?, fields? }`
  handshake a client sends when opening a transport connection.
- `webSocketTransportConfigSchema` + `REALTIME_TRANSPORT_CONFIG` — frozen
  protocol constants shared by client and server: `reconnectBackoffMs`
  `[1000, 2000, 4000, 8000]`, `maxReconnectDelayMs` `30000`,
  `heartbeatIntervalMs` `30000`, `maxConnectionsPerUser` `10`,
  `idleConnectionTimeoutMs` `300000`, `presenceStaleTimeoutMs` `60000`,
  `maxPresenceEntriesPerPage` `50`, `maxChangeEventsPerWrite` `100`,
  `grantRecheckIntervalMs` `30000`, `grantChangedCloseCode` `4001`.

### Optimistic Locking Contract

A record `PATCH` may carry a top-level `updatedAt` token
(`updateRecordRequestSchema`). When present, the server compares it against
the stored `updated_at` column and rejects a divergent (stale) write with
`409 Conflict`. Tables that participate in optimistic locking declare an
`updated-at` system field (`type: 'updated-at'`) so the column auto-bumps on
every write — a plain `datetime` field is user-editable and is NOT
auto-managed.

---

## Regression Tests

| Spec ID                 | Workflow                              | Status |
| ----------------------- | ------------------------------------- | ------ |
| APP-REALTIME-REGRESSION | Full real-time subscription lifecycle | `[x]`  |

---

## Coverage Summary

| User Story                                 | Title                        | Spec Count            | Status   |
| ------------------------------------------ | ---------------------------- | --------------------- | -------- |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-002 | Poll Mode                    | 1                     | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-003 | Real-Time Mode via WebSocket | 11                    | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-004 | Subscription Filtering       | 6                     | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005 | Presence Awareness           | 10                    | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-006 | Conflict Resolution          | 7                     | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-007 | Connection Management        | 10                    | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008 | Records API Subscription     | 9                     | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-009 | Grant Revocation             | 13                    | Complete |
| US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010 | Change Completeness          | 10                    | Complete |
| **Total**                                  |                              | **74 + 1 regression** |          |

---

## Cross-Feature Dependencies

- **Pages**: every data-bound component follows the table it is bound to
- **Records API**: each committed write is published to the subscription server
- **Automations**: a row an automation step writes is announced like any other
- **Auth**: a subscription requires a valid session, and field-level permissions filter what it carries

---

## Inspiration Sources

- [Supabase Realtime Architecture](https://supabase.com/docs/guides/realtime/architecture) -- PostgreSQL logical replication + WebSocket broadcast
- [Supabase Presence](https://supabase.com/docs/guides/realtime/presence) -- Channel-based presence tracking with join/leave/sync events
- [Directus Real-Time Subscriptions](https://directus.io/docs/guides/realtime/subscriptions) -- Collection-level WebSocket subscribe/unsubscribe with field selection and uid multiplexing
