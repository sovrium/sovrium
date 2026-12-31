/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A served file, answered whole or as the one byte range its request asked
 * for. Both download roads (the download route and a signed URL) answer
 * through here once the caller may read the file, so a ranged read is gated
 * exactly like a download and a refused caller never reaches it.
 */

import {
  contentRangeOf,
  parseByteRange,
  unsatisfiedContentRangeOf,
} from '@/domain/models/app/buckets/byte-range-service'

/**
 * Answer `bytes` with `headers`: `206` with the asked range, `416` naming the
 * file's size for a range past its end, else `200` with the whole file. Every
 * answer says `Accept-Ranges: bytes`.
 */
export function rangedFileResponse(
  rangeHeader: string | undefined,
  bytes: Uint8Array,
  headers: Readonly<Record<string, string>>
): Response {
  const size = bytes.byteLength
  const range = parseByteRange(rangeHeader, size)
  const base = { ...headers, 'Accept-Ranges': 'bytes' }
  if (range.kind === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { ...base, 'Content-Range': unsatisfiedContentRangeOf(size) },
    })
  }
  if (range.kind === 'range') {
    return new Response(Uint8Array.from(bytes.subarray(range.start, range.end + 1)), {
      status: 206,
      headers: { ...base, 'Content-Range': contentRangeOf(range.start, range.end, size) },
    })
  }
  return new Response(Uint8Array.from(bytes), { status: 200, headers: base })
}
