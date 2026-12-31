/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptWebflowForms } from './webflow-form-adapter-service'

const FORMS_PAGE = {
  forms: [
    {
      id: 'form1',
      displayName: 'Quote Request',
      fields: [
        { f1: { displayName: 'Company', type: 'Plain' } },
        { f2: { displayName: 'Email', type: 'Email' } },
        { f3: { displayName: 'Secret', type: 'Password' } },
      ],
      responseSettings: { redirectUrl: 'https://example.com/thanks' },
    },
  ],
  pagination: { limit: 100, offset: 0, total: 1 },
}

const submission = (id: string, at: string, response: Readonly<Record<string, unknown>>) => ({
  id,
  displayName: 'Quote Request',
  dateSubmitted: at,
  formResponse: response,
  formId: 'form1',
})

const files = new Map<string, unknown>([
  ['raw/forms/page-0001.json', FORMS_PAGE],
  [
    'raw/forms/form1/submissions-0001.json',
    {
      formSubmissions: [
        submission('s2', '2026-02-01T00:00:00.000Z', { Company: 'Beta', Secret: 'hunter2' }),
        submission('s1', '2026-01-01T00:00:00.000Z', {
          Company: 'Acme',
          Email: 'a@acme.test',
          Budget: 1200,
        }),
      ],
    },
  ],
])

describe('adaptWebflowForms', () => {
  const [form] = adaptWebflowForms(files)

  test('reads each form with its fields as questions, and no Password field', () => {
    expect(form).toMatchObject({ tool: 'webflow', sourceId: 'form1', title: 'Quote Request' })
    expect(form?.questions.filter((one) => one.retired !== true)).toEqual([
      { sourceId: 'f1', title: 'Company', sourceType: 'Plain', required: false },
      { sourceId: 'f2', title: 'Email', sourceType: 'Email', required: false },
    ])
    expect(form?.thankYou).toEqual({ redirectUrl: 'https://example.com/thanks' })
    expect(form?.notExposed?.join(' ')).toContain('Password')
  })

  test('reads the submissions oldest first, answers keyed by field, a password never kept', () => {
    expect(form?.responses.map((one) => one.sourceId)).toEqual(['s1', 's2'])
    expect(form?.responses[0]?.answers).toEqual({
      f1: 'Acme',
      f2: 'a@acme.test',
      'retired:Budget': 1200,
    })
    expect(JSON.stringify(form)).not.toContain('hunter2')
  })

  test('keeps the answers of a field removed since as a retired question', () => {
    expect(form?.questions.find((one) => one.retired === true)).toEqual({
      sourceId: 'retired:Budget',
      title: 'Budget',
      sourceType: 'Plain',
      required: false,
      retired: true,
    })
  })
})
