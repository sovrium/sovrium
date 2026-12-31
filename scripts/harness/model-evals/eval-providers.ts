/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The model matrix: `<provider>:<model>` specs, resolved to an
 * OpenAI-compatible endpoint, a key read from the environment, and a price.
 *
 * Keys come from env ONLY and never leave this module except as the bearer
 * header of the request itself: a {@link ResolvedModel} carries the key in a
 * closure, not a field, so serialising one (into a result, a log, the cache)
 * cannot write it. {@link assertNoKeyIn} is the last check before any file is
 * written.
 *
 * Price: USD per million tokens, input and output. A priced model refuses to
 * run unless `--max-usd` is above zero; a remote model with no known price
 * refuses unless `--price <in>,<out>` states one, because a spend the harness
 * cannot bound is a spend nobody approved.
 */

import { resolveAiProvider } from '@/domain/models/process-env/ai/ai-providers'
import { openAiCompatSettings } from '@/infrastructure/ai/openai-compat-model'
import type { ModelSettings, Wire } from './eval-wire'

/** Where a model runs: what the bar and the cost rules key on. */
export type ModelClass = 'fake' | 'local' | 'remote'

export interface ProviderDefinition {
  readonly baseUrl: string
  /** Which endpoint the loop talks to (`eval-wire.ts`). */
  readonly wire: Wire
  /** The env var holding the key; `undefined` for a provider that takes none. */
  readonly keyEnv: string | undefined
  readonly modelClass: ModelClass
}

/**
 * The Ollama daemon's root. `OLLAMA_BASE_URL` may still name its OpenAI
 * endpoint (`…/v1`, the form this harness took before it moved to the native
 * `/api/chat`): the suffix is dropped.
 */
export const ollamaRoot = (raw: string | undefined): string =>
  (raw ?? 'http://127.0.0.1:11434').replace(/\/+$/u, '').replace(/\/v1$/u, '')

export const PROVIDERS: Readonly<Record<string, ProviderDefinition>> = {
  fake: { baseUrl: '', wire: 'openai', keyEnv: undefined, modelClass: 'fake' },
  ollama: {
    baseUrl: ollamaRoot(process.env['OLLAMA_BASE_URL']),
    wire: 'ollama-native',
    keyEnv: undefined,
    modelClass: 'local',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    wire: 'openai',
    keyEnv: 'OPENAI_API_KEY',
    modelClass: 'remote',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    wire: 'openai',
    keyEnv: 'MISTRAL_API_KEY',
    modelClass: 'remote',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    wire: 'openai',
    keyEnv: 'ANTHROPIC_API_KEY',
    modelClass: 'remote',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    wire: 'openai',
    keyEnv: 'OPENROUTER_API_KEY',
    modelClass: 'remote',
  },
  // Scaleway Generative APIs: open models (Mistral, Qwen…) hosted in the EU. No
  // price row: the public page is not machine-readable, so a run states `--price`.
  scaleway: {
    baseUrl: 'https://api.scaleway.ai/v1',
    wire: 'openai',
    keyEnv: 'SCALEWAY_API_KEY',
    modelClass: 'remote',
  },
}

/**
 * Known list prices, USD per million tokens [input, output]. A starting table,
 * not a source of truth: `--price` overrides it, and a row is checked against
 * the provider's page before a budgeted run.
 */
export const KNOWN_PRICES: Readonly<Record<string, readonly [number, number]>> = {
  'openai:gpt-4o-mini': [0.15, 0.6],
  'openai:gpt-4.1-mini': [0.4, 1.6],
  'openai:gpt-4.1-nano': [0.1, 0.4],
  'mistral:mistral-small-latest': [0.1, 0.3],
  'mistral:ministral-8b-latest': [0.1, 0.1],
}

/**
 * The design target when no matrix is given: an open, Apache-2.0 model with
 * native tool calls that runs on a 16 GB machine (ADR-092 D4). Changing it is
 * a decision, recorded in the baseline's `designTarget`.
 */
export const DEFAULT_DESIGN_TARGET = 'ollama:qwen2.5:7b'

export interface ModelSpec {
  readonly spec: string
  readonly provider: string
  readonly model: string
}

export const parseModelSpec = (spec: string): ModelSpec | { readonly error: string } => {
  const colon = spec.indexOf(':')
  const provider = colon === -1 ? spec : spec.slice(0, colon)
  const model = colon === -1 ? '' : spec.slice(colon + 1)
  if (PROVIDERS[provider] === undefined) {
    return { error: `unknown provider "${provider}" (known: ${Object.keys(PROVIDERS).join(', ')})` }
  }
  if (provider !== 'fake' && model.length === 0) return { error: `"${spec}" names no model` }
  return { spec, provider, model: model.length === 0 ? 'perfect' : model }
}

