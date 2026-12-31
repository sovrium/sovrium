/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A stored file filed under no organisation, in an app serving several: a file
 * of staff, of a visitor, of a job that attached it to nothing.
 *
 * Staff read it, whatever its bucket lets a signed-in person download. A person
 * or a visitor reads it only where something other than the bucket's
 * permissions opens it to her: the bucket is public, it is a person's picture,
 * or a record of a table every organisation shares names it, for whoever reads
 * that record and that field. None of these but the picture lets her replace or
 * remove it: staff do. A public bucket opens it to be read, not to be named: a
 * record names it where a shared one shows it to whoever writes. A link signed
 * for the file is judged by its signature, never here.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { callerServedRecords } from '@/application/use-cases/tables/permissions/caller-record-gate'
import { AVATAR_BUCKET_NAME } from '@/domain/models/app/auth/avatar-url'
import { readsFilesOfNobody } from '@/domain/models/app/auth/organization-file-service'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { referencesInCell } from '@/domain/models/app/buckets/attachment-reference-service'
import { isPublicBucketFile } from '@/domain/models/app/buckets/bucket-file-access-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import {
  isFilePublic,
  resolveStoragePublicAccess,
} from '@/domain/models/process-env/storage/storage-public-access'
import { logError } from '@/infrastructure/logging/logger'
import { attachmentFieldsOf, bucketForField } from './attachment-fields'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { NamingRecord } from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'

/** Who asks for a file of nobody, and what she would do with it. */
export interface FileOfNobodyReader {
  readonly app: App
  readonly bucket: Bucket
  /** The signed-in account; `undefined` is a visitor. */
  readonly userId: string | undefined
  /** She has been served a record naming the file: the record opened it. */
  readonly throughRecord?: boolean | undefined
}

type Requirements = AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary

/** The fields of `tableName` storing into the bucket. */
const fieldsInto = ({ app, bucket }: FileOfNobodyReader, tableName: string): readonly string[] =>
  attachmentFieldsOf({ app, tableName })
    .filter(({ name }) => bucketForField({ app, tableName }, name) === bucket.name)
    .map(({ name }) => name)

/** Whether the reader is served `record`, with the file in one of its fields. */
const servedNaming = (
  reader: FileOfNobodyReader,
  { tableName, recordId }: NamingRecord,
  key: string
) =>
  Effect.gen(function* () {
    const { app, userId } = reader
    const table = findTableByName(app.tables, tableName)
    const row = yield* (yield* TableRepository).getRecord(buildSystemSession(), tableName, recordId)
    if (table === undefined || row === null) return false
    const [served] = yield* callerServedRecords({ app, table, userId, records: [row] })
    return (
      served !== undefined &&
      fieldsInto(reader, tableName).some((field) => referencesInCell(served[field]).includes(key))
    )
  })

/**
 * Whether a record of a table every organisation shares names the file at `key`
 * in a field its reader is served. Read one record at a time, up to the first
 * that opens it; a lookup that fails opens nothing.
 */
const namedBySharedRecord = (
  reader: FileOfNobodyReader,
  key: string
): Effect.Effect<boolean, never, Requirements> =>
  Effect.gen(function* () {
    const { app, bucket } = reader
    const tables = (app.tables ?? [])
      .map(({ name }) => name)
      .filter((name) => !belongsToOrganizations(app, name) && fieldsInto(reader, name).length > 0)
    if (tables.length === 0) return false
    const naming = yield* (yield* TableRepository).recordsNamingFile(app, {
      key,
      bucket: bucket.name,
      tables,
    })
    return yield* Effect.reduce(
      naming,
      () => false,
      (opened, record) => (opened ? Effect.succeed(true) : servedNaming(reader, record, key))
    )
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[buckets] could not read which shared records name a file', cause, {
          'sovrium.storage.key': key,
        })
      )
    ),
    // effect-swallow: failing closed, a file whose records cannot be read is opened by none of them; logged just above.
    Effect.orElseSucceed(() => false)
  )

/**
 * Whether the caller reaches the file of nobody at `key`: always for staff, a
 * job serving every organisation and an app declaring none; otherwise by one of
 * the ways the module header names. A public bucket does not open it to be
 * named in a record (`attach`), and neither it nor a record naming the file
 * opens a change of it (`delete`, which a replacement is judged by).
 */
export const readsFileOfNobody = (
  reader: FileOfNobodyReader,
  action: 'download' | 'attach' | 'upload' | 'delete',
  key: string
): Effect.Effect<boolean, never, Requirements> =>
  Effect.gen(function* () {
    const { bucket } = reader
    if (readsFilesOfNobody(yield* OrganizationBoundary)) return true
    if (bucket.name === AVATAR_BUCKET_NAME) return true
    if (action !== 'download' && action !== 'attach') return false
    if (reader.throughRecord === true) return true
    if (action === 'download') {
      const publicAccess = resolveStoragePublicAccess(yield* ProcessEnv)
      if (isPublicBucketFile(bucket, isFilePublic(publicAccess, key))) return true
    }
    return yield* namedBySharedRecord(reader, key)
  }).pipe(Effect.withSpan('buckets.reads-file-of-nobody'))
