# Agent Tools

> What an agent may use when it runs on its own, the full action vocabulary, and the double check that lets an allowlist narrow a role but never widen it.

Use when the person asks: "let the assistant update tickets but not delete them", "the agent should be able to send emails", "what can an agent do?", "the agent says it is not allowed to do that".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: support, level: 40 }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
  - { id: 2, name: customers, fields: [{ id: 1, name: email, type: email }] }
agents:
  - name: support-agent
    role: support
    systemPrompt: You are a courteous support assistant. Resolve tickets accurately.
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update, email.send]
    approval: { mode: selective, required: [email.send] }
```

<!-- sovrium:options AgentCapabilitiesSchema -->

## The actions

They use the automation engine's `type.operator` names.

| Category | Actions                                                                         |
| -------- | ------------------------------------------------------------------------------- |
| Record   | `record.read`, `record.list`, `record.create`, `record.update`, `record.delete` |
| State    | `state.get`, `state.set`, `state.increment`, `state.delete`, `state.list`       |
| HTTP     | `http.request`                                                                  |
| AI       | `ai.generate`, `ai.classify`, `ai.extract`                                      |
| Code     | `code.runTypescript`                                                            |
| Email    | `email.send`                                                                    |
| Auth     | `auth.createUser`, `auth.assignRole`, `auth.banUser`, `auth.unbanUser`          |
| File     | `file.upload`, `file.download`, `file.delete`, `file.list`, `file.getMetadata`  |
| Browser  | `browser.use` (**Agent Web and Manual Tools**)                                  |
| Manual   | `manual.search`, `manual.read` (**Agent Web and Manual Tools**)                 |

## Constraints

- A schedule or automation run makes a call only when the agent's `role` allows it **and** `tools` lists the table and the action. An agent without `tools` runs nothing.
- Each list needs at least one entry, and every table named must exist.
- In a chat the agent acts as the person instead: **Agent Tools in a Chat**.
- `record.read` fetches one record by id. `record.list` returns a filtered, sorted set, and so lets the agent sweep the table.
- `state.*` is a key-value store that lasts between runs, kept for the automation that runs the agent; in a chat or a scheduled run it is refused.
- `auth.*` changes who can use your app. Grant it only to an agent with a privileged role, and require approval. With `auth.passkeys.requireForAdmin` on, an admin's `auth.*` call runs only from a passkey session.
- An agent listing `code.runTypescript` must set `permissions.trigger: none`, so no person can reach it. Otherwise the config is refused, naming the agent and the action. To run code for people, write a `code/runTypescript` step in an automation (**Code Actions**).
- Code the agent writes reaches only the actions and tables in its `tools`. An action its `approval` holds is refused to the code: have the agent ask for it itself. The code reads `inputData`; `context.env` is empty, and it has no network, file or timer.
- `tools` covers what an agent does inside Sovrium. External tools, such as a web search on an MCP server, are allowed in the agent's `mcp` block.

## Prove it live

`sovrium validate` passes. Remove `record.update` from `actions` and ask the agent, run by an automation, to close a ticket: the run reports the action as refused and the ticket is unchanged.
