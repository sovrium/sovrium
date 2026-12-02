/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createElement } from 'react'
import { ShareControl, type ShareControlProps } from './record-drawer-share-control'
import type { SheetHeaderParts } from './record-drawer-navigation-slot'
import type { ShareWords } from './record-drawer-share'

/**
 * The sheet's header parts with its Share button beside the navigation, for
 * a sheet declaring `share: true` on an opened record; the parts unchanged
 * otherwise.
 */
export function withShareButton(
  header: SheetHeaderParts | undefined,
  sheet: Omit<ShareControlProps, 'words' | 'recordId' | 'table'> & {
    readonly words: ShareWords | undefined
    readonly table: string | undefined
    readonly recordId: string | undefined
    readonly creating: boolean
  }
): SheetHeaderParts | undefined {
  const { words, table, recordId, creating, ...rest } = sheet
  if (header === undefined || words?.dialog === undefined) return header
  if (table === undefined || recordId === undefined || creating) return header
  return {
    ...header,
    share: createElement(ShareControl, { key: recordId, ...rest, words, table, recordId }),
  }
}
