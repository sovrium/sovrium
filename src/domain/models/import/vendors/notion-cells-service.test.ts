/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  notionAssetKey,
  notionCell,
  notionPersonOf,
  notionPropertyFileKey,
  notionPropertyOfFileKey,
} from './notion-cells-service'

const ASSET = `assets/${'c'.repeat(64)}.png`
const context = {
  pageId: 'page1',
  assets: new Map([[notionAssetKey('page1', 'file', 0), { asset: ASSET, filename: 'a.png' }]]),
}
const run = (text: string) => ({ plain_text: text })

describe('notionCell', () => {
  test('reads text, numbers, selects, dates and checkboxes', () => {
    expect(notionCell({ id: 't', type: 'title', title: [run('Web'), run('site')] }, context)).toBe(
      'Website'
    )
    expect(notionCell({ id: 'r', type: 'rich_text', rich_text: [] }, context)).toBeUndefined()
    expect(notionCell({ id: 'n', type: 'number', number: 8 }, context)).toBe(8)
    expect(notionCell({ id: 's', type: 'status', status: { name: 'Done' } }, context)).toBe('Done')
    expect(
      notionCell(
        { id: 'm', type: 'multi_select', multi_select: [{ name: 'A' }, { name: 'B' }] },
        context
      )
    ).toEqual(['A', 'B'])
    expect(
      notionCell(
        { id: 'd', type: 'date', date: { start: '2026-12-01', end: '2026-12-05' } },
        context
      )
    ).toBe('2026-12-01')
    expect(notionCell({ id: 'c', type: 'checkbox', checkbox: false }, context)).toBe(false)
    expect(notionCell({ id: 'u', type: 'url', url: null }, context)).toBeUndefined()
  })

  test('keeps people Notion shared an email for, and leaves partial users out', () => {
    const people = [
      { object: 'user', id: 'a', name: 'Ada', person: { email: 'ada@example.com' } },
      { object: 'user', id: 'b' },
    ]
    expect(notionCell({ id: 'p', type: 'people', people }, context)).toEqual([
      { kind: 'user', email: 'ada@example.com' },
    ])
    expect(notionPersonOf(people[0])).toEqual({ email: 'ada@example.com', name: 'Ada' })
    expect(notionPersonOf(people[1])).toBeUndefined()
  })

  test('links a relation to the data source its schema names', () => {
    const value = { id: 'rel', type: 'relation', relation: [{ id: 'x1' }, { id: 'x2' }] }
    expect(notionCell(value, { ...context, target: 'dsC' })).toEqual([
      { kind: 'link', table: 'dsC', record: 'x1' },
      { kind: 'link', table: 'dsC', record: 'x2' },
    ])
    expect(notionCell(value, context)).toBeUndefined()
  })

  test('points a hosted file at its download and keeps a linked file without one', () => {
    const files = [
      { name: 'a.png', type: 'file', file: { url: 'https://s3/a.png' } },
      { name: 'b.pdf', type: 'external', external: { url: 'https://example.com/b.pdf' } },
    ]
    expect(notionCell({ id: 'file', type: 'files', files }, context)).toEqual([
      { kind: 'attachment', filename: 'a.png', asset: ASSET },
      { kind: 'attachment', filename: 'b.pdf' },
    ])
  })

  test('keeps the last computed value of a formula and a rollup', () => {
    expect(
      notionCell({ id: 'f', type: 'formula', formula: { type: 'number', number: 16 } }, context)
    ).toBe(16)
    expect(
      notionCell(
        { id: 'f', type: 'formula', formula: { type: 'date', date: { start: '2026-01-02' } } },
        context
      )
    ).toBe('2026-01-02')
    const array = {
      type: 'array',
      array: [
        { type: 'number', number: 1 },
        { type: 'title', title: [run('Two')] },
      ],
      function: 'show_original',
    }
    expect(notionCell({ id: 'r', type: 'rollup', rollup: array }, context)).toBe('1, Two')
  })

  test('reads a unique id, a verification and a place; a button holds nothing', () => {
    expect(
      notionCell({ id: 'u', type: 'unique_id', unique_id: { number: 3, prefix: 'TASK' } }, context)
    ).toBe(3)
    expect(
      notionCell({ id: 'v', type: 'verification', verification: { state: 'verified' } }, context)
    ).toBe('verified')
    expect(
      notionCell({ id: 'pl', type: 'place', place: { name: 'Lyon', lat: 45.7, lon: 4.8 } }, context)
    ).toBe('Lyon (45.7, 4.8)')
    expect(notionCell({ id: 'b', type: 'button', button: {} }, context)).toBeUndefined()
  })
})

describe('notionPropertyFileKey', () => {
  test('spells a URL-encoded property id safely and reads it back', () => {
    const key = notionPropertyFileKey('JU%5DK')
    expect(key).toMatch(/^[0-9a-f]+$/)
    expect(notionPropertyOfFileKey(key)).toBe('JU%5DK')
    expect(notionPropertyOfFileKey('xyz')).toBeUndefined()
  })
})

describe('notionPersonOf, address', () => {
  test('an undotted or over-long email is not a user', () => {
    for (const email of ['ada@localhost', `${'a'.repeat(250)}@example.org`]) {
      expect(notionPersonOf({ object: 'user', id: 'a', name: 'Ada', person: { email } })).toBe(
        undefined
      )
    }
  })
})
