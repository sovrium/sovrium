# US-ADMIN-AGENTS-CONVERSATIONS: Browse an agent's conversation history

> **Feature Area**: Admin Dashboard API — Agents & Conversations
> **Schemas**:
>
> - API conversations — `src/domain/models/api/admin/agents/conversations.ts`
> - API shared (cursor) — `src/domain/models/api/cursor-pagination.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`agent.conversation.list.queried` / `agent.conversation.detail.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/agents/:name/conversations`
> - `GET /api/admin/agents/:name/conversations/:id`
>
> **E2E Specs**: `specs/admin/agents/conversations.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Agents **Conversations** page (`/_admin/conversations`) — the actual conversation threads an agent held.

---

## Overview

The **Agents Conversations** read endpoint family — a ChatGPT-style conversation
history viewer. This is the Agents **Conversations** page (`/_admin/conversations`),
answering _"what did the agent actually say"_. An operator opens an agent, sees
its conversation list,
clicks a thread, and reads the full transcript — the same mental model as
ChatGPT's conversation sidebar + message pane.

### Why this is its own story

The Agents Analytique tab (`metrics.ts`) reports aggregate counters. It does NOT
expose the conversation content. Reviewing what an agent actually told customers
— for quality, for a complaint, for a compliance/GDPR review — is a separate,
higher-volume, PII-bearing read with its own list + detail shape. So it earns a
dedicated endpoint family (a cursor-paginated list + a transcript detail) rather
than bloating the metrics rollup.

### Data source: the durable AI memory store (`system.ai_conversations` + `system.ai_messages`)

Every chat turn an agent holds is persisted by the durable AI memory store's
`recordTurn` writer into two `system`-schema tables (Drizzle:
`src/infrastructure/database/drizzle/schema/ai.ts` (postgres) +
`schema-sqlite/ai.ts` (sqlite)), keyed by `(userId, sessionId)` and **stamped
with `agent_name`** when an agent drives the chat. The columns this family
projects:

**`ai_conversations` → list item:**

| Column       | Item field       | Notes                                                 |
| ------------ | ---------------- | ----------------------------------------------------- |
| `id`         | `id`             | uuid PK — the detail-route segment + cursor tie-break |
| `title`      | `title`          | Auto-generated from the first user message (nullable) |
| `session_id` | `sessionId`      | Durable-store thread key (nullable)                   |
| (join)       | `messageCount`   | `COUNT(ai_messages.id)` for the conversation          |
| `updated_at` | `lastActivityAt` | The list-order + cursor-seek column                   |
| `created_at` | `createdAt`      | ISO 8601 (timestamptz on PG, timestamp_ms on SQLite)  |

**`ai_messages` → transcript message:**

| Column        | Item field   | Notes                                               |
| ------------- | ------------ | --------------------------------------------------- |
| `id`          | `id`         | Message PK                                          |
| `role`        | `role`       | `user` \| `assistant` \| `tool`                     |
| `content`     | `content`    | Raw chat text (may be empty for a pure tool turn)   |
| `status`      | `status`     | `complete` \| `incomplete` (interrupted stream)     |
| `model`       | `model`      | Model that produced an assistant turn (nullable)    |
| `token_count` | `tokenCount` | Token count for the turn (nullable)                 |
| `tool_calls`  | `toolCalls`  | Structured tool-call payload (jsonb/json, nullable) |
| `created_at`  | `createdAt`  | The chronological message-order column              |

### A cross-user, agent-scoped read

`AiMemoryRepository` reads PER-USER (`(userId, sessionId)`-keyed) —
it serves the chatting user their own history. This admin endpoint is the
**inverse**: a CROSS-USER, AGENT-SCOPED read (every user's conversations for one
agent, scoped by the `agent_name` column). It needs cursor pagination, a date
window, and a message-count annotation — none of which the per-user memory port exposes. So it has its own `AdminAgentConversationsRepository`.

### PII posture (S4) — shape, do not leak

