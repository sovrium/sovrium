/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planFormColumns } from './columns-service'
import { formTableOf } from './table-service'
import type { CanonicalForm } from '../canonical-form'

const FORM: CanonicalForm = {
  tool: 'tally',
  sourceId: 'f1',
  title: 'Sign-up',
  questions: [{ sourceId: 'q1', title: 'Name', sourceType: 'INPUT_TEXT', required: true }],
  pages: [],
  rules: [],
  hiddenFields: ['utm_source'],
  variables: [{ name: 'price', kind: 'number' }],
  definitionInferred: false,
  responses: [
    {
      sourceId: 'r1',
      submittedAt: '2026-10-01T00:00:00Z',
      answers: { q1: 'Ada', stray: 'x' },
      hidden: { utm_source: 'mail' },
      variables: { price: 20 },
    },
  ],
}

describe('formTableOf', () => {
  test('one record per response, keyed by its id, its hidden and computed values beside its answers', () => {
    const table = formTableOf(
      FORM,
      { id: 9, name: 'sign_up_responses', plain: 'sign_up_responses' },
      planFormColumns(FORM)
    )
    expect(table.source.records).toEqual([
      {
        sourceId: 'r1',
        values: { q1: 'Ada', 'hidden:utm_source': 'mail', 'variable:price': 20 },
        createdAt: '2026-10-01T00:00:00Z',
      },
    ])
    expect(table.entry['id']).toBe(9)
    expect(table.entry['labelPlural']).toBeUndefined()
    expect(
      (table.entry['fields'] as readonly { readonly name: string }[]).map((one) => one.name)
    ).toEqual(['name', 'utm_source', 'price', 'source_id'])
    expect(table.fields.every((field) => field.seeded)).toBe(true)
  })
  test('stored under another name than its own, it is still shown under the plain one', () => {
    const table = formTableOf(
      FORM,
      { id: 9, name: 'sign_up_responses_2', plain: 'sign_up_responses' },
      planFormColumns(FORM)
    )
    expect(table.name).toBe('sign_up_responses_2')
    expect(table.entry['labelPlural']).toBe('sign_up_responses')
  })
})
