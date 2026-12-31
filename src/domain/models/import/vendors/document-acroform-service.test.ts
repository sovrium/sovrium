/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { acroFormOf, readableFieldName, type PdfFormField } from './document-acroform-service'

const file = { fileName: 'intake.pdf', stem: 'intake' }

const field = (over: Partial<PdfFormField> & Pick<PdfFormField, 'name'>): PdfFormField => ({
  kind: 'text',
  page: 0,
  top: 700,
  left: 72,
  required: false,
  readOnly: false,
  ...over,
})

describe('readableFieldName', () => {
  test('makes a field name readable', () => {
    expect(readableFieldName('email_address')).toBe('Email address')
    expect(readableFieldName('tShirtSize')).toBe('T shirt size')
  })
})

describe('acroFormOf', () => {
  const form = acroFormOf(file, {
    pages: 2,
    title: 'Conference intake',
    fields: [
      field({ name: 'ticket', kind: 'radio', page: 1, options: ['Standard', 'Student'] }),
      field({ name: 'email', top: 650, required: true, maxLength: 120, tooltip: 'Email address' }),
      field({ name: 'full_name', top: 700, required: true }),
      field({ name: 'notes', top: 540, multiline: true }),
      field({ name: 'office', top: 80, readOnly: true, tooltip: 'For office use only' }),
      field({ name: 'print', kind: 'button', top: 60 }),
      field({
        name: 'workshops',
        kind: 'list',
        page: 1,
        top: 500,
        multiselect: true,
        options: ['A'],
      }),
      field({ name: 'sign', kind: 'signature', page: 1, top: 100 }),
    ],
  })

  test('orders the fields page by page, top to bottom, labelled by tooltip or readable name', () => {
    expect(form.questions.map((question) => [question.title, question.sourceType])).toEqual([
      ['Full name', 'short-text'],
      ['Email address', 'short-text'],
      ['Notes', 'long-text'],
      ['Ticket', 'single-choice'],
      ['Workshops', 'multiple-choice'],
      ['Sign', 'signature'],
    ])
    expect(form.questions[1]).toMatchObject({ required: true, properties: { maxLength: 120 } })
  })

  test('makes one step per page holding fields, titled from the PDF', () => {
    expect(form.title).toBe('Conference intake')
    expect(form.pages.map((page) => page.questions.length)).toEqual([3, 3])
  })

  test('leaves a read-only field and a push button out, and reports them', () => {
    expect(form.skipped).toContainEqual(
      expect.objectContaining({ source: 'For office use only', kind: 'question' })
    )
    expect(form.skipped).toContainEqual(
      expect.objectContaining({ source: 'Print', kind: 'question' })
    )
  })
})