This is PII-bearing data (customer conversations). The response is shaped EXCLUSIVELY via the `agents/conversations.ts` schemas — the single choke point. A conversation names its person by `userId` and display name, never by email (`-029`, `-032`). The list item deliberately **omits**:

- **`agentId`** — the column is unused by writers; `agent_name` is the
  meaningful agent key.
- **`metadata`** — internal store bookkeeping, never operator-facing.

The transcript message omits **`conversationId`** (it is the request path
segment, not a response field). Every response is shaped by a schema, never returned as a raw DB row.

### No `_admin` envelope

A conversation / message has **no public counterpart** (chat history is never
publicly listed), so there is nothing to be a superset of (ADR-012 D3 envelope
rationale, same as the bucket-file item). Both the list item and the message are
**flat admin-only projections**.

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven platform must let operators answer "what is
my AI agent actually telling my customers?" without shelling into the database or
running raw SQL against the memory store. The Agents Analytique tab answers "how
much did it run"; this endpoint answers "show me the threads — let me read what
it said, find the bad answer, and document it for the review." It is the
operator's hands-on agent-quality + compliance surface.

---

## US-ADMIN-AGENTS-CONVERSATIONS: Browse an agent's conversation history

> **Three personas** — same endpoint family, three role contexts. RBAC tiers
> set by ADR-012: `admin`, `operator`, and `auditor` may all read; `member` and
> unauthenticated callers get an anti-enumeration 404.

**As a** Sovrium admin, **I want to** browse every conversation an agent held —
newest-first, with each thread's title, session, message count, and last
activity — **so that** I can review what my AI agent is doing across all my users
without opening a database client.

**As a** Sovrium operator, **I want to** open a conversation and read its full
transcript (every user / assistant / tool message in order, with the model and
token usage) **so that** I can investigate a specific exchange — a complaint, a
hallucinated answer, an interrupted stream — and decide whether the agent's
config needs tuning.

**As a** Sovrium auditor, **I want to** window the conversation list to a date
range and enumerate every thread in it **so that** my SOC2 / GDPR documentation
reflects exactly what AI-generated content was produced during the audit window.

### API Contract

