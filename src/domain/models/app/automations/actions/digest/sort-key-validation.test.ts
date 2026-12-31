/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { digestSortKeyProblem } from './sort-key-validation'

describe('digestSortKeyProblem', () => {
  test('a key of the collected items is accepted, one carrying an apostrophe too', () => {
    expect(digestSortKeyProblem('priority')).toBeUndefined()
    expect(digestSortKeyProblem("owner's team")).toBeUndefined()
  })

  test('a template is left to the run, which checks the key it fills in', () => {
    expect(digestSortKeyProblem('{{trigger.data.sortBy}}')).toBeUndefined()
  })

  test('a JSON path and an empty key are refused, naming the key', () => {
    expect(digestSortKeyProblem('$.priority')).toContain('"$.priority"')
    expect(digestSortKeyProblem('')).toBeDefined()
    expect(digestSortKeyProblem('  ')).toBeDefined()
  })

  test('a "$"-prefixed key names the key to write instead, when one is left', () => {
    expect(digestSortKeyProblem('$.priority')).toEndWith('(write "priority")')
    expect(digestSortKeyProblem('$priority')).toEndWith('(write "priority")')
    expect(digestSortKeyProblem('$')).not.toContain('(write')
    expect(digestSortKeyProblem('$.')).not.toContain('(write')
  })
})
