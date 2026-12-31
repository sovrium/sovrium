/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaredListBodies, listBodyField, validateListBodyFields } from './list-body-validation'

const configWith = (body: unknown, table = 'meeting_notes') => ({
  tables: [
    {
      name: 'meeting_notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'notes', type: 'rich-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'feed',
      path: '/feed',
      components: [
        {
          type: 'section',
          children: [
            {
              type: 'list',
              dataSource: { table },
              listDisplay: { itemTemplate: { title: '$record.title', body } },
            },
          ],
        },
      ],
    },
  ],
})

describe('listBodyField', () => {
  test('reads the field of a $record reference', () => {
    expect(listBodyField('$record.notes')).toBe('notes')
  })

  test('answers nothing for any other form', () => {
    expect(listBodyField('Notes: $record.notes')).toBeUndefined()
    expect(listBodyField(undefined)).toBeUndefined()
  })
})

describe('validateListBodyFields', () => {
  test('accepts a body reading a declared field, at any depth', () => {
    expect(validateListBodyFields(configWith('$record.notes'))).toEqual([])
  })

  test('refuses a body reading a field the table does not declare, naming the page', () => {
    expect(validateListBodyFields(configWith('$record.summary'))).toEqual([
      'Page "feed": a list\'s body reads "summary", which table "meeting_notes" does not declare',
    ])
  })

  test('leaves a table that does not resolve to the table-name rule', () => {
    expect(validateListBodyFields(configWith('$record.summary', 'missing'))).toEqual([])
  })

  test('accepts a list without a body', () => {
    expect(validateListBodyFields(configWith(undefined))).toEqual([])
  })
})

const tablesOf = {
  tables: [
    { name: 'meeting_notes', fields: [{ name: 'notes', type: 'rich-text' }] },
    { name: 'journal', fields: [{ name: 'notes', type: 'rich-text' }] },
    { name: 'invoices', fields: [{ name: 'memo', type: 'long-text' }] },
  ],
}

const feedList = (table: unknown, body: unknown = '$record.notes') => ({
  type: 'list',
  dataSource: { table },
  listDisplay: { itemTemplate: { title: '$record.title', body } },
})

const bodiesOf = (config: unknown) =>
  Object.fromEntries([...declaredListBodies(config)].map(([table, fields]) => [table, [...fields]]))

describe('declaredListBodies', () => {
  test('names the body of every page list, nested in a section or a tab', () => {
    expect(bodiesOf(configWith('$record.notes'))).toEqual({ meeting_notes: ['notes'] })
    const tabbed = {
      ...tablesOf,
      pages: [
        {
          name: 'p',
          components: [
            {
              type: 'tabs',
              tabs: [{ label: 'A', children: [feedList('invoices', '$record.memo')] }],
            },
          ],
        },
      ],
    }
    expect(bodiesOf(tabbed)).toEqual({ invoices: ['memo'] })
  })

  test('names nothing for a list without a body, or a config without pages', () => {
    expect(bodiesOf(configWith(undefined))).toEqual({})
    expect(bodiesOf(undefined)).toEqual({})
  })

  test('names the body of a reusable component placed by $ref', () => {
    const config = {
      ...tablesOf,
      components: [{ name: 'feed', ...feedList('journal') }],
      pages: [{ name: 'p', components: [{ $ref: 'feed' }] }],
    }
    expect(bodiesOf(config)).toEqual({ journal: ['notes'] })
  })

  test("reads a template's table from each placement's vars, nested placements included", () => {
    const config = {
      ...tablesOf,
      components: [
        { name: 'feed', ...feedList('$table') },
        {
          name: 'shell',
          type: 'section',
          children: [{ component: 'feed', vars: { table: 'journal' } }],
        },
      ],
      pages: [
        { name: 'p', components: [{ $ref: 'feed', vars: { table: 'meeting_notes' } }] },
        { name: 'q', components: [{ $ref: 'shell' }] },
      ],
    }
    expect(bodiesOf(config)).toEqual({ meeting_notes: ['notes'], journal: ['notes'] })
  })

  test('a template input no placement gives literally names every table declaring the field', () => {
    const config = {
      ...tablesOf,
      components: [
        { name: 'feed', ...feedList('$table') },
        { name: 'outer', type: 'section', children: [{ $ref: 'feed', vars: { table: '$inner' } }] },
      ],
      pages: [{ name: 'p', components: [{ $ref: 'outer', vars: { inner: 'journal' } }] }],
    }
    expect(bodiesOf(config)).toEqual({ meeting_notes: ['notes'], journal: ['notes'] })
  })

  test('a body given as a template input is read from the placement', () => {
    const config = {
      ...tablesOf,
      components: [{ name: 'feed', ...feedList('invoices', '$body') }],
      pages: [{ name: 'p', components: [{ $ref: 'feed', vars: { body: '$record.memo' } }] }],
    }
    expect(bodiesOf(config)).toEqual({ invoices: ['memo'] })
  })
})
