/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a server-side read of a table in the mounted operator console is made
 * for. The console renders session-less on its own app, into which the mount
 * merges the operator's table projected to her fields, but under no rule of
 * the host app; so that read is handed to the operator the mount carries
 * (`db.boundRecordOperator`), on the host app, with the records API's own
 * readers, and with no operator it reads no row (`record-read-gate.ts`).
 */

import { servesMountedOperator } from '@/domain/models/app/auth/anonymous-grant-service'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** A mounted console's read of a merged table with no operator to read it for. */
export const NO_OPERATOR = Symbol('no-operator')

/**
 * Who a read of `tableName` is really made for. The mounted console renders
 * session-less on its own app, where an operator table is merged projected to
 * her fields but under no rule of the host app. So a read of a table the
 * console declares is made on the host app, for her session, with the records
 * API's own readers (`db.boundRecordOperator`), and answers as the records API
 * answers her; with no operator, {@link NO_OPERATOR}: no row is read.
 * `undefined` on any other app, and for a table the console does not declare
 * (a `system` source), which keeps its own read.
 */
export function mountedOperatorRead<
  T extends { readonly app: App; readonly tableName: string; readonly db: DataSourceDb },
>(input: T): (T & { readonly session: SessionInfo }) | typeof NO_OPERATOR | undefined {
  const { app, tableName, db } = input
  if (!servesMountedOperator(app)) return undefined
  if (!(app.tables ?? []).some((table) => table.name === tableName)) return undefined
  const operator = db.boundRecordOperator
  if (operator === undefined) return NO_OPERATOR
  const { readReaderRows, loadRowRuleContext, readRecordLabels } = operator
  return {
    ...input,
    app: operator.app,
    session: operator.session,
    db: { ...db, readReaderRows, loadRowRuleContext, readRecordLabels },
  }
}
