/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { otherSheetNotes } from './other-sheets-service'

describe('otherSheetNotes', () => {
  test('names each sheet, in file order, with how to bring it in', () => {
    expect(otherSheetNotes(['Quotes', 'Notes 2026'])).toEqual([
      {
        domain: 'tables',
        source: 'Quotes',
        kind: 'other',
        reason:
          'The sheet "Quotes" was not imported: only the first sheet of a file is. Save it as a file of its own, then import that file.',
      },
      {
        domain: 'tables',
        source: 'Notes 2026',
        kind: 'other',
        reason:
          'The sheet "Notes 2026" was not imported: only the first sheet of a file is. Save it as a file of its own, then import that file.',
      },
    ])
    expect(otherSheetNotes([])).toEqual([])
  })

  test('a name can neither drive the terminal, forge a line nor flood the report', () => {
    const [driven, long] = otherSheetNotes(['\u001b[2JQuotes\n  Wrote app.yaml.', 'a'.repeat(5000)])
    expect(driven?.source).toBe('\\x1b[2JQuotes\\x0a  Wrote app.yaml.')
    expect(driven?.reason).toStartWith('The sheet "\\x1b[2JQuotes\\x0a  Wrote app.yaml." was not')
    expect(long?.source).toBe(`${'a'.repeat(63)}…`)
  })

  test('past sixty sheets, the others are counted in one line', () => {
    const names = Array.from({ length: 75 }, (_unused, index) => `Week ${String(index + 1)}`)
    expect(otherSheetNotes(names.slice(0, 60))).toHaveLength(60)
    const notes = otherSheetNotes(names)
    expect(notes).toHaveLength(61)
    expect(notes.at(-2)?.source).toBe('Week 60')
    expect(notes.at(-1)).toEqual({
      domain: 'tables',
      source: 'Other sheets',
      kind: 'other',
      reason:
        'Sheets not named here that were not imported either: 15. Save each one as a file of its own, then import that file.',
    })
  })
})
