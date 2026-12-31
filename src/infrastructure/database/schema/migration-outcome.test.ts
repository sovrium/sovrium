/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { onlyStoodAside } from './migration-outcome'

describe('onlyStoodAside', () => {
  test('a correction still waiting, and nothing else', () => {
    expect(onlyStoodAside(['as-declared', 'stood-aside'])).toBe(true)
  })

  test('a table changed beside it is a migration', () => {
    expect(onlyStoodAside(['stood-aside', 'changed'])).toBe(false)
  })

  test('no table standing aside is a migration, whatever it did', () => {
    expect(onlyStoodAside(['as-declared'])).toBe(false)
    expect(onlyStoodAside([])).toBe(false)
  })
})
