/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record reader's download link to an attachment, withheld when the
 * attachment's bucket states a download condition the reader fails.
 *
 * A record's read rule decides who reads the record; a link to its attachment
 * is a download, so when the bucket narrows downloads file by file the link
 * follows the bucket's condition too: the reader still sees the attachment
 * (its key, its name), but no `signedUrl` / `signedUrlExpiresAt` for a file
 * she could not download herself. A bucket that states no condition changes
 * nothing, and costs nothing: no file is read, no caller is resolved.
 *
 * Every doubt withholds: a catalogue that cannot be read, a caller who cannot
 * be resolved, a file the bucket does not hold.
 */

import { Effect, Option } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'
import { bucketAdmitsStoredFiles } from '@/application/use-cases/buckets/file-rule-judgement'
import { declaresBucketFileRule } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { logError } from '@/infrastructure/logging'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { Bucket } from '@/domain/models/app/buckets'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/** Who reads the records, as the records API resolved her. */
export interface AttachmentLinkReader {
  readonly app: App | undefined
  readonly tableName: string | undefined
  /** The signed-in account, or the guest placeholder for a visitor. */
  readonly userId: string | undefined
  readonly role?: string | undefined
}

type Fields = Readonly<TransformedRecord['fields']>

/** The attachment columns of the table whose bucket states a download condition. */
const ruledColumns = (app: App, tableName: string): ReadonlyMap<string, Bucket> => {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  return new Map(
    (table?.fields ?? []).flatMap((field) => {
      if (!isAttachmentFieldType(field.type)) return []
      const name = resolveFieldBucket(app, tableName, field.name) ?? SYSTEM_BUCKET_NAME
      const bucket = app.buckets?.find((candidate) => candidate.name === name)
      return bucket !== undefined && declaresBucketFileRule(bucket, 'download')
        ? [[field.name, bucket] as const]
        : []
    })
  )
}

/** An enriched attachment value: an object carrying a storage key. */
const isKeyed = (value: unknown): value is Readonly<Record<string, unknown>> & { key: string } =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { readonly key?: unknown }).key === 'string'

/** The keys an enriched attachment value names: one object, or a list of them. */
const keysOf = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) return value.flatMap(keysOf)
  return isKeyed(value) ? [value.key] : []
}

const pairOf = (bucket: string, key: string): string => `${bucket}\u0000${key}`

/** The value with the download link of each withheld file taken out. */
const withoutLinks = (value: unknown, bucket: string, withheld: ReadonlySet<string>): unknown => {
  if (Array.isArray(value)) return value.map((entry) => withoutLinks(entry, bucket, withheld))
  if (!isKeyed(value) || !withheld.has(pairOf(bucket, value.key))) return value
  const { signedUrl: _signedUrl, signedUrlExpiresAt: _expiresAt, ...rest } = value
  return rest
}

/** One record's fields with the withheld links taken out. */
const withoutWithheldLinks = (
  fields: Fields,
  columns: ReadonlyMap<string, Bucket>,
  withheld: ReadonlySet<string>
): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      const bucket = columns.get(name)
      return [name, bucket === undefined ? value : withoutLinks(value, bucket.name, withheld)]
    })
  ) as Fields

/**
 * The keys of `bucket` among `keys` the reader may not download: ONE catalogue
 * read for the page. A key the bucket does not hold, or a catalogue that
 * cannot be read, withholds.
 */
const refusedKeys = (
  reader: AttachmentLinkReader & { readonly app: App },
  bucket: Bucket,
  keys: readonly string[]
) =>
  Effect.gen(function* () {
    const storage = yield* Effect.serviceOption(StorageService)
    if (Option.isNone(storage)) return keys
    const verdicts = yield* bucketAdmitsStoredFiles(
      { ...reader, bucket, throughRecord: true },
      'download',
      keys
    ).pipe(
      Effect.provideService(StorageService, storage.value),
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[buckets] attachment links could not be judged', cause))
      ),
      // effect-swallow: failing closed, a page whose files cannot be judged carries no link to them.
      Effect.orElseSucceed((): ReadonlyMap<string, boolean | undefined> => new Map())
    )
    return keys.filter((key) => verdicts.get(key) !== true)
  })

/**
 * The withheld `(bucket, key)` pairs among the attachments of `records`, for
 * this reader: the files of a bucket stating a download condition she fails.
 */
