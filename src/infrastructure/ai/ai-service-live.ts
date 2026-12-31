/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer, Option, Scope, Stream } from 'effect'
import * as LanguageModel from 'effect/ai/LanguageModel'
import {
  AI_PROVIDER_NOT_CONFIGURED_MESSAGE,
  AiService,
  AiConfigError,
  type ChatInput,
  type EmbedInput,
} from '@/application/ports/services/ai-service'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { StorageService } from '@/application/ports/services/storage-service'
import { readRecordedIn } from '@/application/ports/services/stored-file-read'
import { resolveAnswerCap } from '@/domain/models/app/agents/answer-cap-service'
import {
  resolveAiEcoRouting,
  resolveOllamaBaseUrl,
} from '@/domain/models/process-env/ai/ai-eco-routing'
import {
  defaultModelForProvider,
  resolveBaseUrl,
  type SupportedAiProvider,
} from '@/domain/models/process-env/ai/ai-providers'
import { boundedHttpClientLayer } from '@/infrastructure/egress/bounded-http-client'
import { traceAiRequest } from '@/infrastructure/telemetry/ai-request-trace'
import {
  prepareAttachments,
  resolveAttachmentTextLimits,
  type ReadReferencedFile,
} from './attachment-parts'
import {
  DEFAULT_CLOUD_EMBEDDING_MODEL,
  DEFAULT_OLLAMA_EMBEDDING_MODEL,
  embedOllama,
  embedOpenAi,
} from './embed'
import {
  languageModelChat,
  languageModelChatStream,
  type ProviderCall,
} from './language-model-chat'
import {
  makeLanguageModelContexts,
  onModel,
  streamOnModel,
  type LanguageModelContexts,
} from './language-model-contexts'
import { makeOllamaLanguageModel, OllamaCallConfig } from './ollama-language-model'
import { getCachedOllamaReachable } from './ollama-reachability'
import { openAiCompatCall, openAiCompatLanguageModelLayer } from './openai-compat-model'
import { aiEnvRefusal, parseAiEnvConfig } from './parse-ai-env-config'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/** A turn naming no caller reads the files of no organisation. */
const NO_ORGANIZATION: OrganizationReach = { kind: 'none', tables: new Set() }

/**
 * AI Service Live adapter.
 *
 * Reads env config, routes each call to a provider (`ECO_AI_PROVIDER_PRECEDENCE`,
 * local-first by default), and speaks to it through an `effect/ai`
 * `LanguageModel` (ADR-046):
 *
 * - a cloud provider through `@effect/ai-openai-compat` at
 *   `${AI_BASE_URL}/chat/completions` — the mock test server
 *   (`specs/containers/ai-server/server.ts`) speaks the same shape;
 * - Ollama through a Sovrium-written `LanguageModel` on its native `/api/chat`.
 *
 * Both run over the bounded `HttpClient` (`egress/bounded-http-client.ts`).
 * When no provider is configured the adapter is a stub whose calls fail with
 * `AiConfigError`, which routes map onto 503 — the Storage service's
 * no-storage fallback contract.
 */

const notConfiguredError = (): AiConfigError =>
  new AiConfigError({
    message: AI_PROVIDER_NOT_CONFIGURED_MESSAGE,
  })

const missingCredentialsError = (): AiConfigError =>
  new AiConfigError({
    message: 'AI_BASE_URL and AI_API_KEY must both be set to call the AI provider.',
  })

const missingModelError = (provider: SupportedAiProvider): AiConfigError =>
  new AiConfigError({
    message: `AI_MODEL must be set to call the ${provider} provider: it has no default model.`,
  })

/**
 * Default LLM temperature applied when neither the per-request input nor the
 * `AI_TEMPERATURE` env var specifies one. Matches the `AI_TEMPERATURE`
 * env-var contract (frugal, deterministic-leaning default).
 */
const DEFAULT_TEMPERATURE = 0.7

/** The scope a call's settings ride in to the native Ollama model. */
const ollamaCall =
  (defaults: {
    readonly temperature: number | undefined
    readonly maxTokens: number | undefined
  }) =>
  (input: ChatInput, model: string): ProviderCall => {
    const settings = {
      model,
      temperature: input.temperature ?? defaults.temperature ?? DEFAULT_TEMPERATURE,
      maxTokens: resolveAnswerCap(input.maxTokens, defaults.maxTokens),
    }
    return {
      answerLimit: settings.maxTokens,
      effect: (self) => Effect.provideService(self, OllamaCallConfig, settings),
      stream: (self) => Stream.provideService(self, OllamaCallConfig, settings),
    }
  }

