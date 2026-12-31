/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CONVERT_INPUT_TYPES, DocumentConvertActionSchema } from './convert'

describe('DocumentConvertActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentConvertActionSchema)
  const base = { name: 'toPdf', type: 'document', operator: 'convert' } as const
  const output = { filename: 'contract.pdf' }

  test('decodes a conversion of a file named by every file reference form', () => {
    const inputs = [
      'uploads/contract.docx',
      { key: 'uploads/contract.docx', bucket: 'library' },
      { step: 'fillContract' },
      { asset: 'legal/terms.docx' },
      { record: { table: 'contracts', id: '{{trigger.data.id}}', field: 'draft' } },
    ]
    for (const input of inputs) {
      expect(decode({ ...base, props: { input, output } }).props.input).toEqual(input)
    }
  })

  test('takes an explicit input type', () => {
    const action = decode({ ...base, props: { input: 'exports/q3', inputType: 'xlsx', output } })
    expect(action.props.inputType).toBe('xlsx')
  })

  test('names office, HTML and image inputs, and nothing else', () => {
    expect(CONVERT_INPUT_TYPES).toEqual([
      'docx',
      'xlsx',
      'pptx',
      'odt',
      'ods',
      'odp',
      'html',
      'image',
    ])
    expect(() => decode({ ...base, props: { input: 'a.mp3', inputType: 'mp3', output } })).toThrow()
    expect(() => decode({ ...base, props: { input: 'a.rtf', inputType: 'rtf', output } })).toThrow()
  })

  test('requires an input and an output', () => {
    expect(() => decode({ ...base, props: { output } })).toThrow()
    expect(() => decode({ ...base, props: { input: 'a.docx' } })).toThrow()
  })
})
