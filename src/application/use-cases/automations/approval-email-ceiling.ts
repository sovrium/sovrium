/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Ref } from 'effect'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { MINUTE_MS, reserveHourlySends } from './hourly-send-ceiling'

/**
 * The approval emails each automation sent over the past hour, counted against
 * `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` by the shared hourly counter
 * (`hourly-send-ceiling.ts`), which the text-message ceiling uses too.
 *
 * One email per recipient, counted per server from its start
 * (`HourlySendCounts`): a restart counts afresh, and each instance counts its
 * own. An automation that sent nothing for an hour is forgotten.
 */

/**
 * Reserve up to `wanted` approval emails for `automation` at `nowMs`, under
 * `ceiling` per hour: answers how many may be sent (from 0 to `wanted`), and
 * counts them. The rest are never sent. Atomic, so two requests raised at once
 * share what is left rather than each taking it whole.
 */
export const reserveApprovalEmails = (input: {
  readonly automation: string
  readonly wanted: number
  readonly ceiling: number
  readonly nowMs: number
}): Effect.Effect<number, never, HourlySendCounts> =>
  Effect.gen(function* () {
    const { approvalEmails } = yield* HourlySendCounts
    return yield* reserveHourlySends(approvalEmails, { ...input, whole: false })
  }).pipe(Effect.withSpan('automations.reserve-approval-emails'))

/**
 * Note `heldBack` emails of `automation` not sent at `nowMs`: answers how many
 * to name in a warning (this request's and those held back since the last
 * warning) when none was logged for the automation this minute, else
 * `undefined` and the count waits for the next one. A caller past the ceiling
 * cannot flood the log: at most one warning per automation per minute. The map
 * holds the automations of the config, no more.
 */
export const heldBackToWarn = (input: {
  readonly automation: string
  readonly heldBack: number
  readonly nowMs: number
}): Effect.Effect<number | undefined, never, HourlySendCounts> =>
  Effect.gen(function* () {
    const { approvalWarnings } = yield* HourlySendCounts
    return yield* Ref.modify(approvalWarnings, (all) => {
      const minute = Math.floor(input.nowMs / MINUTE_MS)
      const [lastMinute, pending] = all.get(input.automation) ?? [undefined, 0]
      const total = pending + input.heldBack
      const quiet = lastMinute === minute
      const next = new Map([...all, [input.automation, [minute, quiet ? total : 0] as const]])
      return [quiet ? undefined : total, next]
    })
  }).pipe(Effect.withSpan('automations.held-back-to-warn'))
