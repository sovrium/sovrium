/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ConfigWriteFromString, configWriteIsOn, writeModeLines } from './mcp-write-mode'

describe('configWriteIsOn', () => {
  test('is on for the three true spellings and for files, off for anything else', () => {
    for (const value of ['1', 'true', 'TRUE', 'files']) expect(configWriteIsOn(value)).toBe(true)
    for (const value of [undefined, '', '0', 'false', 'FILES', 'yes']) {
      expect(configWriteIsOn(value)).toBe(false)
    }
  })
})

describe('ConfigWriteFromString', () => {
  test('decodes files as on, and refuses a value outside the list', () => {
    expect(Schema.decodeSync(ConfigWriteFromString)('files')).toBe(true)
    expect(Schema.decodeSync(ConfigWriteFromString)('0')).toBe(false)
    expect(() => Schema.decodeUnknownSync(ConfigWriteFromString)('yes')).toThrow()
  })
})

describe('writeModeLines', () => {
  test('a true value is told the whole-file tools leave the default list, and how to keep them', () => {
    const lines = writeModeLines('1')
    expect(lines[0]).toContain('MCP_CONFIG_WRITE=1')
    expect(lines[1]).toMatch(/next release/)
    expect(lines[1]).toContain('MCP_CONFIG_WRITE=files')
  })

  test('files is told nothing more than that the writes are on', () => {
    expect(writeModeLines('files')).toEqual([
      '[mcp] config write tools ENABLED (MCP_CONFIG_WRITE=files).',
    ])
  })
})
