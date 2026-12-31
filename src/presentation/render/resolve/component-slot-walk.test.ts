/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { substituteRecordInCollectionTemplate } from './collection-template-substitution'
import { componentFields } from './component-rewrite'
import {
  componentEntryLists,
  rewriteSlotLists,
  rewriteSlotListsAsync,
  walkComponentSlots,
  type ComponentListEntry,
} from './component-slot-walk'
import { substituteRecordInComponent } from './record-substitution'
import type { Component } from '@/domain/models/app/pages/components'

const asComponent = (value: unknown): Component => value as Component
const text = (content: string, extra: Record<string, unknown> = {}): Component =>
  asComponent({ type: 'text', content, ...extra })

/** A card holding a `$record` token in each of its two slots and in its children. */
const card = asComponent({
  type: 'card',
  action: text('Owner: $record.owner'),
  footer: [text('Detail: $record.detail'), 'Plain $record.detail'],
  children: [text('Body: $record.detail')],
})

const record = { owner: 'Ada Lovelace', detail: '3 runs failed', hidden: true }

const upper = (entries: readonly ComponentListEntry[]): readonly ComponentListEntry[] =>
  entries.map((entry) => (typeof entry === 'string' ? entry.toUpperCase() : entry))

describe('walkComponentSlots', () => {
  test('passes every slot the type declares through the walk, and nothing else', () => {
    const walked = walkComponentSlots(card, (entries) => entries.slice(1))
    expect(Object.keys(walked).sort()).toEqual(['action', 'footer'])
    expect((walked as Record<string, unknown>)['footer']).toEqual(['Plain $record.detail'])
  })

  test('returns a one-component slot as its single entry, or undefined once dropped', () => {
    expect((walkComponentSlots(card, upper) as Record<string, unknown>)['action']).toEqual(
      text('Owner: $record.owner')
    )
    expect(
      (walkComponentSlots(card, () => []) as Record<string, unknown>)['action']
    ).toBeUndefined()
  })

  test('returns nothing for a type with no slots, or for slots the node leaves out', () => {
    expect(walkComponentSlots(text('$record.owner'), upper)).toEqual({})
    expect(walkComponentSlots(asComponent({ type: 'card' }), upper)).toEqual({})
  })

  test('walks each breakpoint children list, and leaves other overrides alone', () => {
    const framed = asComponent({
      type: 'container',
      responsive: {
        md: { children: [text('dropped'), text('kept')], props: { id: 'md' } },
        lg: { props: { id: 'lg' } },
      },
    })
    expect(walkComponentSlots(framed, (entries) => entries.slice(1))).toEqual({
      responsive: {
        md: { children: [text('kept')], props: { id: 'md' } },
        lg: { props: { id: 'lg' } },
      },
    } as Partial<Component>)
  })

  test('reads children, slots and breakpoint children as lists', () => {
    const framed = asComponent({
      type: 'card',
      action: text('one'),
      footer: [text('two')],
      responsive: { md: { children: [text('three')] }, lg: { props: { id: 'lg' } } },
      children: [text('four')],
    })
    expect(componentEntryLists(framed)).toEqual([
      [text('four')],
      [text('one')],
      [text('two')],
      [text('three')],
    ])
  })

  test('leaves a slot value that is neither a list nor a component untouched', () => {
    const odd = asComponent({ type: 'card', footer: 'not a list' })
    expect(walkComponentSlots(odd, upper)).toEqual({
      footer: 'not a list',
    } as Partial<Component>)
  })
})

/** The `content` of every entry of a walked slot, strings as written. */
const contents = (value: unknown): readonly unknown[] =>
  (value as readonly ComponentListEntry[]).map((entry) =>
    typeof entry === 'string' ? entry : componentFields(entry)['content']
  )

describe('rewriteSlotLists', () => {
  const withResponsive = asComponent({
    ...card,
    responsive: { md: { children: [text('Breakpoint')] } },
  })

  test('hands the node back by reference when every slot comes back with the same entries', () => {
    expect(rewriteSlotLists(withResponsive, (entries) => [...entries])).toBe(withResponsive)
  })

  test('walks the declared slots only, never a breakpoint', () => {
    const positions: string[] = []
    rewriteSlotLists(withResponsive, (entries, position) => {
      positions.push(position)
      return entries
    })
    expect(positions.sort()).toEqual(['action', 'footer'])
  })

  test('drops an emptied one-component slot and keeps an emptied list slot a list', () => {
    const out = componentFields(rewriteSlotLists(card, () => []))
    expect(out['action']).toBeUndefined()
    expect(out['footer']).toEqual([])
    expect(out['children']).toBe(card.children)
  })

  test('the async form returns the first stop answer any slot gives', async () => {
    const stop = { stop: true } as const
    const isStop = (value: unknown): value is typeof stop => value === stop
    expect(
      await rewriteSlotListsAsync(
        card,
        async (entries, slot) => (slot === 'footer' ? stop : entries),
        isStop
      )
    ).toBe(stop)
    expect(await rewriteSlotListsAsync(card, async (entries) => entries, isStop)).toBe(card)
    const upperCased = componentFields(
      await rewriteSlotListsAsync(card, async (e) => upper(e), isStop)
    )
    const [first] = componentFields(card)['footer'] as readonly unknown[]
    expect(upperCased['footer']).toEqual([first, 'PLAIN $RECORD.DETAIL'])
  })
})

describe.each([
  ['the page record (substituteRecordInCollectionTemplate)', substituteRecordInCollectionTemplate],
  ['a row record (substituteRecordInComponent)', substituteRecordInComponent],
] as const)('%s', (_name, substitute) => {
  test('fills `$record.*` inside a list slot as it does in `children`', () => {
    const bound = substitute(card, record) as unknown as Record<string, unknown>
    expect(contents(bound['footer'])).toEqual(['Detail: 3 runs failed', 'Plain 3 runs failed'])
    expect(contents(bound['children'])).toEqual(['Body: 3 runs failed'])
  })

  test('fills `$record.*` inside a one-component slot', () => {
    const bound = substitute(card, record) as unknown as Record<string, unknown>
    expect(componentFields(bound['action'] as Component)['content']).toBe('Owner: Ada Lovelace')
  })

  test('reaches a slot nested below a child', () => {
    const section = asComponent({ type: 'section', children: [card] })
    const [inner] = substitute(section, record).children as readonly Component[]
    const footer = (inner as unknown as Record<string, unknown>)['footer']
    expect(contents(footer)[0]).toBe('Detail: 3 runs failed')
  })

  test('drops a slot entry whose `visibility.record` gate the record fails', () => {
    const gated = asComponent({
      type: 'card',
      footer: [
        text('Shown'),
        text('Gone', { visibility: { record: { field: 'hidden', eq: false } } }),
      ],
    })
    const bound = substitute(gated, record) as unknown as Record<string, unknown>
    expect(contents(bound['footer'])).toEqual(['Shown'])
  })
})
