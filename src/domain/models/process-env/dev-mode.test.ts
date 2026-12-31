/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isLocalDevDefault, isProductionNodeEnv } from './dev-mode'

describe('isLocalDevDefault', () => {
  test('returns true when NODE_ENV is undefined', () => {
    expect(isLocalDevDefault(undefined)).toBe(true)
  })

  test('returns true when NODE_ENV is the empty string', () => {
    expect(isLocalDevDefault('')).toBe(true)
  })

  test('returns false when NODE_ENV is explicitly "development"', () => {
    // The E2E in-process test server sets NODE_ENV=development purely to skip
    // the production CSS check — but a developer running the CLI locally leaves
    // it unset. The predicate must distinguish those cases.
    expect(isLocalDevDefault('development')).toBe(false)
  })

  test('returns false when NODE_ENV is "production"', () => {
    expect(isLocalDevDefault('production')).toBe(false)
  })

  test('returns false for any other value', () => {
    expect(isLocalDevDefault('test')).toBe(false)
    expect(isLocalDevDefault('staging')).toBe(false)
  })
})

describe('isProductionNodeEnv', () => {
  test('is true for production only', () => {
    expect(isProductionNodeEnv('production')).toBe(true)
    expect(isProductionNodeEnv('development')).toBe(false)
    expect(isProductionNodeEnv('')).toBe(false)
    expect(isProductionNodeEnv(undefined)).toBe(false)
  })
})
