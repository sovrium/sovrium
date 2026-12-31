# AI Service - the `AiService` port and its provider adapters

## Overview

**Purpose**: One Effect service, `AiService`, through which every server-side model call goes: chat, streamed chat, embeddings
**Decision**: [ADR-046 — One agent runtime, on `effect/ai` behind the `AiService` port](../../architecture/decisions/046-single-agent-runtime-on-effect-ai.md) (Accepted, 2026-10-13)
**Libraries**: `effect/ai` (inside `effect`) and `@effect/ai-openai-compat`, confined to `src/infrastructure/ai/`; how they are used is in [`effect-ai.md`](effect-ai.md)

No vendor AI SDK is installed. `openai`, `@anthropic-ai/sdk`, `@google/generative-ai` and
`@mistralai/mistralai` were removed in August and September 2026, and the unused `ollama` SDK
on 2026-10-13. The live adapter speaks two wire formats, both over the bounded `HttpClient`:

| Wire format       | Endpoints                                                                          | Used for                                                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI-compatible | `${base}/chat/completions`, `${base}/embeddings`                                   | every configured provider except Ollama: OpenAI, Mistral, Anthropic's and Google's compatible endpoints, vLLM, `openai-compatible` |
| Ollama native     | `${OLLAMA_BASE_URL}/api/chat`, `/api/embeddings`, `/api/tags` (reachability probe) | the local provider chosen by `ECO_AI_PROVIDER_PRECEDENCE`                                                                          |

Chat on the first row goes through `@effect/ai-openai-compat` (ADR-046 D1); the second row is a
Sovrium-written `effect/ai` `LanguageModel` on the native endpoint (D4). Embeddings on both rows
are still plain `fetch` (`embed.ts`), with `withFetchTimeout` and the egress retry schedule.

## Configuration

The environment variables are documented where operators read them, in the in-binary manual
(`sovrium docs`), and are not restated here:

- `src/domain/models/app/agents/ai-providers.docs.md` — `AI_PROVIDER`, `AI_BASE_URL`,
  `AI_API_KEY`, the per-provider aliases (`OLLAMA_BASE_URL`, `ANTHROPIC_API_KEY`, ...), `AI_MODEL`;
- `src/domain/models/app/agents/ai-eco-routing.docs.md` — `ECO_AI_PROVIDER_PRECEDENCE`
  (`local-first` by default, `cloud-first`, `local-only`);
- `src/cli/commands/env-vars-services.docs.md` — the full table, `AI_EMBEDDING_MODEL` included.

The resolvers are pure functions in `src/domain/models/process-env/ai/`:
`SUPPORTED_AI_PROVIDERS` and `resolveBaseUrl` in `ai-providers.ts`, `resolveAiEcoRouting` in
`ai-eco-routing.ts`. The health endpoint and the adapter read the same resolver, so
`/api/health`'s `ai.resolvedProvider` is the provider calls actually go to.

## The port

`src/application/ports/services/ai-service.ts`, a `Context.Service`:

| Member           | Shape                                         | Notes                                                                     |
| ---------------- | --------------------------------------------- | ------------------------------------------------------------------------- |
| `chat`           | `(ChatInput) => Effect<ChatReply, AiError>`   | Buffered. `ChatReply.toolCalls` is set when the model asked for tools     |
| `chatStream`     | `(ChatInput) => Stream<ChatChunk, AiError>`   | The events below; both providers stream for real, Ollama as native NDJSON |
| `embed`          | `(EmbedInput) => Effect<EmbedReply, AiError>` | Same provider routing as `chat`                                           |
| `embeddingModel` | `() => string`                                | `AI_EMBEDDING_MODEL`, else a provider default                             |
| `isConfigured`   | `() => boolean`                               | `false` for the no-op stub used when no provider is configured            |

`ChatInput` carries `messages`, and per call `model`, `temperature`, `maxTokens`,
`responseFormat` (passed through as `response_format`), `timeoutMs`, `retry` (`false` when the
caller retries under its own policy) and `tools`. `ChatReply` carries `content`, `model`, and
when the provider gave them `toolCalls`, `reasoning`, `finishReason` and `usage`.

Errors are tagged so routes can map them to a status: `AiProviderError` (upstream non-2xx, with
its `statusCode`), `AiConfigError` (not configured or misconfigured, 503), `AiTimeoutError`
(deadline breached, 504).

### Message parts (ADR-046 D3)

`ChatMessage.content` is a `MessageContent`: a plain string, or an array of `MessagePart`s:

