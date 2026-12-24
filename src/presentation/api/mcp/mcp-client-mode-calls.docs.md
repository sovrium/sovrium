# Client Mode Tool Calls and Questions

> What happens when an agent calls a tool on an external MCP server: which calls wait for a person's approval, how answers and failures reach the model, and how a server's question reaches the person.

Use when the person asks: "approve what my agent does in the CRM", "the agent's tool call timed out", "the registry asks which company I meant", "can an external tool write without asking me?".

## Operation

No operation ships for this yet: a person approves a held call, or answers a server's question, on the routes below.

## Config

```bash
curl --cookie "$SOVRIUM_SESSION" "https://your-app.example.com/api/agents/sales-agent/approvals?status=pending"
curl --cookie "$SOVRIUM_SESSION" -X POST https://your-app.example.com/api/agents/sales-agent/approvals/<id>/approve
```

## Constraints on a tool call

- Wherever an agent runs (chat, an `ai:agent` automation step, a scheduled run), the model is offered its external tools, and a tool it calls is sent to the server. An unreachable server offers no tool; the agent still answers.
- Only a tool the server marks `readOnlyHint: true` runs at once. Any other is treated as one that writes: it is held as a pending approval of the agent, under its qualified name, and runs once approved. A rejected call never runs.
- The answer reaches the model fenced and labelled as external tool output, never as instructions. A very long answer is cut, and the cut is marked.
- A call that outlasts `MCP_CLIENT_TIMEOUT` is abandoned; the model is told it timed out and answers anyway.
- A call is never retried, since it may write twice. A server failing mid-call gives the model the failure, and the turn ends with an answer.

## Constraints on a server's question

- A server may ask the person a question while it runs a tool (an elicitation), such as which of three companies with the same name it meant. It is relayed like the agent's own `ask_user` question.
- On a streamed chat with a signed-in person, the stream sends an `elicit` event naming the `server`, then ends with `stopReason: "awaiting_input"`. She answers on `POST /api/ai/chat/elicitations/{elicitationId}` with `accept`, `decline` or `cancel`, and the tool call finishes.
- `cancel` reaches the server and the call finishes, but the turn stops there, its question marked cancelled.
- An unanswered question is cancelled after an hour. `MCP_CLIENT_TIMEOUT` does not bound the wait for a person.
- A form must be flat: at most twelve string, number, integer or boolean fields. Anything else is answered `-32602`, and the call and the turn go on.
- Where nobody can answer (an `ai:agent` step, a scheduled run, the buffered chat routes), the question is cancelled at once and the run goes on.
- Form mode only, and only when the app has `auth`. URL mode is never offered, so no server can send a person to an address.

## Prove it live

Ask the agent for something a write tool does: the pending approvals route lists the call under `<server>__<tool>`, and nothing reaches the server until it is approved.
