/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Decode one `builder:event` payload against the frozen contract
 * (`builder-channel.ts`), or refuse it.
 *
 * The native side has already checked the frame's key and removed it. The
 * contract's schemas still require the key, so a placeholder of the right
 * shape stands in for it during the decode and is dropped after: the panel
 * decodes the SAME schemas the native side and the builder hold, rather than
 * a second, looser copy of them. A payload that does not decode is never drawn.
 */

import { Option } from 'effect'
import { decodeBuilderOutboundFrame } from '@/domain/models/api/config/builder-channel'
import type { PanelBuilderFrame } from './panel-state'

/** Stands in for the key the native side checked and removed. */
const CHECKED_KEY = '0'.repeat(64)

export const decodePanelFrame = (payload: unknown): PanelBuilderFrame | undefined => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const decoded = Option.getOrUndefined(
    decodeBuilderOutboundFrame({
      ...(payload as Readonly<Record<string, unknown>>),
      k: CHECKED_KEY,
    })
  )
  if (decoded === undefined) return undefined
  const { k: _checked, ...frame } = decoded
  return frame as PanelBuilderFrame
}
