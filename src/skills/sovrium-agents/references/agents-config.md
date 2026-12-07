# Writing an agent

## Contents

- What an agent is
- Identity keys
- Who the agent acts as
- tools: the allowlist
- approval
- permissions.trigger
- limits and schedule
- skills and the built-in tools
- The built-in system agent
- Reaching an agent

Manual: `sovrium docs agents/ai-agents`, `sovrium docs agents/agent-tools`, `sovrium docs agents/agent-approvals`, `sovrium docs agents/agent-schedule-limits`. Every key: `agent-options.generated.md`.

## What an agent is

An entry of the top-level `agents` list is a virtual user of type `agent`, with a synthetic address and the `role` you give it. It needs `auth` (an app declaring agents without `auth` is refused at boot) and a provider to answer. It cannot sign in through any sign-in route; it exists to be authorised. Its actions appear in the activity log as the agent's.

## Identity keys

| Key                        | Rule                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `name`                     | kebab-case, unique; `system` is reserved for the built-in agent                         |
| `role`                     | must exist: a built-in role or one under `auth.roles`. Give the agent a role of its own |
| `systemPrompt`             | required: who the agent is                                                              |
| `instructions`             | optional list, one behavioural rule per entry, appended as numbered rules               |
| `description`              | display text for the console; the agent never reads it, so it is not a prompt           |
| `temperature`, `maxTokens` | per-agent overrides of `AI_TEMPERATURE`, `AI_MAX_TOKENS`                                |
| `enabled`                  | `true` by default; a disabled agent cannot run and skips its schedule                   |

An agent names no model: every agent, AI field and AI step calls the model the operator sets in `AI_MODEL`, for the provider `AI_PROVIDER` selects, and a config naming `model` is refused. A model name tied to one provider would break the day the operator moves to another.

## Who the agent acts as

In a chat the agent acts as the person talking to it. Wherever no person is behind the run, it acts with its own `role`.

