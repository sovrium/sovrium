/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  drawnRowCountOf,
  foldRepeatRows,
  maxRowsOf,
  minRowsOf,
  repeatAnswerName,
  repeatRowLines,
  rowsOf,
  withoutRepeatRows,
} from './form-repeat-service'

const group = {
  kind: 'repeat' as const,
  name: 'attendees',
  label: 'Attendees',
  table: 'attendees',
  link: 'registration',
  required: true,
  maxRows: 3,
  fields: [{ column: 'full_name' }, { column: 'email' }],
}
const form = { fields: [{ kind: 'table-field' }, group] }

describe('row bounds', () => {
  test('minRows defaults to 1 when required, maxRows to 10, never above 50', () => {
    expect(minRowsOf(group)).toBe(1)
    expect(minRowsOf({ ...group, required: false })).toBe(0)
    expect(maxRowsOf(group)).toBe(3)
    expect(maxRowsOf({ ...group, maxRows: undefined })).toBe(10)
    expect(drawnRowCountOf({ ...group, required: false }, 0)).toBe(1)
    expect(drawnRowCountOf(group, 9)).toBe(3)
    expect(repeatAnswerName('attendees', 1, 'email')).toBe('attendees.1.email')
  })
})

describe('foldRepeatRows', () => {
  test('folds page keys into rows in index order, closing gaps and dropping unknown columns', () => {
    const folded = foldRepeatRows(form, {
      team_name: 'Kiln',
      'attendees.2.full_name': 'Noah',
      'attendees.0.full_name': 'Amara',
      'attendees.0.email': 'a@x.example',
      'attendees.0.shoe_size': '42',
    })
    expect(folded).toEqual({
      team_name: 'Kiln',
      attendees: [{ full_name: 'Amara', email: 'a@x.example' }, { full_name: 'Noah' }],
    })
  })

  test('keeps a posted list, cleaned, and reads no more than one row past maxRows', () => {
    const posted = Array.from({ length: 500 }, (_, n) => ({ full_name: `M${n}`, extra: { x: 1 } }))
    const folded = foldRepeatRows(form, { attendees: posted })
    expect(rowsOf(folded['attendees'])).toHaveLength(4)
    expect(rowsOf(folded['attendees'])[0]).toEqual({ full_name: 'M0' })
  })

  test('leaves a form without groups as it is, and strips rows when asked', () => {
    const body = { a: 1 }
    expect(foldRepeatRows({ fields: [] }, body)).toBe(body)
    expect(withoutRepeatRows(form, { a: 1, attendees: [] })).toEqual({ a: 1 })
  })
})

/** An answer as text, an absent one empty. */
const text = (_question: unknown, answer: unknown) =>
  answer === undefined || answer === null ? '' : String(answer)

/** An answer behind a leading quote, as a CSV value starting like a formula is written. */
const quoted = (_question: unknown, answer: unknown) => `'${String(answer)}`

describe('repeatRowLines', () => {
  const questions = [
    { name: 'full_name', label: 'Full name' },
    { name: 'email', label: 'Email' },
  ]

  test('writes one line per row, each answer after its label, in question order', () => {
    const rows = [
      { email: 'amara@kiln.example', full_name: 'Amara Okafor' },
      { full_name: 'Leo Brandt', email: 'leo@kiln.example' },
    ]
    expect(repeatRowLines(questions, rows, text)).toEqual([
      'Full name: Amara Okafor; Email: amara@kiln.example',
      'Full name: Leo Brandt; Email: leo@kiln.example',
    ])
  })

  test('leaves out an empty answer and an empty row, and reads no list as no rows', () => {
    expect(repeatRowLines(questions, [{ full_name: 'Noah' }, {}], text)).toEqual([
      'Full name: Noah',
    ])
    expect(repeatRowLines(questions, 'not rows', text)).toEqual([])
  })

  test('writes each answer through the given writer', () => {
    expect(repeatRowLines([questions[0]!], [{ full_name: '=SUM(A1)' }], quoted)).toEqual([
      "Full name: '=SUM(A1)",
    ])
  })
})
