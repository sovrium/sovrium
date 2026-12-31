/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tallyResponsesOf, type TallyNames } from './tally-responses-service'
import type { CanonicalForm } from '../canonical-form'

const CHOICE: CanonicalForm['questions'][number] = {
  sourceId: 'g1',
  title: 'Plan',
  sourceType: 'CHECKBOXES',
  required: false,
  choices: [
    { sourceId: 'o1', label: 'Basic' },
    { sourceId: 'o2', label: 'Pro' },
  ],
}

const NAMES: TallyNames = { hidden: new Map([['h1', 'utm_source']]), variables: new Map() }

const page = {
  questions: [
    { id: 'Q1', type: 'CHECKBOXES', fields: [{ uuid: 'o1', blockGroupUuid: 'g1' }] },
    { id: 'Q2', type: 'HIDDEN_FIELDS', fields: [{ uuid: 'h1' }] },
    { id: 'Q3', type: 'INPUT_TEXT', title: 'Old question', fields: [{ uuid: 'gone' }] },
  ],
  submissions: [
    {
      id: 's1',
      submittedAt: '2026-10-02T00:00:00Z',
      responses: [
        { questionId: 'Q1', answer: ['o1', 'o2'] },
        { questionId: 'Q2', answer: { utm_source: 'mail' } },
        { questionId: 'Q3', answer: 'still kept' },
      ],
    },
  ],
}

describe('tallyResponsesOf', () => {
  test('several choices are their labels; hidden values are read by name', () => {
    const read = tallyResponsesOf([page], [CHOICE], NAMES, new Map())
    expect(read.responses[0]?.answers['g1']).toEqual(['Basic', 'Pro'])
    expect(read.responses[0]?.hidden).toEqual({ utm_source: 'mail' })
  })

  test('an answer to a question the blocks no longer hold keeps a retired question', () => {
    const read = tallyResponsesOf([page], [CHOICE], NAMES, new Map())
    expect(read.retired).toEqual([
      {
        sourceId: 'Q3',
        title: 'Old question',
        sourceType: 'INPUT_TEXT',
        required: false,
        retired: true,
      },
    ])
    expect(read.responses[0]?.answers['Q3']).toBe('still kept')
  })
})