const notConfiguredStub = (
  config: ReturnType<typeof parseAiEnvConfig>
): ReturnType<typeof AiService.of> =>
  // No-op stub: every chat()/chatStream() fails with a clear "not configured"
  // error. The stream variant fails on its error channel rather than throwing
  // synchronously so consumers can map it uniformly with the live-stream path.
  AiService.of({
    chat: (_input: ChatInput) => Effect.fail(notConfiguredError()),
    chatStream: (_input: ChatInput) => Stream.fail(notConfiguredError()),
    embed: (_input: EmbedInput) => Effect.fail(notConfiguredError()),
    embeddingModel: () => config.embeddingModel ?? DEFAULT_CLOUD_EMBEDDING_MODEL,
    isConfigured: () => false,
  })

/**
 * Live adapter routed to the local Ollama provider (per
 * `ECO_AI_PROVIDER_PRECEDENCE`), on its native `/api/chat` (ADR-046 D4). The
 * configured `AI_API_KEY` (if any) is forwarded as a bearer token — Ollama
 * ignores it, but the E2E mock server uses it for per-test isolation.
 */
const makeOllamaAdapter = (
  ollamaBaseUrl: string,
  config: ReturnType<typeof parseAiEnvConfig>,
  models: LanguageModelContexts
): ReturnType<typeof AiService.of> => {
  const defaultModel = config.model ?? 'llama3.1'
  const connection = {
    baseUrl: ollamaBaseUrl,
    apiKey: config.apiKey,
    defaultModel,
    defaultTemperature: config.temperature ?? DEFAULT_TEMPERATURE,
    defaultMaxTokens: resolveAnswerCap(undefined, config.maxTokens),
  }
  // Built once per connection for the AI layer's lifetime, not per call.
  const model = models(`ollama:${JSON.stringify(connection)}`, () =>
    // A provider is an outside party: no trace header leaves with its requests.
    Layer.effect(LanguageModel.LanguageModel, makeOllamaLanguageModel(connection)).pipe(
      Layer.provide(boundedHttpClientLayer({ traceContext: false }))
    )
  )
  const scopeCall = ollamaCall({ temperature: config.temperature, maxTokens: config.maxTokens })
  const embeddingModel = config.embeddingModel ?? DEFAULT_OLLAMA_EMBEDDING_MODEL
  return AiService.of({
    // Instrument the shared chat seam: `ai.request` child span + duration/count
    // metrics, labeled by the resolved provider (`ollama`), the configured model,
    // or `_OTHER` for any other model (a step's model may be filled from a
    // request, so it is never a label), and the operation (`chat`) — never
    // prompt text / user ids.
    chat: (input: ChatInput) => {
      const name = input.model ?? defaultModel
      return traceAiRequest(
        'ollama',
        name === defaultModel ? defaultModel : '_OTHER',
        'chat',
        onModel(model, languageModelChat(input, name, scopeCall(input, name)))
      )
    },
    chatStream: (input: ChatInput) => {
      const name = input.model ?? defaultModel
      return streamOnModel(model, languageModelChatStream(input, name, scopeCall(input, name)))
    },
    embed: (input: EmbedInput) =>
      embedOllama({ baseUrl: ollamaBaseUrl, apiKey: config.apiKey, model: embeddingModel }, input),
    embeddingModel: () => embeddingModel,
    isConfigured: () => true,
  })
}

/**
 * Live adapter routed to an OpenAI-compatible cloud provider — the original
 * `${AI_BASE_URL}/chat/completions` behaviour. Credentials are validated
 * lazily on first call so configuration-shape specs can assert on a missing
 * `AI_BASE_URL`/`AI_API_KEY` without the layer crashing at construction.
 *
 * The model is `AI_MODEL`, else the provider's recommended default — the same
 * table `/api/health` reports as the active model. A provider without one
 * (`openai-compatible`) is refused at boot when `AI_MODEL` is unset; a call
 * that reaches this adapter anyway fails with that reason rather than sending
 * a model name the endpoint does not serve.
 */
