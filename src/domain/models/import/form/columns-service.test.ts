/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { columnNameOf, planFormColumns } from './columns-service'
import type { CanonicalForm } from '../canonical-form'

const base = (
  questions: CanonicalForm['questions'],
  responses: CanonicalForm['responses'] = []
): CanonicalForm => ({
  tool: 'typeform',
  sourceId: 'f',
  title: 'F',
  questions,
  pages: [],
  rules: [],
  hiddenFields: [],
  definitionInferred: false,
  responses,
})

const response = (answers: CanonicalForm['responses'][number]['answers']) => ({
  sourceId: 'r',
  submittedAt: '2026-01-01',
  answers,
})

describe('planFormColumns', () => {
  test('a long question is cut at a word boundary; reserved and repeated names are numbered', () => {
    expect(columnNameOf('How long have you been living in the city you live in now?')).toBe(
      'how_long_have_you_been_living_in_the'
    )
    const columns = planFormColumns(
      base([
        { sourceId: 'a', title: 'Id', sourceType: 'short_text', required: false },
        { sourceId: 'b', title: 'Email', sourceType: 'email', required: false },
        { sourceId: 'c', title: 'Email', sourceType: 'email', required: false },
      ])
    )
    expect(columns.map((one) => one.name)).toEqual(['id_2', 'email', 'email_2'])
  })

  test('a select lists its choices, then the other answers responses gave', () => {
    const [column] = planFormColumns(
      base(
        [
          {
            sourceId: 'q',
            title: 'City',
            sourceType: 'multiple_choice',
            required: false,
            choices: [{ label: 'Paris' }, { label: '' }],
          },
        ],
        [response({ q: 'Lyon' })]
      )
    )
    expect(column?.type).toBe('single-select')
    expect(column?.settings).toEqual({ options: ['Paris', 'Lyon'] })
  })

  test('several answers allowed make a multi-select; no choice at all keeps text', () => {
    const columns = planFormColumns(
      base([
        {
          sourceId: 'm',
          title: 'Many',
          sourceType: 'multiple_choice',
          required: false,
          allowMultiple: true,
          choices: [{ label: 'A' }],
        },
        { sourceId: 'n', title: 'None', sourceType: 'dropdown', required: false },
      ])
    )
    expect(columns.map((one) => [one.type, one.outcome])).toEqual([
      ['multi-select', 'degraded'],
      ['single-line-text', 'degraded'],
    ])
  })

  test('a rating keeps its scale, an unknown type is text, a statement no column', () => {
    const columns = planFormColumns(
      base([
        {
          sourceId: 'r',
          title: 'Rate',
          sourceType: 'rating',
          required: false,
          properties: { steps: 7 },
        },
        { sourceId: 'k', title: 'Rank', sourceType: 'ranking', required: false },
        { sourceId: 's', title: 'Hello', sourceType: 'statement', required: false },
      ])
    )
    expect(columns.map((one) => [one.name, one.type, one.settings])).toEqual([
      ['rate', 'rating', { max: 7 }],
      ['rank', 'long-text', {}],
    ])
    expect(columns[1]?.outcome).toBe('unmapped')
  })
})
