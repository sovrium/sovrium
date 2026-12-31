/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { answeredAddressOf } from './record-drawer-values'

const signed = '/api/buckets/uploads/signed?path=a-photo.png&op=download&token=t'

describe('answeredAddressOf', () => {
  test('a private bucket file opens by the signed link answered for its key', () => {
    expect(answeredAddressOf({ key: 'a-photo.png', signedUrl: signed }, 'a-photo.png')).toBe(signed)
  })

  test('a public bucket file opens by its answered url', () => {
    const url = '/api/buckets/uploads/files/a-photo.png'
    expect(answeredAddressOf({ key: 'a-photo.png', url }, 'a-photo.png')).toBe(url)
  })

  test('a list is searched by key', () => {
    const stored = [
      { key: 'b.pdf', signedUrl: '/b' },
      { key: 'a-photo.png', signedUrl: signed },
    ]
    expect(answeredAddressOf(stored, 'a-photo.png')).toBe(signed)
  })

  test('a file the records API did not answer has no address', () => {
    expect(answeredAddressOf({ key: 'b.pdf', signedUrl: '/b' }, 'just-uploaded.pdf')).toBe(
      undefined
    )
    expect(answeredAddressOf(undefined, 'just-uploaded.pdf')).toBe(undefined)
  })
})
