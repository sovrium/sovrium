/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { REMOVED_ANALYTICS_PROVIDER_DNS_PREFETCH_HINT } from './removed-keys'

/**
 * Keys removed from a `meta.analytics` provider, refused by a check rather than
 * by the decoder.
 *
 * `meta.analytics` is a union whose first branch is an open record, so a key the
 * provider struct no longer declares passes that branch and is never reported
 * as excess. This check reads the `providers` form and refuses a removed key
 * with the sentence that names its replacement.
 */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The keys a provider can no longer carry, each with its refusal sentence. */
const REMOVED_PROVIDER_KEYS: ReadonlyMap<string, string> = new Map([
  ['dnsPrefetch', REMOVED_ANALYTICS_PROVIDER_DNS_PREFETCH_HINT],
])

/**
 * Filter predicate for `meta.analytics`: `true` when no provider carries a
 * removed key, otherwise the refusal naming the provider and the replacement.
 */
export const validateAnalyticsProviders = (analytics: unknown): true | string => {
  if (!isRecord(analytics) || !Array.isArray(analytics['providers'])) return true
  const refusal = (analytics['providers'] as readonly unknown[])
    .flatMap((provider, index) =>
      isRecord(provider)
        ? [...REMOVED_PROVIDER_KEYS].flatMap(([key, hint]) =>
            key in provider ? [`providers[${String(index)}]: ${hint}`] : []
          )
        : []
    )
    .at(0)
  return refusal ?? true
}
