/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectUntitledLinkedBoxWarnings, holdsControls } from './linked-box-controls-validation'

const page = (components: readonly unknown[]) => ({
  pages: [{ name: 'studio', path: '/', components }],
})

const cardHolding = (...children: readonly unknown[]) => ({ type: 'card', children })

describe('holdsControls', () => {
  test.each(['video', 'audio', 'iframe', 'customHTML', 'button', 'link', 'input', 'code', 'table'])(
    'a %s child is a control',
    (type) => {
      expect(holdsControls(cardHolding({ type }))).toBe(true)
    }
  )

  test('video and audio count whatever controls says', () => {
    expect(holdsControls(cardHolding({ type: 'video', props: { controls: false } }))).toBe(true)
    expect(holdsControls(cardHolding({ type: 'audio' }))).toBe(true)
  })

  test.each(['text', 'image', 'icon', 'badge', 'avatar', 'separator'])(
    'a purely visual %s child is not a control',
    (type) => {
      expect(holdsControls(cardHolding({ type }))).toBe(false)
    }
  )

  test('a child with a click of its own is a control', () => {
    expect(
      holdsControls(cardHolding({ type: 'text', interactions: { click: { navigate: '/a' } } }))
    ).toBe(true)
  })

  test('a container is looked into, not counted itself', () => {
    expect(holdsControls(cardHolding({ type: 'flex', children: [{ type: 'text' }] }))).toBe(false)
    expect(holdsControls(cardHolding({ type: 'flex', children: [{ type: 'iframe' }] }))).toBe(true)
  })

  test('an alert counts only when its close button is drawn', () => {
    expect(holdsControls(cardHolding({ type: 'alert' }))).toBe(false)
    expect(holdsControls(cardHolding({ type: 'alert', props: { dismissible: true } }))).toBe(true)
  })

  test('a type the rule does not know counts as a control', () => {
    expect(holdsControls(cardHolding({ type: 'some-future-widget' }))).toBe(true)
  })

  test('text children given as strings are not controls', () => {
    expect(holdsControls(cardHolding('Plain words'))).toBe(false)
    expect(holdsControls({ type: 'card' })).toBe(false)
  })
})

describe('collectUntitledLinkedBoxWarnings', () => {
  const untitled = {
    type: 'card',
    interactions: { click: { navigate: '/tours' } },
    children: [{ type: 'video' }],
  }

  test('names the page and the card of an untitled linked card holding controls', () => {
    const [warning, ...rest] = collectUntitledLinkedBoxWarnings(page([untitled]))
    expect(rest).toEqual([])
    expect(warning?.path).toBe('pages[0].components[0]')
    expect(warning?.message).toContain('the card on page "studio"')
    expect(warning?.message).toContain('Give it a title')
  })

  test('says nothing for a titled card, a card holding no control, or a card that leads nowhere', () => {
    expect(collectUntitledLinkedBoxWarnings(page([{ ...untitled, title: 'Kiln tour' }]))).toEqual(
      []
    )
    expect(
      collectUntitledLinkedBoxWarnings(page([{ ...untitled, children: [{ type: 'text' }] }]))
    ).toEqual([])
    expect(
      collectUntitledLinkedBoxWarnings(page([{ type: 'card', children: [{ type: 'video' }] }]))
    ).toEqual([])
  })

  test('an item leading by its navigate action counts', () => {
    const item = {
      type: 'item',
      action: { type: 'navigate', path: '/orders' },
      children: [{ type: 'button' }],
    }
    expect(collectUntitledLinkedBoxWarnings(page([item]))[0]?.message).toContain('the item')
  })

  test('finds a card nested in a section and in a component template', () => {
    const warnings = collectUntitledLinkedBoxWarnings({
      pages: [{ name: 'home', components: [{ type: 'flex', children: [untitled] }] }],
      components: [{ name: 'tour-card', ...untitled }],
    })
    expect(warnings.map((warning) => warning.path)).toEqual([
      'pages[0].components[0].children[0]',
      'components[0]',
    ])
  })

  test('a config that is not an object earns nothing', () => {
    expect(collectUntitledLinkedBoxWarnings(undefined)).toEqual([])
  })
})
