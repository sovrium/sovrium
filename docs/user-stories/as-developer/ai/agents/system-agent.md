# The Built-in System Agent

> **Feature Area**: AI Agents - The agent every app carries without declaring it
> **Schema**: `src/domain/models/app/agents/agent.ts` (the `system` name is reserved on `AgentsSchema`)
> **E2E Specs**: `specs/ai/agents/system-agent.spec.ts`
> **Depends on**: [AI Agents](index.md), [AI Configuration](../configuration.md), [Chat Tool Calling](../chat/tool-calling.md)

---

## US-AI-AGENTS-SYSTEM-AGENT: Every App Has a Read-Only Assistant as Soon as a Provider Is Configured

**As a** developer (or operator) who sets `AI_PROVIDER` on an app that declares no agent,
**I want to** get an assistant that already knows my app and can look things up in it,
**so that** configuring a model is enough to ask questions about my data — with nothing to author,
and no risk that the assistant changes anything.

### Why

Every app carries a built-in agent named `system`:

- **Available whenever a provider is configured**, even in an app that declares no AI at all.
  Without a provider it is inert exactly like a declared agent: a turn answers `503`, never
  `404`, never `500`.
- **It knows the app.** Its prompt is generated from the app itself — its `name`, its
  `description`, and the tables it declares — so there is nothing to write and nothing to keep
  in step when the config changes.
- **It only reads.** Its tools are the structured read tools the chat already has
  (`query_<table>`, `count_<table>`). A reply asking for a change is answered without making one:
  it never creates, updates or deletes a record, never triggers an automation, and never reads
  or writes the configuration.
- **It reads as the caller.** The agent's own role is `admin`, but every turn is scoped to the
  signed-in caller's table and field permissions — it never offers a caller a table they could
  not open themselves.
- **It is reached like any agent**: `POST /api/agents/system/chat`, or `POST /api/ai/chat` with
  `agent: 'system'`, or an `ai-chat` component whose `agent` is `system`. The operator console's
  Welcome composer talks to it (`ADMIN-DASHBOARD-OVERVIEW-028`). On an app that declares agents of
  its own, the Conversations page lists it beside them (`/_admin/conversations/system`); the built-in
  agent alone does not make Conversations a destination (`APP-ADMIN-AGENTS-CONV-027`).
- **Its conversations are the ones no declared agent claimed** — the `agent_name IS NULL` set.
  The name `system` is reserved, and `default` is an ordinary agent name
  (`APP-ADMIN-AGENTS-LIST-005`).

### Out of scope, deliberately

- `POST /api/ai/chat` **without** an `agent` is a different path: it executes the
  `actions[]` a reply carries (record creation, updates, confirmed deletes —
  `APP-AI-CHAT-MUTATE-*`).
  The System Agent is reached by NAME.
- The boot-time AI warnings read `appRequiresAi(app)`: an app declaring no AI gets no
  warning when `AI_PROVIDER` is unset.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                       | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-SYSTEM-001        | In an app declaring no AI at all, with only `AI_PROVIDER` configured, a turn naming `system` is answered with the model's reply — through `POST /api/agents/system/chat` and through `POST /api/ai/chat` with `agent: 'system'` | ✅     |
| APP-AI-AGENT-SYSTEM-002        | The System Agent's prompt describes the app: the system message reaching the provider names the app's `name`, its `description`, and each table the caller can read                                                             | ✅     |
| APP-AI-AGENT-SYSTEM-003        | The System Agent is offered read tools only — every advertised tool is a `query_<table>` or `count_<table>` tool — and a `query_<table>` call it makes is executed, its rows handed back to the model                           | ✅     |
| APP-AI-AGENT-SYSTEM-004        | The System Agent never writes: a reply carrying a create or a delete action changes no record and reports no applied action                                                                                                     | ✅     |
| APP-AI-AGENT-SYSTEM-005        | The System Agent reads as the caller: a member's turn is offered no tool for a table only `admin` may read, while an admin's turn on the same app is                                                                            | ✅     |
| APP-AI-AGENT-SYSTEM-006        | Without a provider, a turn naming `system` answers `503` "AI provider not configured" — the agent exists, it just cannot run — never `404` and never `500`                                                                      | ✅     |
| APP-AI-AGENT-SYSTEM-007        | `default` is an ordinary agent name: an app may declare it, and a turn naming it runs THAT agent's own prompt, not the System Agent's                                                                                           | ✅     |
| APP-AI-AGENT-SYSTEM-REGRESSION | An operator configures a provider on an app with no AI, asks the System Agent about their data, and it answers from the tables they can read without changing anything                                                          | ✅     |

### Implementation References

- **E2E Spec**: `specs/ai/agents/system-agent.spec.ts`
- **Reserved name**: `src/domain/models/app/agents/agent.ts` (`AgentsSchema`)
- **Agent-bound turn**: `src/presentation/api/agents/agent-chat.ts` (`resolveAgentTurnBinding`) and `src/presentation/api/agents/chat-routes.ts` (`runAgentBoundChatTurn`)
- **Per-agent routes**: `src/presentation/api/runtime/agent-lookup.ts` (`findAgent`)
- **Read tools**: `src/presentation/api/agents/chat-tool-calling.ts` (`query_<table>` / `count_<table>`)
- **Runtime capability**: `src/presentation/render/resolve/runtime-capability-resolver.ts` — see [component-runtime-gate.md](../../pages/access/component-runtime-gate.md) (`APP-PAGES-RUNTIME-GATE-003`)
