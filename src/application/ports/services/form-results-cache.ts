/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { FormResultsView } from '@/domain/models/app/forms/form-results-service'

/**
 * Where a server keeps the results summaries it computed (`forms[].results`),
 * one per form and page language, so a summary is computed once while the
 * form's accepted answers are unchanged.
 *
 * An entry is reused only for the same `stamp` (the accepted answers' count,
 * newest submission and newest edit, read per request) and the same `source`
 * (the form as the running config declares it, by identity: a reloaded config
 * computes afresh). It holds the summary every admitted reader is shown, and
 * nothing about any one reader. The number of entries is bounded; the oldest
 * unused one leaves first.
 *
 * Neither method can fail: a miss is an ordinary answer.
 */
export class FormResultsCache extends Context.Service<
  FormResultsCache,
  {
    /** The summary kept under `key` for this `stamp` and `source`, or `undefined`. */
    readonly read: (entry: {
      readonly key: string
      readonly stamp: string
      readonly source: object
    }) => Effect.Effect<FormResultsView | undefined>
    /** Keep `view` under `key`, replacing what was kept there. */
    readonly keep: (entry: {
      readonly key: string
      readonly stamp: string
      readonly source: object
      readonly view: FormResultsView
    }) => Effect.Effect<void>
  }
>()('FormResultsCache') {}
