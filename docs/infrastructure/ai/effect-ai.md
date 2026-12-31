# `effect/ai` - how Sovrium uses Effect's AI modules

## Overview

**Package**: `@effect/ai-openai-compat`
**Version**: 4.2.1
**Purpose**: The provider codec behind the `AiService` port: `LanguageModel` / `EmbeddingModel` from `effect/ai`, the OpenAI-compatible provider from `@effect/ai-openai-compat`
**Decision**: [ADR-046](../../architecture/decisions/046-single-agent-runtime-on-effect-ai.md) (Accepted, 2026-10-13)
**License**: MIT
**Status**: in use since the A2 runtime step. Every importer is under `src/infrastructure/ai/` (rule 1)

`effect/ai` ships inside the `effect` package (exact pin, ADR-026), so it has no version of its
own. Every module in it is `@stability unstable`. Do not install the npm package `@effect/ai`:
its 0.x line is Effect 3.

Read the source, not `dist/`, at the pinned tag:

| What                                                                                            | Path                                           |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `LanguageModel`, `Prompt`, `Response`, `Tool`, `Toolkit`, `Chat`, `EmbeddingModel`, `McpServer` | `vendor/effect/packages/effect/src/ai/`        |
| The OpenAI-compatible provider                                                                  | `vendor/effect/packages/ai/openai-compat/src/` |
| The Anthropic provider (not installed, ADR-046 D1)                                              | `vendor/effect/packages/ai/anthropic/src/`     |
| `HttpClient`, `FetchHttpClient`                                                                 | `vendor/effect/packages/effect/src/http/`      |

## The rules

1. **Only `src/infrastructure/ai/**` imports `effect/ai/*` or `@effect/ai-*`** (ADR-046 D7).
   The port, the agent runtime and every caller speak Sovrium's types (`ChatMessage`, its
   `MessagePart`s, the `ChatChunk` events, `ChatToolDefinition`), so an unstable upstream
   change lands in one directory. Two mechanisms hold it, because each sees what the other
   cannot:
   - ESLint `no-restricted-imports` (`UNSTABLE_AI_PATTERNS`, `eslint/infrastructure.config.ts`)
     refuses the IMPORT in every `src/` file outside that tree, a type-only import and a
     re-export included, in the editor;
   - Effect Diagnostics (`tsconfig.tsgo.json`) allows `unstableApiUsage` for `effect/ai`,
     `effect/http` and `@effect/ai-openai-compat` only in its override over
     `src/infrastructure/ai/**/*.ts`. It flags a USE of an unstable symbol, never the import,
     but it also covers `scripts/` and `specs/`, which the lint block does not.
2. **The loop is Sovrium's.** `effect/ai` has no multi-step loop: `generateText` resolves one
   round of tool calls and returns. `runAgentTurn` in
   `src/application/use-cases/agents/agent-runtime.ts` owns the steps (ADR-046 D2), and each
   step is one `AiService` call.
3. **Tool calls are not resolved by `effect/ai`.** `language-model-chat.ts` calls the model with
   `disableToolCallResolution: true` and `toolCallValidation: 'deferred'`; each tool call comes
   back as data, as a port `ChatToolCall`, and the runtime runs it through the agent gates of
   `agent-tool-call.ts`, one at a time. The advertised tools reach the model as
   `Tool.dynamic` entries of a `Toolkit` built per call (`language-model-prompt.ts`), whose
   handlers are never the execution path; `effect/ai`'s default `concurrency: "unbounded"`
   never applies.
4. **Approval is Sovrium's persisted approval**, not `Tool`'s `needsApproval`. The in-memory
   approval request cannot outlive the HTTP request that raised it.
5. **The `HttpClient` the provider receives is the bounded one.** `@effect/ai-openai-compat`
   requires an `HttpClient` service and builds its requests inside `node_modules`. It gets
   `boundedHttpClientLayer()` from `src/infrastructure/egress/bounded-http-client.ts`, which
   adds a response-headers deadline and the retry schedule to every request. Per-call policy
   travels in `EgressPolicy`, a `Context.Reference` the adapter scopes around its own calls, so
   a request built inside the provider package is bounded without knowing it. `FetchHttpClient`
   cannot be imported anywhere else: ESLint `sovrium/no-unbounded-http-client` (ADR-046 D5).
6. **The Ollama provider is ours.** Ollama stays on its native `/api/chat` (ADR-046 D4), through
   `makeOllamaLanguageModel` (`ollama-language-model.ts`), a `LanguageModel.make` over the same
   bounded client that streams the native NDJSON for real. `@effect/ai-openai-compat` is not
   pointed at Ollama's `/v1`.
7. **Embeddings are not on `effect/ai`.** `embed.ts` still speaks both wire formats over
   `fetch` with `withFetchTimeout` and `egressRetrySchedule()`; `EmbeddingModel` is not used.

## The files

