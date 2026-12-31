/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_MAX_UNDO_BYTES,
  DEFAULT_MAX_UNDO_WRITES,
  parseSovriumAutomationMaxUndoBytes,
  parseSovriumAutomationMaxUndoWrites,
  resolveAutomationUndoBounds,
  undoBytesBoundError,
  undoWritesBoundError,
} from './automation-undo-bounds'

describe('automation undo bounds', () => {
  test('unset or blank reads as the defaults', () => {
    expect(parseSovriumAutomationMaxUndoWrites({})).toBe(DEFAULT_MAX_UNDO_WRITES)
    expect(parseSovriumAutomationMaxUndoBytes({ SOVRIUM_AUTOMATION_MAX_UNDO_BYTES: ' ' })).toBe(
      DEFAULT_MAX_UNDO_BYTES
    )
  })

  test('a whole number in range is read', () => {
    expect(parseSovriumAutomationMaxUndoWrites({ SOVRIUM_AUTOMATION_MAX_UNDO_WRITES: '5' })).toBe(5)
    expect(parseSovriumAutomationMaxUndoBytes({ SOVRIUM_AUTOMATION_MAX_UNDO_BYTES: '2048' })).toBe(
      2048
    )
  })

  test('a value out of range or malformed refuses the boot, naming the variable', () => {
    expect(() =>
      parseSovriumAutomationMaxUndoWrites({ SOVRIUM_AUTOMATION_MAX_UNDO_WRITES: '0' })
    ).toThrow('SOVRIUM_AUTOMATION_MAX_UNDO_WRITES')
    expect(() =>
      parseSovriumAutomationMaxUndoWrites({ SOVRIUM_AUTOMATION_MAX_UNDO_WRITES: '100001' })
    ).toThrow('100001')
    expect(() =>
      parseSovriumAutomationMaxUndoBytes({ SOVRIUM_AUTOMATION_MAX_UNDO_BYTES: '10MB' })
    ).toThrow('SOVRIUM_AUTOMATION_MAX_UNDO_BYTES')
  })

  test('a run under way falls back to the defaults instead of throwing', () => {
    expect(resolveAutomationUndoBounds({ SOVRIUM_AUTOMATION_MAX_UNDO_WRITES: 'x' })).toEqual({
      writes: DEFAULT_MAX_UNDO_WRITES,
      bytes: DEFAULT_MAX_UNDO_BYTES,
    })
    expect(resolveAutomationUndoBounds({ SOVRIUM_AUTOMATION_MAX_UNDO_WRITES: '3' }).writes).toBe(3)
  })

  test('the refusals name the table and the variable', () => {
    expect(undoWritesBoundError('stock', 3)).toContain('SOVRIUM_AUTOMATION_MAX_UNDO_WRITES')
    expect(undoBytesBoundError('stock', 2048)).toContain('stock')
  })
})
