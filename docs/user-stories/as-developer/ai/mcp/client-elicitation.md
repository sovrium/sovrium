# External MCP Servers Ask the Person Chatting (Client Elicitation)

> **Feature Area**: AI - MCP - Client

## US-AI-MCP-CLIENT-ELICITATION: A Server's Question Reaches the Person Chatting

**As a** developer,
**I want to** let an external MCP server my agent calls ask the person chatting a short question, through the same form as the agent's own `ask_user`,
**so that** a tool that needs a choice it cannot make alone — which of three companies, which account — asks for it instead of guessing or failing, and the person answers once, in the window she is already using.

### How It Works

MCP lets a server, while it runs a tool, send the client an `elicitation/create` request: a `message` and a `requestedSchema` (form mode). The external servers an agent reaches are still the ones the operator declared (`MCP_CLIENT_SERVERS`, see [client.md](client.md)); nothing here lets a person or a schema author add one.

When a declared server asks during a tool call made in a streamed chat, the platform treats the question exactly like an agent's `ask_user`:

1. The turn pauses. The stream emits an `elicit` event — `elicitationId`, the server's `message` and `requestedSchema`, and `server`, the declared name of the server asking — then `done` with `stopReason: "awaiting_input"`.
2. The window draws it as the same agent-mode questionnaire, and says which server is asking.
3. The person answers on the same route as an `ask_user` question, `POST /api/ai/chat/elicitations/{elicitationId}`, with `accept` (checked against the form), `decline` or `cancel`.
4. The answer goes to the server as the MCP result of its request — `{ "action": "accept", "content": { … } }`, `{ "action": "decline" }` or `{ "action": "cancel" }` — the tool call completes with the server's result, and the turn resumes.

The time the person takes to answer is hers: `MCP_CLIENT_TIMEOUT` bounds each request to the server, not the wait for her answer.

### What the person is never shown

A server is an outside party, so its form passes the same rule as the model's own `ask_user`: a flat object of at most twelve primitive fields (strings, optionally with choices or a `date`, `date-time`, `email` or `uri` format; numbers; integers; booleans). A form with a nested object or a list, or with more fields, is not shown. The server receives a JSON-RPC error `-32602` (invalid params) for its request, the tool call completes with whatever the server answers then, and the turn goes on.

Only form mode is relayed. The client never declares URL mode, so a server must not send a person to a URL through it.

### A question set aside

The person may send a new message instead of answering. The question then closes as cancelled, the server receives `cancel`, and the turn shows one line in its place: "Asked by" the server's name, then the server's question. The line is saved with the conversation, so reopening the conversation later, after a reload included, shows the same line naming the same server.

### Where nobody can answer

An agent run by an automation, a scheduled run, or a chat on the buffered route (which can draw no form) has nobody to show a form to. There, a server's question is answered `cancel` at once, the tool call completes, and the run goes on.

### What the client declares

On its handshake (`initialize`), the client declares the `elicitation` capability, in form mode only, when the app has auth — the only case where a signed-in person can answer and her answer be checked against her conversation. In an app without auth it declares no elicitation, so a server knows not to ask.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                               | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ELICIT-001 | A server's question during a tool call reaches the person chatting as the same elicit event as ask_user, naming the server, and the turn waits                          | ✅     |
| APP-AI-MCP-ELICIT-002 | Accept, decline and cancel are relayed back to the server as the MCP elicitation result                                                                                 | ✅     |
| APP-AI-MCP-ELICIT-003 | Once answered, the tool call completes with the server's result and the turn continues, however long the person took                                                    | ✅     |
| APP-AI-MCP-ELICIT-004 | A server form that is not flat, or has more than twelve fields, never reaches the person; the server gets an invalid-params error and the turn goes on                  | ✅     |
| APP-AI-MCP-ELICIT-005 | Where nobody can answer a form (an automation's agent step, a buffered chat), the server's question is cancelled at once and the run continues                          | ✅     |
| APP-AI-MCP-ELICIT-006 | The client declares the elicitation capability, in form mode only, where a signed-in person can answer, and not in an app without auth                                  | ✅     |
| APP-AI-MCP-ELICIT-007 | In the chat window, a server's question renders inside the agent's turn as the agent-mode questionnaire naming the server, and the answer sent there reaches the server | ✅     |
| APP-AI-MCP-ELICIT-008 | A server's question the person set aside by sending a new message still says which server asked it once the conversation is reopened after a reload                     | ✅     |

### Inspiration

- The MCP specification, revision 2025-11-25, client elicitation in form mode: flat primitive schemas, `accept` / `decline` / `cancel`, a client that SHOULD show which server is asking and MAY refuse a request it cannot present.
- Claude Desktop and Claude Code: a server's question is shown in the conversation that triggered the tool, not in a separate place.

### E2E Spec File

- `specs/ai/mcp/client-elicitation.spec.ts`

### Implementation References

- **Client**: `src/infrastructure/ai/mcp-client/` (Streamable HTTP sessions), behind the `McpClient` port (`src/application/ports/services/mcp-client.ts`)
- **Agent tool surface**: `src/application/use-cases/agents/mcp-agent-tools.ts`
- **Streaming chat route**: `src/presentation/api/agents/chat-stream.ts`
