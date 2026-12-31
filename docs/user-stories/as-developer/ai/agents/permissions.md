# RBAC Integration

> **Feature Area**: AI Agents - Permissions
> **Schema**: `src/domain/models/app/agents/permissions.ts`

## US-AI-AGENTS-PERMISSIONS: Agent RBAC Integration via auth.user

**As a** developer,
**I want to** have agents inherit role-based permissions exactly like human users,
**so that** I can manage agent access using the same RBAC system without learning a new permission model.

### Agent-as-User Storage

Each agent is stored in the `auth.user` table with:

| Field   | Value                         | Description                       |
| ------- | ----------------------------- | --------------------------------- |
| `id`    | Auto-generated UUID           | Unique user identifier            |
| `name`  | Agent's `name` field          | e.g., `support-agent`             |
| `email` | `{name}@agents.sovrium.local` | Synthetic email (not deliverable) |
| `role`  | Agent's `role` field          | e.g., `member`                    |
| `type`  | `agent`                       | Distinguishes from human users    |

### Activity Log Attribution

```json
{
  "action": "record.update",
  "table": "tickets",
  "recordId": 42,
  "actor": {
    "type": "agent",
    "id": "uuid-...",
    "name": "support-agent",
    "role": "member"
  },
  "timestamp": "2026-04-05T14:30:00Z"
}
```

### Configuration Example

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: admin
      level: 100
    - name: member
      level: 50
    - name: viewer
      level: 10

agents:
  - name: support-agent
    role: member # inherits member permissions
    systemPrompt: 'You are a customer support agent.'
    permissions:
      type: agent
      trigger: ['admin', 'member'] # who can invoke this agent (PermissionValueSchema, DEC-018)
    tools:
      tables: [tickets]
      actions: [record.read, record.update]
