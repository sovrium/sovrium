/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  COMPONENT_CHILDREN_RULES,
  validateComponentChildren,
} from './component-children-validation'
import { ComponentTypeSchema } from './component-type-union'

const page = (component: unknown) => ({
  pages: [{ name: 'p', path: '/', components: [component] }],
})
const image = { type: 'image', props: { src: '/a.avif', alt: 'A' } }

describe('component children rules', () => {
  test('every rule names real component types', () => {
    const decodes = Schema.is(ComponentTypeSchema)
    for (const rule of COMPONENT_CHILDREN_RULES) {
      expect(decodes(rule.type)).toBe(true)
      for (const accepted of rule.accepts) expect(decodes(accepted)).toBe(true)
    }
  })

  test('one medium in a fixed-ratio frame is accepted', () => {
    expect(
      validateComponentChildren(page({ type: 'aspect-ratio', ratio: 1, children: [image] }))
    ).toEqual([])
  })

  test('a second child is refused, naming the frame and its one child', () => {
    const [message] = validateComponentChildren(
      page({ type: 'aspect-ratio', ratio: 1, children: [image, image] })
    )
    expect(message).toContain('`aspect-ratio`')
    expect(message).toContain('one child')
    expect(message).toContain('pages[0].components[0]')
  })

  test('a child that is not a medium is refused by its type, at any depth', () => {
    const messages = validateComponentChildren(
      page({
        type: 'container',
        children: [
          {
            type: 'aspect-ratio',
            ratio: '16/9',
            children: [{ type: 'text', content: 'Hello' }],
          },
        ],
      })
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('`text`')
  })

  test('a string child counts as text', () => {
    expect(
      validateComponentChildren(page({ type: 'aspect-ratio', ratio: 1, children: ['Hello'] }))[0]
    ).toContain('`text`')
  })

  test('other containers are not governed', () => {
    expect(validateComponentChildren(page({ type: 'card', children: [image, image] }))).toEqual([])
  })
})

describe('the message-scroller rule', () => {
  test('turns and notes pass; anything else is refused, naming the accepted types', () => {
    const turn = { type: 'message', children: [{ type: 'bubble', content: 'Hi' }] }
    const note = { type: 'marker', content: 'Today' }
    expect(
      validateComponentChildren(
        page({ type: 'message-scroller', height: '320px', children: [note, turn] })
      )
    ).toEqual([])
    const [message] = validateComponentChildren(
      page({
        type: 'message-scroller',
        height: '320px',
        children: [turn, { type: 'text', content: 'x' }],
      })
    )
    expect(message).toContain('a `message-scroller` holds a `text`')
    expect(message).toContain('`marker`')
  })
})

const boundTurn = { type: 'message', children: [{ type: 'bubble', content: '$record.body' }] }
const boundDay = { type: 'marker', content: '$record.created_at' }
const bound = (children: readonly unknown[], extra: Record<string, unknown> = {}) =>
  page({
    type: 'message-scroller',
    height: '320px',
    dataSource: { table: 'messages' },
    children,
    ...extra,
  })

describe('the bound message-scroller rule', () => {
  test('one turn template and one marker pass', () => {
    expect(
      validateComponentChildren(bound([boundDay, boundTurn], { authorField: 'author' }))
    ).toEqual([])
  })

  test('a bound frame holding two turns, or none, is refused', () => {
    expect(validateComponentChildren(bound([boundTurn, boundTurn]))[0]).toContain(
      'exactly one `message`'
    )
    expect(validateComponentChildren(bound([boundDay]))[0]).toContain('it holds 0')
  })

  test('a bound frame holding two markers is refused', () => {
    expect(validateComponentChildren(bound([boundDay, boundDay, boundTurn]))[0]).toContain(
      'at most one `marker`'
    )
  })

  test('authorField and dayField on an unbound frame are refused, each named', () => {
    const messages = validateComponentChildren(
      page({
        type: 'message-scroller',
        height: '320px',
        authorField: 'author',
        dayField: 'created_at',
        children: [boundTurn],
      })
    )
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain('`authorField`')
    expect(messages[1]).toContain('`dayField`')
  })
})
