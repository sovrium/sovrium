# AI Conversation History

> Every signed-in person's chat conversations are kept: listing them, reading one back, editing a question, asking again, and deleting.

Use when the person asks: "find what I asked the assistant last week", "fix my question and get a new answer", "give me another answer", "delete my conversations with the assistant after 90 days".

## Operation

No operation ships for this yet: history needs no config. The operator caps it with the environment variables below (**Env Vars: AI**).

## Config

```bash
AI_MEMORY_MAX_AGE_DAYS=90 # her next turn hard-deletes conversations idle longer
AI_MEMORY_CONTEXT_MESSAGES=20 # recent messages each turn sends the model
```

| Route                                                                    | Does                                                                                   |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `GET /api/ai/conversations`                                              | Lists her conversations, most recent activity first, each titled by its first question |
| `GET /api/ai/conversations/{sessionId}`                                  | Returns the conversation's current branch                                              |
| `POST /api/ai/conversations/{sessionId}/messages/{messageId}/edit`       | Replaces a question with `{ content }` and answers the new text                        |
| `POST /api/ai/conversations/{sessionId}/messages/{messageId}/regenerate` | Asks for another answer to the same question                                           |
| `DELETE /api/ai/conversations/{sessionId}`                               | Deletes the conversation, its messages and the files sent in it                        |

## Constraints

- Every chat turn of a signed-in user is saved with its session. Another user's conversation answers `404`.
- The list takes `agent`, `limit` (up to 100, default 50) and `offset`; `total` counts every conversation.
- Neither an edit nor a regeneration overwrites a message. Each adds an alternative beside it, and the conversation continues from the newest one. A message with alternatives lists their ids in `siblings`, oldest first, so a window can show "2 / 3". Pass one as `branch` to read that version.
- An edit keeps the question's files; a regeneration reads them again.
- Kept until the user deletes them or her account is erased. With `AI_MEMORY_MAX_AGE_DAYS`, her next chat turn hard-deletes her conversations idle longer than that, with their messages and uploaded files.
- A turn leaves out earlier exchanges that read a table she no longer lists. They stay stored and shown, and return if she regains the table.
- A tool call is kept as one line: the action, its outcome, the table and the row count, never its input or what it read. Her account export lists these lines, and every alternative of every message.

## Prove it live

Edit a question with `POST …/messages/{messageId}/edit`: `GET /api/ai/conversations/{sessionId}` shows the new answer, and the question lists two ids in `siblings`.
