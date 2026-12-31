/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  currentFieldKeyId,
  encryptFieldValue,
  isFieldEnvelope,
  plaintextRows,
  readStoredWriteOnlyValue,
  sealWrittenValue,
} from './field-encrypt'

/**
 * The envelope of ADR-060: its shape, its binding to the table and field ids,
 * and every way a stored value fails to read. `SOVRIUM_ENCRYPTION_KEY` is
 * supplied so the derivation never provisions a key file (see `ip-hash.test.ts`).
 */

const ROOT_SECRET_ENV = 'SOVRIUM_ENCRYPTION_KEY'
const savedRootSecret = process.env[ROOT_SECRET_ENV]

beforeAll(() => {
  process.env[ROOT_SECRET_ENV] = 'field-encrypt-unit-test-root-secret-0123456789'
})

afterAll(() => {
  if (savedRootSecret === undefined) delete process.env[ROOT_SECRET_ENV]
  else process.env[ROOT_SECRET_ENV] = savedRootSecret
})

const SECRET = 'postgres://atelier:Vq7Lw2Kp9Rt4Xz@db-2.internal:5432/atelier'
const column = { encrypted: true, tableId: '7', fieldId: '2' } as const
const migrating = { ...column, encrypted: 'migrating' } as const
const plain = { ...column, encrypted: undefined }

describe('encryptFieldValue', () => {
  test('writes sovenc:v1, the key fingerprint, then three base64url parts', () => {
    const envelope = encryptFieldValue(SECRET, column)
    expect(envelope).toMatch(/^sovenc:v1:[0-9a-f]{16}:[\w-]+:[\w-]+:[\w-]+$/)
    expect(envelope.split(':')[2]).toBe(currentFieldKeyId())
    expect(envelope).not.toContain(SECRET)
  })

  test('is random per write', () => {
    expect(encryptFieldValue(SECRET, column)).not.toBe(encryptFieldValue(SECRET, column))
  })
})

describe('readStoredWriteOnlyValue', () => {
  test('reads an envelope back as its plaintext', () => {
    expect(readStoredWriteOnlyValue(encryptFieldValue(SECRET, column), column)).toEqual({
      kind: 'value',
      value: SECRET,
    })
  })

  test('refuses an envelope bound to another field or another table (AAD mismatch)', () => {
    const envelope = encryptFieldValue(SECRET, column)
    expect(readStoredWriteOnlyValue(envelope, { ...column, fieldId: '3' })).toEqual({
      kind: 'failed',
      reason: 'tag',
    })
    expect(readStoredWriteOnlyValue(envelope, { ...column, tableId: '8' })).toEqual({
      kind: 'failed',
      reason: 'tag',
    })
  })

  test('refuses an envelope naming another key, before any cipher runs', () => {
    const [head, version, , ...rest] = encryptFieldValue(SECRET, column).split(':')
    const otherKey = [head, version, '0123456789abcdef', ...rest].join(':')
    expect(readStoredWriteOnlyValue(otherKey, column)).toEqual({ kind: 'failed', reason: 'key' })
  })

  test('refuses a tampered tag, a change in its last character included', () => {
    const envelope = encryptFieldValue(SECRET, column)
    const last = envelope.slice(-1)
    // The last base64url character of a 16-byte tag carries unused low bits: a
    // lenient decoder reads 'A' and 'B' there as the same tag.
    const tampered = `${envelope.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`
    expect(readStoredWriteOnlyValue(tampered, column)).toEqual({ kind: 'failed', reason: 'tag' })
    const flipped = `${envelope.slice(0, -2)}${envelope.at(-2) === 'x' ? 'y' : 'x'}${last}`
    expect(readStoredWriteOnlyValue(flipped, column)).toEqual({ kind: 'failed', reason: 'tag' })
  })

  test('refuses a tampered envelope even in a migrating or unflagged field', () => {
    const envelope = encryptFieldValue(SECRET, column)
    const tampered = `${envelope.slice(0, -1)}${envelope.endsWith('A') ? 'B' : 'A'}`
    expect(readStoredWriteOnlyValue(tampered, migrating)).toEqual({ kind: 'failed', reason: 'tag' })
    expect(readStoredWriteOnlyValue(tampered, plain)).toEqual({ kind: 'failed', reason: 'tag' })
  })

  test('reads legacy plaintext while migrating or unflagged, refuses it under true', () => {
    expect(readStoredWriteOnlyValue(SECRET, migrating)).toEqual({ kind: 'value', value: SECRET })
    expect(readStoredWriteOnlyValue(SECRET, plain)).toEqual({ kind: 'value', value: SECRET })
    expect(readStoredWriteOnlyValue(SECRET, column)).toEqual({
      kind: 'failed',
      reason: 'plaintext',
    })
  })

  test('decrypts a well-formed envelope in a field without the flag', () => {
    expect(readStoredWriteOnlyValue(encryptFieldValue(SECRET, column), plain)).toEqual({
      kind: 'value',
      value: SECRET,
    })
  })

  test('returns NULL and the empty string as they are, whatever the mode', () => {
    expect(readStoredWriteOnlyValue(null, column)).toEqual({ kind: 'value', value: null })
    expect(readStoredWriteOnlyValue('', column)).toEqual({ kind: 'value', value: '' })
  })
})

