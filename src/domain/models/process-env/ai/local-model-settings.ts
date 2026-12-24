/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a local model is called, as it was measured: the ONE source the shipped
 * builder (`sovrium assist`) and the cross-model evaluation harness both read,
 * so the setting that was measured and the setting that ships cannot part.
 *
 * - **context** (`num_ctx`) 16,384 tokens: Ollama's own default is 4k on most
 *   machines, and a longer prompt is cut silently;
 * - **thinking** off: on by default for some model families, where it gets in
 *   the way of tool calls;
 * - **temperature** 0.1: what model publishers recommend for tool use.
 *
 * Only Ollama's native `POST /api/chat` carries all three; an OpenAI-shaped
 * endpoint takes the temperature alone.
 */

/** The three settings of a local model call. */
export interface LocalModelSettings {
  /** Context window in tokens (Ollama `options.num_ctx`). */
  readonly numCtx: number
  /** Whether the model may think before answering (Ollama `think`). */
  readonly think: boolean
  /** Sampling temperature (Ollama `options.temperature`). */
  readonly temperature: number
}

/** The measured settings. */
export const LOCAL_MODEL_SETTINGS: LocalModelSettings = {
  numCtx: 16_384,
  think: false,
  temperature: 0.1,
}

/**
 * The tool named by a provider that refused the model's call to it: Ollama
 * answers `HTTP 500` with `tool '<name>' not found` when a model calls a tool
 * the request did not offer. `undefined` for any other failure (a missing
 * MODEL reads `model '<name>' not found`, which is not this).
 */
export const rejectedToolOf = (status: number, body: string): string | undefined =>
  status === 500 ? /\btool '([^']{1,200})' not found\b/u.exec(body)?.[1] : undefined
