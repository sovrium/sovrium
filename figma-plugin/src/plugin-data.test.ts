/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chunked,
  decodeBoard,
  decodeDrawn,
  decodeTag,
  documentEntries,
  encodeTag,
  readDocumentRecord,
} from './plugin-data'

const nodeWith = (entries: readonly (readonly [string, string])[]) => {
  const data = new Map(entries)
  return { id: '1:1', type: 'FRAME', getPluginData: (key: string) => data.get(key) ?? '' }
}

describe('the node tag', () => {
  test('is the contract tag, keys in its order, and reads back as itself', () => {
    expect(encodeTag({ type: 'card', id: 'home:/components/0' })).toBe(
      '{"id":"home:/components/0","type":"card"}'
    )
    expect(decodeTag('{"id":"home:/components/0","type":"card"}')).toEqual({
      id: 'home:/components/0',
      type: 'card',
    })
    expect(decodeTag('{"type":"badge"}')).toEqual({ type: 'badge' })
  })

  test('a tag the contract refuses reads as no tag', () => {
    expect(decodeTag('')).toBeUndefined()
    expect(decodeTag('not json')).toBeUndefined()
    expect(decodeTag('{"type":"card","extra":1}')).toBeUndefined()
    expect(decodeTag('{"id":"no-pointer","type":"card"}')).toBeUndefined()
  })
})

describe('the bookkeeping records', () => {
  test('a drawn record keeps its scalar baseline and drops anything else', () => {
    expect(
      decodeDrawn(
        '{"present":["itemSpacing"],"baseline":{"itemSpacing":0,"x":{}},"componentProperties":{"variant":"ghost"}}'
      )
    ).toEqual({
      present: ['itemSpacing'],
      baseline: { itemSpacing: 0 },
      componentProperties: { variant: 'ghost' },
    })
    expect(decodeDrawn('{"present":[1],"baseline":{}}')).toBeUndefined()
  })

  test('a board record needs its page, breakpoint and rank', () => {
    expect(decodeBoard('{"page":"home","breakpoint":"md","rank":1}')).toEqual({
      page: 'home',
      breakpoint: 'md',
      rank: 1,
    })
    expect(decodeBoard('{"page":"home"}')).toBeUndefined()
  })
})

describe('the document record', () => {
  test('is cut into chunks under the plugin-data limit, and joined back', () => {
    const exported = Array.from({ length: 2000 }, (_, index) => ({
      id: `home:/components/${index}`,
      contentHash: 'f'.repeat(64),
    }))
    const entries = documentEntries({ variables: ['light.tokens.json'], exported })
    expect(entries.length).toBeGreaterThan(3)
    expect(entries.every(([, value]) => value.length <= 30_000)).toBe(true)
    expect(readDocumentRecord(nodeWith(entries))).toEqual({
      variables: ['light.tokens.json'],
      exported,
    })
  })

  test('a damaged or missing record reads as none', () => {
    expect(readDocumentRecord(nodeWith([]))).toBeUndefined()
    expect(
      readDocumentRecord(
        nodeWith([
          ['sovrium-document', '1'],
          ['sovrium-document:0', '{"variables":[],"exported":[{"id":"x"}]}'],
        ])
      )
    ).toBeUndefined()
  })

  test('chunking keeps every character, in order', () => {
    expect(chunked('abcdefg', 3)).toEqual(['abc', 'def', 'g'])
    expect(chunked('', 3)).toEqual([''])
  })
})
