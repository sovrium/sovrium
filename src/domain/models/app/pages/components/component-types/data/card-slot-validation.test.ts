/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCardSlotComponents } from './card-slot-validation'

/** A board whose card holds `child`. */
const board = (child: unknown) => ({ type: 'kanban', card: { children: [child] } })

const page = (component: unknown) => ({
  pages: [{ name: 'p', path: '/', components: [component] }],
})

describe('validateCardSlotComponents', () => {
  test('accepts record components in a board card', () => {
    const board = {
      type: 'kanban',
      card: {
        children: [
          { type: 'text', content: '$record.title' },
          { type: 'qr-code', value: '$record.tag' },
          { type: 'avatar', label: '$record.holder' },
        ],
      },
    }
    expect(validateCardSlotComponents(page(board))).toEqual([])
  })

  test('refuses a list in a board card, naming the slot and the type', () => {
    const board = { type: 'kanban', card: { children: [{ type: 'list', dataSource: {} }] } }
    const [message] = validateCardSlotComponents(page(board))
    expect(message).toContain('card.children')
    expect(message).toContain('list')
  })

  test('refuses a data component nested in a gallery card container', () => {
    const gallery = {
      type: 'gallery',
      galleryCard: { children: [{ type: 'container', children: [{ type: 'chart' }] }] },
    }
    const [message] = validateCardSlotComponents(page(gallery))
    expect(message).toContain('galleryCard.children')
    expect(message).toContain('chart')
  })

  test('refuses any child that carries its own dataSource', () => {
    const board = { type: 'kanban', card: { children: [{ type: 'custom', dataSource: {} }] } }
    expect(validateCardSlotComponents(page(board))).toHaveLength(1)
  })

  test('accepts a card qr-code with a valid size and ecc', () => {
    const board = {
      type: 'kanban',
      card: { children: [{ type: 'qr-code', value: '$record.tag', size: 96, ecc: 'H' }] },
    }
    expect(validateCardSlotComponents(page(board))).toEqual([])
  })

  test('refuses a card qr-code size that is not a positive whole number', () => {
    for (const size of [-5, 0, 1.5, '96" onload="x"']) {
      const gallery = {
        type: 'gallery',
        galleryCard: { children: [{ type: 'qr-code', value: '$record.tag', size }] },
      }
      const [message] = validateCardSlotComponents(page(gallery))
      expect(message, String(size)).toContain('`size`')
      expect(message).toContain('galleryCard.children')
    }
  })

  test('refuses a card qr-code ecc outside L, M, Q, H', () => {
    const board = {
      type: 'kanban',
      card: { children: [{ type: 'qr-code', value: '$record.tag', ecc: 'Z' }] },
    }
    const [message] = validateCardSlotComponents(page(board))
    expect(message).toContain('`ecc`')
  })

  test('ignores a config without pages', () => {
    expect(validateCardSlotComponents({})).toEqual([])
  })

  test('refuses a template placed in a card that holds a data component, naming both and the fix', () => {
    const templates = [
      { name: 'piece-list', type: 'container', children: [{ type: 'list', dataSource: {} }] },
      { name: 'wrapped-list', type: 'container', children: [{ $ref: 'piece-list' }] },
      { name: 'piece-label', type: 'text', content: 'Label: $label' },
      { name: 'loop', type: 'container', children: [{ $ref: 'loop' }] },
    ]
    const withTemplates = (component: unknown) => ({ components: templates, ...page(component) })
    const listed = withTemplates(board({ $ref: 'piece-list' }))
    expect(validateCardSlotComponents(listed)).toEqual([
      'pages[0].components[0].card.children[0] places template "piece-list", which holds a data component (`list`): a card draws only components bound to its record. Place the `list` on the page instead.',
    ])
    const gallery = { type: 'gallery', galleryCard: { children: [{ component: 'wrapped-list' }] } }
    const [nested] = validateCardSlotComponents(withTemplates(gallery))
    expect(nested).toContain('galleryCard.children[0] places template "wrapped-list"')
    for (const child of [{ $ref: 'piece-label' }, { $ref: 'loop' }, { $ref: 'missing' }]) {
      expect(validateCardSlotComponents(withTemplates(board(child)))).toEqual([])
    }
  })

  test('refuses each placement once, at any depth, in a board, a gallery and a carousel', () => {
    const templates = [
      { name: 'piece-list', type: 'container', children: [{ type: 'list', dataSource: {} }] },
    ]
    const inlineList = { type: 'list', dataSource: { table: 'pieces' } }
    const messagesOf = (component: unknown) =>
      validateCardSlotComponents({ components: templates, ...page(component) })
    expect(
      messagesOf(board({ type: 'flex', children: [{ type: 'text' }, { $ref: 'piece-list' }] }))
    ).toEqual([
      expect.stringContaining(
        'pages[0].components[0].card.children[0].children[1] places template "piece-list"'
      ),
    ])
    const overlay = messagesOf({
      type: 'gallery',
      galleryCard: { hoverOverlay: { children: [{ $ref: 'piece-list' }, inlineList] } },
    })
    expect(overlay).toHaveLength(2)
    expect(overlay[1]).toBe(
      'pages[0].components[0].galleryCard.hoverOverlay.children[1] is a data component (`list`): a card draws only components bound to its record. Place the `list` on the page instead.'
    )
    const carousel = messagesOf({
      type: 'carousel',
      galleryCard: { children: [{ $ref: 'piece-list' }, { type: 'flex', children: [inlineList] }] },
    })
    expect(carousel).toHaveLength(2)
    // Written straight in a judged slot, a data component keeps its own sentence, once.
    expect(messagesOf({ type: 'gallery', galleryCard: { children: [inlineList] } })).toEqual([
      expect.stringContaining('gallery: `galleryCard.children` holds a data component (`list`)'),
    ])
    expect(messagesOf(board(inlineList))).toEqual([
      expect.stringContaining('kanban: `card.children` holds a data component (`list`)'),
    ])
  })
})
