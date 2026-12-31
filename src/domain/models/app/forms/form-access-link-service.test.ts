/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answersFromLedgerData,
  draftableAnswers,
  fileFieldNames,
  formLinkExpiry,
  formLinkWindowMs,
  isFileField,
  isWithinFormLinkWindow,
  keptFileAnswers,
} from './form-access-link-service'

describe('formLinkWindowMs', () => {
  test('reads minutes, hours and days', () => {
    expect(formLinkWindowMs('30m')).toBe(30 * 60_000)
    expect(formLinkWindowMs('24h')).toBe(24 * 3_600_000)
    expect(formLinkWindowMs('14d')).toBe(14 * 86_400_000)
  })

  test('closes the link on an unreadable window', () => {
    expect(formLinkWindowMs('soon')).toBe(0)
  })
})

describe('isWithinFormLinkWindow', () => {
  const sent = Date.parse('2026-10-06T10:00:00Z')
  test('is open before the window ends and closed after', () => {
    expect(isWithinFormLinkWindow(sent, '24h', Date.parse('2026-10-07T09:59:59Z'))).toBe(true)
    expect(isWithinFormLinkWindow(sent, '24h', Date.parse('2026-10-07T10:00:00Z'))).toBe(false)
  })

  test('reports when the link stops working', () => {
    expect(new Date(formLinkExpiry(sent, '3d')).toISOString()).toBe('2026-10-09T10:00:00.000Z')
  })
})

const form = {
  fields: [
    { kind: 'table-field', column: 'organisation' },
    { kind: 'table-field', column: 'budget_file' },
    { kind: 'standalone', name: 'note', inputType: 'short-text' },
    { kind: 'standalone', name: 'scan', inputType: 'attachment' },
    { kind: 'calculation', name: 'total' },
  ],
  submitTo: { table: 'applications', mapping: { note: 'remarks' } },
}
const tables = [
  {
    name: 'applications',
    fields: [
      { name: 'organisation', type: 'single-line-text' },
      { name: 'budget_file', type: 'single-attachment' },
    ],
  },
]

describe('draftableAnswers', () => {
  test('keeps declared typed answers and drops files, calculations and unknown keys', () => {
    expect(
      draftableAnswers(form, tables, {
        organisation: 'Atelier',
        budget_file: 'x.pdf',
        note: 'later',
        scan: 'y.png',
        total: 3,
        role: 'admin',
      })
    ).toEqual({ organisation: 'Atelier', note: 'later' })
  })

  test('drops values that are not plain', () => {
    expect(draftableAnswers(form, tables, { organisation: { nested: true } })).toEqual({})
  })

  test("keeps a matrix's answer: each statement's column, or columns", () => {
    const grid = { speed: 'good', channels: ['email', 'sms'] }
    expect(draftableAnswers(form, tables, { organisation: grid })).toEqual({ organisation: grid })
  })
})

describe('answersFromLedgerData', () => {
  test('undoes the submitTo.mapping rename', () => {
    expect(answersFromLedgerData(form, { organisation: 'A', remarks: 'r' })).toEqual({
      organisation: 'A',
      note: 'r',
    })
  })
})

describe('keptFileAnswers', () => {
  test('carries a stored file into an edit that picks none, and nothing else', () => {
    expect(
      keptFileAnswers(
        form,
        tables,
        { organisation: 'A', budget_file: { url: '/f.pdf' }, scan: { url: '/s.png' } },
        { organisation: 'B', scan: { url: '/new.png' } }
      )
    ).toEqual({ budget_file: { url: '/f.pdf' } })
  })
})

describe('isFileField', () => {
  const columns = new Map([
    ['organisation', 'single-line-text'],
    ['budget_file', 'single-attachment'],
    ['annexes', 'multiple-attachments'],
  ])

  test('takes a file on an attachment input or an attachment column', () => {
    expect(
      isFileField({ kind: 'standalone', name: 'scan', inputType: 'attachment' }, columns)
    ).toBe(true)
    expect(isFileField({ kind: 'table-field', column: 'budget_file' }, columns)).toBe(true)
    expect(isFileField({ kind: 'table-field', column: 'annexes' }, columns)).toBe(true)
  })

  test('takes no file on a text field, an unknown column or any other kind', () => {
    expect(
      isFileField({ kind: 'standalone', name: 'note', inputType: 'short-text' }, columns)
    ).toBe(false)
    expect(isFileField({ kind: 'table-field', column: 'organisation' }, columns)).toBe(false)
    expect(isFileField({ kind: 'table-field', column: 'missing' }, columns)).toBe(false)
    expect(isFileField({ kind: 'signature', name: 'sign' }, columns)).toBe(false)
  })
})

describe('fileFieldNames', () => {
  test('names the submit key of every field that takes a file, and only those', () => {
    expect([...fileFieldNames(form, tables)].toSorted()).toEqual(['budget_file', 'scan'])
  })

  test('a standalone form names only its attachment inputs', () => {
    const standalone = { fields: form.fields, submitTo: {} }
    expect([...fileFieldNames(standalone, undefined)]).toEqual(['scan'])
  })
})
