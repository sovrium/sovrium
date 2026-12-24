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
