/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  formSubmissionStatusSchema,
  formSubmissionSchema,
  formSubmissionAdminItemSchema,
  formsSubmissionsListQuerySchema,
  formsSubmissionsListResponseSchema,
} from './submissions-list'

const validSubmission = {
  id: '11111111-2222-4333-8444-555555555555',
  formName: 'contact-us',
  submittedAt: '2026-05-09T10:00:00.000Z',
  status: 'received' as const,
}

const validAdminItem = {
  ...validSubmission,
  _admin: {
    lastModifiedBy: null,
    deletedAt: null,
    metadata: { ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' },
  },
}

describe('formSubmissionStatusSchema', () => {
  test('accepts every documented lifecycle status', () => {
    expect(decodeOrThrow(formSubmissionStatusSchema)('received')).toBe('received')
    expect(decodeOrThrow(formSubmissionStatusSchema)('processing')).toBe('processing')
    expect(decodeOrThrow(formSubmissionStatusSchema)('done')).toBe('done')
    expect(decodeOrThrow(formSubmissionStatusSchema)('failed')).toBe('failed')
    expect(decodeOrThrow(formSubmissionStatusSchema)('spam')).toBe('spam')
  })

  test('rejects an unknown status', () => {
    expect(() => decodeOrThrow(formSubmissionStatusSchema)('queued')).toThrow()
  })
})

describe('formSubmissionSchema', () => {
  test('accepts a list-shape submission without body', () => {
    const result = decodeOrThrow(formSubmissionSchema)(validSubmission)
    expect(result.id).toBe('11111111-2222-4333-8444-555555555555')
    expect(result.body).toBeUndefined()
  })

  test('accepts a detail-shape submission with revealed body', () => {
    const result = decodeOrThrow(formSubmissionSchema)({
      ...validSubmission,
      body: { name: 'Alice', email: 'alice@example.com' },
    })
    expect(result.body).toEqual({ name: 'Alice', email: 'alice@example.com' })
  })

  test('carries the classification label the submission was accepted under', () => {
    const result = decodeOrThrow(formSubmissionSchema)({
      ...validSubmission,
      classification: 'Confidential',
    })
    expect(result.classification).toBe('Confidential')
    expect(decodeOrThrow(formSubmissionSchema)(validSubmission).classification).toBeUndefined()
  })

  test('rejects a non-UUID id', () => {
    expect(() =>
      decodeOrThrow(formSubmissionSchema)({ ...validSubmission, id: 'not-a-uuid' })
    ).toThrow()
  })

  test('rejects a non-kebab formName', () => {
    expect(() =>
      decodeOrThrow(formSubmissionSchema)({ ...validSubmission, formName: 'ContactUs' })
    ).toThrow()
  })

  test('rejects a non-ISO submittedAt', () => {
    expect(() =>
      decodeOrThrow(formSubmissionSchema)({ ...validSubmission, submittedAt: 'recently' })
    ).toThrow()
  })
})

describe('formSubmissionAdminItemSchema', () => {
  test('accepts a list item with the canonical _admin envelope', () => {
    const result = decodeOrThrow(formSubmissionAdminItemSchema)(validAdminItem)
    expect(result._admin.metadata).toEqual({ ipAddress: '203.0.113.7', userAgent: 'Mozilla/5.0' })
    expect(result._admin.recentAuditTrail).toBeUndefined()
  })

  test('accepts a detail item with recentAuditTrail (opt-in)', () => {
    const result = decodeOrThrow(formSubmissionAdminItemSchema)({
      ...validAdminItem,
      _admin: {
        ...validAdminItem._admin,
        recentAuditTrail: [{ id: 'audit_1' }, { id: 'audit_2' }],
      },
    })
    expect(result._admin.recentAuditTrail).toHaveLength(2)
  })

  test('rejects recentAuditTrail with more than 50 entries', () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => ({ id: `audit_${i}` }))
    expect(() =>
      decodeOrThrow(formSubmissionAdminItemSchema)({
        ...validAdminItem,
        _admin: { ...validAdminItem._admin, recentAuditTrail: tooMany },
      })
    ).toThrow()
  })

  test('carries who sent it, the record it created, its runs and a masked answers preview', () => {
    const parsed = decodeOrThrow(formSubmissionAdminItemSchema)({
      ...validAdminItem,
      _admin: {
        ...validAdminItem._admin,
        submitter: 'Alice Mercier',
        linkedRecord: { table: 'leads', id: '42' },
        runCount: 2,
        answersPreview: 'Your name: ••• · Work email: ••• · Message: •••',
        runs: [{ id: 'run-1', automation: 'thank-lead', status: 'success' }],
      },
    })
    expect(parsed._admin.submitter).toBe('Alice Mercier')
    expect(parsed._admin.linkedRecord).toEqual({ table: 'leads', id: '42' })
    expect(parsed._admin.runs?.[0]?.automation).toBe('thank-lead')
  })

  test('reads an anonymous submission that created nothing: no submitter, a null record', () => {
    const parsed = decodeOrThrow(formSubmissionAdminItemSchema)({
      ...validAdminItem,
      _admin: { ...validAdminItem._admin, linkedRecord: null, runCount: 0 },
    })
    expect(parsed._admin.submitter).toBeUndefined()
    expect(parsed._admin.linkedRecord).toBeNull()
  })

  test('refuses an empty submitter, a negative run count and a record without its table', () => {
    for (const extra of [
      { submitter: '' },
      { runCount: -1 },
      { linkedRecord: { id: '42' } },
      { answersPreview: '' },
    ]) {
      expect(() =>
        decodeOrThrow(formSubmissionAdminItemSchema)({
          ...validAdminItem,
          _admin: { ...validAdminItem._admin, ...extra },
        })
      ).toThrow()
    }
  })
})

