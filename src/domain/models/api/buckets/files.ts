/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `POST /api/buckets/:bucketName/files` — the public upload
 * route of a configured bucket.
 *
 * The request is `multipart/form-data` with one `file` part, so only the 201
 * answer is modelled. It is the flat object the route writes: the stored
 * object key (a `<uuid>-<filename>` key the caller names in later calls), the
 * stored byte count, the MIME type and the original filename. The admin
 * file browser's upload (`../admin/buckets/upload.ts`) answers a different,
 * enveloped shape and is not this contract.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'
import { cursorPaginationQuerySchema, cursorPaginationResponseSchema } from '../cursor-pagination'

/**
 * Response schema for `POST /api/buckets/:bucketName/files` (HTTP 201).
 */
export const bucketUploadResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({
    description: 'Always `true` on the 201 answer; a refusal answers an error body instead.',
  }),
  key: Schema.String.annotate({
    description:
      'The stored object key: the original filename behind a generated prefix. Later calls (download, delete, a deploy intake) name the object by this key.',
  }).check(Schema.isMinLength(1)),
  size: Schema.Number.annotate({ description: 'The number of bytes stored.' }).check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(0)
  ),
  mimeType: Schema.String.annotate({
    description: 'The MIME type the file was stored with, as accepted by the bucket.',
  }),
  filename: Schema.String.annotate({
    description: 'The filename the uploaded part carried.',
  }),
}).annotate({ identifier: 'BucketUploadResponse' })

/** @public */
export type BucketUploadResponse = typeof bucketUploadResponseSchema.Type

/**
 * `POST /api/buckets/:bucketName/sign`: one signed URL.
 */
export const signedUrlResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'The URL was signed' }),
  signedUrl: Schema.String.annotate({
    description: 'The URL to read from or write to, valid until `expiresAt`',
  }),
  expiresAt: Schema.String.annotate({ description: 'When the URL stops working (ISO 8601)' }),
  operation: Schema.Literals(['download', 'upload']).annotate({
    description: 'What the URL allows',
  }),
}).annotate({ identifier: 'SignedUrlResponse' })

/** @public */
export type SignedUrlResponse = typeof signedUrlResponseSchema.Type

/**
 * `PUT /api/buckets/:bucketName/signed`: the file sent to a signed upload URL
 * is stored.
 */
export const signedUploadResponseSchema = Schema.Struct({
  success: Schema.Literal(true).annotate({ description: 'The file was stored' }),
  path: Schema.String.annotate({ description: 'The key the file is stored under' }),
}).annotate({ identifier: 'SignedUploadResponse' })

/** @public */
export type SignedUploadResponse = typeof signedUploadResponseSchema.Type

/**
 * `POST /api/buckets/:bucketName/sign/batch`: one answer per file, in request
 * order. A file that cannot be signed names why and does not fail the others.
 */
export const signedUrlBatchResponseSchema = Schema.Struct({
  results: Schema.Array(
    Schema.Union([
      Schema.Struct({
        path: Schema.String.annotate({ description: 'The path that was signed' }),
        signedUrl: Schema.String.annotate({
          description: 'The URL to read from or write to, valid until `expiresAt`',
        }),
        expiresAt: Schema.String.annotate({ description: 'When the URL stops working (ISO 8601)' }),
      }),
      Schema.Struct({
        path: Schema.String.annotate({ description: 'The path that could not be signed' }),
        error: Schema.Literals(['not_found', 'conflict']).annotate({
          description:
            'not_found: a download of a file that does not exist; conflict: an upload to a key that holds a file',
        }),
      }),
    ])
  ).annotate({ description: 'One answer per requested file, in request order' }),
}).annotate({ identifier: 'SignedUrlBatchResponse' })

/** @public */
export type SignedUrlBatchResponse = typeof signedUrlBatchResponseSchema.Type

/**
 * `GET /api/buckets/:bucketName/files`: query. The cursor pagination of the
 * high-volume lists, plus a key prefix.
 */
export const bucketFileListQuerySchema = Schema.Struct({
  ...cursorPaginationQuerySchema.fields,
  prefix: optionalField(
    Schema.String.annotate({
      description:
        'Keep only the files whose key starts with this text, for instance `invoices/` for the files of one folder.',
    })
  ),
}).annotate({ identifier: 'BucketFileListQuery' })

/** @public */
export type BucketFileListQuery = typeof bucketFileListQuerySchema.Type

/**
 * One listed file. The uploader's account id is deliberately absent: a listing
 * is read by other members, who are not shown account ids.
 */
export const bucketFileListItemSchema = Schema.Struct({
  key: Schema.String.annotate({
    description: 'The stored key, which a download, a delete or a signed link names the file by.',
  }),
  filename: Schema.String.annotate({ description: 'The filename the file was uploaded with.' }),
  mimeType: Schema.String.annotate({ description: 'The type the file was stored with.' }),
  size: Schema.Number.annotate({ description: 'The number of bytes stored.' }).check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(0)
  ),
  createdAt: Schema.String.annotate({ description: 'When the file was stored (ISO 8601).' }),
}).annotate({ identifier: 'BucketFileListItem' })

/**
 * `GET /api/buckets/:bucketName/files` (HTTP 200): the files of the bucket the
 * caller may download, newest first, one page at a time. A file the bucket's
 * download condition hides from the caller is never listed, and the page size
 * and the cursor count only the files that are.
 */
export const bucketFileListResponseSchema = cursorPaginationResponseSchema(
  bucketFileListItemSchema
).annotate({ identifier: 'BucketFileListResponse' })

/** @public */
export type BucketFileListResponse = typeof bucketFileListResponseSchema.Type

/**
 * What a request for a signed file link takes. The names are held here, so a
 * limit under another name is refused rather than lost; each value is judged
 * by the signing rules, which answer it with their own sentence.
 */
const signFields = {
  path: Schema.optional(Schema.Unknown).annotate({
    description: 'The file the link is for, by its key in the bucket',
  }),
  operation: Schema.optional(Schema.Unknown).annotate({
    description: "'download' (default) or 'upload'",
  }),
  expiresIn: Schema.optional(Schema.Unknown).annotate({
    description: 'How long the link works, in seconds',
  }),
  maxSize: Schema.optional(Schema.Unknown).annotate({
    description: 'The largest file an upload link takes, in bytes',
  }),
  contentType: Schema.optional(Schema.Unknown).annotate({
    description: 'The type of file an upload link takes',
  }),
}

/** `POST /api/buckets/{bucketName}/sign`. */
export const signRequestSchema = Schema.Struct(signFields).annotate(
  strictKeysAnnotation('SignedUrlRequest')
)

/** `POST /api/buckets/{bucketName}/sign/batch`: each entry is what a single request takes. */
export const signBatchRequestSchema = Schema.Struct({
  files: Schema.optional(
    Schema.Array(Schema.Struct(signFields).annotate(strictKeysAnnotation()))
  ).annotate({ description: 'The files to sign, each with its own limits; at most 100' }),
}).annotate(strictKeysAnnotation('SignedUrlBatchRequest'))
