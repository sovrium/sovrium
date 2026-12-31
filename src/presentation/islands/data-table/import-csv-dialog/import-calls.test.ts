/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/constraint-violation-error'
import { partsToSend, refusalOf, sendAnswerOf } from './import-calls'
import type { ImportRow } from './types'

const rows: readonly ImportRow[] = [
  { cells: ['Ana', 'Horizon'], record: { fields: { name: 'Ana', company: 'Horizon' } } },
  { cells: ['Bo', 'Nordic'], record: { fields: { name: 'Bo', company: 'Nordic' } } },
  { cells: ['Cy', ''], record: { fields: { name: 'Cy', company: '' } } },
]

describe('partsToSend', () => {
  test('sends the rows the check lists, in its order, without the names it tied to nothing', () => {
    const sent = partsToSend(rows, {
      parts: [
        { strategy: 'create', rows: [1, 0] },
        { strategy: 'match', rows: [2] },
      ],
      notes: [
        { row: 0, reason: 'several', field: 'company', value: 'Horizon', count: 2 },
        { row: 2, reason: 'differs', field: 'name', value: 'Cy' },
      ],
    })
    expect(sent.map((part) => part.map(({ index, strategy }) => [index, strategy]))).toEqual([
      [
        [1, 'create'],
        [0, 'create'],
      ],
      [[2, 'match']],
    ])
    expect(sent[0]?.map(({ record }) => record.fields)).toEqual([
      { name: 'Bo', company: 'Nordic' },
      { name: 'Ana' },
    ])
    expect(sent[1]?.[0]?.record.fields['name']).toBe('Cy')
  })

  test('sends the other names of a cell that gives several', () => {
    const cell = 'Horizon, Twin; Nordic Timber'
    const row = { cells: ['Ana', cell], record: { fields: { name: 'Ana', company: cell } } }
    const [sent] = partsToSend([row], {
      parts: [{ strategy: 'create', rows: [0] }],
      notes: [{ row: 0, reason: 'several', field: 'company', value: 'Twin', count: 2 }],
    })
    expect(sent?.[0]?.record.fields).toEqual({
      name: 'Ana',
      company: 'Horizon, ; Nordic Timber',
    })
  })
})

const words = {
  invalid: (field: string, value: string): string => `${field}: ${value}?`,
  clash: 'taken',
  unplaced: 'no place',
}

describe('sendAnswerOf', () => {
  const sent = rows.map((row, index) => ({ ...row, index, strategy: 'create' as const }))
  const answer = { status: 404, body: { message: 'Resource not found', code: 'NOT_FOUND' } }

  test('takes no place for the rows as a refusal, in the words given', () => {
    expect(sendAnswerOf(answer, sent, words)).toEqual({ refused: 'no place', unplaced: true })
  })

  test('takes rows too heavy for one call as a refusal of them', () => {
    const tooLarge = { status: 413, body: { message: 'Payload too large' } }
    expect(sendAnswerOf(tooLarge, sent, words)).toEqual({ refused: 'Payload too large' })
    expect(sendAnswerOf({ status: 413, body: undefined }, sent, words)).toEqual({
      refused: 'Too large',
    })
  })

  test('stops the import on an answer that says nothing of the rows', () => {
    expect(sendAnswerOf({ status: 503, body: {} }, sent, words)).toBeUndefined()
  })
})

describe('refusalOf', () => {
  const [ana] = rows as [ImportRow]
  const refused = {
    code: 'VALIDATION_ERROR',
    message: "Invalid value for field 'company'",
    field: 'company',
  }

  test('tells a value refused in a row sent alone in the words given', () => {
    expect(refusalOf(refused, [ana], words)).toBe('company: Horizon?')
    const errors = [
      { field: 'company', message: 'one' },
      { field: 'name', message: 'two' },
    ]
    expect(refusalOf({ ...refused, errors }, [ana], words)).toBe('company: Horizon?; name: Ana?')
  })

  test('keeps the sentence of the route for several rows, and of the app for its own rule', () => {
    expect(refusalOf(refused, rows, words)).toBe(refused.message)
    const errors = [{ field: 'company', rule: 'known', message: 'Ask the office first' }]
    expect(refusalOf({ ...refused, errors }, [ana], words)).toBe('Ask the office first')
  })

  test('tells a value another record has as taken, never as invalid, its field named or not', () => {
    const clash = { code: 'CONFLICT', message: CONSTRAINT_MESSAGES.unique }
    const errors = [{ field: 'company', message: clash.message }]
    expect(refusalOf(clash, [ana], words)).toBe('taken')
    expect(refusalOf({ ...clash, field: 'company', errors }, [ana], words)).toBe('taken')
    expect(refusalOf(clash, rows, words)).toBe(clash.message)
  })

  test('keeps the sentence of the route for a conflict that is no taken value', () => {
    const full = { code: 'CONFLICT', message: CONSTRAINT_MESSAGES['link-capacity'] }
    expect(refusalOf({ ...full, field: 'company' }, [ana], words)).toBe(full.message)
  })

  test('keeps the sentence of the route when it names no value of the row', () => {
    expect(refusalOf({ ...refused, field: 'job' }, [ana], words)).toBe(refused.message)
    expect(refusalOf(undefined, [ana], words)).toBe('Bad Request')
  })
})
