# ADR 037: Speech-to-Text Through One External, OpenAI-Compatible Endpoint

**Status**: Accepted
**Date**: 2026-09-23
**Decision Makers**: Founder
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Performance-First by Default; Ecoconception is Opt-In (ADR-023)](./023-performance-first-default-ecoconception-opt-in.md), [The Manual Lives With the Code (ADR-035)](./035-documentation-co-located-with-code.md), [Sovrium Ships as a Free Desktop App (ADR-036)](./036-desktop-app-local-development-environment.md), [Ecoconception pattern](../patterns/ecoconception.md), [Pre-launch security checklist](../patterns/pre-launch-security-checklist.md), [CLAUDE.md](../../../CLAUDE.md)

---

> The env variable names, the `quality` vocabulary, the three config surfaces and the route below are
> the **contract** the implementation is checked against. Where a figure is measured by someone else it
> names the source and the date it was read; where it is unverified, it says so.

---

## Context

The founder wants an app author to be able to **record, keep and transcribe audio from config
alone**, on three surfaces:

1. **Forms** — the end user uploads an audio file or records one in the browser; the file is
   stored as an ordinary attachment and a transcript lands on the record.
2. **Agent chat** — push-to-talk: record, transcribe server-side, and use the transcript as the
   prompt.
3. **Automations** — an action that transcribes an audio file referenced by the triggering record.

Four standing constraints bound the answer before any engine is compared:

