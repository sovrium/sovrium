# Agents Ask the User

> **Feature Area**: AI - Chat - Questions to the User

## US-AI-CHAT-ASK-USER: An Agent Asks a Structured Question and Waits for the Answer

**As a** developer,
**I want to** let an agent in a chat stop and ask the user a short, structured question — a choice, a date, a free answer — and to continue once it is answered,
**so that** the agent asks for what it is missing instead of guessing, and the user answers in a form rather than in prose the agent must parse.

### How It Works

In a chat with a person, every agent has a built-in `ask_user` tool. It is shaped like the form mode of MCP elicitation: a `message` and a `requestedSchema` that is a **flat** object of primitive fields — strings (optionally an `enum` of choices, or a `format` such as `date` or `email`), numbers, integers and booleans, each with a `title`, plus a `required` list. Nested objects and arrays are refused: the model is told so, and nothing is shown to the user.

When the model calls `ask_user`, the turn pauses. The stream emits an `elicit` event (`elicitationId`, `message`, `requestedSchema`) and ends with `done`, `stopReason: "awaiting_input"`. The window renders the question as a form.

The user answers with `POST /api/ai/chat/elicitations/{elicitationId}`:

- `{ "action": "accept", "content": { … } }` — the answer, checked against the schema (a missing required field or a value outside the choices answers `400`, and the question stays open);
- `{ "action": "decline" }` — the user skips the question;
- `{ "action": "cancel" }` — the user dismisses it, typically by sending a new message instead of answering. A cancel **closes** the question and does not resume the turn (see below).

The answer goes back to the model as the tool's result, and the turn resumes; the response is the stream of the resumed turn. Only the user whose conversation it is can answer; anyone else gets `404`.

`ask_user` exists only where a person is in the conversation. An agent run by an automation or a schedule is not offered it.

### In the chat window: the `questionnaire` in agent mode

The questionnaire an author places on a page submits through `formRef`. In agent mode there is no `formRef`: the agent's turn supplies the questions, and the answer goes back to that turn. A question an external MCP server asks during a tool call is drawn the same way (see [client-elicitation.md](../mcp/client-elicitation.md)).

The window draws an `elicit` event inside the agent's turn (the assistant `message`) as a `questionnaire` with `data-mode="agent"` and the hook `chat-elicitation`. Above the first screen, a `questionnaire-message` line reads the event's `message`. Each property of `requestedSchema` becomes one screen, in order:

| Property                                          | Screen                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| string with `enum`                                | one radio choice per value; picking one moves to the next screen   |
| boolean                                           | two choices, "Yes" and "No"                                        |
| string (`format: date`, `email`), number, integer | a typed box labelled by the `title`, of that input type, with Next |
| not in `required`                                 | the screen also offers Skip                                        |

The screen's legend is the property's `title`. On the last screen, the submit button reads "Send answer", and Skip sends too. The answers go out in one request, `POST /api/ai/chat/elicitations/{elicitationId}`, as `{ "action": "accept", "content": { … } }`, and a skipped optional property is left out. Every screen also offers **Decline**, which sends `{ "action": "decline" }`. Sending a new message from the composer while a question is open sends `{ "action": "cancel" }` first.

Once it is answered, the questionnaire gives way to a `marker` (`chat-elicitation-answered`) that reads either "Answered: " followed by the values joined with " · ", or "Declined". The resumed turn streams into the same answer. A `400` (the answer does not fit the schema) keeps the questionnaire open, on the screen of the first failing field, with the server's message as its error.

A question the server no longer holds — answered from another tab, or open too long — answers `404` or `409`. The window then closes it rather than showing the server's sentence as a field error: the questionnaire gives way to a `marker` (`chat-elicitation-closed`) reading "This question is closed. Ask again if you still need it." ("Cette question est close. Redemandez si vous en avez encore besoin." on a French page). No failure line is drawn, and nothing is sent again. Only a `400` keeps the questionnaire open.

### A cancelled question closes; only a decline is an answer

When the person sends a new message instead of answering, the window cancels the open question. A cancel **closes** the question: the paused turn does not resume, the model is not called, and no tool runs. The new message carries the conversation on. The paused turn is saved to the history — the person's original message and the agent's question, marked cancelled — so neither disappears. A **decline** is a real answer, so it resumes the turn and tells the agent the person declined.

Why a cancel does not resume the turn:

- **No invisible model call.** Resuming would ask the model for a reply nobody is waiting to read, at the same moment the new message asks it something else.
- **No unseen tools.** A resumed step can call tools; a cancel would then run actions the person never sees the result of.
- **No lost history.** The paused turn is saved as it stood, the question marked cancelled, instead of being dropped with its continuation.
- **No race with stop.** A resumed turn would register as running while the new message's turn starts, and a stop could reach the wrong one.

### Acceptance Criteria

| Spec ID             | Criterion                                                                                                                                                                                | Status |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-ASK-001 | When the agent asks the user, the stream emits an elicit event with the message and the flat schema, and the turn waits                                                                  | ✅     |
| APP-AI-CHAT-ASK-002 | An accepted answer reaches the model as the tool's result and the resumed turn streams the agent's reply                                                                                 | ✅     |
| APP-AI-CHAT-ASK-003 | A skipped question reaches the model as declined, and the agent continues without the answer                                                                                             | ✅     |
| APP-AI-CHAT-ASK-004 | An answer missing a required field or outside the offered choices is refused with 400 and the question stays open                                                                        | ✅     |
| APP-AI-CHAT-ASK-005 | A question with a nested field is not shown to the user; the model is told the fields must be flat                                                                                       | ✅     |
| APP-AI-CHAT-ASK-006 | Only the user whose conversation it is can answer a question; anyone else gets 404                                                                                                       | ✅     |
| APP-AI-CHAT-ASK-007 | An agent run by an automation is not offered ask_user                                                                                                                                    | ✅     |
| APP-AI-CHAT-ASK-008 | In the chat window, the question renders inside the agent's turn as a questionnaire in agent mode, one screen per field, and sending the answers resumes the turn with the agent's reply | ✅     |
| APP-AI-CHAT-ASK-009 | In the chat window, Decline on the questionnaire sends a declined answer, and the agent continues without it                                                                             | ✅     |
| APP-AI-CHAT-ASK-010 | A cancelled question closes without asking the agent again; the paused turn stays in the history marked cancelled, and the next message is answered                                      | ✅     |
| APP-AI-CHAT-ASK-011 | In the chat window, a question the server no longer holds gives way to a closed marker, while a refused answer keeps the questionnaire open                                              | ✅     |

### E2E Spec File

- `specs/ai/chat/ask-user.spec.ts`

### Implementation References

- **Streaming chat route**: `src/presentation/api/agents/chat-stream.ts`
- **Agent-bound chat tool loop**: `src/presentation/api/agents/chat-tool-calling.ts`
- **The questionnaire it extends**: `src/presentation/islands/questionnaire-island.tsx`

### Inspiration

- MCP elicitation, form mode (revision 2025-06-18): flat primitive schemas, `accept` / `decline` / `cancel`.
- Claude's "ask the user" questions: a short form instead of a paragraph to parse.
