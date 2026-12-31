/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MAX_TRANSFER_BYTES,
  parseSovriumAutomationMaxTransferBytes,
  resolveAutomationMaxTransferBytes,
  SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR,
} from './automation-transfer-bytes'

const env = (value: string | undefined) => ({ [SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR]: value })

describe('SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES', () => {
  test('unset or blank is 100 MiB', () => {
    expect(parseSovriumAutomationMaxTransferBytes(env(undefined))).toBe(104_857_600)
    expect(parseSovriumAutomationMaxTransferBytes(env('  '))).toBe(DEFAULT_MAX_TRANSFER_BYTES)
  })

  test('the range ends are accepted', () => {
    expect(parseSovriumAutomationMaxTransferBytes(env('1024'))).toBe(1024)
    expect(parseSovriumAutomationMaxTransferBytes(env('268435456'))).toBe(268_435_456)
  })

  test.each([['100'], ['1023'], ['268435457'], ['2147483648'], ['1e6'], ['-2048'], ['ten']])(
    '%s refuses the boot naming the variable',
    (value) => {
      expect(() => parseSovriumAutomationMaxTransferBytes(env(value))).toThrow(
        SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR
      )
    }
  )

  test('a step reads the default when the value is malformed', () => {
    expect(resolveAutomationMaxTransferBytes(env('100'))).toBe(DEFAULT_MAX_TRANSFER_BYTES)
    expect(resolveAutomationMaxTransferBytes(env('2048'))).toBe(2048)
  })
})
