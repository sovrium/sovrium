/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * Whether a page reads the app's data: anything in it (its own binding, a
 * component, its layout) bound to a table, one of its views, a system
 * source or a read model. Such a page request counts once against its address's request
 * ceiling, signed in or not; a page that reads no data, asked for with no
 * credential, is neither counted nor refused. Pure.
 */
export function pageReadsAppData(page: unknown): boolean {
  if (!isRecord(page)) return false
  return objectNodes(page).some((node) => {
    const { dataSource } = node
    return (
      isRecord(dataSource) &&
      (typeof dataSource['table'] === 'string' ||
        dataSource['system'] !== undefined ||
        dataSource['systemSource'] !== undefined ||
        typeof dataSource['readModel'] === 'string')
    )
  })
}
