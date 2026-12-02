# AI Chat Files and Dictation

> Sending files and pictures in a chat message, how much of a file the model reads, reading an upload back, and turning a recording into text.

An `attachments` block lets people send files with a chat message. Uploads go to the bucket it names.

```yaml
- type: ai-chat
  id: assistant-chat
  agent: quote-agent
  attachments:
    bucket: chat-uploads
    accept: [application/pdf, text/csv, text/plain]
    maxSizeMb: 1 # larger files are refused
```

Upload each file first, then name it by id in the message.

```http
POST /api/ai/chat/attachments?chat=<chat id>
Content-Type: multipart/form-data
```

The upload answers with an `attachmentId`. The message names it in `parts`, beside or instead of `message`:

```json
{
  "sessionId": "sess_abc123",
  "parts": [
    { "type": "text", "text": "Does this price list match our 2026 rates?" },
    { "type": "file", "attachmentId": "att_…" }
  ]
}
```

`parts` holds 1 to 20 `text`, `file` or `image` parts. The model reads each file's extracted text, and later turns can refer to it without attaching it again.

## Pictures

A PNG, JPEG, GIF or WebP reaches the model as an image once you declare a model that reads images:

```bash
AI_VISION=1
```

An SVG is read as text.

## How much text a file gives

| Variable                      | Caps                                    | Default |
| ----------------------------- | --------------------------------------- | ------- |
| `AI_CHAT_MAX_FILE_CHARS`      | Characters quoted from one file         | 20000   |
| `AI_CHAT_MAX_TURN_FILE_CHARS` | Characters from all the files of a turn | 50000   |

A file cut short ends with `[…truncated, N more characters]`. Raise both for a model with a large context window.

:::details When a message with files is refused

- An upload the caller did not make: `404`. Nothing reaches the model.
- A picture without `AI_VISION=1`: `422`.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a turn with a file that would reach a cloud provider fails with `503`. The rule is checked on every turn.
- An invalid cap value keeps the default.

:::

## Reading an upload back

The uploader reads a file back, and a conversation lists each message's `parts`:

```http
GET /api/ai/chat/attachments/<attachmentId>
GET /api/ai/conversations/<sessionId>
```

A deleted upload reads as removed.

:::details How a file is served back

- Anyone but the uploader gets `404`.
- A PDF or a raster picture is served inline. Every other file, an SVG included, is a download, since an SVG can carry script.
- Every answer carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`.
- A message stores references to its uploads, never their bytes or text.

:::

## Dictation

`POST /api/ai/transcriptions` turns a recording into text for the chat composer. It needs a speech provider, set in **AI Providers**.

```http
POST /api/ai/transcriptions
Content-Type: multipart/form-data

file=<recording>, language=fr, quality=fast
```

It never stores the recording, and answers:

```json
{
  "text": "Bonjour, je voudrais un devis.",
  "language": "fr",
  "durationSeconds": 3.2,
  "model": "whisper-1"
}
```

:::details When a transcription is refused

- In an app with `auth`, a signed-out caller gets `404`.
- A missing, non-audio or over-25 MB file: `400`.
- Rate-limited: `429`, under the chat's limits, counted separately.
- No speech provider configured: `503`.
- No answer within `STT_TIMEOUT_MS`: `504`. A failing speech engine: `502`.

:::
