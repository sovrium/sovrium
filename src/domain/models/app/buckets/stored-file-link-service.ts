/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'

/** The relative files address of this app, the only link a stored value is read by. */
const FILES_LINK = /^\/api\/buckets\/[^/?#]+\/files\//

/**
 * The link a stored attachment holds to a file of ANOTHER bucket than its
 * column's (`bucket`), or `undefined` for a value holding none.
 *
 * A form of an earlier version filed the files of a column naming no bucket in
 * the first bucket the app declares. The link it stored still opens them, under
 * the rules of the bucket it names; an address built or signed on the column's
 * own bucket opens nothing, so whoever hands out an address keeps this one.
 */
export const linkToAnotherBucket = (value: unknown, bucket: string): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const { url } = value as { readonly url?: unknown }
  if (typeof url !== 'string' || !FILES_LINK.test(url)) return undefined
  const named = parseBucketFileUrl(url)
  return named === undefined || named.bucket === bucket ? undefined : url
}
