/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  EncryptionKeyMismatchError,
  isEncryptionKeyMismatch,
} from './encryption-key-mismatch-error'

describe('EncryptionKeyMismatchError', () => {
  test('carries its tag and message', () => {
    const error = new EncryptionKeyMismatchError({ message: 'written under another key' })
    expect(error._tag).toBe('EncryptionKeyMismatchError')
    expect(error.message).toBe('written under another key')
  })
})

describe('isEncryptionKeyMismatch', () => {
  const mismatch = new EncryptionKeyMismatchError({ message: 'key changed' })

  test('recognises the error itself', () => {
    expect(isEncryptionKeyMismatch(mismatch)).toBe(true)
  })

  test('recognises it a few cause hops down', () => {
    expect(isEncryptionKeyMismatch({ cause: { cause: mismatch } })).toBe(true)
  })

  test('stops after the bounded number of hops', () => {
    expect(isEncryptionKeyMismatch({ cause: { cause: { cause: { cause: mismatch } } } })).toBe(
      false
    )
  })

  test('rejects anything else, a self-referential chain included', () => {
    const loop: { cause?: unknown } = {}
    loop.cause = loop
    expect(isEncryptionKeyMismatch(new Error('other'))).toBe(false)
    expect(isEncryptionKeyMismatch(null)).toBe(false)
    expect(isEncryptionKeyMismatch(loop)).toBe(false)
  })
})
