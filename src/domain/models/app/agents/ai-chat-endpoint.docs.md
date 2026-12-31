# AI Chat Endpoint

> Calling the chat from another program over HTTP, continuing a conversation, chatting without an account, and what a caller sees when the provider fails.

Use when the person asks: "let our other tool ask the assistant questions", "call the chat from a script", "visitors without an account can use the chat", "the chat shows an error".

## Operation

No operation ships for this yet: the chat endpoint is mounted once a provider is set and the page has an `ai-chat`.

## Config

```yaml
pages:
  - {
      name: ask,
      path: /ask,
      components: [{ type: ai-chat, placeholder: Ask about our opening hours }],
    }
```

Then call it with a session cookie or an API key, like every API route:

```http
POST /api/ai/chat
Content-Type: application/json
x-api-key: <your-api-key>

{ "message": "How many open tickets are there?", "context": { "table": "tickets" }, "sessionId": "sess_abc123" }
```

## Constraints

- The reply carries the text, the actions taken and the `sessionId` to continue with. To continue from an older version of a conversation, send `parentId`, the id of the last message shown.
- A bearer token is not a credential here: `401`. Use a session cookie or the `x-api-key` header.
- Every route under `/api/ai/` and `/api/agents/` takes JSON. Any other body type answers `415` before the model is asked, so another site cannot post to the chat without a preflight. Attachment uploads and dictation take multipart form data instead.
- The provider fails: chat answers with a readable error, never the provider's internal message. No provider configured: it shows a disabled state instead of an error.

## Constraints on visitors without an account

- In an app without `auth`, a conversation lives in memory for the browser that wrote it.
- The first request sets a `sovrium_chat_visitor` cookie: HttpOnly, `SameSite=Lax`, scoped to `/api/ai`, ending with the browser session.
- Another browser naming the same `sessionId` starts an empty conversation. A restart clears these conversations.
- Signed-in users' conversations are stored: **AI Conversation History**.

## Prove it live

Send the request above twice with the returned `sessionId`: the second answer remembers the first question. The same call with `Authorization: Bearer …` instead answers `401`.
