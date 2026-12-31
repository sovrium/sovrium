/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DocumentActionSchema } from './document-action'

describe('DocumentActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentActionSchema)
  const output = { filename: 'out' }

  test('holds the four generation operators and convert', () => {
    const operators = [
      { operator: 'generatePdf', props: { template: { inline: '<p>x</p>' }, output } },
      { operator: 'generateImage', props: { template: { inline: '<svg/>' }, output } },
      { operator: 'generateDocx', props: { template: { asset: 't.docx' }, output } },
      { operator: 'generateXlsx', props: { data: '{{rows}}', output } },
      { operator: 'convert', props: { input: 'uploads/contract.docx', output } },
    ].map((action) => decode({ name: 'step', type: 'document', ...action }).operator)
    expect(operators).toEqual([
      'generatePdf',
      'generateImage',
      'generateDocx',
      'generateXlsx',
      'convert',
    ])
  })

  test('refuses an operator of another family', () => {
    expect(() =>
      decode({
        name: 'step',
        type: 'document',
        operator: 'merge',
        props: { inputs: ['a.pdf'], output },
      })
    ).toThrow()
  })
})
