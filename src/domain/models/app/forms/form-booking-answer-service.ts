/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An appointment answer as a submission or a move posts it: a JSON object
 * `{ start, timezone? }`, a start alone (a radio button posted without
 * script), or the JSON text a picker writes. The start is a UTC instant; any
 * other shape is malformed, and is refused as a start the rules do not offer.
 */

import { DateTime, Option } from 'effect'
import { parseSentJson } from '@/domain/kernel/format/sent-json-text'

/** What an appointment answer carries: the chosen start, and the zone she chose it in. */
export interface BookingAnswer {
  readonly start: number
  readonly timezone?: string | undefined
}

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/

/** A posted answer read as text: a start, or the JSON a picker writes into its hidden input. */
const answerFromText = (value: string): unknown => {
  if (!value.trim().startsWith('{')) return { start: value.trim() }
  return parseSentJson(value)
}

/** The zone she chose in, when the runtime knows it. */
const knownZone = (zone: unknown): string | undefined =>
  typeof zone === 'string' && Option.isSome(DateTime.zoneMakeNamed(zone)) ? zone : undefined

/** An appointment answer as posted; none when malformed. */
export const bookingAnswerOf = (value: unknown): BookingAnswer | undefined => {
  const answer = typeof value === 'string' ? answerFromText(value) : value
  if (typeof answer !== 'object' || answer === null) return undefined
  const { start, timezone } = answer as { readonly start?: unknown; readonly timezone?: unknown }
  if (typeof start !== 'string' || !UTC_INSTANT.test(start)) return undefined
  const zone = knownZone(timezone)
  return { start: new Date(start).getTime(), ...(zone === undefined ? {} : { timezone: zone }) }
}

/** What a submission's appointment answer is: missing, malformed, or the answer it carries. */
export const bookingAnswerVerdict = (value: unknown): BookingAnswer | 'missing' | 'malformed' => {
  if (value === undefined || value === null || value === '') return 'missing'
  return bookingAnswerOf(value) ?? 'malformed'
}
