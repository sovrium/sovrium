/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The member listing of a bucket (`GET /api/buckets/:bucketName/files`): the
 * files the caller may download, newest first, one page at a time.
 *
 * The bucket's download condition is answered IN THE QUERY, through the
 * projection the records list applies to a table's read rule
 * (`rowReadClauseOf`), so a page never counts a file the caller cannot open:
 * its size and its cursor walk only the files the condition admits. The read
 * itself is the file browser's (`AdminBucketFilesRepository.listFiles`), its
 * `(created_at, id)` cursor included, scoped to the bucket's own files.
 *
 * It names no signing file, in the query too: such a file is found from its
 * record or its request, and opens for the readers of its record.
 */

import { Effect } from 'effect'
import {
  AdminBucketFilesRepository,
  type AdminBucketFileRow,
  type AdminBucketFilesDatabaseError,
} from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import { decodeFilesCursor, encodeFilesCursor } from '@/application/use-cases/admin/bucket-files'
import {
  loadBucketFileRuleContext,
  type BucketFileRuleCaller,
} from '@/application/use-cases/buckets/file-rule-judgement'
import {
  SIGNATURE_EVIDENCE_KEY_PREFIX,
  stripStorageKeyUuidPrefix,
} from '@/domain/kernel/identity/storage-key'
import { bucketFileRowRules } from '@/domain/models/app/buckets/bucket-file-rule-service'
import { rowReadClauseOf } from '@/domain/models/app/tables/row-level-rule-projection-service'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { BucketFileListResponse } from '@/domain/models/api/buckets/files'

/** One page request of a bucket listing. */
export interface BucketFileListRequest {
  readonly prefix?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

type ListedFile = BucketFileListResponse['items'][number]

/** A catalogue row as the listing shows it: no uploader, the name it was uploaded with. */
const listedFile = (row: AdminBucketFileRow): ListedFile => ({
  key: row.key,
  filename: stripStorageKeyUuidPrefix(row.filename),
  mimeType: row.mimeType,
  size: Number(row.size),
  createdAt: (row.createdAt instanceof Date
    ? row.createdAt
    : new Date(row.createdAt)
  ).toISOString(),
})

const EMPTY_PAGE: BucketFileListResponse = { items: [], nextCursor: null }

/**
 * One page of the files of `caller.bucket` the caller may download. The
 * caller's permission to download from the bucket is the route's to check
 * first; this narrows it file by file.
 */
export const listBucketFilesForCaller = (
  caller: BucketFileRuleCaller,
  request: BucketFileListRequest
): Effect.Effect<
  BucketFileListResponse,
  AdminBucketFilesDatabaseError | AuthDatabaseError,
  AdminBucketFilesRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const rules = bucketFileRowRules(caller.bucket)
    const clause =
      rules === undefined
        ? ({ kind: 'every-row' } as const)
        : rowReadClauseOf(rules, yield* loadBucketFileRuleContext(caller))
    if (clause.kind === 'no-row') return EMPTY_PAGE

    const repo = yield* AdminBucketFilesRepository
    const cursor = request.cursor === undefined ? null : decodeFilesCursor(request.cursor)
    const rows = yield* repo.listFiles({
      scope: { bucket: caller.bucket.name },
      sort: 'createdAt',
      order: 'desc',
      limit: request.limit,
      exceptFolders: [SIGNATURE_EVIDENCE_KEY_PREFIX],
      ...(request.prefix === undefined ? {} : { keyPrefix: request.prefix }),
      ...(clause.kind === 'clause' ? { fileRule: clause.node } : {}),
      ...(cursor === null ? {} : { cursor }),
    })
    const page = rows.slice(0, request.limit)
    const items = page.map(listedFile)
    const last = page.at(-1)
    const lastItem = items.at(-1)
    const nextCursor =
      rows.length > request.limit && last !== undefined && lastItem !== undefined
        ? encodeFilesCursor(lastItem.createdAt, last.id)
        : null
    return { items, nextCursor }
  }).pipe(Effect.withSpan('buckets.list-files-for-caller'))
