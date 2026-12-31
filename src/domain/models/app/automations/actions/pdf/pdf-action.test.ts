/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfActionSchema } from './pdf-action'

describe('PdfActionSchema', () => {
  test('decodes the merge operator', () => {
    const action = Schema.decodeSync(PdfActionSchema)({
      name: 'merge',
      type: 'pdf',
      operator: 'merge',
      props: { inputs: ['a.pdf', 'b.pdf'], output: { filename: 'ab.pdf' } },
    })
    expect(action.operator).toBe('merge')
  })

  test('decodes split, pages, watermark, stamp, fillForm, inspect and fromImages', () => {
    const decode = Schema.decodeUnknownSync(PdfActionSchema)
    const file = 'a.pdf'
    const output = { filename: 'out.pdf' }
    const operators = [
      { operator: 'split', props: { file, every: 1, output } },
      { operator: 'pages', props: { file, operation: 'rotate', angle: 180, output } },
      { operator: 'watermark', props: { file, text: 'DRAFT', output } },
      { operator: 'stamp', props: { file, pageNumbers: {}, output } },
      { operator: 'fillForm', props: { file, fields: { name: 'Ada' }, output } },
      { operator: 'inspect', props: { file } },
      { operator: 'fromImages', props: { images: ['a.png'], output } },
    ]
    for (const { operator, props } of operators) {
      expect(String(decode({ name: operator, type: 'pdf', operator, props }).operator)).toBe(
        operator
      )
    }
  })

  test('refuses an operator the family does not have', () => {
    expect(() =>
      Schema.decodeUnknownSync(PdfActionSchema)({
        name: 'protect',
        type: 'pdf',
        operator: 'protect',
        props: { file: 'a.pdf', output: { filename: 'a.pdf' } },
      })
    ).toThrow()
  })
})
