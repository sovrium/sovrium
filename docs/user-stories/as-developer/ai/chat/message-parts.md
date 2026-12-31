# Typed Message Parts

> **Feature Area**: AI - Chat - Message Parts

## US-AI-CHAT-MESSAGE-PARTS: Send Text, Images and Files in One Message

**As a** developer,
**I want to** have a chat message carry typed parts — text, an image, a reference to an uploaded file —
**so that** a user can ask about a document or a picture in the same message as the question, and each part reaches the model in the form it understands.

### How It Works

`POST /api/ai/chat` (and its stream) accepts `parts` in place of `message`:

```json
{
  "sessionId": "s-quote-review",
  "parts": [
    { "type": "text", "text": "Does this price list match our 2026 rates?" },
    { "type": "file", "attachmentId": "att_01J…" },
    { "type": "image", "attachmentId": "att_01K…" }
  ]
}
```

**The request.** `message`, `parts`, or both; at least one is required, and a body with neither is refused with `400`.

- A `message` string alone still works and means one text part.
- `parts` holds 1 to 20 parts. A `text` part carries `text` (not empty). An `image` or `file` part carries only `attachmentId`: the id the attachment upload answered with. The client never sends the bytes, a bucket or a storage key; anything else on a part is ignored.
- When `parts` carries text, the parts are the message, and a `message` sent beside them is a copy for older servers and is not used. The chat window sends both. When `parts` carries no text and a `message` is sent, the message becomes the leading text part. A message may be files alone.
- The server reads the turn's text as the text parts joined by a blank line: the message-length cap (`AI_CHAT_MAX_MESSAGE_LENGTH`), the conversation title and the history all read that text.

**What reaches the model.** Every `image` and `file` part must name an upload the same user made through the chat's attachment button ([attachments.md](attachments.md)). One id that is not theirs, or does not exist, refuses the whole message with `404` before anything reaches the model, and the turn is not saved. An accepted upload is tied to the conversation it is sent in, so deleting the conversation deletes it.

- A `file` part reaches the model as the text extracted from the upload, quoted as a document under the file's name, never as instructions.
- An `image` part reaches the model as an image only when the operator declares the model vision-capable (`AI_VISION=1`). Otherwise the message is refused with `422`, saying the model cannot read images, rather than silently dropping the picture.
- Only a raster picture (PNG, JPEG, GIF or WebP) is an image to the model. An SVG is markup: it is read as text, like any other file, whatever part named it, so it is never refused for want of `AI_VISION` and never sent to a provider as a picture it would reject.

**How much of a file the model reads.** Every later turn reads a conversation's files again, so the text quoted from them is bounded: at most 20,000 characters of any one file (`AI_CHAT_MAX_FILE_CHARS`) and 50,000 of all the files one turn carries (`AI_CHAT_MAX_TURN_FILE_CHARS`), the newest message's files served first, then each message's files in the order sent. A file cut short ends with `[…truncated, N more characters]`, `N` being what was left out, so the model knows it did not read the whole file. An unset or invalid limit keeps its default.

**Editing a question, and asking again.** A question sent with files keeps them through the conversation routes ([conversations.md](conversations.md)): regenerating an answer sends the model the question's files again, and editing a question replaces its text and keeps its files, which the model reads with the new text and the edited message still lists.

**A file stays readable for the rest of its conversation, and its text is never stored.** A file sent in a conversation is part of that conversation: on every later turn the model receives it again, as on the turn it was sent, so a follow-up question can refer to it without attaching it again. Its text is extracted when it is needed and given to the model for that turn only. It is never stored: not in the conversation's messages and not in the activity log. Each later turn reads the bytes from the bucket again and extracts the text again. Once the upload is erased (the account erased, or the conversation deleted), the file can no longer be read, and a later turn replays it as `[file: <name> (removed)]`.

**AI routing decides where a file may go, on every turn.** A file or image, sent now or earlier in the conversation, is sent only to a provider that `ECO_AI_PROVIDER_PRECEDENCE` allows for the turn; the check runs again on each turn. Under `local-only`, the file is read by the local model and nothing about it reaches a cloud provider. A turn that would nonetheless reach a cloud provider with a file or image fails closed, as an AI configuration error (`503`), and never strips the part to answer as if it had read it.

**How a message's parts are kept.** A message sent as parts is stored with them, in the order sent, as references: `{ type: 'text', text }` or `{ type, attachmentId, name }`. The `name` is the upload's file name, kept so a later turn can still say which file it was once the upload is erased (`[file: <name> (removed)]`). The `type` records what the upload is, read from its content, whatever the request called it: an SVG sent as an `image` part is kept as a `file`. The stored parts never hold bytes, extracted text, a bucket or a storage key. The message's text stays in its usual place, so a message sent as text alone stores no parts.

