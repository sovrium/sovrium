# Chat Voice Input

> **Feature Area**: AI Chat - Voice Input
> **Schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts` (`voiceInput`), `src/domain/models/app/speech.ts` (shared tier and language vocabulary)
> **API Schema**: `src/domain/models/api/ai/transcriptions.ts`
> **API Routes**: `POST /api/ai/transcriptions`
> **ADR**: 037 — speech-to-text runs on an external, operator-run endpoint (OpenAI-compatible, plus a whisper.cpp adapter)
> **Spec File**: `specs/ai/chat/voice-input.spec.ts`

---

## US-AI-CHAT-VOICE-INPUT: Push-to-Talk Dictation in the Chat Composer

**As a** developer,
**I want to** add a push-to-talk microphone button to an `ai-chat` component from config,
**so that** the people using my app can speak to the assistant instead of typing — on a phone, in a warehouse, between two meetings — with the recording transcribed by the speech engine I run and never kept.

### How It Works

1. The person **holds** the microphone button in the chat composer and speaks; releasing it ends the recording.
2. The browser posts the recording to `POST /api/ai/transcriptions` as `multipart/form-data` (`file`, plus optional `language` and `quality`).
3. The server transcribes it on the speech endpoint the operator configures (`STT_*` environment variables — see [../speech-to-text.md](../speech-to-text.md)) and answers `{ text, language?, durationSeconds?, model }`. The recording is **discarded**: it is never written to a bucket.
4. In `draft` mode the transcript is placed in the message box for the person to correct and send; in `send` mode it is sent as the message straight away, and the reply streams as for a typed message.

Recording uses `audio/webm` (Opus) where the browser supports it and `audio/mp4` otherwise (older Safari).

### Configuration

```yaml
pages:
  - name: assistant
    path: /assistant
    components:
      - type: ai-chat
        props:
          agent: commercial
          placeholder: 'Posez votre question…'
        voiceInput:
          mode: draft # draft (default) or send
          language: fr # optional ISO 639-1 hint; omitted = detected by the engine
