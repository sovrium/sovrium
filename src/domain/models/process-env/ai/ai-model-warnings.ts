/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  isKnownModelForProvider,
  providerSkipsModelValidation,
  type SupportedAiProvider,
} from './ai-providers'

const formatUnknownModelWarning = (provider: SupportedAiProvider, model: string): string =>
  `AI model "${model}" is not a known model for the "${provider}" provider — ` +
  `it may be a typo or a model from a different provider. The platform will still attempt to use it.`

/**
 * Compute non-fatal startup warnings about the model identifier given the
 * configured provider and the operator's `AI_MODEL` (if any). No agent
 * declares a model: `AI_MODEL` is the only one there is to check.
 *
 * Providers with open-ended model catalogues (Ollama, OpenAI-compatible)
 * always yield an empty list — the platform cannot know which models a given
 * deployment has installed.
 */
export const computeAiModelWarnings = (
  provider: SupportedAiProvider,
  defaultModel: string | undefined
): ReadonlyArray<string> => {
  if (providerSkipsModelValidation(provider)) return []
  return defaultModel !== undefined &&
    defaultModel.trim() !== '' &&
    !isKnownModelForProvider(provider, defaultModel.trim())
    ? [formatUnknownModelWarning(provider, defaultModel.trim())]
    : []
}
