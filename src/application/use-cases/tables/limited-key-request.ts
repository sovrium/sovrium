/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a request made with a limited API key may go on, once its method and
 * its address say what it asks for (`limitedKeyRequest`): the record it names,
 * the record it adds or the file it downloads is one the key reaches. The
 * answer is read from what the key's records link to now.
 */

import { Effect } from 'effect'
import {
  DataSourceRepository,
  type DataSourceDatabaseError,
} from '@/application/ports/repositories/tables/data-source-repository'
import { PresentedKey } from '@/application/ports/services/presented-key'
import {
  attachmentFieldsOf,
  bucketForField,
  newAttachmentReferences,
} from '@/application/use-cases/buckets/attachment-fields'
import {
  presentedKeyMayWrite,
  withinPresentedKey,
} from '@/application/use-cases/tables/key-record-reach'
import { keyTableReach } from '@/domain/models/app/tables/key-record-reach-service'
import {
  admitsRow,
  type RowReadAdmission,
} from '@/domain/models/app/tables/row-read-admission-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { LimitedKeyRequest } from '@/domain/models/app/auth/api-key-limits-service'

type AskedFile = Extract<LimitedKeyRequest, { readonly kind: 'file' }>
type AskedRecord = Extract<LimitedKeyRequest, { readonly kind: 'record' }>

const EVERY_ROW: { readonly admission: RowReadAdmission } = { admission: { kind: 'every-row' } }

/** Whether a row of `tableName` the key reaches holds the file in one of its attachment fields. */
const heldInTable = (
  app: App,
  tableName: string,
  file: AskedFile
): Effect.Effect<boolean, DataSourceDatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const scope = { app, tableName }
    const fields = attachmentFieldsOf(scope)
      .map(({ name }) => name)
      .filter((name) => bucketForField(scope, name) === file.bucket)
    if (fields.length === 0) return false
    const { admission } = yield* withinPresentedKey(app, tableName, EVERY_ROW)
    if (admission.kind !== 'granted-rows' || admission.ids.length === 0) return false
    const repository = yield* DataSourceRepository
    const rows = yield* repository.fetchRecords(tableName, {
      fields: ['id', ...fields],
      filter: [{ field: 'id', operator: 'in', value: [...admission.ids] }],
      liveOnly: true,
      decidesAccess: true,
    })
    // A key the row holds in the field is no new reference to it.
    return rows.some((row) =>
      fields.some(
        (field) => newAttachmentReferences(field, { [field]: file.key }, [row]).length === 0
      )
    )
  })

/**
 * Whether a record the key reaches holds the file. A file no record holds, and
 * one held only in a table common to every organisation, is not reached.
 */
const holdsFile = (
  app: App,
  file: AskedFile
): Effect.Effect<boolean, DataSourceDatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const records = (yield* PresentedKey)?.scope.records
    if (records === undefined) return true
    const reached = (app.tables ?? [])
      .map(({ name }) => name)
      .filter((name) => ['named', 'linking'].includes(keyTableReach(app, name, records).kind))
    const held = yield* Effect.forEach(reached, (name) => heldInTable(app, name, file))
    return held.includes(true)
  })

/** Whether the key reaches the record a request names, and may change it as asked. */
const mayTouchRecord = (
  app: App,
  tableName: string,
  asked: AskedRecord,
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<boolean, DataSourceDatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    if (asked.changes && !(yield* presentedKeyMayWrite(app, tableName, { op: 'update', fields }))) {
      return false
    }
    const { admission } = yield* withinPresentedKey(app, tableName, EVERY_ROW)
    return admitsRow(admission, asked.id)
  })

/** Whether the key reaches the table a request reads at all. */
const mayReadTable = (
  app: App,
  tableName: string
): Effect.Effect<boolean, DataSourceDatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.map(PresentedKey, (key) => {
    const records = key?.scope.records
    return records === undefined || keyTableReach(app, tableName, records).kind !== 'closed'
  })

/**
 * Whether the request `asked` describes, made with the key the work answers to,
 * may go on. `fields` is what its body writes, empty when it writes nothing.
 */
export const limitedKeyMayAsk = (
  app: App,
  asked: LimitedKeyRequest,
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<boolean, DataSourceDatabaseError, DataSourceRepository | OrganizationBoundary> =>
  Effect.suspend(
    (): Effect.Effect<
      boolean,
      DataSourceDatabaseError,
      DataSourceRepository | OrganizationBoundary
    > => {
      if (asked.kind === 'open') return Effect.succeed(true)
      if (asked.kind === 'refused') return Effect.succeed(false)
      if (asked.kind === 'file') return holdsFile(app, asked)
      const table = findTableByIdOrName(app.tables, asked.table)
      if (table === undefined) return Effect.succeed(false)
      if (asked.kind === 'table') return mayReadTable(app, table.name)
      return asked.kind === 'add'
        ? presentedKeyMayWrite(app, table.name, { op: 'create', fields })
        : mayTouchRecord(app, table.name, asked, fields)
    }
  ).pipe(Effect.withSpan('tables.limited-key-may-ask'))
