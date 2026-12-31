/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfWatermarkActionSchema } from './watermark'

describe('PdfWatermarkActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfWatermarkActionSchema)
  const base = { name: 'markDraft', type: 'pdf', operator: 'watermark' } as const
  const file = { step: 'renderQuote' }
  const output = { filename: 'quote-draft.pdf' }

  test('decodes a text watermark with every option', () => {
    const action = decode({
      ...base,
      props: {
        file,
        text: 'DRAFT',
        opacity: 0.15,
        angle: 30,
        position: 'center',
        fontSize: 72,
        color: '#cc0000',
        pages: '2-',
        output,
      },
    })
    expect(action.props.text).toBe('DRAFT')
  })

  test('decodes an image watermark', () => {
    const action = decode({
      ...base,
      props: { file, image: { asset: 'images/logo.png' }, width: 200, output },
    })
    expect(action.props.image).toEqual({ asset: 'images/logo.png' })
  })

  test('refuses both marks, and neither', () => {
    expect(() =>
      decode({ ...base, props: { file, text: 'DRAFT', image: 'logo.png', output } })
    ).toThrow(/exactly one/)
    expect(() => decode({ ...base, props: { file, output } })).toThrow(/exactly one/)
  })

  test('refuses an opacity above 1 and an unknown anchor', () => {
    expect(() => decode({ ...base, props: { file, text: 'DRAFT', opacity: 30, output } })).toThrow()
    expect(() =>
      decode({ ...base, props: { file, text: 'DRAFT', position: 'middle', output } })
    ).toThrow()
  })
})
