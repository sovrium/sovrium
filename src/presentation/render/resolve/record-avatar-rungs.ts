/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { substituteRecordVars } from '@/presentation/render/resolve/data-source-contracts'
import { fillAddressProp } from './record-address-attributes'

/** The four rungs of an avatar's fallback chain, each of which may name the record. */
const AVATAR_RUNGS = ['src', 'label', 'alt', 'initials'] as const

/**
 * An avatar's rungs filled from the record, as a list row fills them, so an
 * avatar placed directly on a page bound to one record reads that record. An
 * attachment token was already turned into its address; an empty photo reads
 * as an empty `src`, which the avatar draws as its initials.
 */
export function avatarRungsOf(
  component: Readonly<Record<string, unknown>>,
  record: Record<string, unknown>
): Readonly<Record<string, string>> {
  if (component['type'] !== 'avatar') return {}
  const fill = (text: string): string => substituteRecordVars(text, record)
  return Object.fromEntries(
    AVATAR_RUNGS.flatMap((key) => {
      const value = component[key]
      if (typeof value !== 'string' || !value.includes('$record.')) return []
      // A photo the record begins is held to the address check; refused, the initials draw.
      return [[key, key === 'src' ? (fillAddressProp(value, fill) ?? '') : fill(value)]]
    })
  )
}
