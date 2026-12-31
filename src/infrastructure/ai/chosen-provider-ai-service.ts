/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI service for ONE provider the person chose, and nothing else.
 *
 * The desktop builder (`sovrium assist`) is told its provider in a stdin frame
 *: a local model on a loopback address, or the person's own
 * key with a provider they use. This adapter speaks to that provider through
 * the engine's own language models (`ollama-language-model.ts` on Ollama's
 * native `/api/chat`, `openai-compat-model.ts` for a key), and it reads no
 * environment at all: no `AI_*` variable, no key alias, no precedence, no
 * fallback. A provider that cannot be reached fails its call; nothing is
 * rerouted (`resolveLocalFirst` is never called here).
 *
 * A local model is called the way it was measured (`LOCAL_MODEL_SETTINGS`):
 * a 16,384-token context, thinking off, temperature 0.1.
 *
 * The key lives in this closure only: it is handed to the HTTP client as a
 * redacted value and never logged, written or echoed.
 */

import { Effect, Layer, Scope, Stream } from 'effect'
import * as LanguageModel from 'effect/ai/LanguageModel'
import {
  AiConfigError,
  AiService,
  type ChatInput,
  type EmbedInput,
} from '@/application/ports/services/ai-service'
import { resolveAnswerCap } from '@/domain/models/app/agents/answer-cap-service'
import {
  defaultModelForProvider,
  resolveBaseUrl,
  type SupportedAiProvider,
} from '@/domain/models/process-env/ai/ai-providers'
import { LOCAL_MODEL_SETTINGS } from '@/domain/models/process-env/ai/local-model-settings'
import { boundedHttpClientLayer } from '@/infrastructure/egress/bounded-http-client'
import {
  languageModelChat,
  languageModelChatStream,
  type ProviderCall,
} from './language-model-chat'
import { makeLanguageModelContexts, onModel, streamOnModel } from './language-model-contexts'
import { makeOllamaLanguageModel, OllamaCallConfig } from './ollama-language-model'
import { openAiCompatCall, openAiCompatLanguageModelLayer } from './openai-compat-model'

/** A local model the person runs. */
export interface ChosenLocalProvider {
  readonly kind: 'ollama'
  readonly baseUrl: string
  readonly model: string
}

/** The person's own key with a provider they use. */
export interface ChosenKeyProvider {
  readonly kind: Exclude<SupportedAiProvider, 'ollama'>
  readonly model: string
  readonly apiKey: string
  readonly baseUrl?: string | undefined
}

/** Exactly one provider: the person's choice. */
export type ChosenProvider = ChosenLocalProvider | ChosenKeyProvider

const noEmbedding = (): AiConfigError =>
  new AiConfigError({ message: 'The builder does not compute embeddings.' })

/** The scope a local call's measured settings ride in. */
const localCall = (model: string): ProviderCall => {
  const settings = {
    model,
    temperature: LOCAL_MODEL_SETTINGS.temperature,
    maxTokens: resolveAnswerCap(undefined, undefined),
    numCtx: LOCAL_MODEL_SETTINGS.numCtx,
    think: LOCAL_MODEL_SETTINGS.think,
  }
  return {
    answerLimit: settings.maxTokens,
    effect: (self) => Effect.provideService(self, OllamaCallConfig, settings),
    stream: (self) => Stream.provideService(self, OllamaCallConfig, settings),
  }
}

/**
 * Where a key provider is reached: the address the person gave, for an
 * `openai-compatible` server only; a first-party provider is always reached at
 * the provider list's own address, whatever a frame carried. Never an
 * environment variable.
 */
const keyProviderUrl = (provider: ChosenKeyProvider): string | undefined =>
  provider.kind === 'openai-compatible' ? provider.baseUrl : resolveBaseUrl(provider.kind, {})

type Models = ReturnType<typeof makeLanguageModelContexts>

const unreachable = (): AiConfigError =>
  new AiConfigError({ message: 'The chosen AI has no address to reach it at.' })

/** The service over a local model, with the measured settings on every call. */
const localService = (
  models: Models,
  provider: ChosenLocalProvider,
  direct: boolean
): (typeof AiService)['Service'] => {
  const connection = {
    baseUrl: provider.baseUrl,
    apiKey: undefined,
    defaultModel: provider.model,
    defaultTemperature: LOCAL_MODEL_SETTINGS.temperature,
    defaultMaxTokens: resolveAnswerCap(undefined, undefined),
  }
  const model = models(`ollama:${provider.baseUrl}:${provider.model}`, () =>
    // A provider is an outside party: no trace header leaves with its requests.
    Layer.effect(LanguageModel.LanguageModel, makeOllamaLanguageModel(connection)).pipe(
      Layer.provide(
        boundedHttpClientLayer({ traceContext: false, ...(direct ? { proxy: false } : {}) })
      )
    )
  )
  return AiService.of({
    chat: (input: ChatInput) =>
      onModel(model, languageModelChat(input, provider.model, localCall(provider.model))),
    chatStream: (input: ChatInput) =>
      streamOnModel(
        model,
        languageModelChatStream(input, provider.model, localCall(provider.model))
      ),
    embed: (_input: EmbedInput) => Effect.fail(noEmbedding()),
    embeddingModel: () => '',
    isConfigured: () => true,
  })
}

/** The service over a provider the person holds a key for, on its OpenAI-compatible wire. */
const keyService = (
  models: Models,
  provider: ChosenKeyProvider,
  direct: boolean
): (typeof AiService)['Service'] => {
  const baseUrl = keyProviderUrl(provider)
  const modelName =
    provider.model.length > 0 ? provider.model : defaultModelForProvider(provider.kind)
  const scopeCall = openAiCompatCall(provider.kind, {
    temperature: LOCAL_MODEL_SETTINGS.temperature,
    maxTokens: undefined,
  })
  const model =
    baseUrl === undefined || modelName === undefined
      ? undefined
      : models(`${provider.kind}:${baseUrl}:${modelName}`, () =>
          openAiCompatLanguageModelLayer({
            baseUrl,
            apiKey: provider.apiKey,
            defaultModel: modelName,
            direct,
          })
        )
  return AiService.of({
    chat: (input: ChatInput) =>
      model === undefined || modelName === undefined
        ? Effect.fail(unreachable())
        : onModel(model, languageModelChat(input, modelName, scopeCall(input, modelName))),
    chatStream: (input: ChatInput) =>
      model === undefined || modelName === undefined
        ? Stream.fail(unreachable())
        : streamOnModel(
            model,
            languageModelChatStream(input, modelName, scopeCall(input, modelName))
          ),
    embed: (_input: EmbedInput) => Effect.fail(noEmbedding()),
    embeddingModel: () => '',
    isConfigured: () => true,
  })
}

/**
 * Build the AI service of `provider`, its language model held in the scope
 * the caller provides (closed when the person chooses another provider).
 * `direct`, for an address on this computer: every call goes straight to it,
 * never through a proxy, whatever the environment says.
 */
export const makeChosenProviderAiService = (
  provider: ChosenProvider,
  direct = false
): Effect.Effect<(typeof AiService)['Service'], never, Scope.Scope> =>
  Effect.gen(function* () {
    const models = makeLanguageModelContexts(yield* Layer.makeMemoMap, yield* Scope.Scope)
    return provider.kind === 'ollama'
      ? localService(models, provider, direct)
      : keyService(models, provider, direct)
  })
