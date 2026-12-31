/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  RESPONDENT_EMAIL_ID,
  TOTAL_SCORE,
  readGoogleFormsResponses,
} from './google-forms-responses-service'
import type { CanonicalForm } from '../canonical-form'

type Question = CanonicalForm['questions'][number]

const question = (sourceId: string, sourceType: string): Question => ({
  sourceId,
  title: sourceId,
  sourceType,
  required: false,
})

const QUESTIONS = [
  question(RESPONDENT_EMAIL_ID, 'respondentEmail'),
  question('q1', 'choiceQuestion.CHECKBOX'),
  question('q2', 'scaleQuestion'),
  question('q3', 'dateQuestion.time'),
  question('q4', 'fileUploadQuestion'),
]

const text = (...values: string[]) => ({
  textAnswers: { answers: values.map((value) => ({ value })) },
})

describe('readGoogleFormsResponses', () => {
  test('reads each answer into the shape its column holds', () => {
    const [response] = readGoogleFormsResponses(
      [
        {
          responses: [
            {
              responseId: 'r1',
              createTime: '2026-10-15T08:30:00Z',
              respondentEmail: 'ada@example.com',
              totalScore: 3,
              answers: {
                q1: text('A', 'B'),
                q2: text('4'),
                q3: text('2026-11-05 09:30'),
                q4: { fileUploadAnswers: { answers: [{ fileId: 'f1', fileName: 'cv.pdf' }] } },
                unknown: text('dropped'),
              },
            },
          ],
        },
      ],
      QUESTIONS
    )
    expect(response).toEqual({
      sourceId: 'r1',
      submittedAt: '2026-10-15T08:30:00Z',
      answers: {
        q1: ['A', 'B'],
        q2: 4,
        q3: '2026-11-05T09:30:00',
        q4: 'cv.pdf (Drive file f1)',
        [RESPONDENT_EMAIL_ID]: 'ada@example.com',
      },
      variables: { [TOTAL_SCORE]: 3 },
    })
  })

  test('orders the responses of every page oldest first', () => {
    const responses = readGoogleFormsResponses(
      [
        { responses: [{ responseId: 'late', lastSubmittedTime: '2026-10-02T00:00:00Z' }] },
        { responses: [{ responseId: 'early', lastSubmittedTime: '2026-10-01T00:00:00Z' }] },
      ],
      QUESTIONS
    )
    expect(responses.map((response) => response.sourceId)).toEqual(['early', 'late'])
  })
})
