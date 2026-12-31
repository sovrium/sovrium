/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyImageTransform } from './apply-image-transform'
import { MAX_SOURCE_IMAGE_PIXELS } from './bun-image'

/** One PNG chunk: length, type, data and the CRC over type + data. */
const pngChunk = (type: string, data: Uint8Array): Uint8Array => {
  const typed = new Uint8Array([...new TextEncoder().encode(type), ...data])
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(typed, 4)
  view.setUint32(8 + data.length, Bun.hash.crc32(typed))
  return out
}

/** A PNG whose header declares `width` x `height`, with no pixel data behind it. */
const headerOnlyPng = (width: number, height: number): Uint8Array => {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 2], 8) // bit depth 8, truecolour
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IEND', new Uint8Array(0)),
  ]
  return new Uint8Array(parts.flatMap((part) => [...part]))
}

describe('applyImageTransform: failures', () => {
  test('bytes that are no image are reported as undecodable', async () => {
    const outcome = await applyImageTransform(new TextEncoder().encode('not-a-png'), {
      width: 200,
      fit: 'inside',
    })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toBe('undecodable')
  })

  test('an oversized source carries its declared size and the limit as numbers', async () => {
    const outcome = await applyImageTransform(headerOnlyPng(16_000, 16_000), {
      width: 200,
      fit: 'inside',
      format: 'png',
    })
    expect(outcome.ok).toBe(false)
    if (outcome.ok || outcome.reason !== 'too-large') {
      throw new Error(`expected a too-large failure, got ${JSON.stringify(outcome)}`)
    }
    expect(outcome.width).toBe(16_000)
    expect(outcome.height).toBe(16_000)
    expect(outcome.pixelLimit).toBe(MAX_SOURCE_IMAGE_PIXELS)
  })
})