describe('lookalike plaintext', () => {
  const lookalike = 'sovenc:v1:0123456789abcdef:not-an-envelope:typed-by-a-person'

  test('is not taken for an envelope', () => {
    expect(isFieldEnvelope(lookalike)).toBe(false)
  })

  test('is encrypted on write and reads back exactly as typed', () => {
    const sealed = sealWrittenValue(lookalike, column)
    expect(sealed).not.toBe(lookalike)
    expect(isFieldEnvelope(sealed)).toBe(true)
    expect(readStoredWriteOnlyValue(sealed, column)).toEqual({ kind: 'value', value: lookalike })
  })

  test('a real envelope typed as a value is encrypted again, and reads back as typed', () => {
    const typed = encryptFieldValue('inner', column)
    const sealed = sealWrittenValue(typed, column)
    expect(readStoredWriteOnlyValue(sealed, column)).toEqual({ kind: 'value', value: typed })
  })
})

describe('sealWrittenValue', () => {
  test('leaves a column without the flag, NULL and the empty string alone', () => {
    expect(sealWrittenValue(SECRET, plain)).toBe(SECRET)
    expect(sealWrittenValue(SECRET, undefined)).toBe(SECRET)
    expect(sealWrittenValue(null, column)).toBeNull()
    expect(sealWrittenValue('', column)).toBe('')
  })

  test('refuses a structure rather than store it as plaintext', () => {
    expect(() => sealWrittenValue({ en: SECRET }, column)).toThrow()
  })
})

describe('plaintextRows', () => {
  // Shaped exactly like an envelope (head, 16-hex key id, 12-byte iv, ciphertext,
  // 16-byte tag), but typed by a person: it opens under no key.
  const shapedLookalike = `sovenc:v1:${'0'.repeat(16)}:${'A'.repeat(16)}:AAAA:${'A'.repeat(22)}`

  test('decrypts the envelopes of the columns it is given, and leaves the other columns alone', () => {
    const rows = [{ id: 1, secret: encryptFieldValue(SECRET, column), title: 'kept' }]
    expect(plaintextRows(rows, new Map([['secret', column]]))).toEqual({
      kind: 'rows',
      rows: [{ id: 1, secret: SECRET, title: 'kept' }],
    })
  })

  test('on a field without encrypted, still decrypts an envelope this instance wrote (a rolled-back flag)', () => {
    const rows = [{ id: 1, secret: encryptFieldValue(SECRET, plain) }]
    expect(plaintextRows(rows, new Map([['secret', plain]]))).toEqual({
      kind: 'rows',
      rows: [{ id: 1, secret: SECRET }],
    })
  })

  test('on a field without encrypted, a typed value shaped like an envelope reads as typed, never failing the read', () => {
    expect(isFieldEnvelope(shapedLookalike)).toBe(true)
    const rows = [
      { id: 1, secret: shapedLookalike },
      { id: 2, secret: 'plain' },
    ]
    expect(plaintextRows(rows, new Map([['secret', plain]]))).toEqual({ kind: 'rows', rows })
  })

  test('on a field declaring encrypted, the same value fails the read, naming the field', () => {
    const rows = [{ id: 1, secret: shapedLookalike }]
    expect(plaintextRows(rows, new Map([['secret', migrating]]))).toEqual({
      kind: 'failed',
      field: 'secret',
      reason: 'key',
    })
  })

  test('the strict reading the migration uses keeps failing on it, field flag or not', () => {
    expect(readStoredWriteOnlyValue(shapedLookalike, plain).kind).toBe('failed')
  })
})