const makeCloudAdapter = (
  config: ReturnType<typeof parseAiEnvConfig>,
  env: ProcessEnvShape,
  provider: SupportedAiProvider,
  models: LanguageModelContexts
): ReturnType<typeof AiService.of> => {
  const { apiKey } = config
  // The same resolver `/api/health` reads, so the reported endpoint and the one
  // calls reach cannot diverge (Mistral's public API is its default).
  const baseUrl = resolveBaseUrl(provider, env)
  const defaultModel = config.model ?? defaultModelForProvider(provider)
  const scopeCall = openAiCompatCall(provider, {
    temperature: config.temperature ?? DEFAULT_TEMPERATURE,
    maxTokens: config.maxTokens,
  })
  // Every call below names its model explicitly, so the layer's own default is
  // never what reaches the wire. Built once per connection, not per call.
  const modelLayer =
    baseUrl === undefined || apiKey === undefined
      ? undefined
      : models(`${provider}:${JSON.stringify({ baseUrl, apiKey, defaultModel })}`, () =>
          openAiCompatLanguageModelLayer({ baseUrl, apiKey, defaultModel: defaultModel ?? '' })
        )
  // Why a call cannot be made: no credentials first, then no model to name.
  const refusalFor = (): AiConfigError =>
    modelLayer === undefined ? missingCredentialsError() : missingModelError(provider)
  const embeddingModel = config.embeddingModel ?? DEFAULT_CLOUD_EMBEDDING_MODEL
  return AiService.of({
    // Instrument the shared chat seam: `ai.request` child span + duration/count
    // metrics, labeled by the resolved cloud provider, the configured model, or
    // `_OTHER` for any other model (a step's model may be filled from a request,
    // so it is never a label), and the operation (`chat`) — never prompt text /
    // user ids / keys.
    chat: (input: ChatInput) => {
      const model = input.model ?? defaultModel
      return traceAiRequest(
        provider,
        model === defaultModel ? (defaultModel ?? '') : '_OTHER',
        'chat',
        modelLayer === undefined || model === undefined
          ? Effect.fail(refusalFor())
          : onModel(modelLayer, languageModelChat(input, model, scopeCall(input, model)))
      )
    },
    chatStream: (input: ChatInput) => {
      const model = input.model ?? defaultModel
      return modelLayer === undefined || model === undefined
        ? Stream.fail(refusalFor())
        : streamOnModel(modelLayer, languageModelChatStream(input, model, scopeCall(input, model)))
    },
    embed: (input: EmbedInput) =>
      baseUrl === undefined
        ? Effect.fail(missingCredentialsError())
        : embedOpenAi({ baseUrl, apiKey, model: embeddingModel }, input),
    embeddingModel: () => embeddingModel,
    isConfigured: () => true,
  })
}

/** The concrete provider adapter behind the `AiService` tag. */
type AiAdapter = ReturnType<typeof AiService.of>

/**
 * Pick the adapter a routing decision names. Pure — no I/O, no env reads
 * beyond the ones its inputs already carry.
 */
const adapterFor = (
  config: ReturnType<typeof parseAiEnvConfig>,
  where: { readonly env: ProcessEnvShape; readonly ollamaBaseUrl: string | undefined },
  routing: ReturnType<typeof resolveAiEcoRouting>,
  models: LanguageModelContexts
): AiAdapter => {
  // AI disabled: neither AI_PROVIDER (cloud) nor a usable Ollama endpoint.
  if (routing.resolvedProvider === undefined) return notConfiguredStub(config)
  if (routing.resolvedProvider === 'ollama' && where.ollamaBaseUrl !== undefined) {
    return makeOllamaAdapter(where.ollamaBaseUrl, config, models)
  }
  // `resolvedProvider` is a non-undefined `SupportedAiProvider` here (the
  // AI-disabled case returned above) — carry it as the seam's `provider` label.
  return makeCloudAdapter(config, where.env, routing.resolvedProvider, models)
}

/**
 * The AI service, with the Ollama reachability probe deferred to FIRST USE.
 *
 * WHY THE LAYER BODY DOES NO I/O (invariant I14). The probe is a network round
 * trip with a hard 2 s timeout, and against a configured-but-down endpoint it
 * always spends the full budget — the slowest case is the one an operator is
 * most likely to be in. Running it inside `Layer.effect` therefore put those
 * 2 s on whatever built the layer: at boot once the layer joined the
 * application composition, and per request while the AI route runners were
 * still rebuilding it. Deferring it is what lets `AiLive` sit in
 * `createAppLayer` at all.
 *
 * The memo in `ollama-reachability.ts` still does the real work — it collapses
 * a burst of concurrent calls onto one round trip and re-probes only when its
 * TTL elapses or `OLLAMA_BASE_URL` moves, which is exactly the invalidation an
 * operator starting Ollama mid-session needs. What changed is only WHEN the
 * first call happens.
 */
