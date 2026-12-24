/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read routes a batch of reads (`POST /api/reads`, `batch-reads.ts`) may
 * name, in one place for both sides of the wire: the server answers only
 * these, and the browser sends only these to the batch.
 *
 * Kept apart from the batch's wire schemas, and free of any import, so the
 * island runtime that batches its reads can read the list without loading
 * the schema library.
 *
 * - `/api/tables/<table>/records`, a records list
 * - `/api/tables/<table>/records/<record>`, one record
 * - `/api/tables/<table>/aggregate`, figures over a table
 * - `/api/tables/<table>/views/<view>/records`, a view's records
 * - `/api/tables/<table>/records/<record>/comments/count`, a record's published
 *   comment total (never the comments list: a thread reads its own window)
 * - `/api/read-models/<name>`, a declared read model
 */

/** A path segment naming a table, a record or a view, as the read routes take them. */
const SEGMENT = '[A-Za-z0-9_-]+'

/**
 * The read routes a batch entry may name, each as the exact shape of its path.
 * A path matching none of them answers its entry as an unknown address.
 */
const BATCHABLE_READ_PATHS: readonly RegExp[] = [
  new RegExp(`^/api/tables/${SEGMENT}/records$`),
  new RegExp(`^/api/tables/${SEGMENT}/records/${SEGMENT}$`),
  new RegExp(`^/api/tables/${SEGMENT}/aggregate$`),
  new RegExp(`^/api/tables/${SEGMENT}/views/${SEGMENT}/records$`),
  new RegExp(`^/api/tables/${SEGMENT}/records/${SEGMENT}/comments/count$`),
  new RegExp(`^/api/read-models/${SEGMENT}$`),
]

/** Whether a path, written without its query, names one of the batchable read routes. */
export const isBatchableReadPath = (path: string): boolean =>
  BATCHABLE_READ_PATHS.some((route) => route.test(path))
