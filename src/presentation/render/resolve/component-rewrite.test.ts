/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isRecordFieldSystemMode } from '@/presentation/render/registry/system-detail-mode'
import {
  componentField,
  componentFields,
  entryAsComponent,
  keyOf,
  mapComponentChildren,
  rewriteComponent,
  withoutComponentKey,
  type ComponentEntry,
} from './component-rewrite'
import { someComponentInTree } from './component-template-walker'
import { resolveRowNestedLists } from './nested-row-lists'
import { substituteRecordInComponent, substituteRecordInDataSource } from './record-substitution'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const node = (value: object): Component => value as Component

describe('rewriteComponent', () => {
  test('writes the patch over a copy, keeping every key in its place', () => {
    const source = node({ type: 'text', content: 'a', props: { id: 'x' } })
    const rewritten = rewriteComponent(source, { content: 'b', _stamp: 1 })
    expect(rewritten).toEqual(node({ type: 'text', content: 'b', props: { id: 'x' }, _stamp: 1 }))
    expect(Object.keys(rewritten)).toEqual(['type', 'content', 'props', '_stamp'])
    expect(source).toEqual(node({ type: 'text', content: 'a', props: { id: 'x' } }))
  })
})

const upper = (entries: readonly ComponentEntry[]) =>
  entries.map((entry) => (typeof entry === 'string' ? entry.toUpperCase() : entry))

describe('mapComponentChildren', () => {
  test('maps the children, reading an absent list as empty', () => {
    expect(mapComponentChildren(node({ type: 'card', children: ['a'] }), upper).children).toEqual([
      'A',
    ])
    expect(mapComponentChildren(node({ type: 'card' }), upper).children).toEqual([])
  })
})

describe('withoutComponentKey', () => {
  test('drops one key and keeps the order of the rest', () => {
    const copy = withoutComponentKey(
      node({ type: 'card', repeat: { record: 'x' }, id: 1 }),
      'repeat'
    )
    expect(Object.keys(copy)).toEqual(['type', 'id'])
  })
})

describe('componentField / componentFields', () => {
  test('read a key whichever branch declares it, undefined where none is set', () => {
    expect(componentField(node({ type: 'text', content: 'hi' }), 'content')).toBe('hi')
    expect(componentField(node({ type: 'card' }), 'dataSource')).toBeUndefined()
    expect(componentFields(node({ type: 'card', _stamp: 2 }))['_stamp']).toBe(2)
  })

  test('keyOf reads a key off any value, a `$variable` string binding included', () => {
    expect(keyOf({ mode: 'search' }, 'mode')).toBe('search')
    expect(keyOf('$source', 'system')).toBeUndefined()
    expect(keyOf(undefined, 'system')).toBeUndefined()
  })

  test('an unexpanded reference is walked as a component with no type', () => {
    const reference = entryAsComponent({ component: 'missing', children: [] })
    expect(reference.type).toBeUndefined()
  })
})

/**
 * A walker must not stop at a node it does not recognise: a reference the
 * expansion pass left in the tree, or a type the walker has no branch for. Its
 * `children` are page components, and a pass that skipped them would fail open.
 */
describe('the walkers descend through nodes they do not know', () => {
  const record = { name: 'Ada' }

  test('record substitution reaches the children of an unexpanded reference', () => {
    const reference = node({
      component: 'missing',
      children: [{ type: 'text', content: '$record.name' }],
    })
    const [child] = substituteRecordInComponent(reference, record).children ?? []
    expect(componentFields(child as object)['content']).toBe('Ada')
  })

  test('record substitution reaches the children of an unknown type', () => {
    const unknown = node({ type: 'not-a-type', children: ['$record.name'] })
    expect(substituteRecordInComponent(unknown, record).children).toEqual(['Ada'])
  })

  test('the nested-row walk descends an unknown type to the list inside it', async () => {
    const inner = node({
      type: 'container',
      dataSource: { table: 'members' },
      children: [{ type: 'text', content: '$record.name' }],
    })
    const host = node({
      type: 'not-a-type',
      children: [node({ type: 'other', children: [inner] })],
    })
    const reads: Component[] = []
    await resolveRowNestedLists(
      host,
      async (list) => {
        reads.push(list)
        return list
      },
      { name: 'app' } as unknown as App,
      (entries) => entries
    )
    expect(reads).toEqual([inner])
  })

  test('a template binding still holding a `$variable` string is not a system binding', () => {
    expect(isRecordFieldSystemMode(node({ type: 'record-field', dataSource: '$source' }))).toBe(
      false
    )
    const filled: unknown = substituteRecordInDataSource('$source' as never, record)
    expect(filled).toBe('$source')
  })

  test('the page-feature search descends an unknown type to its children', () => {
    const page = [node({ type: 'not-a-type', children: [node({ type: 'sidebar' })] })]
    expect(someComponentInTree(page, undefined, (item) => item.type === 'sidebar')).toBe(true)
  })
})
