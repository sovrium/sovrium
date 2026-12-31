/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfInspectActionSchema, PdfInspectResultSchema } from './inspect'

describe('PdfInspectActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfInspectActionSchema)

  test('decodes a file and nothing else', () => {
    const action = decode({
      name: 'inspectUpload',
      type: 'pdf',
      operator: 'inspect',
      props: { file: { record: { table: 'claims', id: '{{trigger.data.id}}', field: 'form' } } },
    })
    expect(action.operator).toBe('inspect')
  })

  test('refuses a step without a file', () => {
    expect(() =>
      decode({ name: 'inspectUpload', type: 'pdf', operator: 'inspect', props: {} })
    ).toThrow()
  })
})

describe('PdfInspectResultSchema', () => {
  test('decodes a two-page form with metadata', () => {
    const result = Schema.decodeSync(PdfInspectResultSchema)({
      pages: 2,
      pageSizes: [
        { width: 595.28, height: 841.89, rotation: 0 },
        { width: 792, height: 612, rotation: 90 },
      ],
      metadata: { title: 'Onboarding form', author: 'Acme' },
      encrypted: false,
      formFields: [
        { name: 'client_name', type: 'text', value: 'Acme SARL' },
        { name: 'plan', type: 'dropdown', value: ['Pro'], options: ['Starter', 'Pro'] },
      ],
    })
    expect(result.formFields).toHaveLength(2)
  })

  test('refuses a field type outside the known kinds', () => {
    expect(() =>
      Schema.decodeUnknownSync(PdfInspectResultSchema)({
        pages: 1,
        pageSizes: [{ width: 595.28, height: 841.89, rotation: 0 }],
        metadata: {},
        encrypted: false,
        formFields: [{ name: 'x', type: 'barcode' }],
      })
    ).toThrow()
  })
})
