# Speech-to-Text Configuration

> **Feature Area**: AI - Speech-to-Text - Configuration
> **ADR**: 037 — Speech-to-text runs on an external, operator-run endpoint (OpenAI-compatible, plus a whisper.cpp adapter)
> **Standing Rule**: R3 (`docs/architecture/patterns/ecoconception.md`) — speech calls go through the provider precedence resolver
> **E2E Spec**: `specs/ai/speech-to-text.spec.ts`
> **API Routes**: `POST /api/ai/transcriptions` (the HTTP transcription surface used by chat voice input; its contract is `src/domain/models/api/ai/transcriptions.ts`)

## Overview

Speech-to-text turns a recording into text. Like the language-model provider, the speech engine is **infrastructure**: it is configured by environment variables, never in the app schema. The app schema only states **intent** — which recording to transcribe, in which language, and whether the surface wants the `fast` tier or the `accurate` one.

Sovrium ships **no speech model** and runs no speech engine in its own process. It is a thin HTTP client to ONE speech endpoint the operator runs, exactly as it is a client to Ollama for language models. Two wire shapes cover four provider values:

| `STT_PROVIDER`      | Wire shape                                                     | Typical engine                                                                  |
| ------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `openai-compatible` | `POST {STT_BASE_URL}/audio/transcriptions` (multipart)         | A local server: Speaches (faster-whisper), LocalAI, a Parakeet server           |
| `whisper-cpp`       | `POST {STT_BASE_URL}/inference` (multipart, whisper.cpp shape) | whisper.cpp's bundled HTTP server — the reference deployment on a Mac           |
| `openai`            | `POST {STT_BASE_URL}/audio/transcriptions` (multipart)         | OpenAI's hosted transcription (cloud; subject to `ECO_AI_PROVIDER_PRECEDENCE`)  |
| `mistral`           | `POST {STT_BASE_URL}/audio/transcriptions` (multipart)         | Mistral's hosted transcription (cloud; subject to `ECO_AI_PROVIDER_PRECEDENCE`) |

When `STT_PROVIDER` is not set, speech-to-text is **inert**: the app still boots, and every surface that would transcribe reports that speech is not configured instead of failing the boot.

### Environment Variables

| Variable             | Required | Description                                                                                | Example                    |
| -------------------- | -------- | ------------------------------------------------------------------------------------------ | -------------------------- |
| `STT_PROVIDER`       | Yes      | Speech endpoint type; unset means speech-to-text is off                                    | `openai-compatible`        |
| `STT_BASE_URL`       | Yes\*    | Base URL of the speech endpoint (\*defaults to the vendor URL for `openai` and `mistral`)  | `http://127.0.0.1:8000/v1` |
| `STT_API_KEY`        | No\*     | Bearer credential (\*required for `openai` and `mistral`; local engines usually need none) | `sk-...`                   |
| `STT_MODEL`          | No       | Default model, used by every tier that is not set on its own                               | `whisper-large-v3`         |
| `STT_MODEL_FAST`     | No       | Model for the `fast` tier (live dictation); falls back to `STT_MODEL`                      | `whisper-large-v3-turbo`   |
| `STT_MODEL_ACCURATE` | No       | Model for the `accurate` tier (archived recordings); falls back to `STT_MODEL`             | `whisper-large-v3`         |
| `STT_TIMEOUT_MS`     | No       | Upper bound on one transcription request, in milliseconds (default `600000`)               | `120000`                   |
| `STT_MAX_FILE_BYTES` | No       | Largest recording Sovrium will send, in bytes (default `104857600`, 100 MB)                | `26214400`                 |

`ECO_AI_PROVIDER_PRECEDENCE` applies to speech exactly as it does to language models: under `local-only`, a cloud speech provider (`openai`, `mistral`) is refused.

### Tiers

A surface names a **tier**, never a model: `fast` for latency (chat push-to-talk), `accurate` for fidelity (a recording that is kept — the automation default). The operator maps each tier to a model with `STT_MODEL_FAST` / `STT_MODEL_ACCURATE`. An author who needs one exact model sets `model:` on the surface, which overrides the tier.

---

## US-AI-SPEECH-TO-TEXT: Configure Speech-to-Text via Environment Variables

**As a** developer,
**I want to** point Sovrium at a speech-to-text endpoint I run myself with environment variables, and map a fast and an accurate tier to models,
**so that** my app can transcribe recordings without sending audio to a third party and without choosing a model in the app schema.

### Configuration