describe('formsSubmissionsListQuerySchema', () => {
  test('applies defaults when no fields are supplied', () => {
    const result = decodeOrThrow(formsSubmissionsListQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.cursor).toBeUndefined()
    expect(result.status).toBeUndefined()
    expect(result.include_deleted).toBe(false)
    expect(result.reveal).toBe(false)
  })

  test('coerces reveal="true" to boolean true', () => {
    const result = decodeOrThrow(formsSubmissionsListQuerySchema)({ reveal: 'true' })
    expect(result.reveal).toBe(true)
  })

  test('reads reveal="false" as false — a reveal is never switched on by its own denial', () => {
    const result = decodeOrThrow(formsSubmissionsListQuerySchema)({ reveal: 'false' })
    expect(result.reveal).toBe(false)
  })

  test('coerces include_deleted="true" to boolean true', () => {
    const result = decodeOrThrow(formsSubmissionsListQuerySchema)({ include_deleted: 'true' })
    expect(result.include_deleted).toBe(true)
  })

  test('accepts a fully-populated triage query', () => {
    const result = decodeOrThrow(formsSubmissionsListQuerySchema)({
      cursor: 'eyJ0Ijo3MTYzMDAwfQ==',
      limit: 100,
      status: 'failed',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-30T23:59:59.999Z',
    })
    expect(result.status).toBe('failed')
    expect(result.limit).toBe(100)
  })

  test('rejects an unknown status', () => {
    expect(() => decodeOrThrow(formsSubmissionsListQuerySchema)({ status: 'queued' })).toThrow()
  })

  test('rejects a non-ISO from timestamp', () => {
    expect(() => decodeOrThrow(formsSubmissionsListQuerySchema)({ from: 'last-week' })).toThrow()
  })
})

describe('formsSubmissionsListResponseSchema', () => {
  test('accepts a populated page with a non-null next cursor', () => {
    const result = decodeOrThrow(formsSubmissionsListResponseSchema)({
      items: [validAdminItem],
      nextCursor: 'eyJ0Ijo3MTYzMDAwfQ==',
      total: 30,
      bodiesRevealed: false,
    })
    expect(result.items).toHaveLength(1)
    expect(result.total).toBe(30)
    expect(result.nextCursor).toBe('eyJ0Ijo3MTYzMDAwfQ==')
  })

  test('carries the result phrase in the operator’s language, and leaves it optional', () => {
    const page = { items: [validAdminItem], nextCursor: null, total: 1, bodiesRevealed: false }
    expect(
      decodeOrThrow(formsSubmissionsListResponseSchema)({ ...page, resultSummary: '1 submission' })
        .resultSummary
    ).toBe('1 submission')
    expect(decodeOrThrow(formsSubmissionsListResponseSchema)(page).resultSummary).toBeUndefined()
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({ ...page, resultSummary: '' })
    ).toThrow()
  })

  test('accepts an empty page with null cursor (end of stream)', () => {
    const result = decodeOrThrow(formsSubmissionsListResponseSchema)({
      items: [],
      nextCursor: null,
      total: 0,
      bodiesRevealed: false,
    })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a response missing nextCursor', () => {
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({
        items: [validAdminItem],
        total: 1,
        bodiesRevealed: false,
      })
    ).toThrow()
  })

  test('accepts a revealed page whose items carry their bodies', () => {
    const result = decodeOrThrow(formsSubmissionsListResponseSchema)({
      items: [{ ...validAdminItem, body: { name: 'Alice Martin', email: 'alice@example.com' } }],
      nextCursor: null,
      total: 1,
      bodiesRevealed: true,
    })
    expect(result.bodiesRevealed).toBe(true)
    expect(result.items[0]?.body).toEqual({ name: 'Alice Martin', email: 'alice@example.com' })
  })

  test('rejects a response missing total — a pager cannot number without it', () => {
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({
        items: [validAdminItem],
        nextCursor: null,
        bodiesRevealed: false,
      })
    ).toThrow()
  })

  test('rejects a negative or fractional total', () => {
    const page = { items: [], nextCursor: null, bodiesRevealed: false }
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({ ...page, total: -1 })
    ).toThrow()
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({ ...page, total: 2.5 })
    ).toThrow()
  })

  test('rejects a response missing bodiesRevealed', () => {
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({ items: [], nextCursor: null, total: 0 })
    ).toThrow()
  })

  test('rejects a response where an item fails the inner schema', () => {
    const broken = { ...validAdminItem, status: 'queued' }
    expect(() =>
      decodeOrThrow(formsSubmissionsListResponseSchema)({
        items: [broken],
        nextCursor: null,
        total: 1,
        bodiesRevealed: false,
      })
    ).toThrow()
  })
})