```

`voiceInput` sits on the component itself, beside `type`, where the schema validates it: a misspelled `mode` or a key it does not take fails `sovrium validate` instead of being ignored. The older `ai-chat` options (`agent`, `placeholder`, `suggestions`) are still read from `props`.

### HTTP Contract — `POST /api/ai/transcriptions`

| Situation                                                                                  | Status | Body                                           |
| ------------------------------------------------------------------------------------------ | ------ | ---------------------------------------------- |
| Audio transcribed                                                                          | 200    | `{ text, language?, durationSeconds?, model }` |
| No `file` part, a non-audio file, or a file larger than 25 MB                              | 400    | the standard error envelope                    |
| Anonymous caller on an app that declares `auth`                                            | 404    | the standard error envelope (anti-enumeration) |
| Too many transcriptions from one user in the window                                        | 429    | the standard error envelope, `Retry-After`     |
| More than ten anonymous transcriptions a minute from one address, on an app without `auth` | 429    | the standard error envelope, `Retry-After`     |
| The speech provider failed or answered with an error                                       | 502    | the standard error envelope                    |
| No speech provider configured (`STT_PROVIDER` unset)                                       | 503    | the standard error envelope                    |
| The speech provider did not answer within `STT_TIMEOUT_MS`                                 | 504    | the standard error envelope                    |

The 25 MB cap is the chat cap (about five minutes of Opus audio with ample margin); form recordings are capped by their field or bucket `maxFileSize` instead.

**Time budget.** A transcription is bounded by the speech engine's own ceiling, `STT_TIMEOUT_MS`, not by the general API ceiling `API_TIMEOUT_MS` that caps every other `/api/*` request: a long recording on a slow engine legitimately takes longer than an ordinary API call. When the engine itself does not answer in time the caller receives 504, never 500. Nor does the server's idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 s by default) cut a transcription while the engine is working: the guard never cuts a request whose body has arrived in full, and a recording is always sent as one (`-012`). The route waits on the engine for up to `STT_TIMEOUT_MS`, stops the engine's request at that point and answers 504.

**Anonymous callers.** On an app that declares `auth`, an anonymous caller is refused with 404 before anything else. On an app without `auth`, anyone may transcribe, so a default limit applies per client address: ten transcriptions per 60 seconds, set by `AI_ANON_RATE_LIMIT` and `AI_ANON_RATE_WINDOW` (seconds). The same limit covers anonymous `POST /api/ai/chat` on that app. Signed-in callers are governed by the per-user chat limits instead ([rate-limiting.md](rate-limiting.md)).

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                        | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AI-CHAT-VOICE-001          | An `ai-chat` with `voiceInput` shows a microphone button in the composer; the same chat without `voiceInput` shows none                                                                          | ✅     |
| APP-AI-CHAT-VOICE-002          | In `draft` mode, holding and releasing the microphone button puts the transcript in the message box and sends nothing to the chat                                                                | ✅     |
| APP-AI-CHAT-VOICE-003          | In `send` mode, releasing the microphone button sends the transcript as the message and the assistant reply streams into the conversation                                                        | ✅     |
| APP-AI-CHAT-VOICE-004          | On an app that declares `auth`, a signed-in user gets the transcript (200) and an anonymous caller gets 404 from the transcription endpoint                                                      | ✅     |
| APP-AI-CHAT-VOICE-005          | A recording larger than 25 MB is refused with 400 before any speech endpoint is contacted                                                                                                        | ✅     |
| APP-AI-CHAT-VOICE-006          | A transcribed recording is never stored: the transcription leaves no file behind in any bucket                                                                                                   | ✅     |
| APP-AI-CHAT-VOICE-007          | A transcription that outlives `API_TIMEOUT_MS` but finishes within `STT_TIMEOUT_MS` returns 200 with the transcript, not 504                                                                     | ✅     |
| APP-AI-CHAT-VOICE-008          | A speech endpoint slower than `STT_TIMEOUT_MS` returns 504 in the standard error envelope, never 500                                                                                             | ✅     |
| APP-AI-CHAT-VOICE-009          | On an app without auth, the first ten anonymous transcriptions in a minute return 200 and the eleventh returns 429 with Retry-After                                                              | ✅     |
| APP-AI-CHAT-VOICE-010          | A push-to-talk recording posted as `.weba` reaches the speech endpoint under a `.webm` name derived from its `audio/webm` type; an `.m4a` recording keeps its name                               | ✅     |
| APP-AI-CHAT-VOICE-011          | On a hosted model provider with `AI_CHAT_RATE_LIMIT` unset, a signed-in user gets 60 transcriptions a minute and the 61st returns 429 with `Retry-After` before the speech endpoint is contacted | ✅     |
| APP-AI-CHAT-VOICE-012          | A transcription the speech engine takes longer than the server's idle guard to finish returns 200 with the transcript, not `503`                                                                 | ✅     |
| APP-AI-CHAT-VOICE-REGRESSION   | Push-to-talk in draft and send modes, the anonymous 404, the size cap and the no-storage guarantee on one app                                                                                    | ✅     |
| APP-AI-CHAT-VOICE-REGRESSION-2 | The transcription time budget and the anonymous default limit, each on its own boot                                                                                                              | [ ]    |
| APP-AI-CHAT-VOICE-REGRESSION-3 | A push-to-talk recording reaches the speech endpoint under a name its engine accepts                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts` — `voiceInput` (`mode`, `language`); dictation always uses the fast tier and stops after 300 seconds
- **Schema**: `src/domain/models/app/speech.ts` — `SpeechQualitySchema`, `SpeechLanguageSchema`, shared with the `ai/transcribe` action
- **API Schema**: `src/domain/models/api/ai/transcriptions.ts` — `transcriptionRequestFieldsSchema` (text fields beside the `file` part), `transcriptionResponseSchema`
- **Speech service**: the `SpeechService` port and its adapters, configured by `STT_*` ([../speech-to-text.md](../speech-to-text.md))
- **Composer**: `src/presentation/islands/ai-chat-island/chat-input-row.tsx` (where the button goes) and `src/presentation/render/registry/ai-chat-component.tsx` (which forwards `voiceInput` to the island)
- **Spec**: `specs/ai/chat/voice-input.spec.ts`
- **Test mock**: `specs/containers/ai-server/server.ts` (`/v1/audio/transcriptions`), with the transcript seeded by `ai.seedTranscription(...)` and the speech env from `ai.getSpeechEnv()`
- **Related**: [streaming.md](streaming.md) — the reply a `send`-mode dictation streams
- **Related**: [rate-limiting.md](rate-limiting.md) — the per-user chat limits the transcription endpoint follows
