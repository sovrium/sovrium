/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  bucketIdForName,
  declaredBucketNames,
  isSystemBucketName,
  SYSTEM_BUCKET_ID,
  SYSTEM_BUCKET_NAME,
} from './bucket-identity'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('bucketIdForName', () => {
  test('the built-in system bucket keeps its published id', () => {
    expect(bucketIdForName(SYSTEM_BUCKET_NAME)).toBe(SYSTEM_BUCKET_ID)
  })

  test('default is an ordinary name, with a derived id', () => {
    expect(bucketIdForName('default')).not.toBe(SYSTEM_BUCKET_ID)
    expect(bucketIdForName('default')).toMatch(UUID_RE)
  })

  test('is stable across calls — dashboard links stay bookmarkable', () => {
    expect(bucketIdForName('avatars')).toBe(bucketIdForName('avatars'))
  })

  test('distinct names get distinct ids', () => {
    const ids = new Set(['avatars', 'documents', 'exports'].map(bucketIdForName))
    expect(ids.size).toBe(3)
  })

  test('emits a v4-shaped UUID, as the response schema requires', () => {
    expect(bucketIdForName('avatars')).toMatch(UUID_RE)
    expect(bucketIdForName('a-very-long-bucket-name-with-hyphens')).toMatch(UUID_RE)
  })
})

describe('declaredBucketNames', () => {
  test('an app that declares no buckets still exposes the built-in system one', () => {
    expect(declaredBucketNames(undefined)).toEqual([SYSTEM_BUCKET_NAME])
    expect(declaredBucketNames([])).toEqual([SYSTEM_BUCKET_NAME])
  })

  test('the system bucket leads, then every declaration in order', () => {
    expect(
      declaredBucketNames([{ name: 'avatars' }, { name: 'documents' }, { name: 'exports' }])
    ).toEqual([SYSTEM_BUCKET_NAME, 'avatars', 'documents', 'exports'])
  })

  test('the system bucket appears exactly once', () => {
    const names = declaredBucketNames([{ name: 'avatars' }])
    expect(names.filter((name) => name === SYSTEM_BUCKET_NAME)).toHaveLength(1)
  })
})

describe('isSystemBucketName', () => {
  test('identifies the reserved name and nothing else', () => {
    expect(isSystemBucketName(SYSTEM_BUCKET_NAME)).toBe(true)
    expect(isSystemBucketName('default')).toBe(false)
    expect(isSystemBucketName('system-files')).toBe(false)
  })
})
