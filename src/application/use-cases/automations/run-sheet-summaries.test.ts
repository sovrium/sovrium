/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withRunSheetSummaries } from './run-sheet-summaries'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'workbook', type: 'sheet' },
      ],
    },
  ],
} as unknown as App

const document = {
  version: 3,
  sheets: [
    {
      id: 'sheet1',
      name: 'Costs',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 'Rent' }, B1: { v: 2400 } },
    },
  ],
  edits: [{ version: 3, structural: false, ranges: { sheet1: ['A1'] } }],
}

const summary = {
  version: 3,
  cells: 2,
  bytes: 120,
  sheets: [{ id: 'sheet1', name: 'Costs', cells: 2 }],
}

describe('a sheet field reaching an automation', () => {
  test('the trigger payload carries the summary, never a cell, the log or the summaries column', () => {
    const row = {
      id: '7',
      title: 'Harbour',
      workbook: document,
      _sheet_summaries: { '2': summary },
    }
    const payload = withRunSheetSummaries(app, 'budgets', row)
    expect(payload).toEqual({ id: '7', title: 'Harbour', workbook: summary })
    expect(JSON.stringify(payload)).not.toContain('Rent')
  })

  test('a step reading the record gets the same summary, at the top and under fields', () => {
    const stored = {
      id: 7,
      title: 'Harbour',
      workbook: summary,
      _sheet_summaries: { '2': summary },
    }
    // The records API's shaper serves a summary it cannot read as a document as null.
    const shaped = {
      id: '7',
      title: 'Harbour',
      workbook: null,
      fields: { title: 'Harbour', workbook: null },
    }
    const output = withRunSheetSummaries(app, 'budgets', shaped, stored)
    const trigger = withRunSheetSummaries(app, 'budgets', stored)
    expect(output['workbook']).toEqual(trigger['workbook'])
    expect((output['fields'] as Record<string, unknown>)['workbook']).toEqual(summary)
  })

  test('a field the reader may not read is not added back', () => {
    const shaped = { id: '7', title: 'Harbour', fields: { title: 'Harbour' } }
    const output = withRunSheetSummaries(app, 'budgets', shaped, { workbook: document })
    expect(output).toEqual(shaped)
  })
})
