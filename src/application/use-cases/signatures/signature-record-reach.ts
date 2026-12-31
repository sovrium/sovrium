/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which records of a table a signing request's reader reaches: exactly the
 * ones her records list of that table returns. The console list of signing
 * requests and the page of one request both ask it here, so a request is
 * listed, and opened, exactly when its record is.
 *
 * Her row scope (`readerRowScope`) carries the table's read grant (her role,
 * groups and assignment roles), its row-level read rule and the list's own
 * admission (`readerRowsOf`), over the live rows only; the ids are then read
 * back in one read per table (`readableIdsAmong`). A read that fails admits
 * nothing, logged.
 */

import { Effect } from 'effect'
import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import {
  readableIdsAmong,
  readerRowScope,
  type AdmittedRowsOf,
  type ReaderRowScopeRequirements,
} from '@/application/use-cases/tables/permissions/reader-row-scope'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { logError } from '@/infrastructure/logging/logger'
import type { DynamicRecordRepository } from '@/application/ports/repositories/tables/dynamic-record-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** Who reads a signing request: the signed-in caller, by her id, role and groups. */
export interface SignatureRecordReader {
  readonly userId: string
  readonly role: string
  readonly groups: readonly string[]
}

/** The session the list's admission is asked under: the caller's own id. */
const readerSession = (userId: string) =>
  synthesizeCallerSession(userId, { id: 'signature-record-reach', token: 'signature-record-reach' })

/** The rows the records list admits her, asked as the list asks it. */
const admittedRowsOf: AdmittedRowsOf = (app, tableName, reader) =>
  readerRowsOf(app, tableName, {
    session: readerSession(reader.userId ?? ''),
    role: reader.role,
    groups: reader.groups,
  })

/**
 * The ids among `recordIds` of the records of `table` her records list
 * returns: one read for all of them, none when her list of the table returns
 * no row. A failed read returns none, logged (E6).
 */
export const signatureRecordsTheReaderReaches = (
  app: App,
  table: Table,
  recordIds: readonly string[],
  reader: SignatureRecordReader
): Effect.Effect<
  ReadonlySet<string>,
  never,
  ReaderRowScopeRequirements | DynamicRecordRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const scope = yield* readerRowScope(app, reader, table.name, admittedRowsOf)
    return yield* readableIdsAmong(scope, { tableName: table.name, ids: recordIds }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError('[signatures] reading the records a reader reaches failed', cause, {
            table: table.name,
          })
        )
      ),
      // effect-swallow: failing closed — an unreadable record reaches no one, so its request is neither listed nor opened.
      Effect.orElseSucceed((): ReadonlySet<string> => new Set<string>())
    )
  }).pipe(
    Effect.withSpan('signatures.records-the-reader-reaches', {
      attributes: { 'table.name': table.name, 'records.count': recordIds.length },
    })
  )
