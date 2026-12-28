/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

/**
 * Whether `recordId` names no record the caller's organisation holds, for a
 * door that starts something ON a record without reading or writing it itself.
 * A table whose records belong to no organisation is answered at no query.
 */
export const isRecordOutOfReach = Effect.fn('tables.is-record-out-of-reach')(function* (
  app: App,
  session: Readonly<UserSession>,
  tableName: string,
  recordId: string
) {
  if (!belongsToOrganizations(app, tableName)) return false
  const repo = yield* TableRepository
  return (yield* repo.getRecord(session, tableName, recordId)) === null
})
