/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { Context } from 'hono'

/**
 * The caller as the link target check judges them: the request's session, role
 * and groups. Every records write that sets a relationship hands this to its
 * program, so a link is judged by one identity whatever the verb.
 */
export function getLinkReader(c: Context): LinkReader {
  const { session, userRole, userGroups } = getTableContext(c)
  return { session, role: userRole, groups: userGroups }
}
