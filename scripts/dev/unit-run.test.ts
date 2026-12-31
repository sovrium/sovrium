/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { splitArgs } from './unit-run'

describe('splitArgs', () => {
  test('takes --workers in both spellings and forwards the rest', () => {
    expect(splitArgs(['--workers', '3', '--bail'])).toEqual({ workers: '3', rest: ['--bail'] })
    expect(splitArgs(['--workers=5'])).toEqual({ workers: '5', rest: [] })
    expect(splitArgs([])).toEqual({ workers: undefined, rest: [] })
  })

  test('forwards everything after `--` verbatim, even a --workers', () => {
    expect(splitArgs(['--', '--workers', '9', '-t', 'x'])).toEqual({
      workers: undefined,
      rest: ['--workers', '9', '-t', 'x'],
    })
  })

  test('a dangling --workers reads as empty, which the resolver then treats as unset', () => {
    expect(splitArgs(['--workers'])).toEqual({ workers: '', rest: [] })
  })
})
