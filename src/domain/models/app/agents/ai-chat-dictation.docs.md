# AI Chat Dictation

> Turning a voice recording into text for the chat composer, through the speech server the operator runs.

Use when the person asks: "let people speak their question instead of typing", "add a microphone to the assistant", "dictation does not work".

## Operation

No operation ships for this yet: the operator sets a speech provider (**Speech-to-Text**), then the chat composer can dictate.

## Config

```bash
STT_PROVIDER=whisper-cpp
STT_BASE_URL=http://127.0.0.1:8080
STT_MODEL_FAST=large-v3-turbo # the tier live dictation uses
```

The composer sends the recording to `POST /api/ai/transcriptions` as multipart form data: `file=<recording>`, `language=fr`, `quality=fast`. It answers:

```json
{
  "text": "Bonjour, je voudrais un devis.",
  "language": "fr",
  "durationSeconds": 3.2,
  "model": "whisper-1"
}
```

## Constraints

- The recording is never stored.
- In an app with `auth`, a signed-out caller gets `404`.
- A missing, non-audio or over-25 MB file: `400`.
- Rate-limited: `429`, under the chat's limits, counted separately (**AI Chat Rate Limits**).
- No speech provider configured: `503`.
- No answer within `STT_TIMEOUT_MS`: `504`. A failing speech engine: `502`.

## Prove it live

Dictate a sentence in the chat composer: its text lands in the message box. With `STT_PROVIDER` unset, the same request answers `503`.
