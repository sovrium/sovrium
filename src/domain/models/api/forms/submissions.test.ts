/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  submissionStatusSchema,
  createSubmissionRequestSchema,
  formClockResponseSchema,
  formDraftSavedResponseSchema,
  submissionEditResponseSchema,
  submissionResponseSchema,
  submissionSummarySchema,
  listSubmissionsResponseSchema,
  exportSubmissionsRequestSchema,
  quizCheckResponseSchema,
} from './submissions'

describe('submissionStatusSchema', () => {
  test('accepts the five lifecycle states', () => {
    expect(decodeOrThrow(submissionStatusSchema)('received')).toBe('received')
    expect(decodeOrThrow(submissionStatusSchema)('processing')).toBe('processing')
    expect(decodeOrThrow(submissionStatusSchema)('done')).toBe('done')
    expect(decodeOrThrow(submissionStatusSchema)('failed')).toBe('failed')
    expect(decodeOrThrow(submissionStatusSchema)('spam')).toBe('spam')
  })

  test('rejects unknown statuses', () => {
    expect(() => decodeOrThrow(submissionStatusSchema)('queued')).toThrow()
    expect(() => decodeOrThrow(submissionStatusSchema)('')).toThrow()
  })
})

describe('createSubmissionRequestSchema', () => {
  test('accepts a minimal data payload', () => {
    const req = decodeOrThrow(createSubmissionRequestSchema)({
      data: { email: 'alice@example.com' },
    })
    expect(req.data).toEqual({ email: 'alice@example.com' })
  })

  test('accepts a payload with mixed value types', () => {
    const req = decodeOrThrow(createSubmissionRequestSchema)({
      data: {
        name: 'Alice',
        age: 30,
        consent: true,
        tags: ['a', 'b'],
      },
    })
    expect(req.data['tags']).toEqual(['a', 'b'])
  })

  test('rejects missing data field', () => {
    expect(() => decodeOrThrow(createSubmissionRequestSchema)({})).toThrow()
  })
})

describe('submissionResponseSchema', () => {
  test('keeps the answer to a JSON client, keys in its order', () => {
    const body = {
      submissionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
      linkedRecordId: '42',
      record: { email: 'alice@example.com' },
      editUrl: 'https://app.example/forms/contact/edit/opaque',
    }
    const decoded = decodeOrThrow(submissionResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded)).toEqual(['submissionId', 'linkedRecordId', 'record', 'editUrl'])
  })

  test('accepts an answer with no ledger row, no bound row and no edit link', () => {
    const res = decodeOrThrow(submissionResponseSchema)({
      submissionId: null,
      linkedRecordId: null,
      record: {},
    })
    expect(res.submissionId).toBeNull()
    expect(res.editUrl).toBeUndefined()
  })

  test('rejects an answer with no record', () => {
    expect(() =>
      decodeOrThrow(submissionResponseSchema)({ submissionId: null, linkedRecordId: null })
    ).toThrow()
  })
})