```bash
# Local, OpenAI-compatible speech server (e.g. Speaches on a GPU host)
STT_PROVIDER=openai-compatible
STT_BASE_URL=http://127.0.0.1:8000/v1
STT_MODEL=whisper-large-v3
STT_MODEL_FAST=whisper-large-v3-turbo

# whisper.cpp's bundled server on a Mac
STT_PROVIDER=whisper-cpp
STT_BASE_URL=http://127.0.0.1:8080
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                    | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-CONFIG-SPEECH-001 | With `STT_PROVIDER=openai-compatible`, `STT_BASE_URL` and `STT_MODEL` set, a transcription is sent as a multipart request to `{STT_BASE_URL}/audio/transcriptions` carrying the recording and the `STT_MODEL` name                           | ✅     |
| APP-AI-CONFIG-SPEECH-002 | The `fast` tier uses `STT_MODEL_FAST`, and a tier whose own variable is unset falls back to `STT_MODEL`                                                                                                                                      | ✅     |
| APP-AI-CONFIG-SPEECH-003 | With `STT_PROVIDER` unset, an app that transcribes still starts, the health endpoint reports speech as not configured, and a transcription step fails with a "speech-to-text is not configured" error without contacting any speech endpoint | ✅     |
| APP-AI-CONFIG-SPEECH-004 | The health endpoint reports the speech provider and the model each tier resolves to, and never the speech credential                                                                                                                         | ✅     |
| APP-AI-CONFIG-SPEECH-005 | With `ECO_AI_PROVIDER_PRECEDENCE=local-only` and a cloud speech provider, an app that transcribes refuses to start with an error naming `local-only` and the speech provider                                                                 | ✅     |
| APP-AI-CONFIG-SPEECH-006 | With `STT_PROVIDER=whisper-cpp`, a transcription is sent to `{STT_BASE_URL}/inference` with whisper.cpp's form fields, and its transcript is returned                                                                                        | ✅     |
| APP-AI-CONFIG-SPEECH-007 | With a cloud speech provider (`STT_PROVIDER=openai` or `mistral`) and no `STT_API_KEY`, an app that transcribes refuses to start with an error naming `STT_API_KEY` and the speech provider                                                  | ✅     |
| APP-AI-CONFIG-SPEECH-008 | With `STT_PROVIDER=whisper-cpp`, a transcript whose segments split a word reads as continuous text, `Je suis fatigué` and never `fat` and `igué` on two lines, with no line break left inside it                                             | ✅     |

### Regression Test

| Spec ID                         | Description                                                                                                                                                                              | Spec File                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| APP-AI-CONFIG-SPEECH-REGRESSION | Routing, tier fallback and the health report on one configured boot (the unset, local-only, whisper.cpp, whisper.cpp text joining and keyless-cloud boots stay in their own @spec tests) | `specs/ai/speech-to-text.spec.ts` |

### whisper.cpp text is rebuilt from its segments (`-008`)

whisper.cpp's `whisper-server` answers `verbose_json` with a `text` that joins the segments with line breaks, and a segment boundary can fall inside a word. For `whisper-cpp`, the transcript is therefore the segments' own text joined as the server sent it, whitespace collapsed; with no segments, the `text` with its line breaks undone (DEC-517). The other speech providers return continuous text.

### Implementation References

- **Surface that exercises it**: `src/domain/models/app/automations/actions/ai/transcribe.ts` (the `ai/transcribe` automation action)
- **Language-model counterpart**: `docs/user-stories/as-developer/ai/configuration.md` (the `AI_*` variables this mirrors)
- **Precedence resolver**: `docs/user-stories/as-developer/ai/eco-routing.md`
- **Test mock**: `specs/containers/ai-server/server.ts` (`/v1/audio/transcriptions`, `/openai-compat/v1/audio/transcriptions`, `/whisper/{testId}/inference`)

### Scope Notes

- **Operator concern, not author concern.** No speech provider, base URL or credential appears in the app schema. The schema only names a tier or an exact `model`.
- **No model ships with Sovrium**, and the binary grows by zero bytes: the speech engine is a separate process the operator runs, like Ollama.
- **Recordings are not kept by this layer.** A surface that stores audio (a form attachment) stores it through the ordinary attachment pipeline; a surface that only needs the text (chat push-to-talk) discards the recording after transcription.
- Surfaces that consume this configuration: the `ai/transcribe` automation action (`docs/user-stories/as-developer/automations/actions/ai.md`), form audio recording and chat voice input.
