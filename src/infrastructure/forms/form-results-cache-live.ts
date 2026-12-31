/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { FormResultsCache } from '@/application/ports/services/form-results-cache'
import type { FormResultsView } from '@/domain/models/app/forms/form-results-service'

/**
 * How many summaries one server keeps: one per form and page language, the
 * oldest unused leaving first. A summary holds at most its 50 questions' top
 * words and newest answers, so the bound caps the memory as well.
 */
export const MAX_KEPT_SUMMARIES = 64

interface KeptSummary {
  readonly stamp: string
  readonly source: object
  readonly view: FormResultsView
}

/**
 * A bounded store of summaries, built per server. A hit moves its entry to
 * the end of the insertion order, so eviction takes the least recently used.
 */
export const makeFormResultsStore = (
  bound: number = MAX_KEPT_SUMMARIES
): FormResultsCache['Service'] => {
  const kept = new Map<string, KeptSummary>()
  return {
    read: ({ key, stamp, source }) =>
      Effect.sync(() => {
        const entry = kept.get(key)
        if (entry === undefined || entry.stamp !== stamp || entry.source !== source) {
          return undefined
        }
        kept.delete(key)
        kept.set(key, entry)
        return entry.view
      }),
    keep: ({ key, stamp, source, view }) =>
      Effect.sync(() => {
        kept.delete(key)
        kept.set(key, { stamp, source, view })
        const excess = kept.size - bound
        if (excess > 0) {
          ;[...kept.keys()].slice(0, excess).forEach((oldest) => kept.delete(oldest))
        }
      }),
  }
}

/** One store per server runtime, released with it. */
export const FormResultsCacheLive = Layer.effect(
  FormResultsCache,
  Effect.sync(() => makeFormResultsStore())
)
