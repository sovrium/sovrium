/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfStampActionSchema } from './stamp'

describe('PdfStampActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfStampActionSchema)
  const base = { name: 'stampContract', type: 'pdf', operator: 'stamp' } as const
  const file = { step: 'renderContract' }
  const output = { filename: 'contract.pdf' }

  test('decodes each of the three marks', () => {
    expect(
      decode({
        ...base,
        props: { file, text: 'Received 2026-10-07', position: 'top-right', output },
      }).props.text
    ).toBe('Received 2026-10-07')
    expect(
      decode({
        ...base,
        props: {
          file,
          image: { asset: 'images/signature.png' },
          at: { x: 380, y: 700 },
          pages: '3',
          output,
        },
      }).props.at
    ).toEqual({ x: 380, y: 700 })
    expect(
      decode({
        ...base,
        props: { file, pageNumbers: { format: '{n}/{total}', startAt: 1 }, pages: '2-', output },
      }).props.pageNumbers
    ).toEqual({ format: '{n}/{total}', startAt: 1 })
  })

  test('refuses two marks, and none', () => {
    expect(() =>
      decode({ ...base, props: { file, text: 'Paid', pageNumbers: {}, output } })
    ).toThrow(/exactly one/)
    expect(() => decode({ ...base, props: { file, output } })).toThrow(/exactly one/)
  })

  test('refuses position and at together', () => {
    expect(() =>
      decode({
        ...base,
        props: { file, text: 'Paid', position: 'top-left', at: { x: 10, y: 10 }, output },
      })
    ).toThrow(/not both/)
  })

  test('refuses a negative startAt', () => {
    expect(() =>
      decode({ ...base, props: { file, pageNumbers: { startAt: -1 }, output } })
    ).toThrow()
  })
})
