# Agent Permissions & Approval

> Two different questions: who may set an agent in motion, and which of its actions stop and wait for a person once it is running.

`permissions.trigger` decides who may call an agent. `approval` decides which of its actions wait for a person.

```yaml
agents:
  - name: support-agent
    role: support
    systemPrompt: You are a courteous support assistant.
    permissions:
      type: agent
      trigger: [admin, member]
```

## Who may call an agent

<!-- sovrium:options AgentPermissionsSchema -->

| Value             | Admits                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| omitted           | Any signed-in caller, and nobody else                                        |
| `authenticated`   | Any signed-in caller: the same rule, said out loud                           |
| `all`             | Everyone, anonymous callers included; the explicit opt-in for a public agent |
| `[admin, member]` | Callers holding a listed role; `admin` satisfies any role array              |
| `none`            | Nobody: the agent runs only from automation `agent` steps and its schedule   |

**An agent with no grant is closed to anonymous callers.** A public agent, such as a support bot on a marketing page, needs `trigger: all`.

The grant also covers reading the agent back: its definition, schedule, usage and pending approvals. These carry its prompts and allowlist. The grant does not limit what the agent then does, so a viewer allowed to call an admin-role agent acts with more power than their own.

:::details When a caller gets `404`, or the agent runs anyway

- A caller outside the grant gets `404`, never `403` or `401`, with a body naming no agent. On these routes the `404` is the permission error.
- Listing agents always needs a session, and shows only the agents the caller may call.
- `none` closes every route to everyone, admins included, except deciding its approvals (admins and the top role). It is required for an agent holding `code.runTypescript`.
- The agent's own schedule is not a caller: restricting the grant does not stop it.
- An app declaring agents without authentication is refused at startup.

:::

## Approval

`approval` holds a tool call until a person approves it. The rest of the run goes on.

```yaml
approval:
  mode: selective # none, all or selective
  required: [record.delete, email.send]
  timeout: 1800 # seconds; default 3600
  escalation:
    after: 600 # ask `to` after ten minutes
    to: admin
```

Here an email waits for a person. After ten minutes nobody has acted, so the request goes to an admin. At thirty minutes it expires, and nothing runs.

<!-- sovrium:options AgentApprovalSchema -->

<!-- sovrium:options AgentApprovalEscalationSchema -->

Approved, the call runs as the agent, never as the approver, from the arguments it stored. A request survives a restart and can still be decided. Rejected, nothing runs.

:::details When an approval is refused

- `selective` needs `required`, listing only actions the agent holds.
- `escalation.after` must be less than `timeout`. Leave the escalated role time to answer.
- A second decision answers `409`.
- A request outside the caller's grant answers `404` before its id is looked up, so a real request and a made-up one look the same.
- Deciding needs a role level at least the agent's `role`, else `404`, and always a session, else `401`, even when the grant is `all`.

:::

## What a decision returns

The answer, and the request read later, carries `execution`:

| `execution`                                                    | When                                                                                                                                        | `actionExecuted` | `executedAs` |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------ |
| `{ outcome: "succeeded" }`                                     | the call ran and did what it asked                                                                                                          | `true`           | the agent    |
| `{ outcome: "failed", code, message }`                         | the call ran and failed; `message` says why in words safe to show                                                                           | `false`          | the agent    |
| `{ outcome: "not-run", code: "APPROVAL_CANNOT_RUN", message }` | the call could no longer run: the agent is no longer declared, is turned off (`enabled: false`), or no longer holds the action or the table | `false`          | absent       |

The decision stays `approved` in every case.

:::details What a person who may decide reads on a request

- `arguments`: the call as the agent wrote it, each text cut at 2,000 characters and each list at 100 items.
- `origin.kind`: `mail`, `automation`, `schedule`, `chat` or `execute`, with the run, the automation, and for mail the received message's id.
- Others in the grant see the request without these two.

:::

## What a chat always holds

When an agent answers a person, an email, a web request, a file upload or a file deletion always waits. She may reject it but not approve it (`403`) unless her role has admin rights. A record write waits for her confirmation in the chat, unless `mode: none`. Automation and scheduled runs follow `approval` alone.

## Choosing a mode

| Mode        | Right when                                                                  |
| ----------- | --------------------------------------------------------------------------- |
| `none`      | Every action the agent can take is reversible and low-stakes                |
| `selective` | Most work is routine but a few actions leave the building: the usual answer |
| `all`       | A new agent you do not yet trust, or one whose whole remit is consequential |

For `selective`, ask of each action: if the model gets it wrong, can I undo it? An update on an audited table can be undone. A sent email or a ban cannot.

A scheduled agent with `mode: all` still runs at night, but every action waits for the morning and expires if the timeout passes first. Use `selective` to let routine work finish overnight.
