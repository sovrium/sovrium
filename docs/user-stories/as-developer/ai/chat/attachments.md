# Chat Attachments

> **Feature Area**: AI - Chat - Attachments

## US-AI-CHAT-ATTACHMENTS: Attach Files to a Chat, Kept Where the Operator Says

**As a** developer,
**I want to** have a chat's attach button upload the file into a bucket I name, check what it is, and keep it until it is erased,
**so that** users can hand the assistant a document without the file going anywhere I did not choose, and every upload follows the same export and erasure rules as the rest of the user's data.

### How It Works

The `ai-chat` component's `attachments` block names a bucket declared in `buckets`:

```yaml
buckets:
  - name: chat-uploads
pages:
  - name: assistant
    path: /assistant
    components:
      - type: ai-chat
        id: assistant-chat
        agent: quote-agent
        attachments:
          bucket: chat-uploads
          accept: [application/pdf, text/csv, text/markdown, text/plain]
          maxSizeMb: 10
```

- **Upload**: `POST /api/ai/chat/attachments?chat=<component id>` (multipart `file`) stores the file in that bucket and answers `201` with `{ attachmentId, name, size, mimeType }`. The type is read from the file's bytes, not from its name or declared type: a file whose content is not one of `accept` is refused with `415`; one over `maxSizeMb` with `413`.
- **Who may send one**: a person who may talk to the chat's agent and may open a page that draws the chat for her; see below.
- **Private**: an upload is readable only by the user who made it (`GET /api/ai/chat/attachments/{id}`); anyone else, signed in or not, gets `404`. It is never served from a public address.
- **One door**: the chat route is the only way to read an upload. The bucket's own files route (`GET /api/buckets/<bucket>/files/<key>`) answers every caller — its owner included, and someone who knows the key — the 404 a missing file gets, whatever the bucket's own permissions say.
- **Declared bucket**: the bucket an `attachments` block names must be declared in `buckets`; a chat naming any other is refused when the configuration is validated, and the message names the bucket.
- **Joins a conversation when sent**: an upload belongs to no conversation until a message naming it in a `file` or `image` part is accepted ([message-parts.md](message-parts.md)); from then on it belongs to that conversation, and the export names it. An upload sent again in a second conversation stays with the first.
- **Kept until erased**: an upload lives as long as the conversation that holds it. Deleting the conversation deletes the file's bytes; erasing the account deletes every upload. When the operator sets a retention window (`AI_MEMORY_MAX_AGE_DAYS`), the sweep that removes an expired conversation removes its uploads first, row and stored bytes. The sweep runs at the start of the user's next turn, buffered or streamed. All three are hard deletes.
- **Exported**: the user's data export lists each upload with its name, size, type and conversation.
- **Cloud models**: whether a file's text may be sent to a cloud model follows the instance's AI provider precedence — under `ECO_AI_PROVIDER_PRECEDENCE=local-only` a file never leaves for a cloud provider. Its extracted text is produced for each turn that reads it, re-checked against that precedence every turn, and never stored (see [message-parts.md](message-parts.md)).

### In the chat window

With an `attachments` block, Attach uploads the picked file at once to the route above. The chip goes through the states of the `attachment` type: `uploading`, then `processing` (only while the text is extracted, when that outlives the upload request), then `done` or `error`. On send, the window posts `parts` (see [message-parts.md](message-parts.md)). A refused file is an `error` chip that says why, and it is never sent. These are the panel's contract, specified with it (`APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-022`, `-023`). A chat with `allowAttachments` and no `attachments` block uploads nothing: the chips stay `idle` and say "Not sent to the assistant".

### How an Upload Is Served Back (`-013`, `-014`)

