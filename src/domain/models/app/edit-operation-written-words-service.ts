/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a change that is written while the running app has not said it
 * holds it, and the cut that never loses them: read without them, the answer
 * invites the same call again.
 */

import { SUMMARY_MAX_BYTES } from '@/domain/models/api/config'
import { fitSummary } from './edit-operation-plan-service'

/** When a change shows that the running app has yet to say it read. */
export const WRITTEN_NOT_LIVE_YET =
  'The change is written, no need to make it again: it shows once the running app has reloaded.'

/** `summary` within the summary's bytes; ending on those words, it is cut before them. */
export const fitWrittenSummary = (summary: string): string => {
  if (!summary.endsWith(WRITTEN_NOT_LIVE_YET)) return fitSummary(summary)
  const before = summary.slice(0, -WRITTEN_NOT_LIVE_YET.length).trimEnd()
  const room = SUMMARY_MAX_BYTES - new TextEncoder().encode(` ${WRITTEN_NOT_LIVE_YET}`).length
  return `${fitSummary(before, room)} ${WRITTEN_NOT_LIVE_YET}`.trimStart()
}
