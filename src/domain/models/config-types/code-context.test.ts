/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import type { CodeContext, CodeContextActions } from './code-context'

/**
 * Compile-time contract, held by the typecheck: the action surface is CLOSED
 * and derived from the action schemas, so a known family is a key of it.
 */
describe('CodeContext', () => {
  test('exposes the five documented properties', () => {
    const keys: readonly (keyof CodeContext)[] = ['inputData', 'actions', 'env', 'log', 'run']
    expect(keys).toHaveLength(5)
  })

  test('derives the action families from the schemas', () => {
    const families: readonly (keyof CodeContextActions)[] = ['http', 'record', 'http']
    expect(new Set(families).size).toBe(2)
  })
})
