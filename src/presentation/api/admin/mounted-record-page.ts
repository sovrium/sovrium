/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's two records routes, `/records/:table` and `/records/:table/:id`,
 * read for the operator as the records API reads her.
 *
 * The mount merges the operator's table into the console app projected to the
 * fields she may read (`embedded-app-mount.ts`), and the page then renders
 * session-less, where no rule of the host app applies. So every row such a
 * page reads on the server is read for her, on the host app, through the
 * records API's gate (`record-read-gate.ts`), and a merged table read with no
 * operator to read it for reads no row:
 *
 *  - every record page reads its row for her, and answers 404 when that read
 *    refuses it (`page-parent-resolver.ts`);
 *  - any other server-side read of the table on either route answers as her
 *    records list does.
 *
 * A row she may not read, an id the table never held and a table the app does
 * not declare all answer the console's Page not found, alike.
 *
 * Every record page also names its links for her: a link to a record she may
 * not read is not named, as `_display` leaves it out on the records API.
 */

import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { BoundRecordOperator } from '@/application/ports/services/bound-record-operator'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** The records routes' table segment, or `undefined` for any other console path. */
const recordsRouteTable = (mountPath: string): string | undefined => {
  const segments = mountPath.split('/').filter((segment) => segment.length > 0)
  const onRecords = (segments.length === 2 || segments.length === 3) && segments[0] === 'records'
  return onRecords ? segments[1] : undefined
}

/**
 * The records API's readers for one request's caller, supplied by the page
 * routes that own them (`callerTableReaders`) rather than imported here.
 */
export type MountCallerReaders = (
  c: Context
) => Pick<BoundRecordOperator, 'readReaderRows' | 'loadRowRuleContext' | 'readRecordLabels'>

/** What deciding one records page reads of the mounted request. */
interface RecordPageRequest {
  readonly config: HonoAppConfig
  readonly c: Context
  readonly deps: { readonly callerReaders: MountCallerReaders }
  readonly posture: { readonly session?: SessionInfo | undefined }
}

/**
 * Who the records page at `mountPath` is read for: her reading, and `undefined`
 * on every other console path — and for a table the host app does not
 * declare, which the page itself answers 404. A caller with no session, or a
 * host app with no `auth`, has no reader to judge: no row of a merged table is
 * read for it.
 */
export const recordPageOperator = (
  { config, c, deps, posture }: RecordPageRequest,
  mountPath: string
): BoundRecordOperator | undefined => {
  const { app } = config
  const { session } = posture
  const tableName = recordsRouteTable(mountPath)
  const table = app.tables?.find((declared) => declared.name === tableName)
  if (table === undefined || session === undefined || app.auth === undefined) return undefined
  const { readReaderRows, loadRowRuleContext, readRecordLabels } = deps.callerReaders(c)
  return {
    app,
    session,
    readReaderRows,
    loadRowRuleContext,
    readRecordLabels,
  }
}
