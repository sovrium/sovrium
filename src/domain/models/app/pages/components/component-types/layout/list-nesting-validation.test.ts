/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateListNesting } from './list-nesting-validation'

const item = { type: 'container', element: 'li', children: ['Pricing'] }
const list = (element: string, children: readonly unknown[]) => ({
  type: 'container',
  element,
  children,
})
const pageOf = (components: readonly unknown[], templates?: readonly unknown[]) => ({
  pages: [{ name: 'home', path: '/', components }],
  ...(templates === undefined ? {} : { components: templates }),
})

describe('list nesting', () => {
  test('a ul or ol holding li containers is accepted', () => {
    expect(validateListNesting(pageOf([list('ul', [item, item]), list('ol', [item])]))).toEqual([])
  })

  test('an li inside a nav is refused, naming its path', () => {
    const [message, ...rest] = validateListNesting(pageOf([list('nav', [item])]))
    expect(rest).toEqual([])
    expect(message).toStartWith('pages[0].components[0].children[0]: an "li" container')
  })

  test('an li loose at the top of a page is refused', () => {
    expect(validateListNesting(pageOf([item]))[0]).toStartWith('pages[0].components[0]:')
  })

  test('an li nested under an li, not directly in the list, is refused', () => {
    const nested = { ...item, children: [item] }
    expect(validateListNesting(pageOf([list('ul', [nested])]))).toHaveLength(1)
  })

  test('a list child that is not an li is refused, naming what it is', () => {
    const link = { type: 'link', props: { href: '/' }, content: 'Home' }
    const [message] = validateListNesting(pageOf([list('ul', [item, link])]))
    expect(message).toStartWith('pages[0].components[0].children[1]: a "ul" container')
    expect(message).toContain('`link`')
  })

  test('a text child of a list is refused', () => {
    expect(validateListNesting(pageOf([list('ol', ['Step one'])]))[0]).toContain('a text')
  })

  test('a placement of a template rooted on an li counts as an item, in a list only', () => {
    const templates = [{ name: 'nav-item', ...item }]
    expect(
      validateListNesting(pageOf([list('ul', [{ component: 'nav-item' }])], templates))
    ).toEqual([])
    expect(validateListNesting(pageOf([{ $ref: 'nav-item', vars: {} }], templates))).toHaveLength(1)
  })

  test('a placement of a template not rooted on an li is refused in a list', () => {
    const templates = [{ name: 'card', type: 'container', children: [] }]
    const [message] = validateListNesting(pageOf([list('ul', [{ component: 'card' }])], templates))
    expect(message).toContain('`card`')
  })

  test('a placement naming no template is left to the rule that refuses it', () => {
    expect(validateListNesting(pageOf([list('ul', [{ component: 'missing' }])]))).toEqual([])
  })

  test('a template rooted on an li is not judged where it is declared', () => {
    expect(validateListNesting({ components: [{ name: 'nav-item', ...item }] })).toEqual([])
  })

  test('a template tree is judged like a page tree', () => {
    const [message] = validateListNesting({
      components: [{ name: 'menu', ...list('ul', [{ type: 'text', content: 'x' }]) }],
    })
    expect(message).toStartWith('components[0].children[0]:')
  })

  test("a placement's slotted components are not judged against the placement", () => {
    const templates = [{ name: 'menu', ...list('ul', []), children: '$children' }]
    expect(
      validateListNesting(pageOf([{ component: 'menu', children: [item, item] }], templates))
    ).toEqual([])
  })

  test("a list's responsive children are its direct children", () => {
    const ul = { ...list('ul', [item]), responsive: { md: { children: [item, item] } } }
    expect(validateListNesting(pageOf([ul]))).toEqual([])
  })
})
