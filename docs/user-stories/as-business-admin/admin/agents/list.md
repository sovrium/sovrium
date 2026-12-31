# US-ADMIN-AGENTS-LIST: List the app's conversation-source agents

> **Feature Area**: Admin Dashboard API — Agents & Conversations
> **Schemas**:
>
> - API list — `src/domain/models/api/admin/agents/list.ts`
> - API shared (cursor) — `src/domain/models/api/cursor-pagination.ts`
> - Shared projection — `src/domain/models/app/agents/agent-identity.ts`
>
> **API Routes**:
>
> - `GET /api/admin/agents`
> - `GET /api/admin/agents/:name`
>
> **E2E Specs**: `specs/admin/agents/list.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Conversations disclosure in the admin sidebar + the per-agent URL scoping of `/_admin/conversations/{name}`.

---

## Why this exists

The admin sidebar's object lists are **HTTP reads**, not the app config the
surface builder sees. The Conversations disclosure lists its agents as objects, and this index is what it reads.

Two consumers must never disagree about what an agent is, so both project through
the same `declaredAgentNames()`: a sidebar that advertises an agent whose page
404s is worse than one that shows nothing.

## API Contract

| Method | Path                      | Roles            | Query               | Returns              | Notes                                                                                                                                      |
| ------ | ------------------------- | ---------------- | ------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/admin/agents`       | admin / operator | `?cursor`, `?limit` | `AgentsListResponse` | Anti-enum 404 for member + unauthenticated; emits `agent.list.queried` (`resource.type` `agent`)                                           |
| GET    | `/api/admin/agents/:name` | admin / operator | —                   | `AgentAdminDetail`   | One agent: its `label`, `model`, `tools` and `conversationCount`. 404 for a name the index does not list, and for member + unauthenticated |

Envelope deliberately mirrors `GET /api/admin/buckets`
(`{ items, nextCursor }` via `cursorPaginationResponseSchema`) so the sidebar's
shared `fetchItems(url, 'items')` reader consumes it with no branch.

Each item is `{ name, label, isSystem }`. Agents have no persisted row, so there is no
separate id to expose — `name` is both the identity and the
`/_admin/conversations/{name}` URL segment.

### The label an agent never declares

An agent declares no label, so each item carries `label`: the name
humanised (`quote-assistant` → "Quote assistant"), and "System" for the built-in
agent, written in the operator's console language ("Système" in French), the way the run history writes its step counts.

`GET /api/admin/agents/:name` reads one agent in full for the Conversations
page's header: the label, the model it answers with (its own `model`, else the
host's `AI_MODEL`), the actions it may call, and how many conversations it holds.

## The built-in System Agent (`system`)

`declaredAgentNames()` is **INCLUSIVE**: the index lists every declaration in
declaration order, then the built-in `system` agent last — the app before the
engine, so a page landing on the first row lands on the app's own agent. The rule is in the sibling story [`conversations.md`](./conversations.md#the-built-in-system-agent-holds-the-conversations-no-agent-claimed): `POST /api/ai/chat` is registered unconditionally and stores
`agent_name` NULL for every turn no declared agent claimed, so unclaimed
conversations accumulate whether or not the app declares agents. An exclusive
entry would hide them. The System Agent's view is exactly that NULL set.

What the agent is and may do is [US-AI-AGENTS-SYSTEM-AGENT](../../../as-developer/ai/agents/system-agent.md)'s. The index item flag is `isSystem`.

`system` is a **reserved** name: it is legal kebab-case, so config validation
must reject an agent declaring it rather than let two different agents collide
behind one name and one URL.

---

## US-ADMIN-AGENTS-LIST: List the app's conversation-source agents

**As a** Sovrium admin, **I want to** see every agent my app exposes as a
conversation source — the ones I declared plus the general-purpose agent that
owns the conversations none of them claimed — **so that** the Conversations
sidebar offers me every history I can actually open, and never advertises one
whose page 404s.

**As a** Sovrium operator running an app that declares no agents at all, **I want
to** still be offered the general-purpose agent, **so that** the conversations my
users had through `/api/ai/chat` are reachable rather than invisible.

