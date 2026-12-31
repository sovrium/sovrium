/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptJotformSubmissions, jotformContent } from './jotform-responses-service'
import type { CanonicalForm } from '../canonical-form'

type Question = CanonicalForm['questions'][number]

const question = (sourceId: string, sourceType: string): Question => ({
  sourceId,
  title: sourceId,
  sourceType,
  required: false,
})

const UPLOAD = 'https://www.jotform.com/uploads/acme/1/2/badge.jpg'

const targets = {
  questions: new Map([
    ['1', question('1', 'control_number')],
    ['2', question('2', 'control_address')],
    ['3', question('3', 'control_datetime')],
    ['4', question('4', 'control_fileupload')],
  ]),
  variables: new Map([['9', { name: 'total', numeric: true }]]),
  hidden: new Map([['8', 'utm_source']]),
  structural: new Set(['10']),
  assets: new Map([[UPLOAD, { asset: `assets/${'a'.repeat(64)}.jpg`, filename: 'badge.jpg' }]]),
}

const page = (...submissions: unknown[]) => ({ responseCode: 200, content: submissions })

const submission = (id: string, createdAt: string, answers: Record<string, unknown>) => ({
  id,
  created_at: createdAt,
  status: 'ACTIVE',
  answers,
})

describe('adaptJotformSubmissions', () => {
  test('reads each answer into the shape its column holds', () => {
    const { responses } = adaptJotformSubmissions(
      [
        page(
          submission('s1', '2026-10-18 17:41:12', {
            '1': { type: 'control_number', answer: '3' },
            '2': {
              type: 'control_address',
              answer: { addr_line1: '1 Main St', city: 'Lyon' },
            },
            '3': { type: 'control_datetime', answer: { year: '2026', month: '5', day: '9' } },
            '4': { type: 'control_fileupload', answer: [UPLOAD] },
            '8': { type: 'control_hidden', answer: 'newsletter' },
            '9': { type: 'control_textbox', answer: '75.5' },
            '10': { type: 'control_head', answer: '' },
          })
        ),
      ],
      targets
    )
    expect(responses[0]).toEqual({
      sourceId: 's1',
      submittedAt: '2026-10-18T17:41:12',
      answers: {
        '1': 3,
        '2': '1 Main St\nLyon',
        '3': '2026-05-09',
        '4': [
          {
            kind: 'attachment',
            filename: 'badge.jpg',
            asset: `assets/${'a'.repeat(64)}.jpg`,
          },
        ],
      },
      hidden: { utm_source: 'newsletter' },
      variables: { total: 75.5 },
    })
  })

  test('keeps an answer to a question the form no longer has, as a retired question', () => {
    const { retired, responses } = adaptJotformSubmissions(
      [
        page(
          submission('s1', '2026-10-18 17:41:12', {
            '77': { type: 'control_textbox', text: 'Old', answer: 'x' },
          })
        ),
      ],
      targets
    )
    expect(retired).toEqual([
      {
        sourceId: '77',
        title: 'Old',
        sourceType: 'control_textbox',
        required: false,
        retired: true,
      },
    ])
    expect(responses[0]?.answers['77']).toBe('x')
  })

  test('skips a deleted submission and a repeated one', () => {
    const one = submission('s1', '2026-10-18 10:00:00', {})
    const { responses } = adaptJotformSubmissions(
      [page(one, { ...submission('s2', '2026-10-18 11:00:00', {}), status: 'DELETED' }), page(one)],
      targets
    )
    expect(responses.map((response) => response.sourceId)).toEqual(['s1'])
  })
})

describe('jotformContent', () => {
  test('unwraps the envelope, and leaves any other document alone', () => {
    expect(jotformContent({ responseCode: 200, content: [1] })).toEqual([1])
    expect(jotformContent([1])).toEqual([1])
  })
})
