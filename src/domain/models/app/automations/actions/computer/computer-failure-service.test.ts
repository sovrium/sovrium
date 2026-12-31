/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COMPUTER_FAILURE_CODES,
  computerFailureMessage,
  computerOsName,
  isComputerFailureCode,
  isRetryableComputerFailure,
} from './computer-failure-service'

describe('COMPUTER_FAILURE_CODES', () => {
  test('is the closed list of twelve', () => {
    expect(COMPUTER_FAILURE_CODES).toHaveLength(12)
    expect(isComputerFailureCode('text_too_large')).toBe(true)
    expect(isComputerFailureCode('computer_broken')).toBe(false)
    expect(isComputerFailureCode(42)).toBe(false)
  })
})

describe('computerFailureMessage', () => {
  test('starts every message with its code', () => {
    expect(computerFailureMessage('computer_rate_limited', 'ten a minute')).toBe(
      'computer_rate_limited: ten a minute'
    )
    expect(computerFailureMessage('computer_rate_limited', 'computer_rate_limited: ten')).toBe(
      'computer_rate_limited: ten'
    )
    expect(computerFailureMessage('computer_unavailable', '')).toStartWith('computer_unavailable: ')
  })

  test('never shows an absolute path', () => {
    const message = computerFailureMessage(
      'computer_unsupported',
      'no adapter at /usr/local/bin/x, nor in C:\\Tools\\x.exe'
    )
    expect(message).not.toContain('/usr/local')
    expect(message).not.toContain('C:\\Tools')
    expect(message).toContain('(a path)')
  })
})

describe('isRetryableComputerFailure', () => {
  test('retries a silent desktop app and a rate limit', () => {
    expect(isRetryableComputerFailure('computer_unavailable')).toBe(true)
    expect(isRetryableComputerFailure('computer_rate_limited')).toBe(true)
  })

  test('never retries what answers the same on every try', () => {
    expect(isRetryableComputerFailure('computer_unsupported')).toBe(false)
    expect(isRetryableComputerFailure('computer_permission_denied')).toBe(false)
    expect(isRetryableComputerFailure('text_too_large')).toBe(false)
  })
})

describe('computerOsName', () => {
  test('names the systems as a person reads them', () => {
    expect(computerOsName('darwin')).toBe('macos')
    expect(computerOsName('win32')).toBe('windows')
    expect(computerOsName('linux')).toBe('linux')
  })
})
