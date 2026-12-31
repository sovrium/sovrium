/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  childCopiedFieldsOf,
  childLinkRefusal,
  copiedFieldsOf,
  DUPLICATE_CHILD_ROWS_REFUSAL,
  isChildLinkTo,
  pickCopiedValues,
} from './record-duplicate-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'ref', type: 'autonumber' },
        { id: 3, name: 'total', type: 'formula', formula: '1', resultType: 'integer' },
        { id: 4, name: 'note', type: 'single-line-text' },
        { id: 5, name: 'file', type: 'single-attachment' },
        { id: 6, name: 'sig', type: 'signature' },
        { id: 7, name: 'token', type: 'single-line-text', writeOnly: true },
        { id: 8, name: 'made', type: 'created-at' },
        { id: 9, name: 'summary', type: 'ai-summary', source: 'title' },
        {
          id: 10,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
        },
        { id: 11, name: 'locked', type: 'single-line-text' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        fields: [
          { field: 'note', read: ['admin'], write: ['admin'] },
          { field: 'locked', read: 'authenticated', write: ['admin'] },
        ],
      },
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 3, name: 'slug', type: 'single-line-text', unique: true },
        {
          id: 2,
          name: 'project',
          type: 'relationship',
          relatedTable: 'projects',
          relationType: 'many-to-one',
        },
      ],
    },
    { id: 3, name: 'tags', fields: [{ id: 1, name: 'label', type: 'single-line-text' }] },
  ],
} as unknown as App

describe('copiedFieldsOf', () => {
  test('an admin copies every plain field and link, never a stamped, computed, file, signature or write-only one', () => {
    expect(copiedFieldsOf(app, 'projects', { role: 'admin', groups: [] })).toEqual({
      columns: ['title', 'note', 'locked'],
      manyToMany: ['tags'],
    })
  })

  test('a member leaves out the fields she may not read, or may read but not write', () => {
    expect(copiedFieldsOf(app, 'projects', { role: 'member', groups: [] })).toEqual({
      columns: ['title'],
      manyToMany: ['tags'],
    })
  })

  test('an unknown table copies nothing', () => {
    expect(copiedFieldsOf(app, 'ghosts', { role: 'admin', groups: [] })).toEqual({
      columns: [],
      manyToMany: [],
    })
  })
})

describe('pickCopiedValues', () => {
  test('keeps the named keys the row holds, null included', () => {
    expect(pickCopiedValues({ title: 'A', note: null, ref: 3 }, ['title', 'note', 'tags'])).toEqual(
      { title: 'A', note: null }
    )
  })

  test('never carries the colours set by hand: the colour column is not a field a copy names', () => {
    const keeping = {
      ...app,
      tables: app.tables?.map((table) =>
        table.name === 'projects' ? { ...table, cellColors: true } : table
      ),
    } as unknown as App
    const { columns, manyToMany } = copiedFieldsOf(keeping, 'projects', {
      role: 'admin',
      groups: [],
    })
    const row = {
      title: 'A',
      _cell_colors: '{"title":"#ff0000"}',
      _cellColors: { title: '#ff0000' },
    }
    expect(pickCopiedValues(row, [...columns, ...manyToMany])).toEqual({ title: 'A' })
  })
})

describe('child links', () => {
  test('a many-to-one relationship of the child table pointing at the table is a child link', () => {
    expect(isChildLinkTo(app, 'projects', { table: 'tasks', field: 'project' })).toBe(true)
  })

  test('a plain field, a link elsewhere or an unknown table is not', () => {
    expect(isChildLinkTo(app, 'projects', { table: 'tasks', field: 'label' })).toBe(false)
    expect(isChildLinkTo(app, 'tags', { table: 'tasks', field: 'project' })).toBe(false)
    expect(isChildLinkTo(app, 'projects', { table: 'ghosts', field: 'project' })).toBe(false)
  })

  test('the refusal names the first entry that is not a link, by its index', () => {
    expect(
      childLinkRefusal(app, 'projects', [
        { table: 'tasks', field: 'project' },
        { table: 'tasks', field: 'label' },
      ])
    ).toBe('children[1]: "tasks.label" is not a link to this table')
    expect(
      childLinkRefusal(app, 'projects', [{ table: 'tasks', field: 'project' }])
    ).toBeUndefined()
  })

  test('the ceiling sentence is the one the API answers', () => {
    expect(DUPLICATE_CHILD_ROWS_REFUSAL).toBe(
      'A record can be duplicated with at most 500 child records'
    )
  })
})

describe('childCopiedFieldsOf', () => {
  test('a child copy leaves out the link, which points at the copy, and every unique field', () => {
    const member = { role: 'member', groups: [] }
    expect(childCopiedFieldsOf(app, { table: 'tasks', field: 'project' }, member)).toEqual({
      columns: ['label'],
      manyToMany: [],
    })
  })

  test('a child copy leaves out a value held unique by a one-field table-level unique entry, named or not, and keeps one unique only with another field', () => {
    const member = { role: 'member', groups: [] }
    const steps = {
      ...app,
      tables: [
        ...(app.tables ?? []),
        {
          id: 3,
          name: 'steps',
          fields: [
            { id: 1, name: 'label', type: 'single-line-text' },
            { id: 2, name: 'code', type: 'single-line-text' },
            { id: 3, name: 'barcode', type: 'single-line-text' },
            { id: 4, name: 'position', type: 'integer' },
            {
              id: 5,
              name: 'project',
              type: 'relationship',
              relatedTable: 'projects',
              relationType: 'many-to-one',
            },
          ],
          unique: [
            { fields: ['code'], name: 'idx_steps_code' },
            { fields: ['project', 'position'], name: 'idx_steps_place' },
            { fields: ['barcode'] },
          ],
          permissions: { read: 'authenticated', create: 'authenticated' },
        },
      ],
    } as unknown as App
    expect(childCopiedFieldsOf(steps, { table: 'steps', field: 'project' }, member)).toEqual({
      columns: ['label', 'position'],
      manyToMany: [],
    })
  })

  test("the record's own unique values are still copied", () => {
    const member = { role: 'member', groups: [] }
    expect(copiedFieldsOf(app, 'tasks', member).columns).toContain('slug')
  })
})
