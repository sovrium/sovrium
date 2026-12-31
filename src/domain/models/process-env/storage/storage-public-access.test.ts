/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  parseStoragePublicPaths,
  parseStorageDefaultAccess,
  resolveStoragePublicAccess,
  isFilePublic,
} from '@/domain/models/process-env/storage/storage-public-access'

describe('parseStoragePublicPaths', () => {
  test('returns an empty list when unset or blank', () => {
    expect(parseStoragePublicPaths(undefined)).toEqual([])
    expect(parseStoragePublicPaths('')).toEqual([])
    expect(parseStoragePublicPaths('   ')).toEqual([])
  })

  test('splits a comma-separated list and trims entries', () => {
    expect(parseStoragePublicPaths('public/, assets/ ,  media/')).toEqual([
      'public/',
      'assets/',
      'media/',
    ])
  })

  test('drops empty segments from trailing or doubled commas', () => {
    expect(parseStoragePublicPaths('public/,,')).toEqual(['public/'])
  })

  test('throws when an entry contains a glob wildcard', () => {
    expect(() => parseStoragePublicPaths('invalid*wildcard')).toThrow(/STORAGE_PUBLIC_PATHS/)
    expect(() => parseStoragePublicPaths('public/,a?b')).toThrow(/STORAGE_PUBLIC_PATHS/)
  })
})

describe('parseStorageDefaultAccess', () => {
  test('defaults to false (private) when unset or blank', () => {
    expect(parseStorageDefaultAccess(undefined)).toBe(false)
    expect(parseStorageDefaultAccess('')).toBe(false)
  })

  test('returns true for "public" (case-insensitive)', () => {
    expect(parseStorageDefaultAccess('public')).toBe(true)
    expect(parseStorageDefaultAccess('PUBLIC')).toBe(true)
  })

  test('returns false for "private"', () => {
    expect(parseStorageDefaultAccess('private')).toBe(false)
  })

  test('throws on any other value', () => {
    expect(() => parseStorageDefaultAccess('open')).toThrow(/STORAGE_DEFAULT_ACCESS/)
  })
})

describe('resolveStoragePublicAccess', () => {
  test('reads both env vars from the provided record', () => {
    const access = resolveStoragePublicAccess({
      STORAGE_PUBLIC_PATHS: 'public/',
      STORAGE_DEFAULT_ACCESS: 'public',
    })
    expect(access).toEqual({ publicPaths: ['public/'], defaultPublic: true })
  })

  test('defaults to a private, no-public-paths configuration', () => {
    expect(resolveStoragePublicAccess({})).toEqual({ publicPaths: [], defaultPublic: false })
  })
})

describe('isFilePublic', () => {
  test('is public when default access is public regardless of the key', () => {
    expect(isFilePublic({ publicPaths: [], defaultPublic: true }, 'any/key.txt')).toBe(true)
  })

  test('is public when the key starts with a configured prefix', () => {
    const access = { publicPaths: ['public/'], defaultPublic: false }
    expect(isFilePublic(access, 'public/logo.png')).toBe(true)
    expect(isFilePublic(access, 'private/secret.txt')).toBe(false)
  })

  test('is private when no prefix matches and default access is private', () => {
    expect(isFilePublic({ publicPaths: ['public/'], defaultPublic: false }, 'data.txt')).toBe(false)
  })
})
