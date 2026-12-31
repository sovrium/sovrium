/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveCardLayoutClasses } from './card-layout-classes'

describe('resolveCardLayoutClasses', () => {
  test('gives a flex child the classes it lays out with, its author class after them', () => {
    const card = resolveCardLayoutClasses({
      children: [
        {
          type: 'flex',
          props: { gap: 'sm', className: 'justify-between' },
          children: [{ type: 'text', content: '$record.title' }],
        },
      ],
    })
    expect(card.children[0]).toMatchObject({ layoutClassName: 'flex gap-2 justify-between' })
  })

  test('resolves a layout nested in a layout, and leaves other children as they came', () => {
    const text = { type: 'text', content: '$record.title' }
    const card = resolveCardLayoutClasses({
      children: [text, { type: 'flex', children: [{ type: 'grid', props: { columns: 2 } }] }],
    })
    expect(card.children[0]).toBe(text)
    expect(card.children[1]).toMatchObject({
      layoutClassName: 'flex',
      children: [{ layoutClassName: 'grid grid-cols-2' }],
    })
  })

  test('returns a card with no children unchanged', () => {
    const card = { aspectRatio: '4:3' }
    expect(resolveCardLayoutClasses(card)).toBe(card)
    expect(resolveCardLayoutClasses(undefined)).toBeUndefined()
  })
})
