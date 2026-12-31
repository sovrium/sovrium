/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import {
  bucketBindingMatches,
  bucketBindingPermitsWrite,
  bucketColumnValue,
  payloadSizeOf,
  payloadWithinOf,
} from './bytea-adapter'

/**
 * The read predicate and the write predicate treat `UNATTRIBUTED_BUCKET` in
 * OPPOSITE ways, and that asymmetry is the whole point rather than an
 * inconsistency — so it is pinned here explicitly. On a read it is a waiver
 * ("I have no bucket concept"); on a write it is the concrete NULL value the
 * row will carry, and so it must be compared like any other value.
 */
describe('bucketColumnValue', () => {
  test('a named bucket is stored verbatim', () => {
    expect(bucketColumnValue('invoices')).toBe('invoices')
  })

  test('an unattributed write stores SQL NULL, never a guessed name', () => {
    expect(bucketColumnValue(UNATTRIBUTED_BUCKET)).toBeNull()
  })
})

describe('bucketBindingMatches (READ)', () => {
  test('a named bucket matches only its own recorded binding', () => {
    expect(bucketBindingMatches('invoices', 'invoices')).toBe(true)
    expect(bucketBindingMatches('uploads', 'invoices')).toBe(false)
  })

  test('a recorded NULL matches no named bucket — fail closed', () => {
    expect(bucketBindingMatches('uploads', null)).toBe(false)
  })

  test('unattributed waives the comparison and needs no row', () => {
    expect(bucketBindingMatches(UNATTRIBUTED_BUCKET, 'invoices')).toBe(true)
    expect(bucketBindingMatches(UNATTRIBUTED_BUCKET, null)).toBe(true)
    expect(bucketBindingMatches(UNATTRIBUTED_BUCKET, undefined)).toBe(true)
  })
})

describe('bucketBindingPermitsWrite (WRITE)', () => {
  test('a key nobody owns yet can be created by anyone', () => {
    expect(bucketBindingPermitsWrite('uploads', undefined)).toBe(true)
    expect(bucketBindingPermitsWrite(UNATTRIBUTED_BUCKET, undefined)).toBe(true)
  })

  test('re-uploading over your OWN bucket key stays permitted', () => {
    expect(bucketBindingPermitsWrite('invoices', 'invoices')).toBe(true)
  })

  test('writing over ANOTHER bucket key is refused — the rebind', () => {
    expect(bucketBindingPermitsWrite('uploads', 'invoices')).toBe(false)
  })

  test('an unattributed write may not silently clear a real binding', () => {
    // The destructive direction the read predicate's waiver does NOT cover:
    // clearing `invoices` to NULL would not expose the object, it would make it
    // dark under fail-closed reads, and replace its bytes across the boundary.
    expect(bucketBindingPermitsWrite(UNATTRIBUTED_BUCKET, 'invoices')).toBe(false)
  })

  test('a legacy NULL row is claimable only by another unattributed write', () => {
    expect(bucketBindingPermitsWrite('uploads', null)).toBe(false)
    expect(bucketBindingPermitsWrite(UNATTRIBUTED_BUCKET, null)).toBe(true)
  })
})

describe('payloadSizeOf (the bytea answer to statObject)', () => {
  test('a payload row reports its length', () => {
    expect(payloadSizeOf([{ size: 12 }])).toBe(12)
    expect(payloadSizeOf([{ size: '104857600' }])).toBe(104_857_600)
  })

  test('no payload row means nothing is stored under the key', () => {
    expect(payloadSizeOf([])).toBeUndefined()
    expect(payloadSizeOf([{ size: null }])).toBeUndefined()
  })
})

describe('payloadWithinOf (bounded read)', () => {
  test('a payload the database sent is answered as bytes', () => {
    const read = payloadWithinOf({ size: 3, content: new Uint8Array([1, 2, 3]) })
    expect(read === undefined ? undefined : [...read]).toEqual([1, 2, 3])
  })

  test('a payload the database held back as past the cap is no bytes', () => {
    expect(payloadWithinOf({ size: 5_000_000, content: null })).toBeUndefined()
  })
})
