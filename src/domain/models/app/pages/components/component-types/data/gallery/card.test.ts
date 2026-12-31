/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionSchema } from '../../../action'
import { GalleryCardSchema } from './card'

describe('GalleryCardSchema', () => {
  const decode = Schema.decodeUnknownSync(GalleryCardSchema)
  const decodeAction = Schema.decodeUnknownSync(ActionSchema)

  test('accepts card with coverImage and children', () => {
    const result = decode({
      coverImage: '$record.image',
      children: [{ type: 'h3', content: '$record.name' }],
    })
    expect(result.coverImage).toBe('$record.image')
  })

  test('accepts a cover loaded lazily or eagerly, and nothing else', () => {
    expect(decode({ coverImage: '$record.image', loading: 'eager' }).loading).toBe('eager')
    expect(decode({ coverImage: '$record.image', loading: 'lazy' }).loading).toBe('lazy')
    expect(decode({ coverImage: '$record.image' }).loading).toBeUndefined()
    expect(() => decode({ coverImage: '$record.image', loading: 'auto' })).toThrow()
  })

  test('accepts card with hoverOverlay', () => {
    const result = decode({
      hoverOverlay: { children: [{ type: 'button', content: 'Quick View' }] },
    })
    expect(result.hoverOverlay).toBeDefined()
  })

  test('accepts a card whose click navigates to a record path', () => {
    const result = decode({ onClick: { type: 'navigate', path: '/products/$record.slug' } })
    expect(result.onClick).toEqual({ type: 'navigate', path: '/products/$record.slug' })
  })

  test('accepts a card whose click opens the record in a drawer, as a board card does', () => {
    const result = decode({ onClick: { action: 'openSheet', component: 'person-detail' } })
    expect(result.onClick).toEqual({ action: 'openSheet', component: 'person-detail' })
  })

  test('refuses every other action — a card click never ran one', () => {
    const refused: readonly unknown[] = [
      { type: 'crud', operation: 'create', table: 'products' },
      { type: 'fetch', url: '/api/ping' },
      { type: 'toast', message: 'Saved', variant: 'success' },
      { type: 'automation', name: 'notify-team' },
      { type: 'auth', method: 'logout' },
    ]
    for (const onClick of refused) {
      // Each is a well-formed action elsewhere, so the card refuses the verb,
      // not a malformed value.
      expect(() => decodeAction(onClick), JSON.stringify(onClick)).not.toThrow()
      expect(() => decode({ onClick }), JSON.stringify(onClick)).toThrow()
    }
  })

  test('refuses an openSheet click that names no drawer', () => {
    expect(() => decode({ onClick: { action: 'openSheet' } })).toThrow()
  })

  test('accepts empty card', () => {
    expect(decode({})).toBeDefined()
  })

  test('rejects children with empty array', () => {
    expect(() => decode({ children: [] })).toThrow()
  })
})
