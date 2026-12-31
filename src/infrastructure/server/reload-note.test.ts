/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseReloadNote } from './reload-note'

const now = 1_800_000_000_000
const note = (pid: number, ageMs: number) =>
  JSON.stringify({ message: 'Add the salad', pid, at: now - ageMs })

describe('parseReloadNote', () => {
  test('a note for this server, ten seconds old, is believed', () => {
    expect(parseReloadNote(note(42, 10_000), 42, now)).toBe('Add the salad')
  })

  test('a note for another server is not', () => {
    expect(parseReloadNote(note(43, 10_000), 42, now)).toBeNull()
  })

  test('a note older than 120 seconds is not', () => {
    expect(parseReloadNote(note(42, 121_000), 42, now)).toBeNull()
  })

  test('a note that cannot be read is not', () => {
    expect(parseReloadNote('{not json', 42, now)).toBeNull()
    expect(parseReloadNote('null', 42, now)).toBeNull()
    expect(parseReloadNote('[42]', 42, now)).toBeNull()
    expect(parseReloadNote(JSON.stringify({ message: 'x' }), 42, now)).toBeNull()
  })
})
