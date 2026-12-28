# AI Chat Files and Dictation

> Sending files and pictures in a chat message, how much of a file the model reads, and reading an upload back.

Use when the person asks: "let people send a PDF to the assistant", "ask the assistant about a price list I upload", "can the chat read a photo?", "the assistant only read part of my file".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - { name: chat-uploads }
pages:
  - name: quotes
    path: /quotes
    components:
      - type: ai-chat
        id: assistant-chat
        attachments:
          bucket: chat-uploads # uploads go to this bucket
          accept: [application/pdf, text/csv, text/plain]
          maxSizeMb: 1 # larger files are refused
```

Upload each file first to `POST /api/ai/chat/attachments?chat=<chat id>` (multipart form data). It answers with an `attachmentId`, which the message names in `parts`, beside or instead of `message`:

```json
{
  "sessionId": "sess_abc123",
  "parts": [
    { "type": "text", "text": "Does this price list match our 2026 rates?" },
    { "type": "file", "attachmentId": "att_…" }
  ]
}
```

## Constraints

- `parts` holds 1 to 20 `text`, `file` or `image` parts. The model reads each file's extracted text, and later turns can refer to it without attaching it again.
- A PNG, JPEG, GIF or WebP reaches the model as an image once the operator sets `AI_VISION=1`; without it, a picture answers `422`. An SVG is read as text.
- `AI_CHAT_MAX_FILE_CHARS` caps the characters quoted from one file (default 20000); `AI_CHAT_MAX_TURN_FILE_CHARS` those from all the files of a turn (default 50000). An invalid value keeps the default. Raise both for a model with a large context window.
- A file cut short ends with `[…truncated, N more characters]`.
- Sending a file needs what a message to the chat needs: a caller its agent's `trigger` admits, who may open a page that shows her the chat. Anyone else gets `404`, as for a chat that does not exist.
- An upload the caller did not make: `404`. Nothing reaches the model.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a turn with a file that would reach a cloud provider fails with `503`. The rule is checked on every turn.

## Constraints on reading an upload back

- The uploader reads a file back with `GET /api/ai/chat/attachments/<attachmentId>`; `GET /api/ai/conversations/<sessionId>` lists each message's `parts`. Anyone but the uploader gets `404`. A deleted upload reads as removed.
- A PDF or a raster picture is served inline. Every other file, an SVG included, is a download, since an SVG can carry script.
- Every answer carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`.
- A message stores references to its uploads, never their bytes or text.
- Turning a recording into text: **AI Chat Dictation**.

## Prove it live

Attach a PDF price list and ask about one line of it: the answer quotes that line. `GET /api/ai/chat/attachments/<attachmentId>` as another user answers `404`.
