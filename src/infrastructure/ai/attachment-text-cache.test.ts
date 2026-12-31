/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeAttachmentTextCache } from './attachment-text-cache'

const encoder = new TextEncoder()

const file = (text: string) => ({ mediaType: 'text/plain', bytes: encoder.encode(text) })

/** A parser that counts its calls and answers the bytes as text. */
const countingParser = () => {
  const calls = { count: 0 }
  const extract = async (input: { readonly mediaType: string; readonly bytes: Uint8Array }) => {
    calls.count += 1
    return input.mediaType === 'image/png' ? undefined : new TextDecoder().decode(input.bytes)
  }
  return { calls, extract }
}

describe('attachment text cache', () => {
  test('parses a file once across turns, keyed by its content', async () => {
    const { calls, extract } = countingParser()
    const cache = makeAttachmentTextCache(extract)
    const pdf = { mediaType: 'application/pdf', bytes: encoder.encode('quarterly report') }
    expect(await cache.extract(pdf)).toBe('quarterly report')
    expect(await cache.extract(pdf)).toBe('quarterly report')
    expect(await cache.extract({ ...pdf, bytes: encoder.encode('quarterly report') })).toBe(
      'quarterly report'
    )
    expect(calls.count).toBe(1)
  })

  test('different content or a different type is parsed on its own', async () => {
    const { calls, extract } = countingParser()
    const cache = makeAttachmentTextCache(extract)
    await cache.extract({ mediaType: 'application/pdf', bytes: encoder.encode('a') })
    await cache.extract({ mediaType: 'application/pdf', bytes: encoder.encode('b') })
    await cache.extract({ mediaType: 'text/plain', bytes: encoder.encode('a') })
    expect(calls.count).toBe(3)
  })

  test('a file with no text is not kept', async () => {
    const { calls, extract } = countingParser()
    const cache = makeAttachmentTextCache(extract)
    const image = { mediaType: 'image/png', bytes: encoder.encode('png') }
    await cache.extract(image)
    await cache.extract(image)
    expect(calls.count).toBe(2)
    expect(cache.size()).toBe(0)
  })

  test('stays within its entry and character bounds, least recently used out first', async () => {
    const { calls, extract } = countingParser()
    const cache = makeAttachmentTextCache(extract, { maxEntries: 2, maxTotalCharacters: 10 })
    await cache.extract(file('aaa'))
    await cache.extract(file('bbb'))
    await cache.extract(file('aaa')) // touch: bbb is now the oldest
    await cache.extract(file('ccc')) // evicts bbb
    expect(cache.size()).toBe(2)
    await cache.extract(file('aaa'))
    expect(calls.count).toBe(3)
    await cache.extract(file('bbb'))
    expect(calls.count).toBe(4)
    await cache.extract(file('x'.repeat(11))) // larger than the whole budget: never kept
    expect(cache.size()).toBe(2)
  })
})
