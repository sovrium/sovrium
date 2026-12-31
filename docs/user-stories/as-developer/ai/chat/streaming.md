# Streaming AI Responses

> **Feature Area**: AI Chat - Streaming
> **Spec File**: `specs/ai/chat/streaming.spec.ts`

---

## US-AI-CHAT-STREAMING: Streaming AI Responses

**As a** developer,
**I want to** have the AI chat support streaming responses via SSE,
**so that** users see progressive text generation in real-time instead of waiting for the full response.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                     | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-STREAM-001 | Chat sends `stream: true` to AI provider when streaming endpoint called                                                                                       | ✅     |
| APP-AI-CHAT-STREAM-002 | Streaming response delivers chunks as Server-Sent Events (SSE)                                                                                                | ✅     |
| APP-AI-CHAT-STREAM-003 | Each SSE chunk contains partial message content                                                                                                               | ✅     |
| APP-AI-CHAT-STREAM-004 | Final SSE event includes `[DONE]` marker                                                                                                                      | ✅     |
| APP-AI-CHAT-STREAM-005 | Complete message is assembled from all chunks                                                                                                                 | ✅     |
| APP-AI-CHAT-STREAM-006 | Streaming timeout returns 504 when provider sends no first chunk before `AI_CHAT_STREAM_TIMEOUT`                                                              | ✅     |
| APP-AI-CHAT-STREAM-007 | Connection drop during streaming is handled gracefully                                                                                                        | ✅     |
| APP-AI-CHAT-STREAM-008 | Streamed messages are persisted to conversation history                                                                                                       | ✅     |
| APP-AI-CHAT-STREAM-009 | Streaming respects same RBAC permissions as non-streaming                                                                                                     | ✅     |
| APP-AI-CHAT-STREAM-010 | Partial response is discarded when connection drops before completion                                                                                         | ✅     |
| APP-AI-CHAT-STREAM-011 | SSE chunks are forwarded in real time as the provider emits them                                                                                              | ✅     |
| APP-AI-CHAT-STREAM-012 | `AI_CHAT_STREAM_TIMEOUT` deadlines time-to-first-chunk (not whole exchange)                                                                                   | ✅     |
| APP-AI-CHAT-STREAM-013 | Each streamed event is typed: content deltas, then a final done event carrying the session and stop reason, then the [DONE] marker                            | ✅     |
| APP-AI-CHAT-STREAM-014 | A tool the model calls during a streamed turn is shown as a tool_call event then a tool_result event, before the content of the answer                        | ✅     |
| APP-AI-CHAT-STREAM-015 | Reasoning the provider streams arrives as reasoning events, apart from the answer, and is not saved as part of the reply                                      | ✅     |
| APP-AI-CHAT-STREAM-016 | Stopping a turn ends its stream with done and stop reason stopped, and saves only what was streamed before the stop                                           | ✅     |
| APP-AI-CHAT-STREAM-017 | A tool call held for approval ends the turn as pending approval, and approving it on the chat approval route resumes the turn in a new stream                 | ✅     |
| APP-AI-CHAT-STREAM-018 | Rejecting a held tool call on the chat approval route writes nothing, tells the model it was denied, and only the owner of the conversation can decide        | ✅     |
| APP-AI-CHAT-STREAM-019 | The done event names the saved exchange: its questionId and messageId are the ids the conversation lists for that question and answer                         | ✅     |
| APP-AI-CHAT-STREAM-020 | A model slower to its first token than the server's idle guard, but within the stream's own first-chunk deadline, still streams its answer instead of a `503` | ✅     |

#### Streaming Endpoint

> **Note**: AI chat streaming is configured via environment variables, not app schema.

```
POST /api/ai/chat/stream
Content-Type: application/json
{ message: "...", sessionId: "..." }

Response: text/event-stream
data: {"content": "Hello"}
data: {"content": " world"}
data: [DONE]
```

#### Typed events (APP-AI-CHAT-STREAM-013 … -016)

Every event names its type in the SSE `event:` field and carries JSON in `data:`. The window renders each type differently, so a tool call or the model's reasoning never reads as part of the answer.

