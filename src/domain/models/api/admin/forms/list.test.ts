/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  formsListQuerySchema,
  formAdminItemSchema,
  formsListResponseSchema,
  formsDetailParamsSchema,
  formAdminDetailResponseSchema,
} from './list'

const validFormSummary = {
  id: 1,
  name: 'contact-us',
  title: 'Contact us',
  accessLevel: 'public' as const,
  isOpen: true,
}

const validAdminEnvelope = {
  lastModifiedBy: null,
  deletedAt: null,
}

const validAdminItem = {
  ...validFormSummary,
  _admin: {
    ...validAdminEnvelope,
    metadata: { fieldCount: 3, submissionCount: 12, lastSubmissionAt: '2026-05-09T10:00:00.000Z' },
  },
}

describe('formsListQuerySchema', () => {
  test('applies the include_deleted=false default when no fields are supplied', () => {
    const result = decodeOrThrow(formsListQuerySchema)({})
    expect(result.include_deleted).toBe(false)
    expect(result.search).toBeUndefined()
    expect(result.limit).toBe(50)
  })

  test('coerces include_deleted="true" to boolean true', () => {
    const result = decodeOrThrow(formsListQuerySchema)({ include_deleted: 'true' })
    expect(result.include_deleted).toBe(true)
  })

  test('coerces include_deleted="1" to boolean true', () => {
    const result = decodeOrThrow(formsListQuerySchema)({ include_deleted: '1' })
    expect(result.include_deleted).toBe(true)
  })

  test('accepts a fully-populated triage query', () => {
    const result = decodeOrThrow(formsListQuerySchema)({
      cursor: 'eyJuIjoiY29udGFjdC11cyJ9',
      limit: 25,
      search: 'contact',
      include_deleted: true,
    })
    expect(result.search).toBe('contact')
    expect(result.limit).toBe(25)
    expect(result.include_deleted).toBe(true)
  })

  test('rejects an empty search string', () => {
    expect(() => decodeOrThrow(formsListQuerySchema)({ search: '' })).toThrow()
  })
})

describe('formAdminItemSchema', () => {
  test('accepts a public form summary extended with the canonical _admin envelope', () => {
    const result = decodeOrThrow(formAdminItemSchema)(validAdminItem)
    expect(result.name).toBe('contact-us')
    expect(result._admin.metadata).toEqual({
      fieldCount: 3,
      submissionCount: 12,
      lastSubmissionAt: '2026-05-09T10:00:00.000Z',
    })
  })

  test('accepts an item without optional metadata', () => {
    const result = decodeOrThrow(formAdminItemSchema)({
      ...validFormSummary,
      _admin: validAdminEnvelope,
    })
    expect(result._admin.metadata).toBeUndefined()
  })

  test('carries a classification with its sentence, and refuses an empty label', () => {
    const result = decodeOrThrow(formAdminItemSchema)({
      ...validAdminItem,
      classification: { label: 'Confidential', description: 'Read by HR only.' },
    })
    expect(result.classification).toEqual({
      label: 'Confidential',
      description: 'Read by HR only.',
    })
    expect(decodeOrThrow(formAdminItemSchema)(validAdminItem).classification).toBeUndefined()
    expect(() =>
      decodeOrThrow(formAdminItemSchema)({ ...validAdminItem, classification: { label: '' } })
    ).toThrow()
  })

  test('rejects an item missing the _admin envelope', () => {
    expect(() => decodeOrThrow(formAdminItemSchema)(validFormSummary)).toThrow()
  })

  test('rejects an item with a non-kebab name', () => {
    expect(() =>
      decodeOrThrow(formAdminItemSchema)({ ...validAdminItem, name: 'ContactUs' })
    ).toThrow()
  })
})

describe('formAdminItemSchema label', () => {
  test('carries the form’s title as a person reads it, and leaves it optional', () => {
    expect(
      decodeOrThrow(formAdminItemSchema)({ ...validAdminItem, label: 'Quote request' }).label
    ).toBe('Quote request')
    expect(decodeOrThrow(formAdminItemSchema)(validAdminItem).label).toBeUndefined()
  })
})

describe('formAdminItemSchema description', () => {
  test('carries what the form says it is for, and leaves it optional', () => {
    const sentence = 'Questions from the website, answered within a day.'
    expect(
      decodeOrThrow(formAdminItemSchema)({ ...validAdminItem, description: sentence }).description
    ).toBe(sentence)
    expect(decodeOrThrow(formAdminItemSchema)(validAdminItem).description).toBeUndefined()
  })
})

describe('formsListResponseSchema', () => {
  test('accepts a populated page with a non-null next cursor', () => {
    const result = decodeOrThrow(formsListResponseSchema)({
      items: [validAdminItem],
      nextCursor: 'eyJuIjoiY29udGFjdC11cyJ9',
    })
    expect(result.items).toHaveLength(1)
    expect(result.nextCursor).toBe('eyJuIjoiY29udGFjdC11cyJ9')
  })

  test('accepts an empty page with null cursor (end of stream)', () => {
    const result = decodeOrThrow(formsListResponseSchema)({ items: [], nextCursor: null })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a response missing nextCursor', () => {
    expect(() => decodeOrThrow(formsListResponseSchema)({ items: [validAdminItem] })).toThrow()
  })
})

describe('formsDetailParamsSchema', () => {
  test('accepts a kebab-case formName', () => {
    const result = decodeOrThrow(formsDetailParamsSchema)({ formName: 'contact-us' })
    expect(result.formName).toBe('contact-us')
  })

  test('rejects a CamelCase formName', () => {
    expect(() => decodeOrThrow(formsDetailParamsSchema)({ formName: 'ContactUs' })).toThrow()
  })

  test('rejects a formName starting with a digit', () => {
    expect(() => decodeOrThrow(formsDetailParamsSchema)({ formName: '1form' })).toThrow()
  })

  test('rejects a formName longer than 64 characters', () => {
    const tooLong = 'a'.repeat(65)
    expect(() => decodeOrThrow(formsDetailParamsSchema)({ formName: tooLong })).toThrow()
  })
})

describe('formAdminDetailResponseSchema', () => {
  test('accepts the same shape as a list item', () => {
    const result = decodeOrThrow(formAdminDetailResponseSchema)(validAdminItem)
    expect(result.name).toBe('contact-us')
  })

  test('rejects a payload missing the _admin block', () => {
    expect(() => decodeOrThrow(formAdminDetailResponseSchema)(validFormSummary)).toThrow()
  })
})