export const AiServiceLive = Layer.effect(
  AiService,
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    // A refused AI_* value stops the boot naming that variable, before the
    // decode below could report it under its internal property name.
    const refusal = aiEnvRefusal(env)
    if (refusal !== undefined) return yield* Effect.die(new Error(refusal))
    const config = parseAiEnvConfig(env)
    const ollamaBaseUrl = resolveOllamaBaseUrl(env)
    // Each connection's language model, built once into THIS layer's scope.
    const models = makeLanguageModelContexts(yield* Layer.makeMemoMap, yield* Scope.Scope)
    // The bucket reader a turn's file references resolve through, when the
    // layer that built this one provided storage (`app-layer.ts`); without it a
    // turn carrying a file fails closed (`attachment-parts.ts`).
    const read: Option.Option<ReadReferencedFile> = Option.map(
      yield* Effect.serviceOption(StorageService),
      // The one recorded read every stored-file reader shares: no further than
      // the size the catalogue records (a key with no row: the store's size,
      // within the fixed ceiling), so bytes that outgrew it fail the read.
      // The turn's own caller says whose files it reaches; with none named, nobody's alone.
      (storage) => (ref) =>
        Effect.flatMap(Effect.serviceOption(OrganizationBoundary), (reach) =>
          readRecordedIn(storage, ref.key, ref.bucket).pipe(
            withinReach(Option.getOrElse(reach, () => NO_ORGANIZATION))
          )
        )
    )

    /**
     * The routed adapter and the routing that chose it, resolved on demand.
     * Re-derived per call rather than cached here: the memo behind the probe
     * is already the cache, and going through it is what lets routing catch up
     * with an operator who starts or stops Ollama without restarting the
     * server — and what judges a turn's files against THIS turn's routing.
     */
    // effect-promise: total -- `getCachedOllamaReachable` resolves `false` on every failure mode (DNS, refused, non-2xx, timeout) and never rejects.
    const routed = Effect.map(
      Effect.promise(() => getCachedOllamaReachable(ollamaBaseUrl)),
      (reachable) => {
        const routing = resolveAiEcoRouting(env, reachable)
        return { routing, adapter: adapterFor(config, { env, ollamaBaseUrl }, routing, models) }
      }
    )

    /** The turn's input with its files resolved, for the adapter routing chose. */
    const prepared = (input: ChatInput) =>
      Effect.flatMap(routed, ({ routing, adapter }) =>
        Effect.map(
          prepareAttachments(input, routing, read, resolveAttachmentTextLimits(env)),
          (ready) => ({ adapter, ready })
        )
      )

    /**
     * The adapter as CONFIGURATION alone describes it — routing resolved as if
     * a configured Ollama endpoint were reachable.
     *
     * `embeddingModel()` and `isConfigured()` are synchronous by the port's
     * shape, so they cannot await the probe; and both are configuration
     * questions rather than reachability ones. `isConfigured()` gates whether
     * the AI-compute listener subscribes at all, and answering "no" because
     * Ollama happened to be down at that instant would disable the pipeline
     * for the process's whole life. `embeddingModel()` only picks which
     * default model name `GET /api/ai/rag/config` reports when
     * `AI_EMBEDDING_MODEL` is unset; the vector dimension is a separate env
     * var, so nothing downstream is decided by it.
     */
    const configuredAdapter = adapterFor(
      config,
      { env, ollamaBaseUrl },
      resolveAiEcoRouting(env, true),
      models
    )

    return AiService.of({
      chat: (input: ChatInput) =>
        Effect.flatMap(prepared(input), ({ adapter, ready }) => adapter.chat(ready)),
      chatStream: (input: ChatInput) =>
        Stream.unwrap(
          Effect.map(prepared(input), ({ adapter, ready }) => adapter.chatStream(ready))
        ),
      embed: (input: EmbedInput) => Effect.flatMap(routed, ({ adapter }) => adapter.embed(input)),
      embeddingModel: () => configuredAdapter.embeddingModel(),
      isConfigured: () => configuredAdapter.isConfigured(),
      callBounds: () => ({ maxTokens: config.maxTokens, files: resolveAttachmentTextLimits(env) }),
    })
  })
)
