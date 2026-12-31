/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type {
  LoadRowRuleContext,
  ReadReaderRows,
  ReadRecordLabels,
} from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * Who a mounted console page's bound record is read for: the host app's
 * operator, signed in, with the records API's own readers for her request.
 *
 * A mounted page renders session-less on the console's own app, so the record
 * it binds is read there with no row rule of the host app applied. This
 * carries just enough of the host app and the operator for the ONE record the
 * page binds to answer as `GET /records/:id` answers her: refused when the
 * records API refuses her that row, and its links named only when she may read the
 * record each one points at.
 */
export interface BoundRecordOperator {
  /** The host app, whose tables, roles and rules she is read under. */
  readonly app: App
  readonly session: SessionInfo
  readonly readReaderRows: ReadReaderRows
  readonly loadRowRuleContext: LoadRowRuleContext
  readonly readRecordLabels: ReadRecordLabels
  /**
   * The name of each organisation by its id, `null` once erased, and `undefined`
   * where they could not be read. Present only on a table whose records belong
   * to the app's customers, for an operator who reads those of every one.
   */
  readonly readOrganizationNames?: (
    ids: readonly string[]
  ) => Promise<Readonly<Record<string, string | null>> | undefined>
}
