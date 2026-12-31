/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { foldStorageKeyCase } from '@/domain/kernel/identity/storage-key'

/** Characters that draw nothing, which some disks leave out when they compare two names. */
const IGNORABLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu

/** From the first `:` (a Windows stream) or NUL (the end of the name) on. */
const STREAM_SUFFIX = /[:\0].*$/s

/**
 * The name a disk opens for `name`, one name without a folder, folded for
 * comparison, whatever disk that is: letter case and Unicode form folded,
 * characters that draw nothing ignored, dots and blanks at the end dropped, and
 * a Windows stream suffix (`.env::$DATA`) cut. Pure: no disk is asked.
 */
export const openedName = (name: string): string =>
  foldStorageKeyCase(name.replace(IGNORABLE, '').replace(STREAM_SUFFIX, '')).replace(/[.\s]+$/, '')

/** A name Windows gives no short name to: at most eight characters, and three after one dot. */
const SHORT_ALREADY = /^[^.\s]{1,8}(?:\.[^.\s]{1,3})?$/

/**
 * How the short name Windows also opens `reserved` by starts (`.sovrium` as
 * `SOVRIU~1`): the first six characters before the last dot, dots and blanks
 * left out. `undefined` when the name has none.
 */
const shortNameStart = (reserved: string): string | undefined => {
  if (SHORT_ALREADY.test(reserved)) return undefined
  const stem = reserved.replace(/(?!^)\.[^.]*$/, '').replace(/[.\s]/g, '')
  return `${stem.replace(/[+,;=[\]]/g, '_').slice(0, 6)}~`
}

/**
 * Whether a disk may open `name` where `reserved` is asked for: the same name
 * once both are folded ({@link openedName}), or the short name Windows gives it.
 */
export const opensAs = (name: string, reserved: string): boolean => {
  const [opened, wanted] = [openedName(name), openedName(reserved)]
  if (opened === wanted) return true
  const start = shortNameStart(wanted)
  return (
    start !== undefined &&
    opened.startsWith(start) &&
    /^\d+(?:\.|$)/.test(opened.slice(start.length))
  )
}
