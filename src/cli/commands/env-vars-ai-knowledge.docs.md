# Environment Variables: Knowledge Search and Speech

> Where the assistant finds the documents it searches and how it cuts them, and which speech server turns recordings and dictation into text.

Use when the person asks: "let the assistant answer from our procedures folder", "it finds too few passages", "let people dictate their messages", "transcribe meeting recordings with my own Whisper".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start, so a change needs a restart.

## Config

```bash
AI_KNOWLEDGE_DIR=./knowledge
STT_PROVIDER=whisper-cpp
STT_BASE_URL=http://localhost:8080
```

## Retrieval

- `AI_KNOWLEDGE_DIR` (`./knowledge`): where documents are discovered.
- `AI_RAG_CHUNK_SIZE` (`512`): characters per chunk.
- `AI_RAG_CHUNK_OVERLAP` (`50`): overlap between adjacent chunks.
- `AI_RAG_SIMILARITY` (`0.5`): the minimum score a passage must reach.
- `AI_RAG_MAX_RESULTS` (`5`): the most passages returned per query.

## Speech-to-text

- `STT_PROVIDER` (unset: off): `openai-compatible`, `whisper-cpp`, `openai` or `mistral`.
- `STT_BASE_URL` (provider default): the speech server URL (`/audio/transcriptions`, or `/inference` for whisper.cpp).
- `STT_API_KEY`: required for `openai` and `mistral`.
- `STT_MODEL` (per provider): the default speech model.
- `STT_MODEL_FAST`, `STT_MODEL_ACCURATE` (`STT_MODEL`): the models of the `fast` and `accurate` tiers.
- `STT_TIMEOUT_MS` (`600000`): upper bound on one transcription request, in ms; at most 2147483647.
- `STT_MAX_FILE_BYTES` (`104857600`): largest recording sent, in bytes.

## Constraints

- An agent's `memory.knowledge` settings win over `AI_RAG_SIMILARITY` and `AI_RAG_MAX_RESULTS`.
- Transcription uses its own endpoint, never `AI_BASE_URL`.
- `STT_PROVIDER=openai` or `mistral` without `STT_API_KEY`: startup refuses.
- Chat dictation is capped at 25 MB, whatever `STT_MAX_FILE_BYTES` says.
- Transcriptions count against the chat rate limit's own window (**Env Vars: AI Chat**).

## Prove it live

Restart, then dictate a message in the chat window: the transcribed words appear in the message box.
