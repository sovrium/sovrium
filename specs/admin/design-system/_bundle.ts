/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * Helpers shared by the specs that read the portable design-system bundle over
 * HTTP: the admin zip (`export.spec.ts`) and the share-reader zip
 * (`share.spec.ts`) are one bundle, so both read it the same way.
 */

/** Where an admin downloads the bundle. */
export const ZIP_PATH = '/api/admin/design-system.zip'

/** The SHA-256 of some bytes, lower-case hex. */
export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/**
 * Read every entry of a zip archive into memory, by name.
 *
 * Reads the central directory rather than walking local headers, so an entry
 * written with a data descriptor is sized correctly. Stored and deflated
 * entries are both read; the spec does not prescribe a compression method.
 */
export const readZip = (archive: Uint8Array): ReadonlyMap<string, Uint8Array> => {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  let end = archive.byteLength - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06_05_4b_50) end -= 1
  expect(end, 'the body is not a zip archive').toBeGreaterThanOrEqual(0)
  const count = view.getUint16(end + 10, true)
  let cursor = view.getUint32(end + 16, true)
  const entries = new Map<string, Uint8Array>()
  for (let index = 0; index < count; index += 1) {
    expect(view.getUint32(cursor, true)).toBe(0x02_01_4b_50)
    const method = view.getUint16(cursor + 10, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = new TextDecoder().decode(archive.subarray(cursor + 46, cursor + 46 + nameLength))
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const start = localOffset + 30 + localNameLength + localExtraLength
    const data = archive.subarray(start, start + compressedSize)
    expect([0, 8], `${name} uses an unsupported compression method`).toContain(method)
    entries.set(name, method === 0 ? data : new Uint8Array(inflateRawSync(data)))
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** Whether a bundle file is text the per-file read answers, rather than a binary one. */
export const isText = (mediaType: string): boolean =>
  mediaType.startsWith('text/') || mediaType === 'application/json'

/** Download the bundle zip as the signed-in caller, and read it. */
export const downloadBundle = async (
  request: APIRequestContext
): Promise<ReadonlyMap<string, Uint8Array>> => {
  const response = await request.get(ZIP_PATH)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/zip')
  return readZip(new Uint8Array(await response.body()))
}
