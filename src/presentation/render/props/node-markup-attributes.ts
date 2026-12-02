/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { exportNodeIdOf } from '@/domain/models/app/pages/node-identity'

/** The attribute that leaves a component on one medium only, by `visibility.media`. */
const MEDIUM_ATTRIBUTE: Readonly<Record<string, string>> = {
  print: 'data-print-only',
  screen: 'data-screen-only',
}

/**
 * The attributes a component's root element carries for what the node is,
 * not how it looks: the `data-sovrium-id` a page export wrote on it, and the
 * medium its `visibility.media` shows it on (`data-print-only` on paper only,
 * `data-screen-only` on screen only, both hidden by the app's stylesheet on
 * the other medium). Unlike the other `visibility` keys, `media` removes
 * nothing: the gates that withhold a component from a reader already ran, and
 * this only marks what is left. Pure.
 */
export const nodeMarkupAttributes = (node: unknown): Readonly<Record<string, string>> => {
  const exportNodeId = exportNodeIdOf(node)
  const visibility = isRecord(node) ? node['visibility'] : undefined
  const media = isRecord(visibility) ? visibility['media'] : undefined
  const medium = typeof media === 'string' ? MEDIUM_ATTRIBUTE[media] : undefined
  return {
    ...(exportNodeId !== undefined && { 'data-sovrium-id': exportNodeId }),
    ...(medium !== undefined && { [medium]: '' }),
  }
}