- **In a chat with a signed-in person**, the agent's data tools reach every table she may use, whatever its `role` and `tools.tables` say: her rows, her fields, nothing in the trash, and filtering on a field she may not read is refused. Its record actions run **as her**: her row and field write rules apply, and the records name her as author. It offers a `record.*` action only where she may use it on at least one table. `tools.actions` still decides its other actions. An `auth` action needs a caller with admin rights. A call held for approval still runs as her once approved. `{{userRole}}` in its prompt is her role.
- **A visitor signed in to nothing**, on an agent whose trigger is `all`, gets what the records API serves anonymously, and no record or `auth` action.
- **Wherever no person is behind the run** (its own schedule, an automation's `agent` step started by a record event, a webhook or a cron), the agent acts with its own role, narrowed to `tools`. Whoever can set that road in motion borrows the agent's reach for the run. A run someone starts by hand grounds its knowledge only on what that person may read.

So a chat is narrowed by narrowing the people who use it, never the agent. The agent's `role` still sets its rate limit and the level its held calls need to be decided: choose it for the unattended roads the agent will travel, and give it no more.

## tools: the allowlist

```yaml
tools:
  tables: [tickets, faq]
  actions: [record.list, record.read, email.send]
```

- **On an unattended run**, a call passes two gates: the role allows it, and `tools` lists the table and the action. `tools` can only narrow the role there; listing `record.delete` on a role that cannot delete grants nothing, and an agent with no `tools` runs nothing. Tightening the allowlist is always safe to try.
- **In a chat**, `tools.tables` and the `record.*` entries are not read: the person's reach decides. `tools.actions` still gates every other action (`email.send`, `http.request`, `ai.*`, `file.*`, `browser.use`, `auth.*`, `state.*`). `tools.tables` may be left out on an agent people only chat with.
- The action vocabulary is the automation engine's `type.operator`: `record.*`, `state.*` (only when an automation runs the agent), `http.request`, `ai.generate|classify|extract`, `code.runTypescript` (only on an agent with `permissions.trigger: none`, refused on any agent people can reach), `email.send`, `auth.createUser|assignRole|banUser|unbanUser`, `file.*`, `browser.use`. Read the current list with `sovrium docs config agents[].tools.actions[]`.
- `record.read` reads one record by id; `record.list` returns a filtered, sorted set. Granting one does not grant the other.
- `browser.use` needs `tools.browser.allowedHosts` (and the stored `sessions` it may start from); it never sends data, only reads.
- Reaching tools on an external MCP server is a separate allowlist, `mcp.servers` and `mcp.allowedTools` (see `mcp-server.md`).

## approval

```yaml
approval:
  mode: selective
  required: [email.send, record.delete]
  timeout: 1800
  escalation: { after: 600, to: admin }
```

- `mode`: `none`, `all` or `selective` (which needs `required`, a subset of the agent's actions). `timeout` defaults to 3600 seconds; `escalation.after` must be less than `timeout`.
- Approval holds each covered **tool call**, on every road: a chat turn pauses, an automation step completes with the request id in `pendingApprovals`, a scheduled run waits. Approving runs the call; rejecting runs nothing and tells the model.
- Who may see and decide: the callers `permissions.trigger` admits, and admins; deciding also needs a role level at least the agent's own.
- Ask of each action: if the model gets it wrong, can I undo it? An audited update can be undone; a sent email, a ban, a payment cannot. Running `mode: all` for the first weeks shows what the agent actually does.
- A tool on an external MCP server that is not marked read-only always waits for approval.
- In a chat, `email.send`, `http.request`, `file.upload` and `file.delete` always wait for someone with admin rights to approve, whatever `approval` says; a record write the model proposes asks the person to confirm, unless `mode: none`. A write the person types herself ("set invoice 12's amount to 30") follows the chat's own rule instead of `approval`: a single update is applied, a delete or a change to many records waits for her confirmation.

## permissions.trigger

```yaml
permissions:
  type: agent
  trigger: [customer, admin]
```

- Omitted: any signed-in caller, nobody anonymous. `all` opens it to anonymous visitors (a public support bot). A role list narrows it.
- It governs every road that sets the agent in motion (chat, the execute and chat endpoints, a manual schedule trigger, an automation) and every road that reads it back (definition, prompts, schedule, usage, approvals). A refused caller gets `404`, byte for byte the answer for an agent that does not exist.
- The agent's own cron is outside the grant: a timer is not a caller.
- Read it as delegation: a viewer allowed to trigger an admin-role agent sets admin reach in motion on any road no person is behind.

## limits and schedule

- `limits` default to 30 actions a minute, 200,000 tokens a day (reset at midnight UTC) and 5 concurrent tasks. Actions per minute bounds a loop; tokens per day bounds the bill; concurrency bounds a crowd. Size them from the cron and the per-run cost.
- `schedule.cron` is a five-field expression, `timezone` an IANA zone (defaults to `SOVRIUM_TIMEZONE`, else UTC), `taskPrompt` what this run is for, written with a definite end state. A cron run skips the trigger grant and still meets approval.
- An agent every fifteen minutes runs ninety-six times a day: reconsider the schedule before raising the budget.

## skills and the built-in tools

- `skills` lists project folders holding a `SKILL.md` (frontmatter `name` and `description`). The agent sees each skill's name and description and loads its body with the built-in `load_skill` tool when a task needs it. A missing or malformed skill stops the boot and fails `sovrium validate`.
- In a streamed chat with a signed-in person, an agent can ask a short flat question with its built-in `ask_user` tool (a choice, a date, a yes or no) and wait. Never on a schedule or in an automation.

## The built-in system agent

Every app with a provider has `system`: read-only, built from the app's own name, description and tables, reading as the signed-in person. It answers the operator console's Welcome page and any `ai-chat` whose `agent` is `system`. Declare your own agent for write access, a prompt of your own or a narrower allowlist.

## Reaching an agent

An `ai-chat` component, `POST /api/agents/<name>/chat`, `POST /api/ai/chat` naming it, its own schedule, an automation's `ai` `agent` step. Every one except the schedule passes `permissions.trigger` first. The conversations belong to the person who held them and are deleted with her account.