export interface ResolvedModel {
  readonly spec: string
  readonly provider: string
  readonly model: string
  readonly modelClass: ModelClass
  readonly wire: Wire
  /** `undefined` for the fake provider, whose URL exists only per scenario. */
  readonly baseUrl: string | undefined
  readonly price: readonly [number, number]
  /** The request headers, the bearer key included; never serialise the result. */
  readonly headers: () => Record<string, string>
  /** The key's value, for {@link assertNoKeyIn} only. */
  readonly secretValues: () => ReadonlyArray<string>
}

export interface ResolveOptions {
  readonly env: Readonly<Record<string, string | undefined>>
  /** `--price in,out`, applied to every remote model without a known price. */
  readonly priceOverride: readonly [number, number] | undefined
}

export const resolveModel = (
  spec: ModelSpec,
  options: ResolveOptions
): ResolvedModel | { readonly error: string } => {
  const provider = PROVIDERS[spec.provider]
  if (provider === undefined) return { error: `unknown provider "${spec.provider}"` }
  const key = provider.keyEnv === undefined ? undefined : options.env[provider.keyEnv]
  if (provider.keyEnv !== undefined && (key === undefined || key.length === 0)) {
    return { error: `${spec.spec} needs ${provider.keyEnv} in the environment` }
  }
  const price =
    provider.modelClass === 'remote'
      ? (KNOWN_PRICES[spec.spec] ?? options.priceOverride)
      : ([0, 0] as const)
  if (price === undefined) {
    return { error: `${spec.spec} has no known price: pass --price <in>,<out> (USD per 1M tokens)` }
  }
  return {
    spec: spec.spec,
    provider: spec.provider,
    model: spec.model,
    modelClass: provider.modelClass,
    wire: provider.wire,
    baseUrl: provider.modelClass === 'fake' ? undefined : provider.baseUrl,
    price,
    headers: () => ({
      'content-type': 'application/json',
      ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
    }),
    secretValues: () => (key === undefined ? [] : [key]),
  }
}

/**
 * The settings `model` is asked with: `settings`, less the temperature when the
 * engine sends that model none (the Mistral 5 models and recent Claude refuse
 * one, whoever set it, `--temperature` included). The engine's own request
 * builder is asked, never a copy of its list, so a model it learns to spare is
 * spared here too. A provider the engine does not name (the fake, OpenRouter,
 * Scaleway) is one a person reaches as `openai-compatible`.
 */
export const settingsForModel = (
  model: Pick<ModelSpec, 'provider' | 'model'>,
  settings: ModelSettings
): ModelSettings => {
  const engineSends = openAiCompatSettings(
    resolveAiProvider(model.provider) ?? 'openai-compatible',
    { temperature: 0, maxTokens: undefined },
    {},
    model.model
  )
  if ('temperature' in engineSends) return settings
  const { temperature: _refused, ...rest } = settings
  return rest
}

/**
 * Is the endpoint answering? A local model with no daemon is "not measured", not
 * "failed". The probe carries the model's own headers: a keyed provider answers 401
 * to a bare `/models`, which read as "does not answer" for every remote model.
 */
export const reachable = async (model: ResolvedModel): Promise<boolean> =>
  model.baseUrl === undefined ||
  fetch(`${model.baseUrl}${model.wire === 'ollama-native' ? '/api/tags' : '/models'}`, {
    headers: model.headers(),
    signal: AbortSignal.timeout(3000),
  }).then(
    (response) => response.ok,
    () => false
  )

/** USD for a token count at a price. */
export const costUsd = (
  price: readonly [number, number],
  promptTokens: number,
  completionTokens: number
): number => (promptTokens * price[0] + completionTokens * price[1]) / 1_000_000

/** A run's spend ceiling, shared across every model and scenario of one invocation. */
export interface CostMeter {
  readonly spent: () => number
  readonly add: (usd: number) => void
  /** True once the next request could push the spend past the ceiling. */
  readonly exhausted: () => boolean
}

export const makeCostMeter = (maxUsd: number): CostMeter => {
  let spent = 0
  return {
    spent: () => spent,
    add: (usd) => {
      spent += usd
    },
    // A free run (nothing spent) is never cut off, whatever the ceiling.
    exhausted: () => spent > 0 && spent >= maxUsd,
  }
}

/**
 * Throw when any key value appears in `serialised`. Called on every result
 * before it is written: a leak is a harness bug, and it must stop the run
 * rather than land in a cache file or a committed baseline.
 */
export const assertNoKeyIn = (serialised: string, models: ReadonlyArray<ResolvedModel>): void => {
  for (const model of models) {
    for (const value of model.secretValues()) {
      if (value.length >= 8 && serialised.includes(value)) {
        throw new Error(`refusing to write a result: the key for ${model.spec} appears in it`)
      }
    }
  }
}