The index answers that half (`-002`). The console's Conversations DESTINATION is
narrower: it exists only on an app that declares an agent of its own, so on an
app declaring none the sidebar has no Conversations row and its address answers
404 (`APP-ADMIN-AGENTS-CONV-027`).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                  | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-AGENTS-LIST-001        | Admin receives 200 with the canonical shape: every declared agent in declaration order, then the built-in System Agent (`system`) last, with exactly one item flagged `isSystem`                           | ✅     |
| APP-ADMIN-AGENTS-LIST-002        | An app declaring NO agents still lists the built-in System Agent, so the page is usable rather than empty                                                                                                  | ✅     |
| APP-ADMIN-AGENTS-LIST-003        | Unauthenticated and member callers receive 404 on the bare index path (not 401/403), proven against an admin 200 on the same path so the assertion is not vacuous                                          | ✅     |
| APP-ADMIN-AGENTS-LIST-004        | The index enumerates exactly the agents the Conversations page can open: every advertised agent's conversations endpoint answers 200, and an unadvertised name 404s                                        | ✅     |
| APP-ADMIN-AGENTS-LIST-005        | Declaring an agent named `system` is rejected at config validation, because the name is reserved for the built-in System Agent; `default` is an ordinary name                                              | ✅     |
| APP-ADMIN-AGENTS-LIST-006        | The index emits exactly one `agent.list.queried` audit entry with `resource.type` `agent`                                                                                                                  | ✅     |
| APP-ADMIN-AGENTS-LIST-007        | Each agent carries a label: its name humanised, and System for the built-in agent, Système for an operator reading the console in French                                                                   | ✅     |
| APP-ADMIN-AGENTS-LIST-008        | `GET /api/admin/agents/:name` reads one agent (its label, model, tools with the label a person reads for each, and conversation count) and answers 404 for a name the index does not list, and to a member | ✅     |
| APP-ADMIN-AGENTS-LIST-009        | An agent declaring a `description` carries it on its `GET /api/admin/agents` item, word for word, and an agent declaring none carries no `description` key                                                 | ✅     |
| APP-ADMIN-AGENTS-LIST-REGRESSION | An operator lists the agents, opens the System Agent and a declared one, and is refused when not an admin                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                       | Spec file                         |
| ------------------------------------------------------------------- | --------------------------------- |
| APP-ADMIN-AGENTS-LIST-001 .. APP-ADMIN-AGENTS-LIST-009 + REGRESSION | `specs/admin/agents/list.spec.ts` |

### Implementation References

- **Shared projection**: `src/domain/models/app/agents/agent-identity.ts` (`declaredAgentNames`, `DEFAULT_AGENT_NAME`, `isDefaultAgentName`) + co-located `agent-identity.test.ts`
- **API Schema**: `src/domain/models/api/admin/agents/list.ts` (`agentsListResponseSchema`, `agentAdminItemSchema`)
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **Precedent (endpoint + envelope + audit emit)**: `src/presentation/api/admin/buckets-routes.ts` → `handleListBuckets` / `buildBucketItems`
- **Route mount**: `src/presentation/api/admin/agents-routes.ts` → `chainAdminAgentsRoutes`.
- **Gating**: `src/presentation/api/compose-api-routes.ts`; the bare path and everything under it answer 404 to a caller the console does not admit (`APP-ADMIN-AGENTS-LIST-003`).
- **Reserved-name guard**: an array-level validation on `app.agents[]`.
- **Consumer (sidebar)**: `src/admin/config/components/console-shell.ts` (the sidebar of the `console-shell` template) — the Agents disclosure fetches `/api/admin/agents` and reads the `items` key.
- **Consumer (surface)**: `src/admin/config/pages/data/agents.ts` (`/agents`)
- **E2E Spec**: `specs/admin/agents/list.spec.ts`

## Out of scope

- Per-agent conversation reads, search, and transcripts — `US-ADMIN-AGENTS-CONVERSATIONS`
- The Conversations page itself — `US-ADMIN-AGENTS-CONVERSATION-VIEWER`

## Dependencies

- `US-ADMIN-AGENTS-CONVERSATIONS` — the per-agent reads this index points at
- `US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV` — `ADMIN-DASHBOARD-DATA-NAV-011/012/013`, the Application disclosure that consumes this endpoint