| `event:`      | `data:`                                                       | When                                                                |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| `content`     | `{ "text": "…" }`                                             | A piece of the answer                                               |
| `reasoning`   | `{ "text": "…" }`                                             | A piece of the model's reasoning, when streamed                     |
| `tool_call`   | `{ "id", "name", "arguments" }`                               | The model asked for a tool                                          |
| `tool_result` | `{ "id", "name", "ok", "outcome", "content", "approvalId"? }` | The tool answered, failed, was denied, or is held for approval      |
| `elicit`      | `{ "elicitationId", "message", "requestedSchema" }`           | The agent asks the user a question — see [ask-user.md](ask-user.md) |
| `done`        | `{ "sessionId", "messageId", "stopReason" }`                  | The turn ended                                                      |

Reasoning comes from the provider's reasoning field when it has one, or from the `<think>…</think>` span the open reasoning models served by Ollama put in their output; either way it is streamed as `reasoning` and never saved as part of the reply.

`stopReason` is `end` (a final answer), `stopped` (the user stopped it), `length` (the provider's output limit), `tool-limit` (the agent's step limit), `error`, or `awaiting_input` (the turn waits for an answer or an approval). The `data: [DONE]` sentinel still closes the stream, after `done`.

**Outcome.** `outcome` on `tool_result` is `ok`, `failed`, `denied` or `pending-approval`; `ok` is `true` only for `ok`. A `pending-approval` result carries the `approvalId` and the turn ends with `done`, `stopReason: "awaiting_input"`.

**Approval in the chat (APP-AI-CHAT-STREAM-017, -018).** `POST /api/ai/chat/approvals/{approvalId}` with `{ "decision": "approve" | "reject" }` decides a call held in the caller's own conversation and answers with the stream of the resumed turn: the call runs (or is reported `denied` to the model), then the agent's reply streams. It applies the same rules as the agent approval routes (a role at least the agent's, every decision in the approval activity log), and an approval of another user's conversation answers `404`, as an unknown one does. An approval already decided on the agent approval routes, or past its timeout, answers `409` and runs nothing. The paused turn is held in the server's memory and the first decision takes it, so a second decision on the same call, or one sent after a restart, answers `404`. The chat window's Approve and Deny buttons post here (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-020`, `-021`).

**Permissions (APP-AI-CHAT-STREAM-009).** A streamed turn reads with the same permissions as a buffered one. A table the person may not read is offered to the model as no tool, and when she chats with a declared agent whose role reaches further than hers, a call the model makes anyway on that table is reported `denied`: nothing from it reaches the model's next request or the stream.

**Wire and runtime names.** The events above are the SSE wire. The agent runtime's own events, defined in ADR-046 D3, use other names, and the chat stream route maps them: `delta` → `text`, `finishReason: cancelled` → `stopReason: stopped`, `elicit { id, question, schema }` → `{ elicitationId, message, requestedSchema }`. The wire names are pinned by the specs and do not follow a rename in the runtime.

**Stop.** `POST /api/ai/chat/stop` with `{ "sessionId" }` stops the caller's turn in progress on that session: the provider request is aborted, the stream ends with `done` and `stopReason: "stopped"`, and the conversation keeps what was streamed before the stop, marked as stopped. Stopping a session with no turn in progress answers `404`, as does stopping another user's session.

### Environment Variables

| Variable                 | Default | Description                                                           |
| ------------------------ | ------- | --------------------------------------------------------------------- |
| `AI_CHAT_STREAM_TIMEOUT` | `60`    | Ms budget for the provider's FIRST chunk (time-to-first-chunk window) |

> **Timeout semantic:**
> `AI_CHAT_STREAM_TIMEOUT` deadlines the time-to-first-chunk — the window
> during which the provider must land its first SSE event. A breach yields
> HTTP 504 BEFORE any body is written. Once the first chunk arrives the
> bridge commits HTTP 200 and forwards the remainder in real time without
> a further timeout; a stalled provider mid-stream is observable as a
> mid-stream `aborted` termination but cannot retroactively change status.
> Tests: STREAM-006 asserts the boundary; STREAM-012 is the diagnostic
> that proves the semantic by seeding "first chunk immediate + 3s gap
> before [DONE]" with a 2s budget.

### Implementation References

- **Spec**: `specs/ai/chat/streaming.spec.ts`
- **Route**: `src/presentation/api/agents/chat-stream.ts`
- **Bridge**: `src/presentation/api/runtime/effect-sse.ts` (`runEffectSse`)
- **Pattern**: `docs/architecture/patterns/sse-streaming.md`
- **Infrastructure**: Configured via environment variables (see table above)
