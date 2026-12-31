# AI Chat Streaming and Approvals

> Streaming a chat answer as server-sent events while the model writes it, what each event carries, and stopping a turn.

Use when the person asks: "show the answer as it is written", "let people stop a long answer", "show which tools the assistant used", "why did the answer stop?".

## Operation

No operation ships for this yet: an `ai-chat` streams on its own. Another program calls `POST /api/ai/chat/stream`, with the body and permissions of `POST /api/ai/chat`:

```http
POST /api/ai/chat/stream
Content-Type: application/json

{ "message": "Summarise this week's open tickets", "sessionId": "sess_abc123" }
```

## Config

```yaml
pages:
  - { name: assistant, path: /assistant, components: [{ type: ai-chat }] }
```

## The events

Each event names its type and carries JSON; a final `data: [DONE]` follows `done`.

```text
event: tool_call
data: { "id": "call_1", "name": "record.list", "arguments": { "table": "tickets" } }

event: content
data: { "text": "Three tickets are still open." }

event: done
data: { "sessionId": "sess_abc123", "messageId": "msg_42", "questionId": "msg_41", "stopReason": "end" }
```

| Event         | Carries                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| `content`     | `{ text }`, the next piece of the answer; now and then `html`, the answer so far rendered and sanitized |
| `reasoning`   | `{ text }`, the model's thinking, apart from the answer (a reasoning model's `<think>` block too)       |
| `tool_call`   | `{ id, name, arguments, input }`, a tool the agent calls                                                |
| `tool_result` | `{ id, name, ok, outcome, content, output }`: `ok`, `denied`, `failed` or `pending-approval`            |
| `elicit`      | `{ elicitationId, message, requestedSchema }`, a question to the person (**AI Chat Questions**)         |
| `done`        | `{ sessionId, messageId, questionId, stopReason, html, citations? }`, last                              |

## Constraints

- `stopReason` is `end`, `stopped`, `awaiting_input`, `length`, `tool-limit` or `error`. Keep `messageId` and `questionId` to edit or regenerate the turn. Reasoning is never saved.
- `input` and `output` preview a call's arguments and result, up to 2,000 characters each, flagged `inputTruncated` or `outputTruncated` when cut.
- A preview never holds a value the reader may not read, including what the model wrote into such a field or a filter on it. A call refused by her permissions reads like a call on a table the agent cannot reach.
- A failed write names the action, the table and at most the field, never the value or the database's message. A duplicate she could read everywhere says the value for that field is already taken, as the records API's `409` does.
- A failed request names only the HTTP status, a timeout, an unresolved host, a refused connection, an untrusted certificate or a blocked address. The full reason stays in the server log.
- Reply Markdown is rendered on the server: raw HTML shows as text, and an image a reply names is never loaded.
- No first chunk before `AI_CHAT_STREAM_TIMEOUT`: `504`. A dropped connection discards the partial answer; nothing is saved.

## Constraints on stopping

- `POST /api/ai/chat/stop` with `{ "sessionId": "sess_abc123" }` answers `202`. A running tool call finishes first. The stream ends with `stopReason: stopped` and keeps what was streamed.
- `404`: no turn is in progress for that session, or, in an app without `auth`, the stop lacks the stream's `sovrium_chat_visitor` cookie.
- Approving held calls: **AI Chat Approvals**.

## Prove it live

Ask a question in the chat and stop it mid-answer: the text written so far stays, and the stream's `done` event says `stopReason: stopped`.
