# AI Chat Streaming and Approvals

> Streaming a chat answer as server-sent events, stopping a turn, approving an agent's call, and answering the questions an agent asks.

`POST /api/ai/chat/stream` sends the answer as server-sent events while the model writes it. Body and permissions match `POST /api/ai/chat`.

```http
POST /api/ai/chat/stream
Content-Type: application/json

{ "message": "Summarise this week's open tickets", "sessionId": "sess_abc123" }
```

## The events

Each event names its type and carries JSON. A final `data: [DONE]` follows `done`:

```text
event: tool_call
data: { "id": "call_1", "name": "record.list", "arguments": { "table": "tickets" } }

event: tool_result
data: { "id": "call_1", "name": "record.list", "ok": true, "outcome": "ok" }

event: content
data: { "text": "Three tickets are still open." }

event: done
data: { "sessionId": "sess_abc123", "messageId": "msg_42", "questionId": "msg_41", "stopReason": "end" }

data: [DONE]
```

| Event         | Carries                                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------- |
| `content`     | `{ text }`, the next piece of the answer; now and then `html`, the answer so far rendered and sanitized         |
| `reasoning`   | `{ text }`, the model's thinking, apart from the answer (a reasoning model's `<think>` block too)               |
| `tool_call`   | `{ id, name, arguments, input }`, a tool the agent calls                                                        |
| `tool_result` | `{ id, name, ok, outcome, content, output }`, what the call did: `ok`, `denied`, `failed` or `pending-approval` |
| `elicit`      | `{ elicitationId, message, requestedSchema }`, a question the agent asks the person (below)                     |
| `done`        | `{ sessionId, messageId, questionId, stopReason, html, citations? }`, last (below)                              |

`stopReason` is `end`, `stopped`, `awaiting_input`, `length`, `tool-limit` or `error`. Keep `messageId` and `questionId` to edit or regenerate the turn. Reasoning is never saved.

`input` and `output` preview a call's arguments and result, up to 2,000 characters each, flagged `inputTruncated` or `outputTruncated` when cut.

:::details What the previews and errors never show

- A preview never holds a value the reader may not read, including what the model wrote into such a field or a filter on it.
- A call refused by her permissions reads like a call on a table the agent cannot reach.
- A failed write names the action, the table and at most the field. It never repeats the value or the database's message. A duplicate she could read everywhere says the value for that field is already taken, as the records API's `409` does.
- A failed request names only the HTTP status, a timeout, an unresolved host, a refused connection, an untrusted certificate or a blocked address. The full reason stays in the server log.
- Reply Markdown is rendered on the server: raw HTML shows as text, and an image a reply names is never loaded.

:::

:::details When the stream fails

- No first chunk before `AI_CHAT_STREAM_TIMEOUT`: `504`.
- A dropped connection discards the partial answer. Nothing is saved.

:::

## Stopping a turn

```http
POST /api/ai/chat/stop
Content-Type: application/json

{ "sessionId": "sess_abc123" }
```

It answers `202`. A running tool call finishes first. The stream ends with `stopReason: stopped` and keeps what was streamed.

:::details When a stop answers `404`

- No turn is in progress for that session.
- In an app without `auth`, the stop lacks the stream's `sovrium_chat_visitor` cookie.

:::

## Approving a call

A call that needs approval arrives as `tool_result` with `outcome: pending-approval` and an `approvalId`, and the turn ends with `awaiting_input`. The person the turn answered decides:

```http
POST /api/ai/chat/approvals/{approvalId}
Content-Type: application/json

{ "decision": "approve" }
```

The rest of the turn streams back. Approved, the call runs as that person; rejected, the model is told. In a chat, these calls wait even when the agent's `approval` rule would not:

- a record write, unless the agent declares `approval: { mode: none }`
- an email, a web request, or a file upload or deletion. The asker may only reject these; an admin approves them on the agent's approval routes.

:::details When an approval answers `403`, `404` or `409`

- `403`: the asker approved an email, web request or file call without admin rights. Approve it on `/api/agents/{agent}/approvals/{id}/approve` as an admin.
- `404`: anyone but the person the turn answered, a second decision on the same call, or any decision after a restart (the paused turn lives in memory). Send the message again.
- `409`: the approval was decided on the agent's own routes, or timed out.
- An agent's email always goes from the server's sender, under the app's name, with no blind copy.
- An agent listing `code.runTypescript` cannot be reached from a chat at all.

:::

The buffered `POST /api/ai/chat` lists held writes in its reply instead. Confirm one on `POST /api/agents/{agent}/approvals/{id}/approve`, or `/reject`:

```json
{
  "pendingApprovals": [
    {
      "id": "apr_7",
      "tool": "record.update",
      "table": "tickets",
      "operation": "update",
      "expiresAt": "2026-12-04T10:00:00Z"
    }
  ]
}
```

## When the agent asks a question

In a streamed chat, an agent can ask the signed-in person a short form with its `ask_user` tool. The stream carries `elicit`, ends with `awaiting_input`, and she answers:

```http
POST /api/ai/chat/elicitations/{elicitationId}
Content-Type: application/json

{ "action": "accept", "content": { "date": "2026-12-04" } }
```

| `action`  | Means                                                     |
| --------- | --------------------------------------------------------- |
| `accept`  | The answer, one value per field                           |
| `decline` | She skips the question; the model reads that and goes on  |
| `cancel`  | She dismisses it; the turn ends and no tool runs after it |

Sending a new message cancels an open question.

:::details When a question is not shown or its answer is refused

- Fields must be flat: string (with `enum` or a `format` of `date`, `date-time`, `email` or `uri`), number, integer or boolean. A nested form is not shown, and the model asks in prose instead.
- At most 12 fields, 50 choices per field and a 2,000-character question.
- A missing required field, a value outside the choices, a wrong type or a text over 4,000 characters answers `400`, naming the field. The question stays open.
- Anyone but the person asked gets `404`. An answered question, or one open over an hour, answers `409`. A restart loses open questions.
- `ask_user` is never offered to an automation, a schedule, a visitor signed in to nothing, or the buffered `POST /api/ai/chat`.

:::
