/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record id as its path segment carries it, percent-decoded, or `undefined`
 * when the segment's percent-encoding is broken (a `%` not followed by two
 * hexadecimal digits, or bytes that are not UTF-8). A broken id names no
 * record: the caller is answered as for one that does not exist, never with a
 * server error.
 */
export const decodeRecordId = (segment: string): string | undefined => {
  if (!segment.includes('%')) return segment
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}
