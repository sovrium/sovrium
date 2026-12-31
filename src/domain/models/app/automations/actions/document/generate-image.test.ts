/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DocumentGenerateImageActionSchema } from './generate-image'

describe('DocumentGenerateImageActionSchema', () => {
  const decode = Schema.decodeUnknownSync(DocumentGenerateImageActionSchema)
  const base = { name: 'renderBadge', type: 'document', operator: 'generateImage' } as const
  const output = { filename: 'badge.png' }

  test('decodes an SVG render with a width', () => {
    const action = decode({
      ...base,
      props: {
        template: { asset: 'templates/badge.svg' },
        format: 'webp',
        quality: 80,
        width: 600,
        output,
      },
    })
    expect(action.props.format).toBe('webp')
    expect(action.props.width).toBe(600)
  })

  test('accepts an explicit templateType', () => {
    const action = decode({
      ...base,
      props: {
        template: { inline: '<div>Card</div>' },
        templateType: 'html',
        width: 1200,
        height: 630,
        output,
      },
    })
    expect(action.props.templateType).toBe('html')
  })

  test('refuses AVIF, an out-of-range quality and a zero or fractional size', () => {
    const template = { inline: '<svg/>' }
    expect(() => decode({ ...base, props: { template, output, format: 'avif' } })).toThrow()
    expect(() => decode({ ...base, props: { template, output, quality: 0 } })).toThrow()
    expect(() => decode({ ...base, props: { template, output, width: 0 } })).toThrow()
    expect(() => decode({ ...base, props: { template, output, height: 10.5 } })).toThrow()
  })

  test('accepts the og preset on an HTML template, as PNG or JPEG', () => {
    const template = { inline: '<div>{{title}}</div>' }
    expect(decode({ ...base, props: { template, preset: 'og', output } }).props.preset).toBe('og')
    const jpeg = decode({ ...base, props: { template, preset: 'og', format: 'jpeg', output } })
    expect(jpeg.props.format).toBe('jpeg')
  })

  test('refuses a size, webp or an SVG template with the og preset', () => {
    const og = { template: { inline: '<div>{{title}}</div>' }, preset: 'og', output }
    expect(() => decode({ ...base, props: { ...og, width: 600 } })).toThrow(/preset 'og'/)
    expect(() => decode({ ...base, props: { ...og, height: 300 } })).toThrow(/preset 'og'/)
    expect(() => decode({ ...base, props: { ...og, format: 'webp' } })).toThrow(/preset 'og'/)
    expect(() => decode({ ...base, props: { ...og, templateType: 'svg' } })).toThrow(/preset 'og'/)
  })

  test('takes a locale', () => {
    const props = { template: { inline: '<svg/>' }, locale: 'fr', output }
    expect(decode({ ...base, props }).props.locale).toBe('fr')
  })
})