```

> **Note**: The `permissions.trigger` property uses `PermissionValueSchema` (DEC-018) to control who can invoke the agent. Accepted values: `'all'` (everyone), `'authenticated'` (any logged-in user), or a role name array like `['admin', 'member']`.

### Who May Invoke an Agent

An agent is not an ordinary resource. It is mirrored into `auth.user` with `type='agent'` and its
own `role`. **Who it acts as depends on who started the turn** (DEC-1741):

- **In a chat, it acts as the person chatting, with that person's full access.** Its data tools
  read and write every table the person may, under the person's roles, groups, field rules and
  row rules; neither the agent's `role` nor its `tools.tables` narrows them. `tools.actions` still
  decides which non-data actions it may take (email, http, ai, file, browser, manual, state, auth).
  The agent lends the person nothing and takes nothing from her.
- **With nobody asking** (an automation's `ai/agent` step, its `schedule`), it runs under its
  declared `role`, limited to `tools.tables` and its `record.*` actions.

`permissions.trigger` decides who may start a turn at all.

There are four ways to invoke an agent, and the gate applies identically to all four:

| Surface                                   | What it does                                                   |
| ----------------------------------------- | -------------------------------------------------------------- |
| `POST /api/agents/:name/execute`          | Runs a structured action or a free-form conversational turn    |
| `POST /api/agents/:name/schedule/trigger` | Runs the agent's scheduled `taskPrompt` once, on demand        |
| `POST /api/agents/:name/chat`             | Opens a chat turn bound to the agent's configuration           |
| `POST /api/ai/agents/:name/chat`          | A second chat turn surface, mounted by the facts-memory routes |

Three readback surfaces are gated alongside them, since what they hold is the agent's prompt
material and is shown only to who may start the agent: `GET /api/agents`
(which agents exist), `GET /api/agents/:name` (the agent's `systemPrompt` and tool allowlist),
and `GET /api/agents/:name/schedule` (the agent's `taskPrompt`).

**Rules:**

1. **An unset `trigger` means `'authenticated'`.** Secure by default, matching the
   `tools === undefined → no access` rule. An app that declares `agents` cannot omit `auth`
   (`APP-AI-AGENT-CROSS-001` rejects that config at boot), so this default can never lock an agent
   out of its own deployment.
2. **A refusal is `404`** — never `401`, never `403`. The agent name sits in the URL, so a
   distinguishable status or body would let an anonymous caller enumerate a deployment's agents one
   guess at a time (S1 anti-enumeration). The refusal is byte-identical to the response for an
   agent that was never declared.
3. **`trigger: 'all'` is the operator's escape hatch** for a genuinely public agent — a support
   bot on a marketing page, for instance.
4. **The gate runs first**, ahead of the AI-provider check, the rate limiter and the concurrency
   gate, so a refused caller spends nothing of the agent's per-minute budget.
5. **The scheduler is not a caller.** `trigger` governs external invocation. A cron-fired run
   originates in-process under the agent's own identity and is not subject to it — see
   `schedule.md`.

### A declared agent and its caller's reach (`-024`)

In a chat an agent acts with the **person's full access** (DEC-1741): the agent's role neither widens nor narrows a chat. So `-024` to `-028`, `-033` and `-034` read "an agent answering a member", whatever its role: she is answered from the rows her row-level rules show her and the fields she may read, and a `filter` or `sort` on a column she may not read is refused identically whatever value was asked for (`-027`, `-028`), so neither can serve as an oracle. The reverse holds too (`-041`): a viewer-role agent answering an admin reaches what the admin reaches.

### A signed-out visitor and a public agent (`-029`)

An agent whose `permissions.trigger` is `all` admits a visitor signed in to nothing. Such a caller is intersected with the **anonymous** reach, not the agent's declared one: the tables whose resolved `read` is `all`, only their public fields, and only their live rows. The trashed row stays out as well, and the same agent answers an admin from every table she reads (control).

### Every road into an agent, and its readbacks (`-030` to `-032`)

`POST /api/ai/chat` with `{ agent }` drives the same agent turn as the four
gated roads (`/execute`, `/schedule/trigger` and the two per-agent chat
routes) and consults the same `permissions.trigger`, refused as an undeclared
agent is. `GET /api/ai/agents/:name/config` is a readback like
`GET /api/agents/:name` and takes the same trigger gate.
`GET /api/ai/rag/status` and `/api/ai/rag/config` name no agent: they require
a session when the app configures auth, answering 401 like `/api/ai/rag/search`.
The wider contract is in `docs/user-stories/as-developer/security/automation-entry-point-gates.md`.

### What a declared agent describes to its model (`-033`)

A declared agent's prompt carries a line per table its role reads, with the table's field names. When a person is chatting with the agent, that description is narrowed to what she lists: a table she may not read, a table whose list admits her no row, and a field she may not read are named nowhere in what the model is sent; an admin is still described every table (control). An agent running for no person (a schedule, an automation) keeps the description of its own role.

### What a declared agent's actions name (`-034`)

Each action a declared agent is offered describes the tables it acts on. When a person is chatting with the agent, a list names only the allowlisted tables her records list serves her, and a create only those she may create in, a table she may write to but not read included; a table she may neither list nor create in is named by no action, and an admin is still offered every table (control).

### An agent only automations run (`-035`)

`permissions.trigger: none` declares an agent no person may reach: it runs only from the `ai/agent` steps of automations and from its own `schedule`. Every road a person has into an agent but its approvals (the generic chat, the two per-agent chat routes, `/execute`, the manual schedule trigger and the agent readback) answers a person, an admin included, exactly as an agent the app never declared answers, and no model is called. Admins pass every role list, but not `none`. Its approvals are the exception: the calls it holds for a human are listed, read and decided by admins (and the app's top role) on the agent approvals API, since deciding a held call chooses none of the agent's inputs ([approval.md](approval.md), `APP-AI-AGENT-APPROVAL-024` to `-026`, DEC-1311). A member or a signed-out caller still gets the undeclared agent's answer there. It is the one value under which an agent may hold `code.runTypescript` ([tools.md](tools.md), `APP-AI-AGENT-TOOLS-019`, `-020`).

### A declared agent's stored files (`-036` to `-039`)

When an agent answers a person, its `file.download` and `file.list` reach a stored file only as her bucket permissions would through the buckets API, whatever role the agent is declared with: a member is handed no file from a bucket whose `permissions.download` excludes her, nor its key in a listing, and no chat upload another person made. An admin is handed what the buckets API serves her. An agent an automation runs, with nobody asking, keeps the app's authority.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                          | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-AGENT-PERMS-001 | Agent is created in `auth.user` with `type='agent'` on first server startup                                                                                                                                                                                        | ✅     |
| APP-AI-AGENT-PERMS-002 | Agent email follows pattern `{name}@agents.sovrium.local`                                                                                                                                                                                                          | ✅     |
| APP-AI-AGENT-PERMS-003 | Agent inherits all table/field permissions of its assigned role                                                                                                                                                                                                    | ✅     |
| APP-AI-AGENT-PERMS-004 | Changing agent `role` in config updates the auth.user record on next startup                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-PERMS-005 | Removing an agent from config disables (soft-deletes) the auth.user record                                                                                                                                                                                         | ✅     |
| APP-AI-AGENT-PERMS-006 | Agent actions appear in activity log with `actor.type = 'agent'`                                                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-007 | Agent activity log entries include `actor.name` matching the agent's config name                                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-008 | Agent cannot authenticate via login endpoints (email/password, magic link, etc.)                                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-009 | Agent users are excluded from `GET /api/auth/admin/list-users` by default (filter: `type != agent`)                                                                                                                                                                | ✅     |
| APP-AI-AGENT-PERMS-010 | Agent users are included when `?includeAgents=true` query parameter is passed                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-PERMS-011 | The admin console's own users directory and overview exclude agents too. Both read `auth.user` directly and so inherit none of the plugin's filtering                                                                                                              | ✅     |
| APP-AI-AGENT-PERMS-012 | An agent with no `permissions.trigger` is triggerable by any signed-in user and by nobody else                                                                                                                                                                     | ✅     |
| APP-AI-AGENT-PERMS-013 | `permissions.trigger: 'all'` is the operator's escape hatch for a deliberately public agent                                                                                                                                                                        | ✅     |
| APP-AI-AGENT-PERMS-014 | A role-array `permissions.trigger` admits the listed roles and 404s every other signed-in caller                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-015 | `POST /schedule/trigger` is gated by `permissions.trigger`, not just `/execute`                                                                                                                                                                                    | ✅     |
| APP-AI-AGENT-PERMS-016 | A role-array `permissions.trigger` gates `POST /schedule/trigger` too                                                                                                                                                                                              | ✅     |
| APP-AI-AGENT-PERMS-017 | Both per-agent chat surfaces (`POST /api/agents/:name/chat` and `POST /api/ai/agents/:name/chat`) are gated by `permissions.trigger`                                                                                                                               | ✅     |
| APP-AI-AGENT-PERMS-018 | Neither agent readback (`GET /api/agents/:name`, `GET /api/agents/:name/schedule`) discloses prompt material to an anonymous caller                                                                                                                                | ✅     |
| APP-AI-AGENT-PERMS-019 | `GET /api/agents` does not enumerate declared agents for an anonymous caller                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-PERMS-020 | A refused trigger consumes none of the agent action rate-limit budget                                                                                                                                                                                              | ✅     |
| APP-AI-AGENT-PERMS-021 | A trigger denial is indistinguishable from an undeclared agent (anti-enumeration)                                                                                                                                                                                  | ✅     |
| APP-AI-AGENT-PERMS-022 | The published OpenAPI document describes the agent invocation routes as access-controlled, and never advertises a 401 the routes do not return                                                                                                                     | ✅     |
| APP-AI-AGENT-PERMS-023 | `GET /api/agents` resolves the caller's role once for the whole inventory, not once per declared agent                                                                                                                                                             | ✅     |
| APP-AI-AGENT-PERMS-024 | An agent answering a member, whatever its role, answers with no row her row-level rule hides and no field she may not read                                                                                                                                         | ✅     |
| APP-AI-AGENT-PERMS-025 | An agent answering a member, whatever its role, hands her no row she moved to the trash                                                                                                                                                                            | ✅     |
| APP-AI-AGENT-PERMS-026 | An agent answering a member, whatever its role, counts for her only the rows her row-level rule shows her                                                                                                                                                          | ✅     |
| APP-AI-AGENT-PERMS-027 | Counting through an agent answering a member with a filter on a field she may not read tells her nothing about its values                                                                                                                                          | ✅     |
| APP-AI-AGENT-PERMS-028 | Querying through an agent answering a member with a filter on a field she may not read tells her nothing about its values                                                                                                                                          | ✅     |
| APP-AI-AGENT-PERMS-029 | An admin-role agent open to everyone answers a signed-out visitor only from public tables, their public fields and their live rows                                                                                                                                 | ✅     |
| APP-AI-AGENT-PERMS-030 | `POST /api/ai/chat` naming an agent the caller may not trigger is refused as an undeclared agent is, and reaches no model                                                                                                                                          | ✅     |
| APP-AI-AGENT-PERMS-031 | The knowledge configuration of an agent is refused to a caller who may not reach that agent, exactly as an unknown agent name is                                                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-032 | The knowledge status and the RAG configuration are refused with 401 to a caller with no session when the app configures auth                                                                                                                                       | ✅     |
| APP-AI-AGENT-PERMS-033 | An agent answering a member names in its prompt only the tables and fields she lists                                                                                                                                                                               | ✅     |
| APP-AI-AGENT-PERMS-034 | An agent answering a member names in each action tool only the tables she may use it on                                                                                                                                                                            | ✅     |
| APP-AI-AGENT-PERMS-035 | An agent whose trigger is `none` is refused to every person on every road but its approvals, an admin included, exactly as an undeclared agent is, and reaches no model; its approvals answer an admin, and a member or a signed-out caller as an undeclared agent | ✅     |
| APP-AI-AGENT-PERMS-036 | Given an admin-role assistant and a payroll bucket only admins may download, when a member asks it to fetch or list payslips, then it runs file.download and file.list with her bucket permissions and hands the model neither the payslip nor its key             | ✅     |
| APP-AI-AGENT-PERMS-037 | Given the same assistant and payroll bucket, when an admin asks it to fetch and list payslips, then it hands the model the payslip and its key, as the buckets API would her                                                                                       | ✅     |
| APP-AI-AGENT-PERMS-038 | Given the same assistant run by an automation with nobody asking, when it fetches a payslip, then it keeps the app authority and the model is handed the payslip                                                                                                   | ✅     |
| APP-AI-AGENT-PERMS-039 | Given a file another person attached to a chat, when a member asks the assistant to fetch it or list the chat uploads, then the model is handed neither its bytes nor its key                                                                                      | ✅     |
| APP-AI-AGENT-PERMS-040 | An agent open to everyone answers a signed-out visitor from the rows a public table's row-level read rule admits her, as the records API lists them, and from no row of a table whose rule names the signed-in person                                              | ✅     |
| APP-AI-AGENT-PERMS-041 | A viewer-role agent answering an admin in a chat reads the rows and fields only admins may read and writes a record only admins may write, as the records API lets the admin                                                                                       | ✅     |
| APP-AI-AGENT-PERMS-042 | In a chat, `{{userRole}}` in an agent's system prompt resolves to the role of the person chatting, not to the agent's declared role; in a run with nobody asking it resolves to the agent's role                                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/agents/permissions.ts`
