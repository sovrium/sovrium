/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The closing words of a held change, said once for every door. A held
 * change is never written, and no argument lifts the hold: on the desktop
 * app's builder the person's click allows it; on any other door (the stdio
 * tools of one app or of several, `sovrium op`) the answer also says where
 * the person can allow it. Pure.
 */

import { SUMMARY_MAX_BYTES } from '@/domain/models/api/config'
import type { EditDoor } from './edit-operation-sign-in-service'

/** The last sentence of every held change. */
export const NOTHING_WRITTEN =
  'Nothing was written: only the person may allow it, and no argument does.'

/** Where the person can allow a held change, on a door that cannot carry their yes. */
export const WHERE_TO_ALLOW = "The person can allow it in Sovrium's desktop app."

const bytesOf = (text: string): number => new TextEncoder().encode(text).length

/** `body` with its last sentences left out until `tail` fits after it; a sentence left whole is never cut. */
const fittedBefore = (body: string, tail: string): string => {
  const room = SUMMARY_MAX_BYTES - bytesOf(` ${tail}`)
  if (bytesOf(body) <= room) return body
  const sentences = body.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [body]
  const kept = sentences.reduce(
    (text, sentence) =>
      text.full || bytesOf(`${text.text}${sentence}`.trim()) > room
        ? { text: text.text, full: true }
        : { text: `${text.text}${sentence}`, full: false },
    { text: '', full: false }
  ).text
  return kept.trim()
}

/** The most details a summary names of those an earlier change took out; the losses list them all. */
const MAX_NAMED = 3

/** The sentence naming `what` an earlier change took out. */
const namedToo = (what: readonly string[]): string => {
  const more = what.length - MAX_NAMED
  const named = [
    ...what.slice(0, MAX_NAMED),
    ...(more > 0 ? [`${String(more)} more detail${more === 1 ? '' : 's'}`] : []),
  ]
  const words =
    named.length === 1
      ? named.join('')
      : `${named.slice(0, -1).join(', ')} and ${named.at(-1) ?? ''}`
  return `It would also delete ${words}, taken out by an earlier change.`
}

/** The sentence counting `what` earlier changes took out, for a summary with no room for their names. */
const countedToo = ({ length }: readonly string[]): string =>
  length === 1
    ? 'It would also delete 1 more detail, taken out by an earlier change.'
    : `It would also delete ${String(length)} more details, taken out by earlier changes.`

/**
 * `summary`, saying before its closing words what goes with the change that an
 * earlier one took out: each of `what`, as its loss names it, or how many they
 * are when the names do not fit in the summary's bytes on every door. That
 * sentence is always there: the ones before it make room for it.
 */
export const alsoLetGo = (summary: string, what: readonly string[]): string => {
  if (what.length === 0) return summary
  const body = summary.replace(NOTHING_WRITTEN, '').trim()
  const tail = `${NOTHING_WRITTEN} ${WHERE_TO_ALLOW}`
  const named = namedToo(what)
  const too = bytesOf(`${body} ${named} ${tail}`) <= SUMMARY_MAX_BYTES ? named : countedToo(what)
  const closing = summary.includes(NOTHING_WRITTEN) ? ` ${NOTHING_WRITTEN}` : ''
  return `${fittedBefore(body, `${too} ${tail}`)} ${too}${closing}`.trim()
}

/**
 * The summary of a held change as `door` answers it: unchanged on the desktop
 * app's builder, which carries the person's yes; elsewhere ending with where
 * the person can allow it, within the summary's bytes, the sentences before
 * the closing ones left out from the end when they do not fit.
 */
export const heldOnDoor = (summary: string, door: EditDoor): string => {
  if (door === 'desktop' || summary.includes(WHERE_TO_ALLOW)) return summary
  const trimmed = summary.trim()
  const body = trimmed.endsWith(NOTHING_WRITTEN)
    ? trimmed.slice(0, -NOTHING_WRITTEN.length).trim()
    : trimmed
  const tail = `${NOTHING_WRITTEN} ${WHERE_TO_ALLOW}`
  return `${fittedBefore(body, tail)} ${tail}`.trim()
}