`GET /api/ai/chat/attachments/:id` answers every upload with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`, the policy the bucket download routes send. A raster picture or a PDF stays `inline`, so the chat can preview it. An SVG is served as a download (`Content-Disposition: attachment`): it is markup that can carry a script, and rendered inline it would run on the app's own origin.

### Who May Send a File (`-015`, `-016`)

Sending a file to a chat asks what talking to it asks (DEC-2091). Two things are looked at, before the file is read and before the request counts in her AI limit:

- **Its agent**: the same check as a message to that agent, so its `permissions.trigger` decides, and whatever else a message to it asks. An agent that declares no `trigger` is open to anybody signed in. A chat that names no agent asks nothing here.
- **A page that draws the chat for her**: a page she may open, on which the chat is shown to her. A chat hidden from her by `visibility` is not drawn for her, and a page behind a password counts once she has typed it. A chat drawn on several pages needs one of them, and a chat written once as a template counts on each page that places it.

The app's own top role passes both, as it does everywhere else. A person who fails either one gets the `404` of a chat the app does not have, with the same body, and nothing is stored.

The bucket's own `permissions.upload` is not asked: naming the bucket in the chat is what opens it to the people of that chat.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                                              | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CHAT-ATTACH-001 | An upload through the chat is stored in the bucket its ai-chat names and answers with the attachment's id and type                                                                                                                                                                                                                     | ✅     |
| APP-AI-CHAT-ATTACH-002 | A file whose content is not an accepted type is refused with 415, whatever its name and declared type say                                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-ATTACH-003 | A file larger than maxSizeMb is refused with 413 and nothing is stored                                                                                                                                                                                                                                                                 | ✅     |
| APP-AI-CHAT-ATTACH-004 | An upload is readable by the user who made it, and answers 404 to another user and to an anonymous caller                                                                                                                                                                                                                              | ✅     |
| APP-AI-CHAT-ATTACH-005 | The data export of the user lists each upload with its name, size, type and conversation                                                                                                                                                                                                                                               | ✅     |
| APP-AI-CHAT-ATTACH-006 | Deleting a conversation hard-deletes the bytes of every upload it holds                                                                                                                                                                                                                                                                | ✅     |
| APP-AI-CHAT-ATTACH-007 | Erasing the account hard-deletes every upload the user made                                                                                                                                                                                                                                                                            | ✅     |
| APP-AI-CHAT-ATTACH-008 | A chat upload is never served by the bucket files route, to anyone, its owner included: the answer is the 404 of a missing file                                                                                                                                                                                                        | ✅     |
| APP-AI-CHAT-ATTACH-009 | An attachments block naming a bucket that buckets does not declare is refused at validation, naming the bucket                                                                                                                                                                                                                         | ✅     |
| APP-AI-CHAT-ATTACH-010 | The AI_MEMORY_MAX_AGE_DAYS retention sweep hard-deletes the uploads of every conversation it removes, row and stored bytes                                                                                                                                                                                                             | ✅     |
| APP-AI-CHAT-ATTACH-011 | A streamed turn runs the same retention sweep, so a user who only streams has her expired conversations and their uploads deleted                                                                                                                                                                                                      | ✅     |
| APP-AI-CHAT-ATTACH-012 | On a hosted model provider with `AI_CHAT_RATE_LIMIT` unset, a signed-in user may upload 60 attachments a minute and the 61st is refused with 429 and `Retry-After`, storing nothing                                                                                                                                                    | ✅     |
| APP-AI-CHAT-ATTACH-013 | Given a chat that accepts SVG images, when its uploader reads back an SVG she attached, then it is served as a download, never inline on the app origin, with nosniff and a Content-Security-Policy of default-src none                                                                                                                | ✅     |
| APP-AI-CHAT-ATTACH-014 | Given a chat that accepts PNG images and PDF documents, when their uploader reads them back, then each stays inline for preview and is served with a Content-Security-Policy of default-src none                                                                                                                                       | ✅     |
| APP-AI-CHAT-ATTACH-015 | Sending a file to a chat asks what talking to its agent asks: a person who may not start that agent gets the answer of a chat the app does not have, before her file is read, nothing is stored and her requests take nothing from her AI limit, while a person who may start it, the app's own top role included, has her file stored | ✅     |
| APP-AI-CHAT-ATTACH-016 | A chat takes a file from a person who may open a page that draws it for her: one such page is enough, a chat drawn only on a page closed to her, hidden from her, or behind a password she has not typed answers as a chat the app does not have, and nothing is stored                                                                | ✅     |

### E2E Spec File

- `specs/ai/chat/attachments.spec.ts`

### Implementation References

- **The switch that shows a button and uploads nothing**: `allowAttachments` on the `ai-chat` component
- **Buckets**: `src/presentation/api/buckets/routes.ts`
- **Account export**: `src/presentation/api/auth/account-routes.ts`