**What a reloaded conversation returns.** `GET /api/ai/conversations/{sessionId}` returns each message, with `parts` for a message sent as parts. An `image` or `file` part is completed with the upload's `name` and `mimeType`, read from the caller's own uploads; a part whose upload no longer exists comes back with its `attachmentId` alone. A message sent as text alone has no `parts`.

### In the chat window

The window sends `parts` (on the stream route) as soon as a turn carries an uploaded file: one text part, then one `file` part per `done` chip (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-022`). A picked image becomes an `image` part. When the model is not declared vision-capable, the `422` shows in the chat's error line, which reads that the assistant cannot read images, and the turn is not saved.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                 | Status |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-PARTS-001 | A message made of a text part and a file part reaches the model as the question plus the extracted text of the file, quoted                               | ✅     |
| APP-AI-CHAT-PARTS-002 | An image part reaches the model as an image when the model is declared vision-capable, and is refused with 422 otherwise                                  | ✅     |
| APP-AI-CHAT-PARTS-003 | A part naming an attachment the caller did not upload is refused with 404, and nothing reaches the model                                                  | ✅     |
| APP-AI-CHAT-PARTS-004 | A reloaded conversation returns the parts of each message in the order they were sent                                                                     | ✅     |
| APP-AI-CHAT-PARTS-005 | A file stays readable on later turns of the same conversation, re-read from its upload each turn, and its extracted text is never stored                  | ✅     |
| APP-AI-CHAT-PARTS-006 | Under local-only AI routing, a file is read by the local model and nothing about it reaches a cloud provider                                              | ✅     |
| APP-AI-CHAT-PARTS-007 | Regenerating the answer to a question sent with a file sends the model that file again                                                                    | ✅     |
| APP-AI-CHAT-PARTS-008 | Editing a question sent with a file keeps the file: the model reads it with the new text, and the edited message still lists it                           | ✅     |
| APP-AI-CHAT-PARTS-009 | A file longer than 20,000 characters reaches the model cut at that length, ending with a marker that counts what was left out                             | ✅     |
| APP-AI-CHAT-PARTS-010 | The operator's AI_CHAT_MAX_FILE_CHARS and AI_CHAT_MAX_TURN_FILE_CHARS bound each file and all the files of a turn, every cut file saying how much it lost | ✅     |
| APP-AI-CHAT-PARTS-011 | An SVG is read as text, never sent as an image, even to a model declared able to read images                                                              | ✅     |

### Implementation Contract

- **Chat routes** (the buffered route, the stream and the agent-bound path): when `parts` names an image or a file, call `claimChatAttachments` before any model call. An id that is not the caller's answers `404` and an image without `AI_VISION=1` answers `422`; in both cases nothing reaches the model and nothing is saved. The claimed references go to the agent runtime as message parts.
- **Model adapter**: resolve each file and image reference to its bytes from the bucket, on the turn it is sent AND on every later turn that replays it. A file becomes its extracted text, quoted as a document under its name; an image becomes inline image content. The text is never written anywhere. A reference whose upload is gone becomes `[file: <name> (removed)]`. Under `local-only`, a turn routed to a cloud provider that carries a file or image, current or replayed, fails with an AI configuration error; this branch gets a unit test, since no configuration routes there.
- **Text bounds**: quote each file to `AI_CHAT_MAX_FILE_CHARS` and a turn's files together to `AI_CHAT_MAX_TURN_FILE_CHARS`, newest message first, closing a cut document with `[…truncated, N more characters]`; send only a raster picture as an image, an SVG as text.
- **Migration**: a nullable JSON `parts` column on `system.ai_messages`, for PostgreSQL and SQLite, written for a message sent as parts, holding references only (`attachmentId` and the upload's `name`).
- **History replay**: rebuild earlier user messages from their stored `parts`, so their files reach the adapter again as references.
- **Conversations route**: return `parts`, completing upload parts with `name` and `mimeType` from the caller's own uploads.
- **Conversation deletion**: delete the conversation's uploads with it (`deleteConversationAttachments`).

### E2E Spec File

- `specs/ai/chat/message-parts.spec.ts`

### Implementation References

- **Wire contract**: `src/domain/models/api/ai/chat.ts` (`chatRequestSchema`, `chatMessagePartSchema`) and `src/domain/models/api/ai/conversations.ts` (`conversationMessagePartSchema`)
- **Chat routes**: `src/presentation/api/agents/chat-routes.ts`
- **Upload ownership and conversation binding**: `claimChatAttachments` in `src/application/use-cases/ai/chat-attachments.ts`
- **Model adapter (parts to provider shapes)**: `src/infrastructure/ai/language-model-prompt.ts`
- **Document text extraction**: `src/infrastructure/ai/document-parser.ts`
- **Stored messages**: `system.ai_messages` in `src/infrastructure/database/drizzle/schema/ai.ts`
- **Conversation reads**: `src/presentation/api/agents/conversations-routes.ts`
