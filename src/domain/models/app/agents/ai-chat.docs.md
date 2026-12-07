# AI Chat

> A conversational interface over your data: what it may and may not do, why it works through tool calls, and the limits an operator sets.

AI chat lets people query and change your records in plain language. Once a provider is set, it sees every table, within each user's permissions, and logs every action.

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: ai-chat
        agent: support-agent # an entry of `agents`; omit it for the default provider
        placeholder: Ask about your tickets...
        chatHeight: 600
        showHistory: true
        allowAttachments: false
        props:
          suggestions:
            - Which tickets are still open?
            - $t:chat.prompt.overdueInvoices
            - Show me the quotes waiting on a customer
```

## What it can and cannot do

| Chat can                                                          | Chat cannot                                  |
| ----------------------------------------------------------------- | -------------------------------------------- |
| Query records across tables in natural language                   | Modify table schemas                         |
| Create, update and delete records, with destructive ops confirmed | Create or modify automations                 |
| Trigger a manual automation the user may run                      | Reach records outside the user's permissions |
| Keep conversation context within a session                        | Bypass field-level permissions               |

The model never answers from memory. It calls a tool (query, change, trigger), Sovrium checks the user's permissions and runs it, and the model writes the reply from the result. A delete or other destructive change asks for confirmation first, and the count it shows includes only records that user can reach.

:::details What a user can reach through chat

- Chat reads and writes exactly what the records API lets the same user read and write: her role, her groups, her assignment roles and the table's row-level rules.
- A table she may not read, or whose list shows her no row, reads like a table the app does not have. The model is not told it exists.
- A field she may neither read nor write is treated as absent. A field she may read but not write is refused with `404`, and so is a table she may list but not write.
- A record a row-level rule hides, a record in the trash and a missing record all answer as not found. Nothing is written.
- A create the table's create rule refuses her answers `404`, as the records API does. Nothing is written.
- A value another record already holds in a `unique` field writes nothing, and the reply names that field. When only records she may not read hold it, chat answers `404` and names no field.
- Counts, totals, averages, filters and sorts run only over fields and rows she may read.
- A delete through chat moves records to the trash, where they can be restored.
- An agent named by the component reads under its own declared role instead.
- An automation runs only when the user may run its manual trigger: its `requiredRole`, or `admin` when it names none. `permissions.trigger` narrows that further, never widens it. A refused trigger answers `404`.

:::

## Starter prompts

`props.suggestions` shows chips under the empty composer, in the order you list them. A chip fills the message box and waits: the reader edits or sends it. Each entry may be a `$t:` translation key.

## Opening words from a link

`draftParam` names a query parameter the chat reads its opening words from.

```yaml
- type: ai-chat
  draftParam: q # /ask?q=Which%20invoices%20are%20overdue
```

The words land in the message box, focused, and nothing is sent. They stay in the browser's history, like a search.

## The REST endpoint

`POST /api/ai/chat` takes a session cookie or an API key, like every API route.

```http
POST /api/ai/chat
Content-Type: application/json
x-api-key: <your-api-key>

{
  "message": "How many open tickets are there?",
  "context": { "table": "tickets" },
  "sessionId": "sess_abc123"
}
```

The reply carries the text, the actions taken and the `sessionId` to continue with. To continue from an older version of a conversation, send `parentId`, the id of the last message you show.

Streaming, stopping a turn and approvals are on **AI Chat Streaming and Approvals**. Files and dictation are on **AI Chat Files and Dictation**.

:::details When the endpoint answers `401` or `415`

- A bearer token is not a credential here: `401`. Use a session cookie or the `x-api-key` header.
- Every route under `/api/ai/` and `/api/agents/` takes JSON. Any other body type answers `415` before the model is asked, so another site cannot post to your chat without a preflight. Attachment uploads and dictation take multipart form data instead.

:::

## Rate limits

Per-user limits cap what chat costs you. They are environment variables.

| Variable                     | Controls                                  | Unset means                                     |
| ---------------------------- | ----------------------------------------- | ----------------------------------------------- |
| `AI_CHAT_RATE_LIMIT`         | Messages per window, per user             | 60 on a hosted provider, **no limit** on Ollama |
| `AI_CHAT_RATE_WINDOW`        | The window length, in seconds             | 60                                              |
| `AI_CHAT_MAX_MESSAGE_LENGTH` | The longest message, in characters        | 10000 on a hosted provider, no limit on Ollama  |
| `AI_CHAT_STREAM_TIMEOUT`     | The deadline for the first streamed chunk | No deadline                                     |

A hosted provider is any `AI_PROVIDER` but `ollama`, `openai-compatible` included. A number you set always wins, and `0` lifts the cap.

:::details When a request is rate-limited or too long

- Over the limit: `429`, with a retry header and the remaining quota. Each user has their own counter.
- A message over the length cap: `400`.
- The same limit counts separately for a user's transcriptions, attachment uploads and knowledge searches (`POST /api/ai/rag/search`).
- An agent's own calls are limited only once you set `AI_CHAT_RATE_LIMIT`.
- In an app without `auth`, every caller is anonymous: `AI_ANON_RATE_LIMIT` messages and transcriptions per `AI_ANON_RATE_WINDOW` seconds per client address (default 10 per 60 s), whatever else you set.

:::

## Visitors without an account

In an app without `auth`, a conversation lives in memory for the browser that wrote it. The first request sets a `sovrium_chat_visitor` cookie (HttpOnly, `SameSite=Lax`, scoped to `/api/ai`, ending with the browser session). Another browser naming the same `sessionId` starts an empty conversation. A restart clears these. Signed-in users' conversations are stored.

## When the provider fails

Chat answers with a readable error, never the provider's internal message. With no provider configured, it shows a disabled state instead of an error.
