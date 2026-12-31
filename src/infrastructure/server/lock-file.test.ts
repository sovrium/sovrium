/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isProcessRunning } from './lock-file'

const failingWith = (code: string) => () => {
  throw Object.assign(new Error(code), { code })
}

describe('isProcessRunning', () => {
  test('a process that answers is running', () => {
    expect(isProcessRunning(42, () => true)).toBe(true)
  })

  test('no such process is not running', () => {
    expect(isProcessRunning(42, failingWith('ESRCH'))).toBe(false)
  })

  test("another account's process is running", () => {
    expect(isProcessRunning(42, failingWith('EPERM'))).toBe(true)
  })

  test('this process is running', () => {
    expect(isProcessRunning(process.pid)).toBe(true)
  })
})