- **[ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1** — nothing that runs on the
  operator's own instance is gated. Speech is operator-side compute, so it is free.
- **Sovereignty defaults** — `AI_PROVIDER` resolves to Ollama and `ECO_AI_PROVIDER_PRECEDENCE`
  defaults to `local-first`. A capability that could only work against a cloud API would break
  that posture on its first use.
- **Ecoconception R2 and R3** (`CLAUDE.md`) — no heavy client-bundle code without lazy loading,
  and every AI call goes through the provider precedence resolver, never a hard-coded cloud
  provider.
- **[ADR-036](./036-desktop-app-local-development-environment.md) D2** — the desktop shell "does
  not ship a model and does not mediate AI traffic".

**How AI is configured today, because speech copies it.** There is no app-level `models` map.
The provider, key, base URL and default model are environment variables
(`src/domain/models/process-env/ai/ai.ts`); a config surface may carry a plain `model` string
override (agents, the `ai-*` fields, the `ai/generate` action); precedence lives in
`ai-eco-routing.ts`; and an app that uses AI with no provider configured is **inert** rather than
broken (`isAiProviderConfigured`, `appRequiresAi`). The transport is plain `fetch` wrapped in
`withFetchTimeout`, with no vendor SDK.

**Why the existing AI endpoint cannot simply carry speech.** Ollama, the default local provider,
has no speech-to-text: the request for Whisper support
([ollama/ollama#1168](https://github.com/ollama/ollama/issues/1168), opened November 2023) was
still open with no linked work when read on 2026-09-23. So speech cannot be derived from
`AI_BASE_URL`; it needs an endpoint setting of its own.

---

## Decisions

### D1: Sovrium is a thin HTTP client to ONE operator-run speech endpoint

Sovrium does not embed a speech engine. It posts audio to **one** operator-run endpoint that
speaks the OpenAI transcription shape — `POST {STT_BASE_URL}/audio/transcriptions`, multipart,
fields `file`, `model`, `language`, `prompt`, `response_format` — exactly as it posts chat to an
Ollama process it does not run. One adapter covers the other shape that matters locally:
whisper.cpp's `server` exposes `POST /inference` rather than the OpenAI route, selected by
`STT_PROVIDER=whisper-cpp`.

The contract the implementation waves build against:

| Variable             | Meaning                                                                                                       | Default                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `STT_PROVIDER`       | `openai-compatible` \| `whisper-cpp` \| `openai` \| `mistral`                                                 | unset — speech is inert |
| `STT_BASE_URL`       | Base URL of the endpoint (e.g. `http://127.0.0.1:8000/v1`); **never** derived from `AI_BASE_URL`              | provider-specific       |
| `STT_API_KEY`        | Cloud providers only; never logged, never returned                                                            | unset                   |
| `STT_MODEL`          | Default model id, used when a tier is not mapped                                                              | provider-specific       |
| `STT_MODEL_FAST`     | Model id for `quality: 'fast'`; falls back to `STT_MODEL`                                                     | unset                   |
| `STT_MODEL_ACCURATE` | Model id for `quality: 'accurate'`; falls back to `STT_MODEL`                                                 | unset                   |
| `STT_TIMEOUT_MS`     | Per-request timeout, enforced by `withFetchTimeout` so the socket is aborted, not merely the response bounded | `600000` (10 min)       |
| `STT_MAX_FILE_BYTES` | Server-side ceiling on any audio body sent to the endpoint                                                    | `104857600` (100 MB)    |

The long default timeout is deliberate: an accurate-tier transcription of a two-hour recording is
a minutes-long request on CPU, and a timeout sized for chat would fail every archival job.

### D2: Tiers live in env, intent lives in config

An app author does not name a model to get speech — they state **intent**. The three config
surfaces take `quality: 'fast' | 'accurate'`, or an exact `model:` override for the rare author who
must pin one:

| Surface                                                | Default quality |
| ------------------------------------------------------ | --------------- |
| `ai-chat` component `voiceInput`                       | `fast`          |
| automation action `type: 'ai', operator: 'transcribe'` | `accurate`      |
| form attachment option `recordAudio`                   | `accurate`      |

The operator maps each tier to a model id through `STT_MODEL_FAST` / `STT_MODEL_ACCURATE`. This is
the standing "infrastructure in env, app behaviour in schema" rule applied to a new capability:
the same `app.yaml` runs against whisper.cpp on a laptop and against a GPU server in production,
and neither deployment has to edit the config. The **only new primitive is the env block**; every
config delta extends a node that already exists.

**Precedence is reused, not re-invented.** `ECO_AI_PROVIDER_PRECEDENCE` governs speech exactly as
it governs chat: `local-first` (the default) prefers a local endpoint, `cloud-first` prefers a
cloud one, and **`local-only` refuses a cloud speech provider** at configuration time rather than
sending audio off the machine. This satisfies ecoconception R3 without a second knob.

### D3: Cloud speech providers are allowed where precedence permits

`STT_PROVIDER=openai` and `STT_PROVIDER=mistral` are supported, gated by D2's precedence. Local
stays the default and the documented path. This is consistent with ADR-020 D1: the key is the
operator's, the choice is the operator's, and Sovrium neither holds nor resells access. An
operator who wants a guarantee that no audio leaves the machine sets `local-only`.

### D4: Chat recordings are transcribed and discarded; form recordings are attachments

- **Chat audio is never stored.** The `/api/ai/transcriptions` route streams the recording to the
  endpoint, returns the text, and keeps nothing — no bucket object, no row, no log line carrying
  the audio. What persists is the transcript the user chose to send, like any typed message.
- **Form audio is an ordinary attachment**, stored in the resolved bucket through the existing
  multipart pipeline. It is therefore already covered by the existing GDPR export and hard-delete
  erasure (standing rule S5); speech adds no new data class to either.

Caps, as founder defaults:

| Surface | Duration cap (`maxDurationSeconds`) | Size cap                   |
| ------- | ----------------------------------- | -------------------------- |
| Chat    | 5 min (1–300 s)                     | 25 MB                      |
| Forms   | 2 h (1–7200 s)                      | the bucket's `maxFileSize` |

`STT_MAX_FILE_BYTES` sits above both as the operator's absolute ceiling.

### D5: What is rejected, and why

1. **An engine inside the binary** (`bun:ffi`, or a native add-on such as sherpa-onnx). Rejected
   for now: it turns one release artefact per platform into a platform × GPU matrix, adds roughly
   30–150 MB to a binary whose size is a feature, would have to **download models** (the binary
   ships none), and would put a CPU-saturating job in the same process as the web server that is
   meant to keep answering while it runs. Whether sherpa-onnx even loads under Bun is unverified.
2. **Browser-side transcription for chat** (transformers.js / WebGPU). Rejected: every visitor
   downloads a 75 MB to 1.5 GB model to dictate one message, which is the inverse of ecoconception
   R2, and quality varies with the visitor's hardware rather than the operator's choice.
3. **A top-level `speech:` key in `AppSchema`.** Rejected: endpoints, keys and model ids are
   infrastructure. Putting them in the config file would make a config deployment-specific, which
   is what the env/schema split exists to prevent.
4. **Agent-level `voiceInput`.** Rejected: voice is a property of the chat **surface**, not of the
   agent behind it. The same agent can be reached from a voice-enabled chat on one page and a
   text-only one on another.
5. **Deriving the speech endpoint from `AI_BASE_URL`.** Rejected: the default AI provider has no
   speech route (Context), and coupling the two would make speech silently fail on the default
   install instead of being honestly inert.

### D6: Deferred, and explicitly NOT decided here — a desktop speech sidecar

The desktop app ([ADR-036](./036-desktop-app-local-development-environment.md)) could supervise a
whisper.cpp `server` as a second sidecar and download a model on the user's request, making voice
work with zero setup on a laptop. That **contradicts ADR-036 D2 as written** ("does not ship a
model and does not mediate AI traffic"), so it cannot ride on this ADR. It will be proposed as its
own ADR-036 amendment once W1–W3 are GREEN, when the real endpoint contract and its failure modes
are known rather than predicted. Until then the desktop user runs an endpoint of their choice,
exactly like a server operator.

---

## Rationale

- **It is the shape Sovrium already has for AI.** An external local process, reached by `fetch`,
  configured by env, inert when absent. Speech adds a second endpoint, not a second architecture,
  so it inherits the reachability probe, the timeout discipline, the error sanitisation (E5/E6)
  and the precedence resolver instead of re-deriving each.
- **It costs the binary nothing.** +0 bytes, no per-platform native code, no model distribution,
  and GPU acceleration is the engine's problem on whatever hardware the operator has.
- **The OpenAI transcription shape is the de facto local standard.** Speaches, LocalAI and most
  Whisper servers speak it, so one client reaches the whole ecosystem; whisper.cpp is the one
  important exception, and it gets one adapter.
- **Intent in config survives a change of engine.** When a better French model appears, the
  operator changes one env var; no app is edited and no spec moves.

---

## Consequences

**What the contract covers**, in three parts:

- **W1** — the `STT_*` env schema beside `AiEnvSchema`; a `SpeechService` port in
  `src/application/ports/services/`; two adapters (OpenAI-compatible, whisper.cpp `/inference`);
  the `ai/transcribe` action and its handler registration; speech routing reported by
  `/api/health`; inert behaviour when `STT_PROVIDER` is unset (a transcription surface answers
  **503**, the rest of the app is untouched); audio MIME entries (`webm` audio, `ogg`/`opus`,
  `m4a`/`mp4` audio, `wav`).
- **W2** — the `recordAudio` option on form attachment fields, the browser recorder
  (`audio/webm;codecs=opus`, falling back to `audio/mp4` for older Safari), and audio duration in
  `storeMetadata`. The transcript reaches the record through the documented pattern — form
  submission → record-created automation → `ai/transcribe` → `record/update` — not through a new
  field type.
- **W3** — the `voiceInput` option on `ai-chat` and one multipart route,
  `POST /api/ai/transcriptions`, rate-limited, returning **404** to an anonymous caller when the
  app has auth (S1), **400** on an unsupported or oversized body, **429** when limited, **503**
  when no provider is configured.

**Documentation obligations.**

- Every new `AppSchema` node (`quality`, `model`, `language`, `prompt`, `timestamps`,
  `recordAudio`, `voiceInput` and their children) carries its `description` in the commit that
  adds it: **`Doc Annotation Census` is enforcing** and has no ignore list.
- The `STT_*` variables are **not** covered by that census, which walks `AppSchema` only. They are
  documented in prose in the `ai-providers` article (`src/domain/models/app/agents/ai-providers.docs.md`)
  and the CLI env-vars fragments, in the GREEN commit (standing rule D1).
- **No drift gate checks documented environment variables**: the env documentation is held by review.
- The reference deployments below live in this ADR until the manual carries them.

**Positive**

- Voice on three surfaces with no binary growth, no model distribution and no cloud dependency on
  the default path.
- A French-first operator can pick a French-strong model without Sovrium taking a position on it.

**Negative / trade-offs**

- **Speech needs a second process** the operator installs and keeps running. On a laptop that is
  a real onboarding step until D6 is decided.
- **Two wire shapes to keep honest.** whisper.cpp's `/inference` differs from the OpenAI route, and
  whether it returns segments equivalent to `verbose_json` is unverified; the `timestamps` option
  may degrade on that adapter.
- **Long requests hold a socket.** An accurate-tier job can take minutes; the automation runner,
  not the request path, is where long transcriptions belong, and the chat cap exists to keep the
  request path short.

---

## Alternatives Considered

The rejected designs and their reasons are D5. In summary: an in-binary engine (release matrix,
size, model download, CPU contention), browser-side transcription (visitor-side model download),
a `speech:` schema key (infrastructure in config), agent-level `voiceInput` (wrong owner) and
reuse of `AI_BASE_URL` (the default provider has no speech route). The desktop sidecar is not
rejected; it is deferred (D6).

---

## Appendix — Reference Deployments

Operator-facing guidance, kept here until the manual can carry it (see Consequences). Every figure
was read from the source named, on the date given; none was measured on Sovrium hardware.

| Deployment                 | Endpoint                                          | Fast tier                | Accurate tier        | Notes                                                                                          |
| -------------------------- | ------------------------------------------------- | ------------------------ | -------------------- | ---------------------------------------------------------------------------------------------- |
| Mac / desktop              | whisper.cpp `server` (`STT_PROVIDER=whisper-cpp`) | `large-v3-turbo`         | `large-v3`           | Metal-accelerated; ~9–10× real time on Apple Silicon per the plan's research (not re-measured) |
| Linux with GPU, or Docker  | Speaches (faster-whisper, OpenAI-compatible)      | a turbo / distil Whisper | `large-v3`           | MIT; CPU, CUDA and CDI compose files; SSE streaming                                            |
| Linux CPU, French first    | LocalAI, or a server running Parakeet-TDT-0.6B-v3 | Parakeet-TDT-0.6B-v3     | Parakeet-TDT-0.6B-v3 | Parakeet: CC-BY-4.0; French WER 4.97 % (MLS), 6.05 % (CoVoST), 5.15 % (FLEURS)                 |
| Accurate French, if served | a server supporting Canary-1B-v2                  | —                        | Canary-1B-v2         | CC-BY-4.0; French WER 3.36 % per the plan's research — **not** confirmed on the model card     |

Moonshine was considered and is too weak for French.

**Unverified — plan an adapter or a probe, never an assumption:**

- whether whisper.cpp `/inference` honours every OpenAI field (`language`, `model`) and returns
  `verbose_json`-equivalent segments — its README, read 2026-09-23, lists `file`, `temperature`,
  `temperature_inc`, `prompt`, `carry_initial_prompt` and `response_format`, and shows only `json`;
- whether the sherpa-onnx native add-on loads under Bun (relevant only if D5.1 is ever reopened);
- which local servers actually run Canary-1B-v2;
- independent CPU-only speed figures for any of the models above;
- Canary-1B-v2's per-language French figure: its model card, read 2026-09-23, reports multilingual
  aggregates (8.40 % FLEURS over 25 languages, 8.85 % CoVoST over 13) rather than a French line.

**Sources** (all read 2026-09-23):

- whisper.cpp server — <https://github.com/ggml-org/whisper.cpp/tree/master/examples/server>
- Speaches — <https://github.com/speaches-ai/speaches>
- Parakeet-TDT-0.6B-v3 model card — <https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3>
- Canary-1B-v2 model card — <https://huggingface.co/nvidia/canary-1b-v2>
- Ollama Whisper request — <https://github.com/ollama/ollama/issues/1168>
- OpenAI transcription API shape — <https://platform.openai.com/docs/api-reference/audio/createTranscription>

---

## Review

**Review Date**: 2027-03-23 — revisit once W1–W3 are GREEN, to decide D6 (the desktop sidecar)
with the real endpoint contract in hand, and to re-check whether Ollama or the binary's own
runtime has gained a speech path that would make a second endpoint unnecessary.
