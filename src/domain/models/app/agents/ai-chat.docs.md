# AI Chat

> A conversational interface over your data: the `ai-chat` component, its starter prompts and speaker names, and what chat may and may not do.

Use when the person asks: "add an assistant people can ask about their tickets", "a chat where I can ask how many invoices are late", "suggest a few questions to start with", "open the chat with a question from a link".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - { id: 1, name: tickets, fields: [{ id: 1, name: subject, type: single-line-text }] }
agents:
  - { name: support-agent, role: member, systemPrompt: You answer questions about tickets. }
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: ai-chat
        agent: support-agent # an entry of agents; omit it for the default provider
        placeholder: Ask about your tickets...
        chatHeight: 600
        showHistory: true
        allowAttachments: false
        showNames: true
        draftParam: q # /dashboard?q=Which%20tickets%20are%20open
        props:
          suggestions: [Which tickets are still open?, $t:chat.prompt.overdueInvoices]
```

Once a provider is set, chat sees every table, within each user's permissions, and logs every action.

## What it can and cannot do

| Chat can                                                      | Chat cannot                                  |
| ------------------------------------------------------------- | -------------------------------------------- |
| Query records across tables in natural language               | Modify table schemas                         |
| Create, update and delete records, destructive ones confirmed | Create or modify automations                 |
| Trigger a manual automation the user may run                  | Reach records outside the user's permissions |
| Keep conversation context within a session                    | Bypass field-level permissions               |

The model never answers from memory. It calls a tool (query, change, trigger), Sovrium checks the user's permissions and runs it, and the model writes the reply from the result.

## Constraints

- A delete or other destructive change asks for confirmation first, and the count it shows includes only records that user can reach.
- `props.suggestions` shows chips under the empty composer, in the order listed. A chip fills the message box and waits: the reader edits or sends it. Each entry may be a `$t:` translation key.
- `showNames: true` writes who speaks above each turn: the signed-in person's name, and the agent's `embed.title`, else its `name`. A person whose account has no name is named You. Style the names with the `name` part of `design.components.ai-chat`.
- `draftParam` names a query parameter the chat reads its opening words from. They land in the message box, focused, and nothing is sent. They stay in the browser's history, like a search.
- What a user reaches through chat: **AI Chat Access**. The endpoint, visitors and failures: **AI Chat Endpoint**. Caps: **AI Chat Rate Limits**. Streaming, stopping and approvals: **AI Chat Streaming and Approvals**. Files and dictation: **AI Chat Files and Dictation**.

## Prove it live

Open `/dashboard?q=Which%20tickets%20are%20open`: the composer holds the question, unsent. Send it: the reply counts only the tickets that user may read.
