/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { IMPORT_REFUSAL_REASONS } from '@/domain/models/api/tables/record-import'
import { CSV_IMPORT_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings-csv-import'
import { noteWords, refusedRowsOf, refusesRow } from './import-notes'

const REASONS = [
  'several',
  'not-allowed',
  'missing-field',
  'not-tied',
  'differs',
  'not-changed',
  'several-records',
  'several-rows',
  'invalid',
  'unclear',
  'taken',
] as const

describe('noteWords', () => {
  test('names the field by its label, with the value the file gives', () => {
    const note = {
      row: 0,
      reason: 'several',
      field: 'company',
      value: 'Horizon',
      count: 2,
    } as const
    const words = noteWords(note, (_, english, values) => fillPlaceholders(english, values ?? {}), {
      company: { type: 'relationship', label: 'Company' },
    })
    expect(words).toBe('Company: 2 records are named “Horizon”, so the row is linked to none')
  })

  test('names a field the linked table needs by its label, else by its name', () => {
    const note = {
      row: 0,
      reason: 'missing-field',
      field: 'company',
      value: 'Horizon',
      missing: ['reg_no', 'town'],
    } as const
    const words = noteWords(note, (_, english, values) => fillPlaceholders(english, values ?? {}), {
      company: {
        type: 'relationship',
        related: { label: 'Companies', fields: { reg_no: 'Registration number' } },
      },
    })
    expect(words).toContain('Registration number, town')
  })

  test('every reason has its words in the catalogue, the English the dialog falls back to', () => {
    REASONS.forEach((reason) => {
      noteWords(
        { reason },
        (key, english) => {
          expect(CSV_IMPORT_UI_STRINGS[key]?.['en']).toBe(english)
          return english
        },
        undefined
      )
    })
  })

  test('says a rule of the app in the words of its author', () => {
    const note = { row: 0, reason: 'rule', message: 'Ask the office first' } as const
    expect(noteWords(note, (_, english) => english, undefined)).toBe('Ask the office first')
  })
})

describe('refusedRowsOf', () => {
  test('tells the reasons that refuse a row, as the contract lists them', () => {
    const refusing = [...REASONS, 'rule' as const].filter((reason) =>
      refusesRow({ row: 0, reason })
    )
    expect(refusing.toSorted()).toEqual([...IMPORT_REFUSAL_REASONS].toSorted())
  })

  test('gives each refused row once, with every reason', () => {
    const notes = [
      { row: 1, reason: 'invalid', value: 'a' },
      { row: 2, reason: 'differs', value: 'b' },
      { row: 1, reason: 'unclear', value: 'c' },
      { row: 4, reason: 'invalid', value: 'd' },
    ] as const
    expect(refusedRowsOf(notes, ({ value = '' }) => value)).toEqual([
      { row: 1, reason: 'a; c' },
      { row: 4, reason: 'd' },
    ])
  })
})
