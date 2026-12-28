# Agent Permissions & Approval

> Which of an agent's actions stop and wait for a person once it is running: approval modes, expiry, and escalation to another role.

Use when the person asks: "I want to approve every email before the assistant sends it", "ask a manager if nobody approves within ten minutes", "the agent can update records on its own but not delete them".

## Operation

No operation ships for this yet: edit the config below. Who may call the agent is on **Agent Permissions**.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: support, level: 40 }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
agents:
  - name: support-agent
    role: support
    systemPrompt: You are a courteous support assistant.
    tools: { tables: [tickets], actions: [record.update, record.delete, email.send] }
    approval:
      mode: selective # none, all or selective
      required: [record.delete, email.send]
      timeout: 1800 # seconds; default 3600
      escalation: { after: 600, to: admin } # ask an admin after ten minutes
```

Here an email waits for a person. After ten minutes nobody has acted, so the request goes to an admin. At thirty minutes it expires, and nothing runs.

<!-- sovrium:options AgentApprovalSchema -->

<!-- sovrium:options AgentApprovalEscalationSchema -->

## Constraints

- A held call waits; the rest of the run goes on. Approved, it runs as the agent, never as the approver, from the arguments it stored. Rejected, nothing runs. A request survives a restart and can still be decided.
- `selective` needs `required`, listing only actions the agent holds.
- `escalation.after` must be less than `timeout`. Leave the escalated role time to answer.
- A second decision answers `409`.
- When the account of the person who asked is erased, her waiting call is closed as rejected: it keeps no `arguments`, and approving it answers `409`. A call raised by an automation run the erasure empties is closed the same way.
- A decided call keeps who decided, what and when; those erasures take its arguments, its message and its outcome. A decision that could not be saved answers `503` and the call goes on waiting: decide again. A call asked for somebody whose account is gone is refused, not held.
- When its run is deleted, a request goes with it: it answers `404`, and one still waiting never runs.
- A call a person asked for, in a chat or through `POST /api/agents/{name}/execute`, runs with her table and field permissions. What she may not write fails, whoever approves it.
- A request outside the caller's grant answers `404` before its id is looked up, so a real request and a made-up one look the same.
- Deciding needs a role level at least the agent's `role`, else `404`, and always a session, else `401`, even when the grant is `all`.
- An `auth.*` call (opening an account, giving a role, banning, lifting a ban) is approved by an administrator alone, whatever the agent's `role` and `escalation.to`. Anyone else who may decide only rejects it; approving answers `403`. `POST /api/agents/{name}/execute` refuses an `auth.*` action with `400`.
- The person who asked through the execute route may reject her request but not approve it (`403`), unless her role has admin rights.
- A call held in someone's chat is listed, read and decided only by her and by admins; anyone else gets the `404` of an unknown request. In a chat an email, web request, file upload or file deletion always waits, and a record write waits for her confirmation unless `mode: none`. Automation and scheduled runs follow `approval` alone.
- With `auth.passkeys.requireForAdmin` on, those admin rights need a session opened with a passkey: a password session or an API key decides as a member's does. From those she only rejects (approving: `403`) an `auth.*` call, or any call of an agent with a `computer.*` tool.
- What a decision returns: **Agent Approval Decisions**.

## Choosing a mode

| Mode        | Right when                                                                  |
| ----------- | --------------------------------------------------------------------------- |
| `none`      | Every action the agent can take is reversible and low-stakes                |
| `selective` | Most work is routine but a few actions leave the building: the usual answer |
| `all`       | A new agent you do not yet trust, or one whose whole remit is consequential |

For `selective`, ask of each action: if the model gets it wrong, can it be undone? An update on an audited table can. A sent email or a ban cannot. A scheduled agent with `mode: all` still runs at night, but every action waits for the morning and expires if the timeout passes first. Use `selective` to let routine work finish overnight.

## Prove it live

Run the agent and have it send an email: `GET /api/agents/support-agent/approvals` lists the held call, and `POST /api/agents/support-agent/approvals/{id}/approve` as an admin sends it.
