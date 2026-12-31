# Upgrade from 0.51: agents

> What an app's AI agents may do and who approves their calls in Sovrium 0.52.0, with the same config: account actions, code an agent writes, calls that were waiting.

Use when the person asks: "our manager can no longer approve the agent's request", "the agent's waiting calls were rejected by the update", "the agent's code can't reach a table", "the approval answers 503".

## Operation

No operation ships for this yet: list in `tools` every action and table the agent's code reaches.

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { name: tickets, fields: [{ name: subject, type: single-line-text }] }
agents:
  - name: sorter
    role: member
    systemPrompt: Sort the new tickets.
    tools: { actions: [code.runTypescript, record.list, record.update], tables: [tickets] }
    permissions: { type: agent, trigger: none }
```

## Upgrading from 0.51: who approves

- A held call that opens an account, gives a role, bans or lifts a ban is approved by an administrator alone. Anyone else who may decide can only reject it; approving answers `403`. Tell the people who approved these until now.
- `POST /api/agents/{name}/execute` refuses an `auth.*` action with `400`. Call the account route yourself, or let an automation do it.
- The same route answers `401` to a signed-out caller when the call would wait. Sign in first.
- A decision that could not be saved answers `503` and the call still waits. Decide again.

## Upgrading from 0.51: calls waiting at the upgrade

- A waiting call whose asker is not known is closed as `rejected` at the first start, calls visitors asked for in a chat included. Approving it answers `409`. Ask the agent again, or decide the waiting calls before you upgrade.
- When the account of the person who asked is erased, her waiting call is closed the same way.

## Upgrading from 0.51: code an agent writes

- It reaches only the actions and tables in the agent's `tools`. `context.env` is empty, and it has no network, file or timer. Add the missing action to `tools`, or move the work to a `code/runTypescript` step of an automation.
- An action the agent's `approval` holds is refused to its code: have the agent ask for it itself.

## Upgrading from 0.51: what is shown

- Passwords, write-only fields and credential headers read `***` in a chat, in the approvals and in the log of calls made over MCP.
- A credential the agent writes in an address or a body is not recognised: whoever may read the chat or the log, or decide the request, reads it. Put it in a connection, and change one already written there.
- Calls logged by 0.51.0 stay in the database and its backups as received, for up to a year. The password of an account an automation opened reads `***` to every reader. So does each argument of a call to a tool the app does not have; the arguments' names stay. Change that password, or empty `input` and `output` in the older rows of `system.ai_tool_calls` (`system_ai_tool_calls` on SQLite).
- In `GET /api/activity`, a decision whose author's account was erased has `actor: null`. A program that reads the actor must accept it. A renamed person appears under today's name.

## Prove it live

Have the agent ask to ban a test account: a member with the agent's role reads the request and gets `403` when approving it; an administrator approves it.
