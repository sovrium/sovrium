/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  formSubmissionDetailQuerySchema,
  formSubmissionDetailResponseSchema,
  bodyCaptureDisabledErrorSchema,
} from './submission-detail'

const validAdminItem = {
  id: '11111111-2222-4333-8444-555555555555',
  formName: 'contact-us',
  submittedAt: '2026-05-09T10:00:00.000Z',
  status: 'received' as const,
  _admin: {
    lastModifiedBy: null,
    deletedAt: null,
  },
}

describe('formSubmissionDetailQuerySchema', () => {
  test('applies reveal=false and omits audit when no flags are supplied', () => {
    const result = decodeOrThrow(formSubmissionDetailQuerySchema)({})
    expect(result.reveal).toBe(false)
    expect(result.audit).toBeUndefined()
  })

  test('coerces reveal="true" to boolean true', () => {
    const result = decodeOrThrow(formSubmissionDetailQuerySchema)({ reveal: 'true' })
    expect(result.reveal).toBe(true)
  })

  test('reads reveal="false" and reveal="0" as false — a reveal is never inferred', () => {
    // A truthiness coercion would read the non-empty string "false" as true; the
    // word is decoded instead.
    for (const value of ['false', '0', 'no', '']) {
      expect(decodeOrThrow(formSubmissionDetailQuerySchema)({ reveal: value }).reveal).toBe(false)
    }
    expect(decodeOrThrow(formSubmissionDetailQuerySchema)({ reveal: '1' }).reveal).toBe(true)
  })

  test('coerces audit="10" to number 10', () => {
    const result = decodeOrThrow(formSubmissionDetailQuerySchema)({ audit: '10' })
    expect(result.audit).toBe(10)
  })

  test('rejects audit=0 (the lower bound is 1)', () => {
    expect(() => decodeOrThrow(formSubmissionDetailQuerySchema)({ audit: 0 })).toThrow()
  })

  test('rejects audit=51 (the ceiling is 50)', () => {
    expect(() => decodeOrThrow(formSubmissionDetailQuerySchema)({ audit: 51 })).toThrow()
  })

  test('rejects audit with a non-integer value', () => {
    expect(() => decodeOrThrow(formSubmissionDetailQuerySchema)({ audit: 1.5 })).toThrow()
  })
})

describe('formSubmissionDetailResponseSchema', () => {
  test('accepts the canonical detail shape (no body, no recentAuditTrail)', () => {
    const result = decodeOrThrow(formSubmissionDetailResponseSchema)(validAdminItem)
    expect(result.id).toBe('11111111-2222-4333-8444-555555555555')
    expect(result.body).toBeUndefined()
    expect(result._admin.recentAuditTrail).toBeUndefined()
  })

  test('accepts a detail with a revealed body', () => {
    const result = decodeOrThrow(formSubmissionDetailResponseSchema)({
      ...validAdminItem,
      body: { name: 'Alice', email: 'alice@example.com' },
    })
    expect(result.body).toEqual({ name: 'Alice', email: 'alice@example.com' })
  })

  test('accepts the answers read through the form, flat and in sections', () => {
    const answers = { Consent: 'true', Contact: { Name: 'Alice', Email: 'alice@example.com' } }
    const result = decodeOrThrow(formSubmissionDetailResponseSchema)({
      ...validAdminItem,
      body: { name: 'Alice', email: 'alice@example.com', consent: true },
      answers,
    })
    expect(result.answers).toEqual(answers)
  })

  test('refuses an answer that is not text', () => {
    expect(() =>
      decodeOrThrow(formSubmissionDetailResponseSchema)({ ...validAdminItem, answers: { Age: 4 } })
    ).toThrow()
  })

  test('accepts a detail with an inline recentAuditTrail', () => {
    const result = decodeOrThrow(formSubmissionDetailResponseSchema)({
      ...validAdminItem,
      _admin: { ...validAdminItem._admin, recentAuditTrail: [{ id: 'audit_1' }] },
    })
    expect(result._admin.recentAuditTrail).toHaveLength(1)
  })
})

describe('formSubmissionDetailResponseSchema label', () => {
  test('names the submission by its first text answer or by a phrase that reveals none', () => {
    for (const label of ['Garnier, Sophie', 'Submission · Today 10:00']) {
      expect(
        decodeOrThrow(formSubmissionDetailResponseSchema)({ ...validAdminItem, label }).label
      ).toBe(label)
    }
    expect(decodeOrThrow(formSubmissionDetailResponseSchema)(validAdminItem).label).toBeUndefined()
  })
})

describe('bodyCaptureDisabledErrorSchema', () => {
  test('accepts the literal "body-capture-disabled" code', () => {
    const result = decodeOrThrow(bodyCaptureDisabledErrorSchema)({ error: 'body-capture-disabled' })
    expect(result.error).toBe('body-capture-disabled')
  })

  test('rejects any other error code', () => {
    expect(() => decodeOrThrow(bodyCaptureDisabledErrorSchema)({ error: 'forbidden' })).toThrow()
  })

  test('rejects a payload missing the error field', () => {
    expect(() => decodeOrThrow(bodyCaptureDisabledErrorSchema)({})).toThrow()
  })
})
