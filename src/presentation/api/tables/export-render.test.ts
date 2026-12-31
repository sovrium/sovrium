/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  boundedUtf8,
  csvLines,
  csvText,
  exportFileName,
  jsonText,
  workbookBytes,
  workbookGrid,
} from './export-render'
import type { ExportRows } from './export-read'
import type { Table } from '@/domain/models/app'

const table = {
  id: 2,
  name: 'Workshop Registrations',
  fields: [
    { id: 1, name: 'attendee', type: 'single-line-text' },
    { id: 2, name: 'seats', type: 'integer' },
    { id: 3, name: 'registered_on', type: 'date' },
    { id: 4, name: 'internal_note', type: 'single-line-text' },
  ],
} as unknown as Table

const rowsOf = (overrides: Partial<ExportRows> = {}): ExportRows => ({
  table,
  records: [
    { id: 1, fields: { attendee: 'Ana Lopes', seats: 2, registered_on: '2026-11-02' } },
    { id: 2, fields: { attendee: '=HYPERLINK("x")', seats: '-3', registered_on: null } },
  ],
  tableFieldNames: ['attendee', 'seats', 'registered_on'],
  withheld: new Set(['internal_note']),
  languages: new Map(),
  visibleFields: ['attendee', 'seats', 'registered_on', 'internal_note'],
  truncated: false,
  admitsNoRow: false,
  ...overrides,
})

describe('csvText', () => {
  test("writes the view's columns, never a withheld one, one line per record", () => {
    expect(csvLines(rowsOf())[0]).toBe('attendee,seats,registered_on\n')
    expect(csvText(rowsOf())).not.toContain('internal_note')
  })

  test('neutralises a cell a spreadsheet would run as a formula, and leaves a number as is', () => {
    const [, , formula] = csvLines(rowsOf())
    expect(formula?.startsWith('"\'=HYPERLINK') || formula?.startsWith("'=")).toBe(true)
    expect(formula).toContain(',-3,')
  })

  test('a row rule admitting no row still writes every readable column', () => {
    expect(csvText(rowsOf({ records: [], admitsNoRow: true }))).toBe(
      'attendee,seats,registered_on\n'
    )
  })

  test('is the same bytes for the same rows, whichever route asks', () => {
    expect(csvText(rowsOf())).toBe(csvText(rowsOf()))
  })
})

describe('a link in a file', () => {
  const contacts = {
    id: 3,
    name: 'contacts',
    fields: [
      { id: 1, name: 'full_name', type: 'single-line-text' },
      { id: 2, name: 'company', type: 'relationship', relatedTable: 'companies' },
      { id: 3, name: 'groups', type: 'relationship', relatedTable: 'groups' },
    ],
  } as unknown as Table
  const linked = (records: ExportRows['records']): ExportRows =>
    rowsOf({
      table: contacts,
      records,
      tableFieldNames: ['full_name', 'company', 'groups'],
      withheld: new Set(),
      visibleFields: undefined,
    })
  const named = linked([
    {
      id: 1,
      fields: { full_name: 'Maren Holt', company: '29', groups: ['4', '7'] },
      _display: { company: 'Halden Print, Leeds', groups: ['Press', 'North'] },
    },
  ])

  test('to one record is written as its name, and to several as their names', () => {
    expect(csvLines(named)[1]).toBe('Maren Holt,"Halden Print, Leeds","Press, North"\n')
    expect(workbookGrid(named).cells[0]).toEqual([
      'Maren Holt',
      'Halden Print, Leeds',
      'Press, North',
    ])
  })

  test('keeps its key when no name was resolved for the reader, and is empty when it points at nothing', () => {
    const rows = linked([
      { id: 1, fields: { full_name: 'Maren Holt', company: '29', groups: [] } },
      { id: 2, fields: { full_name: 'Wren Hallam', company: null, groups: [] } },
    ])
    expect(csvLines(rows).slice(1)).toEqual(['Maren Holt,29,\n', 'Wren Hallam,,\n'])
  })

  test('is neutralised when the name it points at would run as a formula', () => {
    const rows = linked([
      { id: 1, fields: { company: '29' }, _display: { company: '=HYPERLINK("x")' } },
    ])
    expect(csvText(rows)).toContain(`"'=HYPERLINK(""x"")"`)
  })

  test('keeps its ids in JSON', () => {
    expect(JSON.parse(jsonText(named))).toEqual([
      { id: 1, full_name: 'Maren Holt', company: '29', groups: ['4', '7'] },
    ])
  })
})

describe('workbookGrid', () => {
  test('types numbers as numbers and days as dates', () => {
    const { header, cells } = workbookGrid(rowsOf())
    expect(header).toEqual(['attendee', 'seats', 'registered_on'])
    expect(cells[0]).toEqual(['Ana Lopes', 2, new Date('2026-11-02T00:00:00Z')])
    expect(cells[1]).toEqual(['=HYPERLINK("x")', -3, undefined])
  })

  test('writes a workbook', () => {
    expect(workbookBytes(rowsOf()).length).toBeGreaterThan(0)
  })
})

describe('exportFileName', () => {
  test("names the file after the table's database name and today", () => {
    expect(exportFileName(table, 'csv')).toMatch(/^workshop_registrations-\d{4}-\d{2}-\d{2}\.csv$/)
  })
})

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so a copying writer would take over ten seconds while the correct code
 * takes a few milliseconds alone, so a second tells the two apart with load
 * headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only a copying writer does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

describe('boundedUtf8, the emailed CSV', () => {
  const MIB = 1_048_576
  /** 100,000 lines of 104 bytes: a little under 10 MiB. */
  const line = `${'x'.repeat(103)}\n`

  test('writes a 10 MiB file of 100,000 lines in linear time, byte for byte', () => {
    // A writer that copies the file so far for each line moves some 500 GB
    // over 100,000 lines, far past ten seconds; writing each line once
    // measures about thirty milliseconds.
    const lines = Array.from({ length: 100_000 }, () => line)
    const { value: file, ms } = fastestRun(() => boundedUtf8(lines, 10 * MIB))
    expect(file?.length).toBe(100_000 * 104)
    expect(new TextDecoder().decode(file?.subarray(0, 104))).toBe(line)
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })

  test('stops at the first line past the bound, so no more than the bound is ever held', () => {
    const asked = { lines: 0 }
    function* endless(): Generator<string> {
      for (;;) {
        asked.lines += 1
        yield line
      }
    }
    expect(boundedUtf8(endless(), MIB)).toBeUndefined()
    // The chunks held never pass the bound: the line that passed it is the last one read.
    expect(asked.lines).toBe(Math.floor(MIB / 104) + 1)
  })

  test('encodes characters outside ASCII once, counting their bytes against the bound', () => {
    expect(boundedUtf8(['é\n'], 3)?.length).toBe(3)
    expect(boundedUtf8(['é\n'], 2)).toBeUndefined()
  })
})