const withheldPairs = (
  records: readonly Pick<TransformedRecord, 'fields'>[],
  reader: AttachmentLinkReader & { readonly app: App },
  columns: ReadonlyMap<string, Bucket>
) =>
  Effect.forEach(
    [...new Set(columns.values())],
    (bucket) => {
      const keys = [
        ...new Set(
          records.flatMap((record) =>
            [...columns]
              .filter(([, ruled]) => ruled === bucket)
              .flatMap(([name]) => keysOf(record.fields[name]))
          )
        ),
      ]
      return keys.length === 0
        ? Effect.succeed([])
        : Effect.map(refusedKeys(reader, bucket, keys), (refused) =>
            refused.map((key) => pairOf(bucket.name, key))
          )
    },
    { concurrency: 1 }
  ).pipe(Effect.map((pairs) => new Set(pairs.flat())))

/** Take out of one record's fields the links its reader is refused. */
export type AttachmentLinkStrip = (fields: Fields) => Fields

const KEEP_EVERY_LINK: AttachmentLinkStrip = (fields) => fields

/**
 * The strip to apply to the fields of `records` for this reader: it takes out
 * the download link of every attachment whose bucket's download condition
 * refuses her. A reader who cannot be resolved gets no link to any file of
 * such a bucket; a table with no such bucket keeps every link and reads nothing.
 */
export const attachmentLinkStripFor = (
  records: readonly Pick<TransformedRecord, 'fields'>[],
  reader: AttachmentLinkReader
): Effect.Effect<
  AttachmentLinkStrip,
  never,
  AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, tableName } = reader
    if (app === undefined || tableName === undefined || records.length === 0) {
      return KEEP_EVERY_LINK
    }
    const columns = ruledColumns(app, tableName)
    if (columns.size === 0) return KEEP_EVERY_LINK
    const everyPair = new Set(
      records.flatMap((record) =>
        [...columns].flatMap(([name, bucket]) =>
          keysOf(record.fields[name]).map((key) => pairOf(bucket.name, key))
        )
      )
    )
    const withheld = yield* withheldPairs(records, { ...reader, app }, columns).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[buckets] attachment reader could not be resolved', cause))
      ),
      // effect-swallow: failing closed, a reader who cannot be resolved gets no link to a ruled file.
      Effect.orElseSucceed(() => everyPair)
    )
    if (withheld.size === 0) return KEEP_EVERY_LINK
    return (fields: Fields) => withoutWithheldLinks(fields, columns, withheld)
  }).pipe(Effect.withSpan('buckets.attachment-link-strip'))

/** The reader of a records program, as the link strip judges her. */
export const attachmentReaderOf = (config: {
  readonly app: App | undefined
  readonly tableName: string | undefined
  readonly session: { readonly userId: string }
  readonly userRole?: string | undefined
}): AttachmentLinkReader => ({
  app: config.app,
  tableName: config.tableName,
  userId: config.session.userId,
  role: config.userRole,
})

/** Each shaped record with the attachment links its bucket's download condition refuses the reader taken out. */
export const withRuledLinksStripped = <
  T extends { readonly transformed: TransformedRecord; readonly fields: unknown },
>(
  config: Parameters<typeof attachmentReaderOf>[0],
  shaped: readonly T[]
) =>
  Effect.map(
    attachmentLinkStripFor(
      shaped.map(({ transformed }) => transformed),
      attachmentReaderOf(config)
    ),
    (strip) =>
      shaped.map((entry) => ({
        ...entry,
        transformed: { ...entry.transformed, fields: strip(entry.transformed.fields) },
        fields: strip(entry.fields as TransformedRecord['fields']),
      }))
  ).pipe(Effect.withSpan('buckets.strip-shaped-record-links'))

/**
 * The echo's attachment enricher with the links its writer is refused taken
 * out: an attachment's link follows its bucket's download condition, as a read
 * hands it out.
 */
export const linkedAttachmentsFor = (
  reader: Parameters<typeof attachmentReaderOf>[0],
  enrich: (rec: TransformedRecord) => TransformedRecord,
  sample: TransformedRecord
) =>
  Effect.map(
    attachmentLinkStripFor([enrich(sample)], attachmentReaderOf(reader)),
    (strip) => (rec: TransformedRecord) => {
      const enriched = enrich(rec)
      return { ...enriched, fields: strip(enriched.fields) }
    }
  ).pipe(Effect.withSpan('buckets.linked-attachments-for-echo'))
