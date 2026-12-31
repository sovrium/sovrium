/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfFromImagesActionSchema } from './from-images'

describe('PdfFromImagesActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfFromImagesActionSchema)
  const base = { name: 'bundleReceipts', type: 'pdf', operator: 'fromImages' } as const
  const output = { filename: 'receipts.pdf' }

  test('decodes a written list with every option', () => {
    const action = decode({
      ...base,
      props: {
        images: [{ key: 'receipts/1.jpg', bucket: 'library' }, { step: 'storePhoto' }],
        pageSize: 'Letter',
        orientation: 'landscape',
        fit: 'cover',
        margin: 18,
        output,
      },
    })
    expect(action.props.fit).toBe('cover')
  })

  test('decodes one template resolving to the list at run time', () => {
    const action = decode({ ...base, props: { images: '{{steps.photos.results}}', output } })
    expect(action.props.images).toBe('{{steps.photos.results}}')
  })

  test('refuses an empty list, an unknown page size and a negative margin', () => {
    expect(() => decode({ ...base, props: { images: [], output } })).toThrow()
    expect(() =>
      decode({ ...base, props: { images: ['a.jpg'], pageSize: 'B5', output } })
    ).toThrow()
    expect(() => decode({ ...base, props: { images: ['a.jpg'], margin: -4, output } })).toThrow()
  })
})
