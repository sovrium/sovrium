/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isUnreadableSheetValue,
  listedSheetSummaryOf,
  readStoredSheetDocument,
  servedSheetDocument,
  sheetSummariesOfRow,
  sheetSummaryOf,
  withSheetsAsSummaries,
  withSheetsAsVersions,
  withSheetsServed,
} from './sheet-document-read-service'
import {
  emptySheetDocument,
  emptySheetSummary,
  SHEET_SUMMARIES_COLUMN,
  sheetCellCount,
  sheetSummaryOfStored,
  storedSheetBytes,
} from './sheet-document-service'

const STORED = {
  version: 3,
  sheets: [
    {
      id: 'sheet1',
      name: 'Costs',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 'Rent' }, B1: { v: 2400 } },
    },
    { id: 'notes', name: 'Notes', rowCount: 1000, columnCount: 26, cells: { A1: { v: 'Call' } } },
  ],
  edits: [{ version: 3, structural: false, ranges: { notes: ['A1'] } }],
}

describe('the stored document', () => {
  test('an empty column reads as one empty sheet at version 0', () => {
    expect(servedSheetDocument(null)).toEqual({
      version: 0,
      sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {} }],
    })
    expect(servedSheetDocument(undefined)).toEqual(emptySheetDocument())
    expect(servedSheetDocument('')).toEqual(emptySheetDocument())
  })

  test('any other value that is not a document is unreadable, never the empty document', () => {
    for (const broken of [
      'not json',
      '{"version":1,"sheets":"lost in a restore"}',
      { version: 2, sheets: [] },
      42,
    ]) {
      expect(readStoredSheetDocument(broken)).toBeUndefined()
      expect(isUnreadableSheetValue(broken)).toBe(true)
      expect(servedSheetDocument(broken)).toBeNull()
      expect(sheetSummaryOf(broken)).toBeNull()
    }
    expect(isUnreadableSheetValue(null)).toBe(false)
  })

  test('JSON text (SQLite) and an object (PostgreSQL) read alike, the edits log kept apart', () => {
    const fromText = readStoredSheetDocument(JSON.stringify(STORED))
    expect(readStoredSheetDocument(STORED)).toEqual(fromText)
    expect(fromText?.edits).toEqual(STORED.edits)
    expect(servedSheetDocument(STORED)).not.toHaveProperty('edits')
    expect(servedSheetDocument(STORED)?.sheets[1]?.cells).toEqual({ A1: { v: 'Call' } })
  })

  test('counts cells and weighs the stored text in UTF-8 bytes', () => {
    const stored = readStoredSheetDocument(STORED)!
    expect(sheetCellCount(stored)).toBe(3)
    expect(storedSheetBytes(stored)).toBe(new TextEncoder().encode(JSON.stringify(stored)).length)
  })

  test('the summary names each sheet and counts its cells, never a value', () => {
    const summary = sheetSummaryOf(JSON.stringify(STORED))
    expect(summary).toEqual({
      version: 3,
      cells: 3,
      bytes: new TextEncoder().encode(JSON.stringify(STORED)).length,
      sheets: [
        { id: 'sheet1', name: 'Costs', cells: 2 },
        { id: 'notes', name: 'Notes', cells: 1 },
      ],
    })
    expect(JSON.stringify(summary)).not.toContain('Rent')
    expect(sheetSummaryOf(null)).toMatchObject({ version: 0, cells: 0, bytes: 0 })
  })
})

describe('a list', () => {
  const summary = sheetSummaryOfStored(readStoredSheetDocument(STORED)!)

  test('keeps a recorded summary and summarises a document read whole', () => {
    expect(listedSheetSummaryOf(summary)).toBe(summary)
    expect(listedSheetSummaryOf(STORED)).toMatchObject({ version: 3, cells: 3 })
    expect(emptySheetSummary()).toEqual(sheetSummaryOf(null)!)
  })
})

describe('a history entry that is not a batch', () => {
  const sheets = new Set(['workbook'])

  test('holds each sheet field as its version, never its document', () => {
    const row = { id: 1, title: 'Escrow', workbook: JSON.stringify(STORED) }
    expect(withSheetsAsVersions(row, sheets)).toEqual({
      id: 1,
      title: 'Escrow',
      workbook: { version: 3 },
    })
    expect(withSheetsAsVersions({ workbook: null }, sheets)).toEqual({ workbook: { version: 0 } })
  })

  test('reads the version recorded beside the document first, under the field id', () => {
    const recorded = { '2': { version: 9, cells: 0, bytes: 0, sheets: [] } }
    const keyed = new Map([['workbook', '2']])
    expect(
      withSheetsAsVersions({ workbook: 'lost', [SHEET_SUMMARIES_COLUMN]: recorded }, keyed)
    ).toMatchObject({ workbook: { version: 9 } })
  })

  test("keeps a batch's own record and a row holding no sheet as they are", () => {
    const batch = { workbook: { fromVersion: 1, toVersion: 2, operations: [] } }
    expect(withSheetsAsVersions(batch, sheets)).toBe(batch)
    const row = { title: 'Escrow' }
    expect(withSheetsAsVersions(row, sheets)).toBe(row)
  })
})

describe('where a sheet travels', () => {
  const sheets = new Set(['workbook'])
  const row = { id: 1, title: 'Harbour', workbook: JSON.stringify(STORED) }

  test('a payload carries the summary, recorded or computed, and no summaries column', () => {
    const computed = withSheetsAsSummaries(row, sheets)
    expect(computed).toMatchObject({ id: 1, title: 'Harbour', workbook: { version: 3, cells: 3 } })
    expect(JSON.stringify(computed)).not.toContain('Rent')
    expect(JSON.stringify(computed)).not.toContain('edits')
    const recorded = { '2': { version: 5, cells: 0, bytes: 2, sheets: [] } }
    const keyed = new Map([['workbook', '2']])
    expect(withSheetsAsSummaries({ ...row, [SHEET_SUMMARIES_COLUMN]: recorded }, keyed)).toEqual({
      id: 1,
      title: 'Harbour',
      workbook: recorded['2'],
    })
    expect(sheetSummariesOfRow({ title: 'x' }, sheets)).toEqual({})
  })

  test('an export carries the document without the log of edits', () => {
    const served = withSheetsServed(row, sheets)
    expect(served['workbook']).toEqual(servedSheetDocument(STORED))
    expect(JSON.stringify(served)).not.toContain('edits')
    const plain = { title: 'x' }
    expect(withSheetsServed(plain, sheets)).toBe(plain)
  })
})
