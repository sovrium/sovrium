# Speech-to-Text

> Transcription through a speech server you run, set apart from the language model: the provider, its tiers and its limits.

Use when the person asks: "let people dictate their messages", "transcribe the voice memos", "turn recordings into text", "use Whisper for transcription".

## Operation

No operation ships for this yet: the operator sets the environment variables below. Sovrium ships no speech model: point it at a server you run, such as Speaches, LocalAI or whisper.cpp's server.

## Config

```bash
STT_PROVIDER=whisper-cpp
STT_BASE_URL=http://127.0.0.1:8080
STT_MODEL=large-v3
STT_MODEL_FAST=large-v3-turbo
```

## The variables

| Variable             | Holds                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `STT_PROVIDER`       | `openai-compatible`, `whisper-cpp`, `openai` or `mistral`; the master switch                  |
| `STT_BASE_URL`       | The speech endpoint; requests go to `/audio/transcriptions` (or `/inference` for whisper.cpp) |
| `STT_API_KEY`        | Required for `openai` and `mistral`; local servers need none                                  |
| `STT_MODEL`          | The default model, used by any tier not set on its own                                        |
| `STT_MODEL_FAST`     | The model for the `fast` tier (live dictation)                                                |
| `STT_MODEL_ACCURATE` | The model for the `accurate` tier (recordings you keep)                                       |
| `STT_TIMEOUT_MS`     | The upper bound on one transcription request (default 600000)                                 |
| `STT_MAX_FILE_BYTES` | The largest recording sent (default 104857600)                                                |

## Constraints

- The app config names a tier or a model, never a server.
- `STT_PROVIDER` unset: the app starts, and a transcription step fails with "speech-to-text is not configured".
- `openai` or `mistral` without `STT_API_KEY`: startup refuses.
- Under `ECO_AI_PROVIDER_PRECEDENCE=local-only`, a cloud speech provider is refused at startup.
- Chat dictation and its refusals are on **AI Chat Files and Dictation**.

## Prove it live

`GET /api/health` shows the speech provider and each tier's model to an admin (signed in with a passkey when `auth.passkeys.requireForAdmin` is on), or to everyone in an app without authentication.
