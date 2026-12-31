/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Removal of the stored objects a purged record owned: find the keys, name
 * their buckets, keep the ones another record still references, delete the
 * rest and drop their derived variants. The last step of a purge, run by
 * `record-delete-orchestration.ts` once the delete of the row has committed,
 * on the row as it was read before the delete — so a delete the business
 * rules refuse inside its transaction, or one that fails, keeps every file.
 */

import { Effect } from 'effect'
import { removeFilesNobodyActedOn } from '@/application/use-cases/buckets/remove-files-let-go'
import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { referencesInCell } from '@/domain/models/app/buckets/attachment-reference-service'
import { SYSTEM_BUCKET_NAME } from '@/domain/models/app/buckets/bucket-identity'
import { resolveFieldBucket } from '@/domain/models/app/buckets/field-bucket'
import { isSignatureEvidenceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { JudgedFile } from '@/application/use-cases/buckets/stored-file-removal-right'
import type { App } from '@/domain/models/app'

/** The bucket key of a stored signature's image (`{ image, … }`, TEXT on SQLite). */
function signatureImageKeys(value: unknown): readonly string[] {
  const parsed = parseJsonObjectCell(value) ?? value
  if (typeof parsed !== 'object' || parsed === null) return []
  const { image } = parsed as { readonly image?: unknown }
  return typeof image === 'string' && image.length > 0 ? [image] : []
}

/** The files a cell of a purged record names: its one file, each of its list, or a signature's image. */
const keysHeldBy = (type: string, cell: unknown): readonly string[] => {
  if (type === 'single-attachment' || type === 'multiple-attachments') return referencesInCell(cell)
  return type === 'signature' ? signatureImageKeys(cell) : []
}

/**
 * Collect storage keys from the attachment fields, lists included, and signature fields of a raw DB record,
 * each paired with the bucket its column declares (falling back to the
 * built-in `system`, the same resolution the read path uses for the URL).
 * A key under the signature evidence namespace is never collected: that file
 * is kept until its request's retention ends, whatever happens to the record.
 */
export function collectAttachmentKeys(
  record: Readonly<Record<string, unknown>>,
  app: App,
  tableName: string
): readonly JudgedFile[] {
  const table = findTableByName(app.tables, tableName)
  if (!table?.fields) return []
  return table.fields.flatMap((f) => {
    const bucket = resolveFieldBucket(app, tableName, f.name) ?? SYSTEM_BUCKET_NAME
    return keysHeldBy(f.type, record[f.name])
      .filter((key) => !isSignatureEvidenceKey(key))
      .map((key) => ({ key, bucket }))
  })
}

/** The record a purge addresses, as its caller reads it. */
export interface PurgeScope {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly recordId: string
}

/**
 * Remove the stored files a purged record named, once its delete committed,
 * keeping every file another record still names: in any attachment field of any
 * table, a single cell or a list, trashed records included. A generated file
 * attached to one record is often reused by another (a badge that becomes a
 * sponsor's logo). `row` is the record as it was read before the delete; the
 * question leaves the purged record itself out, so it answers the same after
 * the row is gone. Nobody's right is asked: whoever may delete the record for
 * good deletes what was its own. Total: a file that cannot be removed stays,
 * logged.
 */
export function purgeStoredAttachments(
  scope: PurgeScope & {
    readonly row: Readonly<Record<string, unknown>>
    readonly forgetDerivedVariants?: ((key: string) => void) | undefined
  }
) {
  const { app, tableName, recordId, row, forgetDerivedVariants } = scope
  return removeFilesNobodyActedOn({
    app,
    files: collectAttachmentKeys(row, app, tableName),
    right: { asks: 'nobody', because: 'record-deleted' },
    except: { tableName, recordId },
    forgetDerivedVariants,
  }).pipe(Effect.withSpan('tables.purge-stored-attachments', { attributes: { tableName } }))
}
