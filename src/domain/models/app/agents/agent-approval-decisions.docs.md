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
- A held `code.runTypescript` call shows the whole script and its `inputData`. Approving runs it once and approves none of the calls in it: one the agent's `approval` holds is refused to the code.
- In `arguments`, a value the decision does not need reads `***`: the password of an account to open, a field its table declares `writeOnly`, the credential headers of a web request, the header values of a file upload. The key stays, so she knows a value was set.
- While a call waits, the database keeps that value so that the call can run after a restart: whoever reads the database or its backups can read it. Once the call is approved, rejected or expired, `***` replaces it.
- A credential written in an address or a body is shown: put it in a connection instead.
- A waiting call asked in a chat or at `/execute` whose asker is no longer known reads `rejected` with no arguments, and approving it answers `409`. Ask again.
- A signed-out caller is answered `401` at `/execute` when the call would wait. Sign in first.
- She also reads `origin.kind`: `mail`, `automation`, `schedule`, `chat` or `execute`, with the run, the automation, and for mail the received message's id.
- Others in the grant see the request without `arguments` and `origin`.
- In an app serving customer organisations, the requests of an erased one, and their lines in `GET /api/activity`, are read by nobody from then on, administrators included.

## Prove it live

Hold a call, then remove `record.update` from the agent's `tools` and approve it: the answer reads `approved` with `execution.outcome: "not-run"` and `APPROVAL_CANNOT_RUN`.
