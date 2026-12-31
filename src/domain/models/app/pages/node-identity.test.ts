/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '../app'
import {
  EXPORT_NODE_ID_KEY,
  escapePointerSegment,
  isTemplatePlacement,
  nodeIdsOf,
  pointerTo,
} from './node-identity'

describe('nodeIdsOf', () => {
  test('lists every component and string child depth first, by path id', () => {
    const ids = nodeIdsOf({
      name: 'dashboard',
      components: [
        { type: 'text', key: 'title', content: 'Hi' },
        { type: 'flex', children: [{ type: 'button', children: ['Save'] }] },
      ],
    })
    expect(ids.map((entry) => [entry.id, entry.kind, entry.key])).toEqual([
      ['dashboard:/components/0', 'component', 'title'],
      ['dashboard:/components/1', 'component', undefined],
      ['dashboard:/components/1/children/0', 'component', undefined],
      ['dashboard:/components/1/children/0/children/0', 'text', undefined],
    ])
  })

  test('walks the slots a type declares, listed and single', () => {
    const ids = nodeIdsOf({
      name: 'p',
      components: [
        {
          type: 'card',
          action: { type: 'button', key: 'more' },
          footer: [{ type: 'text', content: 'Footer' }],
        },
      ],
    }).map((entry) => entry.pointer)
    expect(ids).toEqual(['/components/0', '/components/0/action', '/components/0/footer/0'])
  })

  test('walks each breakpoint children and escapes the pointer', () => {
    const ids = nodeIdsOf({
      name: 'p',
      components: [{ type: 'flex', responsive: { md: { children: [{ type: 'text' }] } } }],
    }).map((entry) => entry.pointer)
    expect(ids).toEqual(['/components/0', '/components/0/responsive/md/children/0'])
    expect(escapePointerSegment('a/b~c')).toBe('a~1b~0c')
    expect(pointerTo('', 'x/y', 2)).toBe('/x~1y/2')
  })

  test('lists a template placement and its slotted children, never the template body', () => {
    const placement = {
      component: 'stat-card',
      key: 'kpi',
      footer: [{ type: 'text' }],
      children: [{ type: 'text', key: 'inside' }],
    }
    expect(isTemplatePlacement(placement)).toBe(true)
    expect(isTemplatePlacement({ type: 'text' })).toBe(false)
    const ids = nodeIdsOf({ name: 'p', components: [placement] })
    expect(ids.map((entry) => [entry.pointer, entry.key])).toEqual([
      ['/components/0', 'kpi'],
      ['/components/0/children/0', 'inside'],
    ])
  })

  test('lists the components a placement passes to its named slots after its children', () => {
    const placement = {
      component: 'app-shell',
      slots: { trail: [{ type: 'link' }, 'Invoices'] },
      children: [{ type: 'text' }],
    }
    const ids = nodeIdsOf({ name: 'p', components: [placement] })
    expect(ids.map((entry) => [entry.pointer, entry.kind])).toEqual([
      ['/components/0', 'component'],
      ['/components/0/children/0', 'component'],
      ['/components/0/slots/trail/0', 'component'],
      ['/components/0/slots/trail/1', 'text'],
    ])
  })

  test('a page with no components has no node', () => {
    expect(nodeIdsOf({ name: 'empty' })).toEqual([])
  })
})

const appWith = (component: unknown, components?: unknown) => ({
  name: 'export-stamp-app',
  ...(components === undefined ? {} : { components }),
  pages: [{ name: 'home', path: '/', components: [component] }],
})

describe('EXPORT_NODE_ID_KEY cannot be authored', () => {
  // The options the config decoder runs AppSchema under (`decode-app-config.ts`).
  const strict = Schema.decodeUnknownResult(AppSchema, { onExcessProperty: 'error' })
  const lenient = Schema.decodeUnknownResult(AppSchema)
  const stamped = [
    appWith({ type: 'text', content: 'Hi', [EXPORT_NODE_ID_KEY]: 'home:/components/0' }),
    appWith({
      type: 'flex',
      children: [{ type: 'text', content: 'Hi', [EXPORT_NODE_ID_KEY]: 'x' }],
    }),
    appWith({ component: 'hero', [EXPORT_NODE_ID_KEY]: 'x' }, [{ name: 'hero', type: 'section' }]),
  ]

  test('the config decoder refuses the export stamp, top level or nested', () => {
    expect(strict(appWith({ type: 'text', content: 'Hi' }))._tag).toBe('Success')
    stamped.forEach((input) => expect(strict(input)._tag).toBe('Failure'))
  })

  test('no decode of AppSchema hands the stamp on to a render', () => {
    stamped.forEach((input) => {
      const result = lenient(input)
      const carried =
        result._tag === 'Success' && JSON.stringify(result.success).includes(EXPORT_NODE_ID_KEY)
      expect(carried).toBe(false)
    })
  })
})