describe('submissionEditResponseSchema', () => {
  test('names the edited submission', () => {
    const body = { submissionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' }
    expect(decodeOrThrow(submissionEditResponseSchema)(body)).toEqual(body)
  })
})

describe('formDraftSavedResponseSchema', () => {
  test('states when the resume link expires', () => {
    const body = { expiresAt: '2026-11-06T09:15:00.000Z' }
    expect(decodeOrThrow(formDraftSavedResponseSchema)(body)).toEqual(body)
  })

  test('rejects a body that is not a timestamp', () => {
    expect(() => decodeOrThrow(formDraftSavedResponseSchema)({ expiresAt: 'soon' })).toThrow()
  })
})

describe('submissionSummarySchema', () => {
  test('parses a summary item', () => {
    const summary = decodeOrThrow(submissionSummarySchema)({
      id: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
      formName: 'contact',
      status: 'received',
      submittedAt: '2026-04-29T10:00:00.000Z',
      submitterUserId: null,
    })
    expect(summary.status).toBe('received')
  })
})

describe('listSubmissionsResponseSchema', () => {
  test('parses an empty list with pagination', () => {
    const list = decodeOrThrow(listSubmissionsResponseSchema)({
      items: [],
      pagination: {
        page: 1,
        limit: 50,
        offset: 0,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    })
    expect(list.items).toHaveLength(0)
    expect(list.pagination.total).toBe(0)
  })
})

describe('exportSubmissionsRequestSchema', () => {
  test('defaults format to csv when omitted', () => {
    const req = decodeOrThrow(exportSubmissionsRequestSchema)({})
    expect(req.format).toBe('csv')
  })

  test('accepts json and xlsx formats', () => {
    expect(decodeOrThrow(exportSubmissionsRequestSchema)({ format: 'json' }).format).toBe('json')
    expect(decodeOrThrow(exportSubmissionsRequestSchema)({ format: 'xlsx' }).format).toBe('xlsx')
  })

  test('accepts a full filter set', () => {
    const req = decodeOrThrow(exportSubmissionsRequestSchema)({
      format: 'csv',
      status: 'done',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-30T23:59:59.000Z',
    })
    expect(req.status).toBe('done')
    expect(req.from).toBe('2026-04-01T00:00:00.000Z')
  })

  test('rejects unknown format', () => {
    expect(() => decodeOrThrow(exportSubmissionsRequestSchema)({ format: 'pdf' })).toThrow()
  })

  test('rejects invalid date strings', () => {
    expect(() => decodeOrThrow(exportSubmissionsRequestSchema)({ from: 'not-a-date' })).toThrow()
  })
})

describe('formClockResponseSchema', () => {
  test('accepts a signed start and the time left', () => {
    expect(decodeOrThrow(formClockResponseSchema)({ started: '1.abc', remainingMs: 1000 })).toEqual(
      { started: '1.abc', remainingMs: 1000 }
    )
  })

  test('refuses a time left below zero or between two milliseconds', () => {
    expect(() =>
      decodeOrThrow(formClockResponseSchema)({ started: '1.abc', remainingMs: -1 })
    ).toThrow()
    expect(() =>
      decodeOrThrow(formClockResponseSchema)({ started: '1.abc', remainingMs: 0.5 })
    ).toThrow()
  })
})

describe('the position of the chosen ending', () => {
  const base = { submissionId: 's1', linkedRecordId: null, record: {} }

  test('accepts a position counted from one', () => {
    expect(decodeOrThrow(submissionResponseSchema)({ ...base, ending: 2 }).ending).toBe(2)
    expect(
      decodeOrThrow(submissionEditResponseSchema)({ submissionId: 's1', ending: 1 }).ending
    ).toBe(1)
  })

  test('refuses zero, a negative position and a position between two whole numbers', () => {
    for (const ending of [0, -1, 1.5]) {
      expect(() => decodeOrThrow(submissionResponseSchema)({ ...base, ending })).toThrow()
      expect(() =>
        decodeOrThrow(submissionEditResponseSchema)({ submissionId: 's1', ending })
      ).toThrow()
    }
  })

  test('says what became of the copy with two words only', () => {
    expect(
      decodeOrThrow(submissionResponseSchema)({ ...base, answerCopy: 'sent' }).answerCopy
    ).toBe('sent')
    expect(() =>
      decodeOrThrow(submissionResponseSchema)({ ...base, answerCopy: 'queued' })
    ).toThrow()
  })
})

describe('quizCheckResponseSchema', () => {
  test('carries a kept explanation when there is one, and none otherwise', () => {
    const check = { right: false, correct: ['stairs'], message: 'Wrong · Right answer: stairs' }
    expect(decodeOrThrow(quizCheckResponseSchema)(check).explanation).toBeUndefined()
    expect(
      decodeOrThrow(quizCheckResponseSchema)({
        ...check,
        explanation: 'Lifts stop during a fire alarm.',
      }).explanation
    ).toBe('Lifts stop during a fire alarm.')
  })
})