| Part    | Fields                               | What the adapter does with it                                                                            |
| ------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `text`  | `text`                               | sent as is                                                                                               |
| `image` | `mediaType`, `data` (base64)         | sent as an `effect/ai` file part                                                                         |
| `file`  | `bucket`, `key`, `mediaType`, `name` | a REFERENCE, never the bytes. Not resolved yet: a message carrying one fails closed with `AiConfigError` |

`messageText(content)` is what every caller that persists, logs or pattern-matches a message
reads: the text parts joined, a string as is.

### Stream events (ADR-046 D3)

`ChatChunk` holds only what a MODEL produces, in order:

| Event       | Fields                             | Meaning                                                                     |
| ----------- | ---------------------------------- | --------------------------------------------------------------------------- |
| `content`   | `delta`                            | answer text                                                                 |
| `reasoning` | `delta`                            | reasoning streamed apart from the answer, or split out of a `<think>` block |
| `tool_call` | `id`, `name`, `arguments`          | a tool call, complete, never a partial argument string                      |
| `done`      | `model`, `finishReason?`, `usage?` | the terminal event                                                          |

A stream that ends WITHOUT `done` was cut short by the provider, and a consumer must not treat
what it collected as a complete answer. `ChatFinishReason` is `stop`, `length`, `tool-calls`,
`error`, and at the turn level `tool-limit` and `cancelled`. Cancellation is interruption:
interrupting the fiber running `chat`, or the one consuming `chatStream`, aborts the provider
request.

## The agent runtime

Every agent turn runs through one use-case, in `src/application/use-cases/agents/`
(ADR-046 D2): a chat turn and its stream, an automation's `ai:agent` step, a scheduled run, an
approved action resumed.

| File                  | Role                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent-runtime.ts`    | `runAgentTurn` (a `Stream` of `AgentTurnEvent`s) and `runAgentTurnToEnd` (the turn collected into an `AgentTurnResult`). The loop: ask the model, resolve its tool calls, repeat |
| `agent-model-step.ts` | `bufferedStep` / `streamedStep`: one model call through `AiService`                                                                                                              |
| `agent-tool-call.ts`  | `executeAgentToolCall`: one tool call through the gates, in order: allowlist and role, rate limit, limits, approval, execution, activity log                                     |

A turn's events are the port's `content` / `reasoning` / `tool_call`, then a `tool_result` per
call (outcome `ok`, `denied`, `failed` or `pending-approval`), then the next step's, and a last
`done` carrying the reply text and the step count. The turn stops on a final answer, on
`maxSteps` (with tools still asked for, `finishReason: 'tool-limit'`), or on a pause for
approval. A provider failure on the first step fails the stream; on a later step it ends the
turn with `done { finishReason: 'error' }`. A tool call is uninterruptible once started, so a
stop lands on a step boundary and never leaves half a write. The surface decides only delivery:
`stream: true` streams each model call, and `callModel` lets a surface wrap a buffered step in
its own retry policy.

## Files

| File                                               | Role                                                                                                                             |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/application/ports/services/ai-service.ts`     | The port, its message parts, stream events and tagged errors                                                                     |
| `src/infrastructure/ai/ai-service-live.ts`         | The live adapter: provider routing, the per-provider `LanguageModel` wiring, the not-configured stub                             |
| `src/infrastructure/ai/openai-compat-model.ts`     | Every OpenAI-compatible provider, through `@effect/ai-openai-compat` over the bounded `HttpClient`                               |
| `src/infrastructure/ai/ollama-language-model.ts`   | Ollama native `/api/chat` as an `effect/ai` `LanguageModel` (NDJSON streaming)                                                   |
| `src/infrastructure/ai/language-model-chat.ts`     | `chat` and `chatStream` over a `LanguageModel`: tool calls returned as data, reasoning split out, failures mapped to port errors |
| `src/infrastructure/ai/language-model-prompt.ts`   | A port `ChatInput` as a `Prompt` plus a dynamic toolkit                                                                          |
| `src/infrastructure/ai/think-tag-splitter.ts`      | The incremental `<think>…</think>` splitter behind the `reasoning` events                                                        |
| `src/infrastructure/ai/embed.ts`                   | Embeddings, both wire formats                                                                                                    |
| `src/infrastructure/ai/ollama-reachability.ts`     | The cached `/api/tags` probe that `local-first` routing reads                                                                    |
| `src/infrastructure/ai/layer.ts`                   | `AiLive`, the layer the server composes                                                                                          |
| `src/infrastructure/egress/bounded-http-client.ts` | `boundedHttpClientLayer`, `EgressPolicy` and the deadline constants every `effect/ai` request runs under                         |

