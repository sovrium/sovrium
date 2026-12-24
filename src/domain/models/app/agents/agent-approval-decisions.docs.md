# Agent Approval Decisions

> What an approval decision returns, why an approved call may still not run, and what a person who may decide reads on a held request.

Use when the person asks: "I approved it but nothing happened", "did the approved email actually go out?", "show me what the agent wanted to do before I approve".

## Operation

No operation ships for this yet: decide on `POST /api/agents/{agent}/approvals/{id}/approve` or `/reject`.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
agents:
  - name: support-agent
    role: member
    systemPrompt: You resolve tickets.
    tools: { tables: [tickets], actions: [record.update] }
    approval: { mode: all }
```

The answer, and the request read later, carries `execution`:

```json
{
  "status": "approved",
  "execution": { "outcome": "failed", "code": "…", "message": "…" },
  "actionExecuted": false
}
```

## What `execution` says

| `execution`                                                    | When                                                                                                          | `actionExecuted` | `executedAs` |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------- | ------------ |
| `{ outcome: "succeeded" }`                                     | the call ran and did what it asked                                                                            | `true`           | the agent    |
| `{ outcome: "failed", code, message }`                         | the call ran and failed; `message` says why in words safe to show                                             | `false`          | the agent    |
| `{ outcome: "not-run", code: "APPROVAL_CANNOT_RUN", message }` | the agent is no longer declared, is turned off (`enabled: false`), or no longer holds the action or the table | `false`          | absent       |

## Constraints

- The decision stays `approved` in every case: read `execution` to know whether the call ran.
- A person who may decide reads `arguments`: the call as the agent wrote it, each text cut at 2,000 characters and each list at 100 items.
- She also reads `origin.kind`: `mail`, `automation`, `schedule`, `chat` or `execute`, with the run, the automation, and for mail the received message's id.
- Others in the grant see the request without `arguments` and `origin`.

## Prove it live

Hold a call, then remove `record.update` from the agent's `tools` and approve it: the answer reads `approved` with `execution.outcome: "not-run"` and `APPROVAL_CANNOT_RUN`.
