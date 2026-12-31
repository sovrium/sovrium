/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `bucket-files`: files listed and downloaded through the buckets API by
 * a signed-in member, with no page.
 *
 * What it isolates is the cost of deciding who may read a file. Three kinds of
 * file, one per answer the server gives:
 *
 * - `receipts` narrows its files to the ones each person uploaded, so a listing
 *   and a download both read who is asking;
 * - `documents` states no such condition, so a download is decided by the
 *   session alone;
 * - the drawing of a signature given on a quote is kept by the signing feature:
 *   it opens for whoever reads the quote and the field it is in. The field names
 *   no bucket, so it is kept in the built-in `system` one.
 */

/** Files the reader uploads to {@link LISTED_BUCKET}: enough that a statement a file would show. */
export const LISTED_FILES = 30

/** The bucket with a download condition. */
export const LISTED_BUCKET = 'receipts'

/** The private bucket with none. */
export const PLAIN_BUCKET = 'documents'

/** Where the drawing of a signature is kept when its field names no bucket. */
export const MARK_BUCKET = 'system'

/** The table a signature is given on. */
export const SIGNED_TABLE = 'quotes'

/** The field that holds it. */
export const SIGNED_FIELD = 'client_signature'

/** The page that shows the pad, and the statement it shows. */
export const SIGNING_PAGE = 'approve'
export const SIGNING_STATEMENT = 'I approve this quote.'

export const bucketFilesApp = {
  name: 'perf-bucket-files',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  buckets: [
    {
      name: LISTED_BUCKET,
      permissions: {
        upload: 'authenticated' as const,
        download: 'authenticated' as const,
        fileRules: {
          download: {
            when: {
              field: 'uploadedBy' as const,
              operator: 'eq' as const,
              value: '$currentUser.id',
            },
          },
        },
      },
    },
    {
      name: PLAIN_BUCKET,
      permissions: { upload: 'authenticated' as const, download: 'authenticated' as const },
    },
  ],
  tables: [
    {
      id: 1,
      name: SIGNED_TABLE,
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: SIGNED_FIELD, type: 'signature' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      id: SIGNING_PAGE,
      name: SIGNING_PAGE,
      path: '/quotes/:id/approve',
      dataSource: { table: SIGNED_TABLE, mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'signature-pad' as const,
          field: SIGNED_FIELD,
          statement: SIGNING_STATEMENT,
        },
      ],
    },
  ],
}