| File (`src/infrastructure/ai/`) | What it holds                                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openai-compat-model.ts`        | `openAiCompatLanguageModelLayer` (the provider over the bounded client) and `openAiCompatCall` (per-call model, sampling, `response_format`, non-strict tools) |
| `ollama-language-model.ts`      | `makeOllamaLanguageModel` and `OllamaCallConfig`, the per-call settings reference                                                                              |
| `language-model-prompt.ts`      | `toPrompt` and `callOptions`: a port `ChatInput` as a `Prompt` plus a dynamic toolkit                                                                          |
| `language-model-chat.ts`        | `languageModelChat` / `languageModelChatStream`: one call, tool calls as data, reasoning split out, `toPortError`                                              |
| `ai-service-live.ts`            | `AiServiceLive`: provider routing and the wiring of the two `LanguageModel`s behind the port                                                                   |

## Composition

As built in `openai-compat-model.ts`:

```ts
export const openAiCompatLanguageModelLayer = (
  conn: OpenAiCompatConnection
): Layer.Layer<LanguageModel.LanguageModel> =>
  OpenAiLanguageModel.layer({ model: conn.defaultModel }).pipe(
    Layer.provide(
      OpenAiClient.layer({
        apiUrl: conn.baseUrl,
        apiKey: Redacted.make(conn.apiKey),
        transformClient: readReplies,
      })
    ),
    // A provider is an outside party: no trace header leaves with its requests.
    Layer.provide(
      boundedHttpClientLayer({
        traceContext: false,
        ...(conn.direct === true ? { proxy: false } : {}),
      })
    )
  )
```

`OpenAiClient.layer` prepends `apiUrl` (default `https://api.openai.com/v1`) to
`/chat/completions`, so a Sovrium `AI_BASE_URL` maps onto it unchanged. `readReplies` rewrites
every reply, a buffered JSON body or each event of a stream, into the form the package decodes
(`readableReply`). The shape of the reply decides, not the provider:

- `"tool_calls": null`, which Mistral sends on every plain answer, is dropped;
- a `content` that is a list of parts, from a model that thinks, becomes its `text` parts joined,
  and its `thinking` parts become `reasoning_content`;
- a `usage` whose `total_tokens` exceeds the two parts it states (Gemini counts its thinking in the
  total alone) has the difference added to `completion_tokens`.

Per-call model and sampling overrides go through `OpenAiLanguageModel.withConfigOverride` (an
Effect) or `OpenAiLanguageModel.Config` (a stream), never a new layer per call. `openAiCompatSettings`
builds them, and three follow the provider: `temperature` is left out for a model that refuses one
(recent Claude models, Mistral 5); the answer limit is `max_completion_tokens` on `openai` and
`max_tokens` elsewhere; and a structured-output constraint rides as a custom `response_format`
config key, forwarded verbatim, except on `anthropic`, which is never sent one (the prompt carries
the schema). It does not go through `generateObject`: its schema is the caller's JSON Schema, not an
Effect Schema.

Deadlines, in `language-model-chat.ts`:

- **buffered** (`languageModelChat`): `EgressPolicy` gives each attempt the caller's `timeoutMs`
  (default `DEFAULT_CHAT_REQUEST_TIMEOUT_MS`, 120 s) to its response headers, and retries a
  transient failure only when the caller named no deadline and did not pass `retry: false`.
  The whole call is then bounded by the caller's `timeoutMs`, or three times the default, so
  the adapter never cuts short a retry the client allowed;
- **streamed** (`languageModelChatStream`): `STREAM_HEADERS_TIMEOUT_MS` (60 s) to the first
  byte, never retried, then an idle deadline per part (`timeoutMs`, default 120 s) through
  `Stream.timeoutOrElse` into a failing stream;
- both run with `redirect: 'follow'`, as a configured AI endpoint always has, and both surface
  a breach as the port's `AiTimeoutError`.

## Gotchas

| Trap                                 | Why it matters                                                                     | Do instead                                                                                                                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stream.timeout` on a streamed reply | It ENDS the stream silently, so a stalled reply reads as a complete one            | `Stream.timeoutOrElse` into a failing stream                                                                                                                                                         |
| `Effect.timeout` around a `fetch`    | Interrupting a fiber does not cancel a promise; the socket stays open              | Over `fetch`, `withFetchTimeout`. Over `HttpClient` an interruption DOES abort the request (`HttpClient.make` aborts its `AbortController`), which is why the bounded layer may use `Effect.timeout` |
| Default tool-resolution concurrency  | `"unbounded"`: twenty write calls in one turn run at once                          | Resolution disabled; the runtime runs tools one at a time                                                                                                                                            |
| `@stability unstable`                | A patch release may change a signature                                             | Exact pin, imports confined to `src/infrastructure/ai/`, adapter unit tests plus the AI specs                                                                                                        |
| Bumping `effect` alone               | `@effect/ai-openai-compat` peers `effect ^X.Y.Z` and is released from the same tag | Bump both in one commit (dependency bump checklist)                                                                                                                                                  |

## References

- [ADR-046](../../architecture/decisions/046-single-agent-runtime-on-effect-ai.md)
- [`ai-service.md`](ai-service.md) — the port, its adapters and the agent runtime
- [Effect conventions](../../architecture/patterns/effect-conventions.md) — E1, E2, E6
- [Dependency Bump Checklist](../dependency-bump-checklist.md)
- Effect source: https://github.com/Effect-TS/effect (`packages/effect/src/ai`, `packages/ai/openai-compat`)
