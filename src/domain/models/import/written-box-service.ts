/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A tick box as a person marks it in a file: the words that tick it and the
 * words that do not, in English and in French. The one list of both, shared by
 * the file a person imports into a table and the app `sovrium import` reads.
 */

import { matchKeyOf } from './match-name-service'

const TICKED: ReadonlySet<string> = new Set([
  'true',
  'yes',
  'y',
  'oui',
  'vrai',
  'x',
  '1',
  'checked',
])
const UNTICKED: ReadonlySet<string> = new Set(['false', 'no', 'n', 'non', 'faux', '0', 'unchecked'])

/** Whether `text` ticks a box, in any case; nothing when it is no word for either. */
export const readBoxText = (text: string): boolean | undefined => {
  const key = matchKeyOf(text)
  if (TICKED.has(key)) return true
  return UNTICKED.has(key) ? false : undefined
}
