/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { EXTRACTED_PASSWORD_DROPPED, canonicalFormOfExtracted } from './extracted-form-service'
import { planForms } from './form/mapper-service'
import type { ExtractedForm } from './extracted-form'

const MOORING: ExtractedForm = {
  sourceId: '/contact#form-0',
  name: 'mooring-request',
  fields: [
    { name: 'name', label: 'Your name', inputType: 'text', required: true },
    { name: 'email', inputType: 'email', required: true },
    {
      name: 'berth-size',
      inputType: 'select',
      required: false,
      options: [
        { value: 's', label: 'Small' },
        { value: 'l', label: 'Large' },
      ],
    },
    { name: 'message', inputType: 'textarea', required: false },
    { name: 'utm-source', inputType: 'hidden', required: false },
    { name: 'secret', inputType: 'password', required: false },
  ],
  redirect: '/thanks',
  successMessage: 'We will be in touch.',
}

describe('an extracted form, read as the form mapper reads a form', () => {
  const form = canonicalFormOfExtracted(MOORING)

  test('keeps its name as its title, so the forms entry takes the name the page holds', () => {
    expect(form.title).toBe('mooring-request')
    expect(form.sourceId).toBe('/contact#form-0')
    expect(form.responses).toEqual([])
  })

  test('takes its readable title when the page names one', () => {
    expect(canonicalFormOfExtracted({ ...MOORING, title: 'Mooring request' }).title).toBe(
      'Mooring request'
    )
  })

  test("reads its inputs through Webflow's field types, in page order, and keeps the others' names", () => {
    expect(form.questions.map((question) => [question.title, question.sourceType])).toEqual([
      ['name', 'Plain'],
      ['email', 'Email'],
      ['berth-size', 'select'],
      ['message', 'textarea'],
    ])
    expect(form.questions[2]?.choices?.map((choice) => choice.label)).toEqual(['Small', 'Large'])
  })

  test('makes a hidden input a hidden field and never imports a password input', () => {
    expect(form.hiddenFields).toEqual(['utm-source'])
    expect(form.notExposed).toEqual([EXTRACTED_PASSWORD_DROPPED])
  })

  test('turns the success message and the redirect into the thank-you screen', () => {
    expect(form.thankYou).toEqual({ message: 'We will be in touch.', redirectUrl: '/thanks' })
  })

  test('becomes a forms entry of that name, bound to its responses table', () => {
    const plan = planForms([form], { into: EMPTY_APP, maxFormId: 0 })
    expect(plan.section.created.map((created) => [created.name, created.table])).toEqual([
      ['mooring-request', 'mooring_request_responses'],
    ])
    expect(plan.unmapped.some((item) => item.reason === EXTRACTED_PASSWORD_DROPPED)).toBe(true)
  })
})
