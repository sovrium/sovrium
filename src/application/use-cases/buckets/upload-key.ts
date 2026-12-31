/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'

/**
 * The storage key of an uploaded file: `<uuid>-<filename>`, a random prefix
 * drawn per upload.
 *
 * The public upload (`POST /api/buckets/:name/files`), the console's upload
 * (`POST /api/admin/buckets/:name/files`) and a record write's inline
 * attachment all store under this shape. The random prefix keeps two uploads
 * of one filename apart while the filename stays readable as the suffix; the
 * download and signed-URL paths strip the prefix again
 * (`stripStorageKeyUuidPrefix`) so the original name surfaces in
 * `Content-Disposition`. `sovrium seed` keeps the same shape with a derived
 * prefix instead (`buildSeededStorageKey`).
 *
 * The domain owns the inverse, a deterministic strip; this half draws entropy,
 * so it is an Effect, run where the key is needed.
 */
export const buildUploadStorageKey = (filename: string): Effect.Effect<string> =>
  Effect.sync(() => `${crypto.randomUUID()}-${filename}`).pipe(
    Effect.withSpan('buckets.build-upload-storage-key')
  )
