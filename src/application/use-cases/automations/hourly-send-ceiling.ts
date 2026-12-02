/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Ref } from 'effect'
import type { MinuteCount, SendCounts } from '@/application/ports/services/hourly-send-counts'

/**
 * A count of the messages each automation sent over the past hour, held
 * against an hourly ceiling: approval emails
 * (`SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR`) and text messages
 * (`SOVRIUM_AUTOMATION_SMS_PER_HOUR`) each keep one.
 *
 * One message per recipient. Each send is counted in the minute it was
 * reserved, and a minute counts for the 60 minutes after it ends, so the
 * window is never shorter than an hour: an automation is held to at most the
 * ceiling over any 60 minutes, and briefly to less at the minute the oldest
 * send leaves it.
 *
 * The counts are the server's (`HourlySendCounts`), from its start. Nothing a
 * caller sends can reset them; a restart does, and every instance counts on
 * its own, so N instances of one app let each automation send up to N times
 * the ceiling. An automation that sent nothing for an hour is forgotten, so
 * the map holds the automations sending now, not every one that ever did.
 */

/** One minute, in milliseconds: the counter's resolution. */
export const MINUTE_MS = 60_000

const WINDOW_MINUTES = 60

/** The minutes still inside the window at `minute`. */
const liveAt = (minutes: readonly MinuteCount[], minute: number): readonly MinuteCount[] =>
  minutes.filter(([at]) => at >= minute - WINDOW_MINUTES)

/** `minutes` with `count` more sends in `minute`. */
const withSends = (
  minutes: readonly MinuteCount[],
  minute: number,
  count: number
): readonly MinuteCount[] => {
  const current = minutes.find(([at]) => at === minute)?.[1] ?? 0
  return [...minutes.filter(([at]) => at !== minute), [minute, current + count]]
}

/** What a caller asks of the counter. */
export interface HourlySendRequest {
  readonly automation: string
  readonly wanted: number
  readonly ceiling: number
  readonly nowMs: number
  /**
   * `true` grants all of `wanted` or nothing (a text message step sends none
   * rather than half a batch); `false` grants what is left, up to `wanted`.
   */
  readonly whole: boolean
}

/**
 * Reserve sends for `automation` in `counts`: answers how many may go (0 to
 * `wanted`) and counts them. Atomic, so two callers at once share what is left.
 */
export const reserveHourlySends = (
  counts: Ref.Ref<SendCounts>,
  input: HourlySendRequest
): Effect.Effect<number> =>
  Ref.modify(counts, (all) => {
    const minute = Math.floor(input.nowMs / MINUTE_MS)
    const own = liveAt(all.get(input.automation) ?? [], minute)
    const sent = own.reduce((sum, [, count]) => sum + count, 0)
    const left = Math.max(0, input.ceiling - sent)
    const wanted = Math.max(0, input.wanted)
    const granted = input.whole ? (wanted <= left ? wanted : 0) : Math.min(wanted, left)
    const others = [...all].filter(
      ([name, minutes]) => name !== input.automation && liveAt(minutes, minute).length > 0
    )
    const next = granted === 0 ? own : withSends(own, minute, granted)
    const kept = next.length === 0 ? others : [...others, [input.automation, next] as const]
    return [granted, new Map(kept)]
  }).pipe(Effect.withSpan('automations.reserve-hourly-sends'))
