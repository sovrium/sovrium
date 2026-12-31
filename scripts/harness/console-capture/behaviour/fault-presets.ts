/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The six source faults of a `forEach: consoleSources` template, each as the
 * `intercept` it installs on the pair's endpoint. Pure.
 *
 * - `source-500` / `source-429` / `source-404`: the source answers that status
 *   with a JSON error body. 401/403/404 render as an EMPTY read by design
 *   (anti-enumeration), so a 404 shot is judged as `empty`, never as a missing
 *   error state.
 * - `source-empty`: 200 with an empty collection under the source's `rowsKey`.
 * - `source-network`: the request is aborted.
 * - `source-loading`: the response is HELD until the shot has landed, so the
 *   shot photographs the skeleton; `delay` is the cap, not the plan.
 *
 * Every intercept is unlimited: the page's query client retries a failed read
 * twice, and a one-shot intercept would let the third attempt succeed and
 * photograph the data.
 */

import type { InterceptMatch, SourceFault, Step } from './scenario-schema'

/** The hold cap for a loading fault, ms: long enough for any shot to land. */
export const LOADING_HOLD_MS = 30_000

export const injectedErrorBody = (status: number): Readonly<Record<string, unknown>> => ({
  error: `Injected ${String(status)} (behaviour capture)`,
})

/** The `intercept` a preset installs on `match`. */
export const presetIntercept = (
  preset: SourceFault,
  match: InterceptMatch,
  rowsKey: string | undefined
): Extract<Step, { readonly kind: 'intercept' }> => {
  switch (preset) {
    case 'source-500':
      return { kind: 'intercept', match, method: 'GET', status: 500, body: injectedErrorBody(500) }
    case 'source-429':
      return { kind: 'intercept', match, method: 'GET', status: 429, body: injectedErrorBody(429) }
    case 'source-404':
      return { kind: 'intercept', match, method: 'GET', status: 404, body: injectedErrorBody(404) }
    case 'source-empty':
      return {
        kind: 'intercept',
        match,
        method: 'GET',
        status: 200,
        body: rowsKey === undefined ? {} : { [rowsKey]: [], total: 0 },
      }
    case 'source-network':
      return { kind: 'intercept', match, method: 'GET', abort: true }
    case 'source-loading':
      return { kind: 'intercept', match, method: 'GET', delay: LOADING_HOLD_MS }
  }
}
