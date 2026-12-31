/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { SectionFieldSchema } from './section'

describe('SectionFieldSchema', () => {
  it('decodes a minimal section', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({ kind: 'section' })
    expect(result.kind).toBe('section')
    expect(result.heading).toBeUndefined()
  })

  it('decodes a section with heading and description', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({
      kind: 'section',
      heading: 'Personal Info',
      description: 'Tell us about yourself.',
    })
    expect(result.heading).toBe('Personal Info')
    expect(result.description).toBe('Tell us about yourself.')
  })

  it('decodes a section with a visibleWhen rule', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({
      kind: 'section',
      heading: 'Admin Only',
      visibleWhen: { field: 'role', operator: 'eq', value: 'admin' },
    })
    expect(result.visibleWhen?.field).toBe('role')
    expect(result.visibleWhen?.operator).toBe('eq')
  })

  it('rejects wrong kind discriminator', () => {
    expect(() =>
      Schema.decodeUnknownSync(SectionFieldSchema)({ kind: 'standalone', heading: 'Section' })
    ).toThrow()
  })

  it('rejects an invalid visibleWhen rule', () => {
    expect(() =>
      Schema.decodeSync(SectionFieldSchema)({
        kind: 'section',
        visibleWhen: { field: '', operator: 'eq', value: 'x' },
      })
    ).toThrow()
  })

  it('decodes a section showing a picture, and refuses one read from javascript:', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({
      kind: 'section',
      heading: 'The tagine',
      media: { type: 'image', src: '/menu/tagine.avif', alt: 'A lamb tagine' },
    })
    expect(result.media?.type).toBe('image')
    expect(() =>
      Schema.decodeSync(SectionFieldSchema)({
        kind: 'section',
        media: { type: 'image', src: 'javascript:alert(1)', alt: '' },
      })
    ).toThrow('javascript:alert(1)')
  })
})
