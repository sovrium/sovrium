# AI Memory

> Context that persists beyond a single message: two independent tiers, both off by default, and the one thing that is not configured here.

`memory` gives an agent context beyond the current message: documents it looks up, and facts it learns. Both tiers are off by default.

```yaml
agents:
  - name: support-agent
    role: support
    systemPrompt: Be helpful and remember the customer's preferences.
    memory:
      knowledge:
        enabled: true
        sources: [faq, docs]
      facts:
        enabled: true
        maxFacts: 100 # the default
        namespace: support # default: the agent's name
```

<!-- sovrium:options AgentMemorySchema -->

| Tier        | Persistence       | Direction  | Purpose                                         |
| ----------- | ----------------- | ---------- | ----------------------------------------------- |
| `knowledge` | Read-only sources | Read       | Retrieves relevant documents by semantic search |
| `facts`     | Across sessions   | Read/write | Remembers what the agent learns over time       |

Chat history is not set here: every signed-in user's conversations are kept (below).

## Knowledge memory

Before each call, Sovrium searches `sources` and adds the closest documents to the context. The agent's `knowledge` block decides what is indexed; this tier decides what is retrieved. See **AI RAG**.

At most `AI_RAG_MAX_RESULTS` documents come back (default 5), each at least `AI_RAG_SIMILARITY` similar (default 0.5). Raise the threshold if loosely related material comes back; lower it if an obvious match is missed.

## Facts memory

The agent decides what is worth remembering, and recalls facts by relevance to the task. Facts are partitioned by `namespace`, so two agents never read each other's facts, and one customer's facts never reach another's conversation.

`POST /api/ai/agents/{name}/recall` returns only facts learned from tables the user still lists. A fact from a table she lost access to stays stored, and comes back if she regains it.

## Conversation history

Every chat turn of a signed-in user is saved with its session, so she can find, correct or re-ask it. Another user's conversation answers `404`.

| Route                                                                    | Does                                                                                          |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `GET /api/ai/conversations`                                              | Lists the user's conversations, most recent activity first, each titled by its first question |
| `GET /api/ai/conversations/{sessionId}`                                  | Returns the conversation's current branch                                                     |
| `POST /api/ai/conversations/{sessionId}/messages/{messageId}/edit`       | Replaces a question with `{ content }` and answers the new text                               |
| `POST /api/ai/conversations/{sessionId}/messages/{messageId}/regenerate` | Asks for another answer to the same question                                                  |
| `DELETE /api/ai/conversations/{sessionId}`                               | Deletes the conversation, its messages and the files sent in it                               |

The list takes `agent`, `limit` (up to 100, default 50) and `offset`; `total` counts every conversation.

### Edits and regenerations

Neither overwrites a message. Each adds an alternative beside it, and the conversation continues from the newest one. A message with alternatives lists their ids in `siblings`, oldest first, so a window can show "2 / 3". Pass one as `branch` to read that version. An edit keeps the question's files; a regeneration reads them again.

:::details How long conversations are kept, and what a turn replays

- Kept until the user deletes them or her account is erased. With `AI_MEMORY_MAX_AGE_DAYS`, her next chat turn hard-deletes her conversations idle longer than that, with their messages and uploaded files.
- `AI_MEMORY_CONTEXT_MESSAGES` caps how many recent messages each turn sends the model. Both are in **Env Vars: AI**.
- A turn leaves out earlier exchanges that read a table she no longer lists. They stay stored and shown, and return if she regains the table.
- A tool call is kept as one line: the action, its outcome, the table and the row count, never its input or what it read. Her account export lists these lines, and every alternative of every message.

:::
