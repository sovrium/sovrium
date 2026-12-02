/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  bucketFileListQuerySchema,
  bucketFileListResponseSchema,
  bucketUploadResponseSchema,
} from '@/domain/models/api/buckets'
import { errorResponseSchema } from '@/domain/models/api/error'
import {
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec } from '../openapi/route-spec'

/**
 * File-storage bucket routes — resource-scoped to `app.buckets`. Each
 * configured bucket expands into a concrete copy of every route below, tagged
 * `Bucket: <name>`. The `{filename}` segment is a storage key, not a resource.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)
const filenameParam = Schema.Struct({
  filename: Schema.String.annotate({ description: 'Storage object key' }),
})

const routes: readonly RouteSpec[] = [
  {
    method: 'get',
    pathTemplate: '/api/buckets/{bucketName}/files',
    summary: 'List the files you may download',
    description:
      'Lists, newest first and one page at a time, the files of a bucket that declares a download condition which that condition lets the caller download. A bucket without a download condition, the built-in system bucket and the avatar bucket are not listed, and answer 404 as an unknown bucket does. `public: true` does not open the listing.',
    operationIdBase: 'listBucketFiles',
    parameters: effectParameters(bucketFileListQuerySchema, 'query'),
    responses: {
      200: effectJsonResponse(bucketFileListResponseSchema, 'One page of files'),
      400: errorResponse('Invalid listing query'),
      404: errorResponse('Bucket not found, not listed, or not listed for this caller'),
      500: errorResponse('Listing failed'),
    },
  },
  {
    method: 'get',
    pathTemplate: '/api/buckets/{bucketName}/files/{filename}',
    summary: 'Download a file',
    description: 'Streams the raw file contents from the bucket as an attachment.',
    operationIdBase: 'downloadBucketFile',

    parameters: effectParameters(filenameParam, 'path'),
    responses: {
      200: {
        content: { 'application/octet-stream': { schema: effectSchema(Schema.String) } },
        description: 'File contents',
      },
      400: errorResponse('Missing filename'),
      401: errorResponse('Unauthorized (private bucket)'),
      404: errorResponse('Bucket or file not found'),
      500: errorResponse('Download failed'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/buckets/{bucketName}/files',
    summary: 'Upload a file',
    description: 'Uploads a file to the bucket via multipart form data.',
    operationIdBase: 'uploadBucketFile',
    request: {
      body: {
        content: {
          'multipart/form-data': {
            schema: effectSchema(
              Schema.Struct({
                file: Schema.String.annotate({ description: 'The file to upload' }),
              })
            ),
          },
        },
      },
    },
    responses: {
      201: effectJsonResponse(bucketUploadResponseSchema, 'File uploaded'),
      400: errorResponse('No file, invalid filename, or disallowed MIME type'),
      401: errorResponse('Unauthorized (private bucket)'),
      404: errorResponse('Bucket not found'),
      413: errorResponse('File exceeds the size limit'),
      500: errorResponse('Upload failed'),
      507: errorResponse('Storage quota exceeded'),
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/buckets/{bucketName}/files/{filename}',
    summary: 'Delete a file',
    description: 'Removes a file from the bucket.',
    operationIdBase: 'deleteBucketFile',

    parameters: effectParameters(filenameParam, 'path'),
    responses: {
      204: { description: 'File deleted (no content)' },
      400: errorResponse('Missing filename'),
      401: errorResponse('Unauthorized (private bucket)'),
      404: errorResponse('Bucket or file not found'),
      500: errorResponse('Delete failed'),
    },
  },
]

/** Bucket route group — resource-scoped to the configured buckets. */
export const bucketGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Bucket',
  genericTag: 'Buckets',
  genericTagDescription: 'File-storage bucket endpoints',
  collection: (app) => app.buckets ?? [],
  resourcePlaceholder: '{bucketName}',
  genericPlaceholder: '{bucketName}',
  genericParamName: 'bucketName',
  routes,
}