| Endpoint                                    | Method | Auth             | Query                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------- | ------ | ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/agents/:name/conversations`     | GET    | admin / operator | `?cursor`, `?limit`, `?from`, `?to`, `?period`, `?userId`, `?q`, `?format` | Returns `AgentConversationsListResponse` — `{ items: AgentConversationListItem[], nextCursor }`. Cursor-paginated (opaque base64, `limit` default 50 / max 200), NEWEST-FIRST by `lastActivityAt` (cursor tie-break on `id`). Optional `from`/`to` ISO bounds filter on `lastActivityAt`. Cross-user, agent-scoped by `agent_name`. Anti-enum 404 for an unknown `:name` (`hasAgent`) or any non-admin tier. Emits `agent.conversation.list.queried` (severity `info`, `resource.type === 'agent'`) once on success. |
| `/api/admin/agents/:name/conversations/:id` | GET    | admin / operator | —                                                                          | Returns `AgentConversationDetailResponse` — `{ conversation: AgentConversationHeader, messages: AgentConversationMessage[] }`, messages ordered chronologically (`createdAt` asc). Anti-enum 404 if the agent is unknown OR the conversation id does not belong to that agent OR no such conversation exists. Emits `agent.conversation.detail.queried` (severity `info`, `resource.type === 'agent'`) once on success.                                                                                              |

### How a conversation enters the list

The per-agent chat endpoint `POST /api/agents/:name/chat` persists each turn to the SAME durable store this list reads — `system.ai_conversations` / `system.ai_messages`, stamped with `agent_name`. The store upserts conversation rows by `(userId, sessionId)`, so each new conversation carries a fresh unique `sessionId` (`-010`, `-011`). The console page itself is a record of what users said and offers no composer (`-012`).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-AGENTS-CONV-001          | `admin` role receives 200 with the canonical list shape (`items` of `{ id, title, sessionId, messageCount, lastActivityAt, createdAt }` + `nextCursor`), ordered NEWEST-FIRST by `lastActivityAt`, with correct per-item `messageCount`                                                                                 | ✅     |
| APP-ADMIN-AGENTS-CONV-002          | Cursor pagination works: `?limit=2` returns two items plus a non-null `nextCursor`; passing it back returns the next page with distinct conversation ids                                                                                                                                                                | ✅     |
| APP-ADMIN-AGENTS-CONV-003          | The `?from`/`?to` ISO date window filters the list by `lastActivityAt`: a March-only window returns the March conversation and excludes the January and May ones                                                                                                                                                        | ✅     |
| APP-ADMIN-AGENTS-CONV-004          | The list is CROSS-USER (conversations from multiple users surface, not scoped to the calling admin) but AGENT-SCOPED (a sibling agent's conversation does NOT leak)                                                                                                                                                     | ✅     |
| APP-ADMIN-AGENTS-CONV-005          | The detail endpoint returns the conversation header plus its messages ordered chronologically (`createdAt` asc), each message carrying `role`, `content`, `status`, `model`, `tokenCount`, and `toolCalls`                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-006          | An unknown `:name` (an agent the app does not declare) returns 404 on both the list and detail endpoints (anti-enumeration via `hasAgent`)                                                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-007          | A conversation id that belongs to a DIFFERENT agent (or does not exist) returns 404 on the detail endpoint. Agent ownership is enforced, with no cross-agent transcript leak                                                                                                                                            | ✅     |
| APP-ADMIN-AGENTS-CONV-008          | Unauthenticated and `member`-role callers receive 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                | ✅     |
| APP-ADMIN-AGENTS-CONV-009          | The list call emits exactly ONE `agent.conversation.list.queried` row and the detail call emits exactly ONE `agent.conversation.detail.queried` row (one emit per call), both with `resource.type === 'agent'`                                                                                                          | ✅     |
| APP-ADMIN-AGENTS-CONV-010          | Starting a conversation (a chat round-trip on `POST /api/agents/:name/chat` with a fresh `sessionId`) persists to the same store the admin list reads, so the new conversation surfaces in the list, titled from the first message, `messageCount` 2, transcript readable (no new endpoint needed)                      | ✅     |
| APP-ADMIN-AGENTS-CONV-011          | Each "new conversation" uses a DISTINCT `sessionId`, yielding DISTINCT listed rows (the store upserts conversations by `(userId, sessionId)`, so the composer must mint a fresh session per conversation)                                                                                                               | ✅     |
| APP-ADMIN-AGENTS-CONV-012          | The Conversations page for one agent (`/_admin/conversations/{name}`) is a record of what users said: it offers no "New conversation" control, no agent picker and no message box. On a wide screen the newest listed conversation opens with the page, marked current in the list, and its transcript reads read-only. | ✅     |
| APP-ADMIN-AGENTS-CONV-013          | A conversation held with the agent outside the console (a chat round-trip on `POST /api/agents/:name/chat`) appears in that agent's list the next time the page is opened, titled from its first message, and opens on its transcript                                                                                   | ✅     |
| APP-ADMIN-AGENTS-CONV-014          | `?q=` finds a conversation whose title matches even when it lies BEYOND the 200-row window the viewer loads: the search runs over the whole store, not over the window the client holds                                                                                                                                 | ✅     |
| APP-ADMIN-AGENTS-CONV-015          | `?q=` matches `sessionId` as well as `title`; a term matching neither returns zero rows, never the unfiltered list                                                                                                                                                                                                      | ✅     |
| APP-ADMIN-AGENTS-CONV-016          | Search composes with the `from`/`to` window (AND) and with the cursor: a page is a page of MATCHES and the cursor walks only the match stream                                                                                                                                                                           | ✅     |
| APP-ADMIN-AGENTS-CONV-017          | Search stays scoped to the agent in the path (a sibling agent's matching thread does not leak); matching is case-insensitive; the applied term is echoed as `appliedQuery`                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-018          | An over-length term is rejected with 400 rather than truncated; a non-admin caller still receives 404 (never 403) when `?q=` is present                                                                                                                                                                                 | ✅     |
| APP-ADMIN-AGENTS-CONV-019          | A term matching no conversation renders the NO-MATCH state naming the term (`No conversation matches “{query}”`) with its Reset affordance. It never renders the "No conversations yet" empty state, which would tell an operator holding threads that no user has ever talked to their agents                          | ✅     |
| APP-ADMIN-AGENTS-CONV-020          | With no conversation at all and no term typed, the empty state still stands ("Conversations appear here once a user talks to this agent") and no search answer is claimed.                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-021          | Reset from the no-match state clears the term AND restores the unfiltered list (a Reset that cleared the box without re-reading would leave the operator with an empty list and nothing left to undo)                                                                                                                   | ✅     |
| APP-ADMIN-AGENTS-CONV-022          | Through the SURFACE: the search box finds a thread lying beyond the 200-row window the viewer loads. It is the UI counterpart of CONV-014, with the needle proven unreachable before typing                                                                                                                             | ✅     |
| APP-ADMIN-AGENTS-CONV-023          | The search box stays inside the agent in the URL: a sibling agent's matching thread never surfaces, proven against that thread being findable by the same term on its own page                                                                                                                                          | ✅     |
| APP-ADMIN-AGENTS-CONV-REGRESSION   | Operator starts a conversation (chat round-trip → listed conversation), then browses an agent end-to-end: list conversations (cross-user, agent-scoped, newest-first), window by date, walk a cursor page, open a transcript, and find both `agent.conversation.*.queried` audit entries                                | ✅     |
| APP-ADMIN-AGENTS-CONV-024          | The System Agent's list surfaces conversations created through `/api/ai/chat`, which no declared agent claims (`agent_name IS NULL`)                                                                                                                                                                                    | ✅     |
| APP-ADMIN-AGENTS-CONV-025          | Each agent's list holds only its own conversations: a sibling agent's and the unclaimed ones are ABSENT, and the System Agent's list holds the unclaimed thread ALONE (a scoped view, not an "everything" view)                                                                                                         | ✅     |
| APP-ADMIN-AGENTS-CONV-026          | A conversation belonging to the System Agent returns 404 when requested under a declared agent, and the reverse. Each id resolves under its own agent first, so the 404 means "wrong owner" rather than "no such row"                                                                                                   | ✅     |
| APP-ADMIN-AGENTS-CONV-027          | An app declaring no agents has no Conversations destination (the built-in System Agent alone does not make one), so `/_admin/conversations` and `/_admin/conversations/system` answer 404, like any undeclared address, and the sidebar offers no Conversations row                                                     | ✅     |
| APP-ADMIN-AGENTS-CONV-028          | The System Agent's page heading carries its own description for screen readers (Sovrium's own assistant for this app, which reads the config and records to answer questions and never changes them) in English and, once the operator chooses French, in French; a declared agent's page keeps the generic description | ✅     |
| APP-ADMIN-AGENTS-CONV-029          | Each conversation in the list names the person who held it by `userId` and `userName`, their display name, never their email, so two people's threads with the same agent can be told apart                                                                                                                             | ✅     |
| APP-ADMIN-AGENTS-CONV-030          | `?userId=` narrows the list to the conversations one person held, AND-combined with the window, `q` and the cursor; an id that holds no conversation answers an empty page                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-031          | Through the SURFACE: a Person select in the control row above the viewer narrows the conversation list to the threads one person held, chosen by display name; clearing it brings every person's threads back                                                                                                           | ✅     |
| APP-ADMIN-AGENTS-CONV-032          | A conversation read names the person who held it by `userId` and `userName`, and never that person's email                                                                                                                                                                                                              | ✅     |
| APP-ADMIN-AGENTS-CONV-033          | `?period=7d`, `30d` or `90d` keeps the conversations active within that many days of now, AND-combined with the other filters, and any other value is refused with 400                                                                                                                                                  | ✅     |
| APP-ADMIN-AGENTS-CONV-034          | `?format=csv` answers every matching conversation as a CSV download (title, person, messages, started, last activity) and no message text                                                                                                                                                                               | ✅     |
| APP-ADMIN-AGENTS-CONV-035          | A turn that ran a tool stores the call: its id, name, outcome, table and row count, never its arguments or result. The console read labels its table, and the person's export lists it                                                                                                                                  | ✅     |
| APP-ADMIN-AGENTS-CONV-REGRESSION-3 | An operator opens Conversations, reads an unclaimed thread under the default agent, switches to a declared agent, and sees neither list carry the other's threads                                                                                                                                                       | [ ]    |

### What CONV-023 holds

With two agents each holding a "Reykjavik" thread, the search box returns THIS agent's and never the sibling's, whose row stays on its own page.

| Property                       | CONV-017 | CONV-025 | CONV-023 |
| ------------------------------ | -------- | -------- | -------- |
| Agent-scoped search, API       | ✅       | —        | —        |
| Per-agent isolation, no search | —        | ✅       | —        |
| Agent-scoped search, SURFACE   | —        | —        | ✅       |

The absence is guarded against vacuity from both sides: this agent's own non-matching row must disappear (so the search is not returning everything), its matching row must remain (so the search is not returning nothing), and the sibling's thread must be findable by the same term on its own page (so the absence is scoping, not a dropped row or a bad seed).

### The built-in System Agent holds the conversations no agent claimed

`ai_conversations.agent_name` is nullable. A chat turn bound to an agent stamps that agent's name; an unbound turn on `POST /api/ai/chat` stays NULL. The built-in System Agent, addressed as `system`, is the view of the `agent_name IS NULL` set (see [US-AI-AGENTS-SYSTEM-AGENT](../../../as-developer/ai/agents/system-agent.md)).

| Request                                                     | Stored `agent_name`   |
| ----------------------------------------------------------- | --------------------- |
| `POST /api/ai/chat { message }`                             | `NULL`                |
| `POST /api/ai/chat { message, agent: 'support-assistant' }` | `'support-assistant'` |
| `POST /api/agents/support-assistant/chat { message }`       | `'support-assistant'` |

**The System Agent is INCLUSIVE** — always present, alongside any declared agents. `/api/ai/chat` is registered unconditionally and reachable regardless of `app.agents`, so unclaimed conversations accumulate whether or not the operator declares an agent; an exclusive entry would make every one of those rows unreachable once the operator declared their first agent.

**`system` is a reserved agent name.** A declared `system` would carry rows stamped with that name while the built-in view carries NULL rows — two row sets behind one name and one URL — so config validation rejects it (`APP-ADMIN-AGENTS-LIST-005`).

### Free-text search (`?q=`)

The viewer fetches `?limit=200` per agent and does not follow `nextCursor`. `q` is applied by the server, over the whole store, so the cap is "200 **matches** per agent" rather than "matches among the 200 most recent".

**What `q` searches**: `title` and `sessionId`. Message content is not searched (see Out of scope).

**Semantics** are the shared admin-list contract (`src/domain/models/api/search-term.ts`): trimmed; empty or whitespace-only means "no search" (the unfiltered page) and never "match nothing"; over 200 characters is a 400, never a silent truncation; matching is a case-insensitive literal substring on both dialects via `containsInsensitive`, with `%` and `_` matched literally and the term bound as a parameter (S3).

The client applies no `title`/`sessionId` filter of its own once the server has applied the term (signalled by `appliedQuery` on the response): double filtering would drop any server match whose rendered text differs from the matched field.

### The person, the period, the export and the stored calls

Four things the read carries:

- **The thread names its person.** The detail header carries `userId` and `userName`, as each list item already does, so the viewer's subtitle names who held the conversation instead of its session id (`-032`).
- **A relative period.** `?period=7d|30d|90d` counts back from the server's now — the pinned instant on a development host that sets `SOVRIUM_DEV_CLOCK` — so the viewer's Period facet publishes one word instead of computing dates in the browser (`-033`).
- **An export.** `?format=csv` answers every match as a file, one row per conversation: title, person, message count, started, last activity. No message text is written: the export is an index of threads, not a transcript (`-034`).
- **What a turn ran is stored.** A turn that called tools stores one object per call in `ai_messages.tool_calls`: `id`, `name`, `outcome`, `table` when the call named a declared table, `rowCount` when it answered rows. Never the arguments, which may hold what a person typed, nor the result, which holds the rows themselves; the console read adds `tableLabel` from the app as declared. The person's account export lists each stored call by `id` and `name`, and erasing the account removes the message with its conversation (`-035`).

### E2E spec ID → file mapping

| Spec ID range                                                                                   | Spec file                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| APP-ADMIN-AGENTS-CONV-001 .. APP-ADMIN-AGENTS-CONV-035 + REGRESSION, REGRESSION-2, REGRESSION-3 | `specs/admin/agents/conversations.spec.ts` |

### Implementation References

- **API Schema (conversations)**: `src/domain/models/api/admin/agents/conversations.ts` (+ co-located `conversations.test.ts`)
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`agent.conversation.list.queried` / `agent.conversation.detail.queried`, both `resource.type === 'agent'`)
- **Drizzle source (read target)**: `src/infrastructure/database/drizzle/schema/ai.ts` (postgres) + `src/infrastructure/database/drizzle/schema-sqlite/ai.ts` (sqlite) — `ai_conversations` + `ai_messages`
- **Sibling route (mount precedent + `:name` pattern)**: `src/presentation/api/admin/agents-routes.ts`, chained on the `/api/admin/agents/*` namespace.
- **Handler shape precedent**: `src/presentation/api/admin/forms-routes.ts` (anti-enum 404, response-validation → status mapping, audit emit via `emitAuditEvent` + `resolveActor`).
- **Repository**: port `src/application/ports/repositories/agents/admin-agent-conversations-repository.ts`; live `src/infrastructure/database/repositories/agents/admin-agent-conversations-repository-live.ts`; use-case `src/application/use-cases/admin/agent-conversations.ts`; the route runs its program through the server's domain runtime (`provideDomain`).
- **E2E Spec**: `specs/admin/agents/conversations.spec.ts`

---

## Out of scope

- **Conversation mutations** (delete a thread, redact a message) — this story is the read-only viewer.
- **Full-text search across message CONTENT** — `?q=` searches
  the conversation `title` and `sessionId`; message bodies are not searched.
  A conversation would appear in the results with a title that plainly does not match the term and nothing on the row would explain why, and it is a different index and privacy question.
- **The viewer page itself** — `US-ADMIN-AGENTS-CONVERSATION-VIEWER`.
- **`metadata` exposure** — the `ai_conversations.metadata` jsonb column is
  internal store bookkeeping and is never projected.

---

## Dependencies

1. **Audit log** (`US-ADMIN-AUDIT-LOG`) — `requireAdminTier`, the audit-log emit infrastructure (`emitAuditEvent` + `resolveActor`), and anti-enumeration 404.
2. **The `/api/admin/agents/*` namespace** gated by `requireAdminTier`, and the `hasAgent` resolver.
3. **Cursor-pagination shared schema** (`cursorPaginationQuerySchema` + `cursorPaginationResponseSchema`).
4. **`ai_conversations` + `ai_messages` tables**, in both dialects. The endpoint's queries are indexed scans over these tables.

---

## Implementation Notes

- **Route**: `hasAgent(app, name)` resolves the name for the anti-enum 404, and the `resolveApp()` thunk makes a published draft count in resource resolution (DEC-024).

- **Repository**: the port has three reads —
  `listConversations` (cursor + date window, `limit + 1` for `hasMore`),
  `getConversation` (agent-scoped header fetch, `undefined` ⇒ 404), and `listMessages` (chronological transcript). The route owns the audit emit after a successful read.

- **Deterministic cursor seek (newest-first)**: The cursor encodes the last seen
  `{ lastActivityAt, id }` tuple (base64, opaque). `id` (the unique
  `ai_conversations.id`) is the tie-breaker so two conversations with an
  identical `updated_at` never collapse into one cursor position. The repository
  fetches `limit + 1` rows so the use-case derives `nextCursor` (non-null only
  when a `limit + 1`-th row existed).

- **`messageCount` is a join, not an N+1**: The list query annotates each
  conversation with `COUNT(ai_messages.id)` via a single join/sub-select — not a
  per-conversation count round-trip. Portable across both dialects.

- **`from`/`to` date window**: Optional inclusive ISO bounds on `updated_at`
  (`lastActivityAt`). Use Drizzle parameter binding for the bound values (S3) —
  coerce the ISO string to the column's native type. Omitted bounds = "all time".

- **Agent ownership on detail (S4 + anti-enum)**: `getConversation(agentName,
id)` scopes by BOTH the conversation id AND `agent_name = agentName`. A
  conversation that exists but belongs to a different agent resolves to
  `undefined` → the handler returns 404 (not another agent's transcript). The
  message read happens only after the ownership check passes.

- **Anti-enumeration 404 (S1)**: the `/api/admin/agents/*` wildcard `requireAdminTier` gate. Unauthenticated AND signed-in non-admin-tier
  (`member`) callers receive 404 — never 401/403. An unknown `:name` (via
  `hasAgent`) and a cross-agent conversation id both 404 too.

- **ONE audit emit per call (log-storm prevention)**: The list handler emits
  `agent.conversation.list.queried` once after a successful read (resource id =
  the agent name); the detail handler emits `agent.conversation.detail.queried`
  once (resource id = the conversation id). Both key on `resource.type ===
'agent'` (NOT `agent.conversation`) so `/api/admin/audit-log?resourceType=agent`
  returns every agent-domain action with one filter — mirroring the
  `bucket.files.queried` precedent (which keys on `bucket`, not `bucket.files`).

- **No `runtimes:` gating**: The endpoint serves both `postgres` and
  `sqlite-aio`. The data source is `ai_conversations` + `ai_messages` (present in
  both dialects); the sort + filter + join + ordering are portable query-builder
  operations. `updated_at` / `created_at` are `timestamptz` on PG and
  `timestamp_ms` on SQLite — the use-case owns ISO 8601 normalization
  (`Date | string` → ISO), exactly as the bucket-files use-case does for
  `createdAt`. `tool_calls` is jsonb on PG and json-text on SQLite — both surface
  as an already-parsed object/array.

---

## Resolved decisions

| #   | Decision                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------- |
| C1  | RBAC: admin / operator / auditor may read; `member` + unauthenticated → 404 (ADR-012)                         |
| C2  | Two endpoints under `/api/admin/agents/:name/*`                                                               |
| C3  | Both emit `resource.type === 'agent'` (not `agent.conversation`) — uniform agent-domain resource type         |
| C4  | List is NEWEST-FIRST by `lastActivityAt` (= `updated_at`), cursor tie-break on `id`                           |
| C5  | List is CROSS-USER (every user's conversations for the agent), AGENT-SCOPED by `agent_name`                   |
| C6  | A conversation names its person by `userId` and `userName`, never by email; it omits `agentId` and `metadata` |
| C7  | **No `_admin` envelope** — conversations/messages have no public counterpart to be a superset of (ADR-012 D3) |
| C8  | Detail messages ordered chronologically (`created_at` asc) — top-to-bottom transcript                         |
| C9  | Detail enforces agent ownership: a conversation belonging to a DIFFERENT agent 404s                           |
| C10 | Optional `from`/`to` ISO date window filters on `lastActivityAt`; omitted = all time                          |
