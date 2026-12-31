/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** Whether a `confirm` asks with no words: an empty string, or an object with an empty message. */
const isEmptyConfirm = (confirm: unknown): boolean => {
  if (typeof confirm === 'string') return confirm.trim() === ''
  return (
    isRecord(confirm) && typeof confirm['message'] === 'string' && confirm['message'].trim() === ''
  )
}

/**
 * One refusal per bulk action whose `confirm` is empty: a confirmation with no
 * words asks the reader nothing. Read on the RAW config at the shared decode
 * boundary, so `sovrium validate`, `start` and `build` give the same sentence.
 * Pure: no I/O.
 */
export const collectEmptyBulkConfirmRefusals = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  return locatedObjectNodes(config['pages'], 'pages').flatMap(({ node, path }) => {
    const actions = node['bulkActions']
    if (!Array.isArray(actions)) return []
    return actions.flatMap((action: unknown, index) =>
      isRecord(action) && isEmptyConfirm(action['confirm'])
        ? [
            `${path}.bulkActions[${String(index)}].confirm is empty: a confirmation needs a question. Write the question to ask instead, or remove the key.`,
          ]
        : []
    )
  })
}
