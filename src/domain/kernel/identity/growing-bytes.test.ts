/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gatheredBytes, NO_BYTES, withPiece } from './growing-bytes'

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text)

const textOf = (pieces: readonly string[]): string =>
  new TextDecoder().decode(gatheredBytes(pieces.map(bytesOf).reduce(withPiece, NO_BYTES)))

describe('withPiece', () => {
  test('keeps the pieces in the order they came, empty ones included', () => {
    expect(textOf([])).toBe('')
    expect(textOf(['Dredging ', '', 'log', ' of the east basin'])).toBe(
      'Dredging log of the east basin'
    )
  })

  test('keeps bytes that came at once as they are', () => {
    const whole = bytesOf('Dredging log')
    expect(withPiece(NO_BYTES, whole).buffer).toBe(whole)
  })

  test('never writes into the piece it was given first', () => {
    const shared = bytesOf('abcdef')
    const first = shared.subarray(0, 3)
    withPiece(withPiece(NO_BYTES, first), bytesOf('XYZ'))
    expect(new TextDecoder().decode(shared)).toBe('abcdef')
  })

  test('holds at most twice what came, however many pieces it came in', () => {
    const count = 100_000
    const gathered = Array.from({ length: count }, (_, at) => new Uint8Array([at % 251])).reduce(
      withPiece,
      NO_BYTES
    )
    expect(gathered.length).toBe(count)
    expect(gathered.buffer.length).toBeLessThanOrEqual(2 * count)
    expect(gatheredBytes(gathered)[99_999]).toBe(99_999 % 251)
  })
})
