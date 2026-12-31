/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogedFieldTypes } from '@/domain/models/app/tables/fields/field-types/catalog'
import { QUESTION_MAPPINGS, RESPONSES_TABLE_SUFFIX, lookupQuestion } from './question-mappings'

describe('QUESTION_MAPPINGS', () => {
  test('every column target is a catalogued field type', () => {
    const catalogued = new Set(catalogedFieldTypes())
    for (const rows of Object.values(QUESTION_MAPPINGS))
      for (const row of rows)
        if (row.sovrium !== 'structural') expect(catalogued.has(row.sovrium)).toBe(true)
  })

  test('a question type appears once per tool', () => {
    for (const rows of Object.values(QUESTION_MAPPINGS)) {
      const sources = rows.map((row) => row.source)
      expect(new Set(sources).size).toBe(sources.length)
    }
  })

  test('a migrated form writes to a <form>_responses table', () => {
    expect(RESPONSES_TABLE_SUFFIX).toBe('_responses')
  })
})

describe('lookupQuestion', () => {
  test('maps a Typeform yes/no question to a checkbox column', () => {
    expect(lookupQuestion('typeform', 'yes_no')).toEqual({ outcome: 'mapped', sovrium: 'checkbox' })
  })

  test('treats a page break as layout, not a column', () => {
    expect(lookupQuestion('google-forms', 'pageBreakItem')).toEqual({ outcome: 'structural' })
  })

  test("maps a document's choice questions to selects and its paragraphs to layout", () => {
    expect(lookupQuestion('document', 'single-choice')).toEqual({
      outcome: 'mapped',
      sovrium: 'single-select',
    })
    expect(lookupQuestion('document', 'multiple-choice')).toEqual({
      outcome: 'mapped',
      sovrium: 'multi-select',
    })
    expect(lookupQuestion('document', 'section')).toEqual({ outcome: 'structural' })
  })

  test('keeps an unmapped matrix as long text', () => {
    expect(lookupQuestion('jotform', 'control_matrix')).toEqual({
      outcome: 'unmapped',
      sovrium: 'long-text',
    })
  })
})
