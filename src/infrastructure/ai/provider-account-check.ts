/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One request that costs no model words, to check a person's own account or a
 * model on this computer before the desktop keeps it: the provider's list of
 * models (`GET <address>/models` on the OpenAI-compatible wire), or a local
 * model server's installed models (`GET /api/tags`). Nothing is sent but the
 * key, as a bearer token, and the headers the provider's own list documents
 * (Anthropic's API version).
 *
 * The answer is what the list says (the ids), a refused key (401 or 403), or a
 * provider that did not answer. The body of a refusal is never kept, logged or
 * echoed: it can quote the key.
 */

import { Data, Effect } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { logWarning } from '@/infrastructure/logging/logger'

/** How long the list may take before the provider counts as not answering. */
const LIST_TIMEOUT_MS = 10_000

/** What a list of models answered. */
export type ModelList =
  | { readonly kind: 'listed'; readonly ids: readonly string[] }
  | { readonly kind: 'refused-key' }
  | { readonly kind: 'unreachable' }

/** The list could not be fetched. */
class ModelListUnreachable extends Data.TaggedError('ModelListUnreachable')<{
  readonly cause: unknown
}> {}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The ids of an OpenAI-shaped list (`data[].id`) or an Ollama one (`models[].name`). */
const idsOf = (body: unknown): readonly string[] => {
  const root = isRecord(body) ? body : {}
  const entries = [
    ...(Array.isArray(root['data']) ? root['data'] : []),
    ...(Array.isArray(root['models']) ? root['models'] : []),
  ]
  return entries
    .filter(isRecord)
    .map((entry) => entry['id'] ?? entry['name'])
    .filter((id): id is string => typeof id === 'string')
}

/** Whether a list names `model`: as is, as a `models/<id>` path, or as an Ollama `:latest` tag. */
export const listNamesModel = (ids: readonly string[], model: string): boolean =>
  ids.some(
    (id) =>
      id === model ||
      id === `models/${model}` ||
      id === `${model}:latest` ||
      `${id}:latest` === model
  )

/** The header every provider of the OpenAI-compatible wire reads a key from. */
const keyHeaders = (apiKey: string | undefined): Record<string, string> =>
  apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }

/**
 * Fetch the list of models at `url`, with `apiKey` when the provider needs one
 * and the provider's own `headers`. `direct`, for an address on this computer:
 * straight to it, never through a proxy, whatever the environment says.
 */
export const fetchModelList = (
  url: string,
  apiKey: string | undefined,
  headers: Readonly<Record<string, string>> = {},
  direct = false
): Effect.Effect<ModelList> =>
  Effect.tryPromise({
    try: async (): Promise<ModelList> => {
      const response = await withFetchTimeout(
        url,
        {
          method: 'GET',
          headers: { accept: 'application/json', ...headers, ...keyHeaders(apiKey) },
          ...(direct ? { proxy: false } : {}),
        },
        LIST_TIMEOUT_MS
      )
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel()
        return { kind: 'refused-key' }
      }
      if (!response.ok) {
        await response.body?.cancel()
        return { kind: 'unreachable' }
      }
      return { kind: 'listed', ids: idsOf(parseJsonText(await response.text())) }
    },
    catch: (cause) => new ModelListUnreachable({ cause }),
  }).pipe(
    Effect.tapCause(() =>
      Effect.sync(() => {
        logWarning('[assist] the list of models could not be fetched')
      })
    ),
    // effect-swallow: logged above (never the cause, which may carry the address's key); a list that cannot be read is a provider not answering.
    Effect.orElseSucceed((): ModelList => ({ kind: 'unreachable' }))
  )