## Egress rules

- **Every request has a deadline that aborts** (standing rule E6). Over `fetch` that is
  `withFetchTimeout` or a `signal`, enforced by ESLint `sovrium/require-egress-timeout`.
- **Over Effect's `HttpClient`**, which both chat providers use, the client is built only by
  `boundedHttpClientLayer` in `src/infrastructure/egress/bounded-http-client.ts`: a
  response-headers deadline, `egressRetrySchedule()` on transient statuses and transport
  failures, `redirect: 'manual'` unless a caller says otherwise. A caller scopes its own policy
  with `EgressPolicy`, and an interrupted request aborts its socket. ESLint
  `sovrium/no-unbounded-http-client` fails a `FetchHttpClient` import anywhere else
  (ADR-046 D5).
- **Transient failures retry** on `egressRetrySchedule()` (`src/infrastructure/egress/egress-retry.ts`).
- **`effect/ai` stays in `src/infrastructure/ai/`** (ADR-046 D7): ESLint
  `no-restricted-imports` refuses the import elsewhere in `src/`, and Effect Diagnostics fails
  an unstable use outside that tree. Detail in [`effect-ai.md`](effect-ai.md), rule 1.
- **No hard-coded cloud provider.** Model calls go through `AiService` and therefore through the
  precedence resolver (ecoconception rule R3). One path still bypasses it: the
  raw `fetch` to `/chat/completions` in `src/presentation/api/agents/mcp-status-routes.ts`,
  which ADR-046 D2 deletes with the MCP client step.

## Testing

- **E2E**: the mock AI server (`specs/containers/ai-server/server.ts`) answers the
  OpenAI-compatible routes under `/v1`, `/mistral/v1` and `/openai-compat/v1`, Anthropic's
  `/v1/messages`, and Ollama's `/ollama/api/chat`, `/ollama/api/embeddings` and
  `/ollama/api/tags`. Specs drive it through the `ai` fixture in `specs/fixtures/ai.ts`:
  `seedResponse(pattern, reply)`, `seedStreamResponse`, `seedToolCallResponse`,
  `seedErrorResponse`, `seedEmbedding`, then `getChatRequests()` or `getLastRequest()` to assert
  what the server sent. `getEnv({ provider })` returns the env that points a server at it.
  - **Holding a request in flight**: `seedResponse(pattern, reply, { delayMs })` and
    `seedErrorResponse(pattern, status, body, { delayMs })` answer each matching request only
    after `delayMs`, on every chat wire format. The mock records the request first, so
    `getChatRequests()` sees it while the app is still waiting, and whatever permit or slot the
    app took for that call stays taken for the delay. The delay belongs to that seed alone and
    defaults to 0. It is a different knob from `seedStreamResponse`'s `delayMs`, which spaces
    stream chunks.
  - **Waiting for several callers**: `waitForChatRequest({ minCount })` counts every recorded
    request, so one caller's retries can reach the count on their own.
    `waitForChatRequest({ minDistinct })` counts only requests with different message lists
    (`countDistinctChatRequests`), so it holds once that many distinct calls have arrived. Given
    both, both must hold.

  ```ts
  await ai.seedErrorResponse('Blocker', 503, 'provider busy', { delayMs: 5000 })
  // ... create four blocker records ...
  await ai.waitForChatRequest({ minDistinct: 4, timeoutMs: 10_000 })
  ```

- **Unit**: there is no shared canned `AiService` layer (the one that existed had no caller
  and was deleted on 2026-10-29). A test that needs one provides a stub for the single tag with
  `Effect.provideService(AiService, …)`, the sanctioned test seam of standing rule E1. Use cases
  are not unit-tested (ADR-010); the adapter's own files are
  (`openai-compat-model.test.ts`, `think-tag-splitter.test.ts`, and
  `src/infrastructure/egress/bounded-http-client.test.ts` for the client).

## References

- [`effect-ai.md`](effect-ai.md) — how Sovrium uses `effect/ai`
- [`rag-pipeline.md`](rag-pipeline.md), [`mcp-integration.md`](mcp-integration.md)
- [Effect conventions](../../architecture/patterns/effect-conventions.md) — E1 to E6
- [Ecoconception](../../architecture/patterns/ecoconception.md) — R3, provider precedence
- Ollama's OpenAI compatibility, and what it lacks: https://docs.ollama.com/api/openai-compatibility
