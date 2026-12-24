/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { locatedObjectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** The release that refuses an empty bulk `confirm` ([internal ref]: 0.50.0 accepts it). */
const REFUSED_FROM = '0.52.0'

/** Whether a `confirm` asks with no words: an empty string, or an object with an empty message. */
const isEmptyConfirm = (confirm: unknown): boolean => {
  if (typeof confirm === 'string') return confirm.trim() === ''
  return (
    isRecord(confirm) && typeof confirm['message'] === 'string' && confirm['message'].trim() === ''
  )
}

/**
 * Every bulk action whose `confirm` is empty. Such an action asks the
 * engine's own question in the page language before it runs; the empty key
 * still validates with this warning, and is refused from {@link REFUSED_FROM}.
 * Read on the RAW config, like the other deprecation warnings `sovrium
 * validate`, `start` and `build` print. Pure: no I/O.
 */
export const collectEmptyBulkConfirmWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> => {
  if (!isRecord(config)) return []
  return locatedObjectNodes(config['pages'], 'pages').flatMap(({ node, path }) => {
    const actions = node['bulkActions']
    if (!Array.isArray(actions)) return []
    return actions.flatMap((action: unknown, index) =>
      isRecord(action) && isEmptyConfirm(action['confirm'])
        ? [
            {
              message: `${path}.bulkActions[${String(index)}].confirm is empty: the action asks the engine's own question before it runs. Write the question, or remove the key; an empty \`confirm\` is refused from ${REFUSED_FROM}.`,
            },
          ]
        : []
    )
  })
}
