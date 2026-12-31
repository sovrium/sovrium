/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  inFieldOrder,
  isVersionAction,
  judgeVersionLabel,
  readsWholeByAny,
  sameStoredValue,
  servedEntryChanges,
  versionChangeOf,
  versionValuesBefore,
  VERSION_LABEL_TOO_LONG_REFUSAL,
  VERSION_LABEL_TYPE_REFUSAL,
} from './record-version-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'plans',
  tables: [
    {
      id: 1,
      name: 'plans',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'budget', type: 'number' },
        { id: 3, name: 'total', type: 'formula', formula: 'budget * 2' },
        { id: 4, name: 'files', type: 'multiple-attachments' },
        { id: 5, name: 'secret', type: 'single-line-text', writeOnly: true },
        { id: 6, name: 'notes', type: 'rich-text' },
        {
          id: 7,
          name: 'tags',
          type: 'relationship',
          relatedTable: 'tags',
          relationType: 'many-to-many',
        },
        {
          id: 8,
          name: 'owner',
          type: 'relationship',
          relatedTable: 'people',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as unknown as App

const everything = () => true

/** A caller who reads every field but the budget. */
const allButBudget = (name: string) => name !== 'budget'

describe('versionValuesBefore: a version rebuilt backwards from the record as it stands', () => {
  const current = { id: 7, title: 'Final', budget: 5, city: 'Lyon' }
  const entries = [
    { id: 'a', action: 'create', changes: {} },
    { id: 'b', action: 'update', changes: { before: { title: 'Draft' }, after: { title: 'Cut' } } },
    { id: 'c', action: 'update', changes: { before: { budget: 10 }, after: { budget: 5 } } },
    { id: 'd', action: 'update', changes: { before: { title: 'Cut' }, after: { title: 'Final' } } },
  ]

  test('each later change is undone, newest first', () => {
    expect(versionValuesBefore(current, entries, 'a')).toEqual({
      ...current,
      title: 'Draft',
      budget: 10,
    })
    expect(versionValuesBefore(current, entries, 'b')).toEqual({
      ...current,
      title: 'Cut',
      budget: 10,
    })
    expect(versionValuesBefore(current, entries, 'c')).toEqual({ ...current, title: 'Cut' })
  })

  test('the latest entry left the record as it stands', () => {
    expect(versionValuesBefore(current, entries, 'd')).toEqual(current)
  })

  test('an unknown entry holds no version', () => {
    expect(versionValuesBefore(current, entries, 'z')).toEqual({})
  })

  test('a deletion, a trash restore and a permanent deletion undo nothing', () => {
    const withTrash = [
      ...entries.slice(0, 2),
      { id: 'x', action: 'delete', changes: { before: { title: 'Gone' } } },
      { id: 'y', action: 'restore', changes: { after: { title: 'Back' } } },
      ...entries.slice(2),
    ]
    expect(versionValuesBefore(current, withTrash, 'b')).toEqual({
      ...current,
      title: 'Cut',
      budget: 10,
    })
  })

  test('a version restore is an update and is undone like one', () => {
    const restored = [
      ...entries,
      {
        id: 'r',
        action: 'update',
        changes: { restoredFrom: 'a', before: { title: 'Final' }, after: { title: 'Draft' } },
      },
    ]
    const today = { ...current, title: 'Draft' }
    expect(versionValuesBefore(today, restored, 'd')).toEqual(current)
  })

  test('a whole row written before the upgrade undoes every field it names, beside changed fields', () => {
    const mixed = [
      { id: 'o1', action: 'create', changes: { after: { id: 7, title: 'Draft', city: 'Paris' } } },
      {
        id: 'o2',
        action: 'update',
        changes: {
          before: { id: 7, title: 'Draft', budget: 10, city: 'Paris' },
          after: { id: 7, title: 'Cut', budget: 10, city: 'Paris' },
        },
      },
      {
        id: 'n1',
        action: 'update',
        changes: { before: { city: 'Paris' }, after: { city: 'Lyon' } },
      },
      {
        id: 'n2',
        action: 'update',
        changes: { before: { title: 'Cut', budget: 10 }, after: { title: 'Final', budget: 5 } },
      },
    ]
    expect(versionValuesBefore(current, mixed, 'o2')).toEqual({
      ...current,
      title: 'Cut',
      budget: 10,
      city: 'Paris',
    })
    expect(versionValuesBefore(current, mixed, 'o1')).toEqual({
      ...current,
      title: 'Draft',
      budget: 10,
      city: 'Paris',
    })
  })

  test('the entry asked for holds the values it wrote, even where no later entry undoes them', () => {
    // A write that left no entry (a seeder's) moved the title after `b`.
    const unlogged = { ...current, title: 'Seeded' }
    expect(versionValuesBefore(unlogged, entries.slice(0, 2), 'b')).toEqual({
      ...unlogged,
      title: 'Cut',
    })
  })

  test('a version whose creation the sweep removed still rebuilds from the kept changes', () => {
    const kept = entries.slice(1)
    expect(versionValuesBefore(current, kept, 'b')).toEqual({
      ...current,
      title: 'Cut',
      budget: 10,
    })
  })
})

describe('isVersionAction', () => {
  test('a create, an update and a restore leave a version; a deletion none', () => {
    expect(['create', 'update', 'restore'].every(isVersionAction)).toBe(true)
    expect(isVersionAction('delete')).toBe(false)
    expect(isVersionAction('permanent_delete')).toBe(false)
  })
})

describe('sameStoredValue', () => {
  test('a decimal read back as text equals its JSON number', () => {
    expect(sameStoredValue(120_000, '120000')).toBe(true)
  })

  test('a date equals its instant as text', () => {
    expect(sameStoredValue(new Date('2026-01-02T00:00:00.000Z'), '2026-01-02T00:00:00.000Z')).toBe(
      true
    )
  })

  test('null and a missing value are the same; different values are not', () => {
    expect(sameStoredValue(null, undefined)).toBe(true)
    expect(sameStoredValue('a', 'b')).toBe(false)
    expect(sameStoredValue(null, 'null')).toBe(false)
  })
})

describe('versionChangeOf', () => {
  const current = {
    id: 1,
    title: 'Now',
    budget: 5,
    total: 10,
    files: '[]',
    secret: '••••',
    notes: '<p>Now</p>',
    owner: 2,
    _cell_colors: '{}',
  }

  test('writes the readable fields that differ, and lists computed kinds as never written', () => {
    const version = { id: 1, title: 'Then', budget: 9, total: 18, files: '["x"]', owner: 2 }
    const change = versionChangeOf({
      app,
      tableName: 'plans',
      readsWhole: everything,
      version,
      current,
    })
    expect(change.candidates).toEqual({ title: 'Then', budget: 9 })
    expect(change.neverWritten).toEqual(['total', 'files'])
  })

  test("leaves the record's own dates to the engine, typed or named after one", () => {
    const dated = {
      ...app,
      tables: [
        {
          id: 9,
          name: 'campaigns',
          fields: [
            { id: 1, name: 'status', type: 'single-line-text' },
            { id: 2, name: 'deleted_at', type: 'datetime' },
            { id: 3, name: 'archived_on', type: 'deleted-at' },
          ],
        },
      ],
    } as unknown as typeof app
    const change = versionChangeOf({
      ...{ app: dated, tableName: 'campaigns', readsWhole: everything },
      version: { status: 'paused', deleted_at: '2026-03-02T09:00:00Z', archived_on: 'x' },
      current: { status: 'sent', deleted_at: null, archived_on: null },
    })
    expect(change.candidates).toEqual({ status: 'paused' })
    expect(change.neverWritten).toEqual(['deleted_at', 'archived_on'])
  })

  test('a field she may not read whole is in neither list', () => {
    const version = { title: 'Then', budget: 9 }
    const change = versionChangeOf({
      ...{ app, tableName: 'plans', readsWhole: allButBudget, version, current },
    })
    expect(change.candidates).toEqual({ title: 'Then' })
    expect(change.neverWritten).toEqual([])
    expect(JSON.stringify(change)).not.toContain('budget')
  })

  test('the same answer whether or not the version holds a field she may not read', () => {
    const readsWhole = allButBudget
    const without = versionChangeOf({
      ...{ app, tableName: 'plans', readsWhole, current },
      version: { title: 'Then' },
    })
    const withIt = versionChangeOf({
      ...{ app, tableName: 'plans', readsWhole, current },
      version: { title: 'Then', budget: 123 },
    })
    expect(withIt).toEqual(without)
  })

  test('a write-only field, an undeclared column, the id and engine columns are never written', () => {
    const version = { id: 7, secret: 'plain', gone: 'x', _cell_colors: '{"title":"red"}' }
    const change = versionChangeOf({
      app,
      tableName: 'plans',
      readsWhole: everything,
      version,
      current,
    })
    expect(change).toEqual({ candidates: {}, neverWritten: [] })
  })

  test('a field the version holds no value for is left as it is', () => {
    const change = versionChangeOf({
      ...{ app, tableName: 'plans', readsWhole: everything, current },
      version: {},
    })
    expect(change).toEqual({ candidates: {}, neverWritten: [] })
  })

  test('a link kept in a link table is never written; a many-to-one link is', () => {
    const version = { tags: [3], owner: 4 }
    const change = versionChangeOf({
      app,
      tableName: 'plans',
      readsWhole: everything,
      version,
      current,
    })
    expect(change.candidates).toEqual({ owner: 4 })
    expect(change.neverWritten).toEqual(['tags'])
  })

  test('rich text is compared and written cleaned', () => {
    const version = { notes: '<p><a href="https://a.example" class="btn" id="x">a</a></p>' }
    const change = versionChangeOf({
      app,
      tableName: 'plans',
      readsWhole: everything,
      version,
      current,
    })
    const notes = String(change.candidates['notes'])
    expect(notes).toContain('rel="noopener noreferrer nofollow"')
    expect(notes).not.toContain('class=')
  })
})

describe('inFieldOrder', () => {
  test("names in the table's field order, unknown names dropped", () => {
    expect(inFieldOrder(app, 'plans', ['notes', 'title', 'nope'])).toEqual(['title', 'notes'])
  })
})

describe('servedEntryChanges', () => {
  test("lifts a restore's entry id out of the change set", () => {
    const served = servedEntryChanges(
      { restoredFrom: 'e-1', before: { title: 'a' }, after: { title: 'b' } },
      { app, tableName: 'plans' }
    )
    expect(served).toEqual({
      restoredFrom: 'e-1',
      changes: { before: { title: 'a' }, after: { title: 'b' } },
    })
  })

  test('serves rich text on each side cleaned with the record profile', () => {
    const served = servedEntryChanges(
      { after: { notes: '<a href="https://a.example" target="_top" class="c">x</a>' } },
      { app, tableName: 'plans' }
    )
    const text = JSON.stringify(served.changes)
    expect(text).toContain('noopener noreferrer nofollow')
    expect(text).not.toContain('class=')
    expect(text).not.toContain('_top')
    expect(served.restoredFrom).toBeUndefined()
  })

  test('a change set that is no value map is served as it came', () => {
    expect(servedEntryChanges(null, { app, tableName: 'plans' })).toEqual({ changes: null })
  })
})

describe('judgeVersionLabel', () => {
  test('text up to 100 characters after trimming is kept as given', () => {
    expect(judgeVersionLabel(' Board draft ')).toEqual({ _tag: 'label', label: ' Board draft ' })
    expect(judgeVersionLabel(`${'B'.repeat(100)}  `)._tag).toBe('label')
  })

  test('null or an empty text removes the name', () => {
    expect(judgeVersionLabel(null)).toEqual({ _tag: 'label', label: undefined })
    expect(judgeVersionLabel('   ')).toEqual({ _tag: 'label', label: undefined })
  })

  test('101 characters, or anything but text or null, is refused with its sentence', () => {
    expect(judgeVersionLabel('B'.repeat(101))).toEqual({
      _tag: 'refused',
      message: VERSION_LABEL_TOO_LONG_REFUSAL,
    })
    expect(judgeVersionLabel(42)).toEqual({ _tag: 'refused', message: VERSION_LABEL_TYPE_REFUSAL })
    expect(judgeVersionLabel(undefined)).toEqual({
      _tag: 'refused',
      message: VERSION_LABEL_TYPE_REFUSAL,
    })
  })

  test('markup is kept as the text it is, never read as HTML', () => {
    expect(judgeVersionLabel('<b>v1</b>')).toEqual({ _tag: 'label', label: '<b>v1</b>' })
  })
})

/** An update entry recording `before`. */
const updateEntry = (id: string, before: Record<string, unknown>) => ({
  id,
  action: 'update',
  changes: { before, after: {} },
})

describe('a value the history kept masked', () => {
  test('is no value: the version holds none for the field', () => {
    const entries = [{ id: '0', action: 'create', changes: {} }, updateEntry('1', { code: '***' })]
    expect(versionValuesBefore({ title: 'Kiln', code: 'KILN-2026' }, entries, '0')).toEqual({
      title: 'Kiln',
    })
  })

  test('an earlier change recording a value gives the field back to an older version', () => {
    const entries = [
      { id: '0', action: 'create', changes: {} },
      updateEntry('1', { code: 'KILN-2025' }),
      updateEntry('2', { code: '***' }),
    ]
    const current = { code: 'KILN-2026' }
    expect(versionValuesBefore(current, entries, '1')).toEqual({})
    expect(versionValuesBefore(current, entries, '0')).toEqual({ code: 'KILN-2025' })
  })
})

describe('readsWholeByAny: the one read verdict of a history and its restores', () => {
  const masked = {
    name: 'plans',
    tables: [
      {
        id: 1,
        name: 'plans',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'iban', type: 'single-line-text' },
          { id: 3, name: 'budget', type: 'number' },
        ],
        permissions: {
          read: 'authenticated',
          fields: [{ field: 'budget', read: ['admin', 'finance'] }],
        },
        dataProtection: [
          { detect: 'iban', fields: ['iban'], action: 'mask', revealTo: ['finance'] },
        ],
      },
    ],
  } as unknown as App

  test('a field one of the callers reads whole is read; a masked or hidden one is not', () => {
    const member = readsWholeByAny(masked, 'plans', [{ role: 'member', groups: [] }])
    expect(['title', 'iban', 'budget'].filter(member)).toEqual(['title'])
  })

  test('a role a record grant gives her counts as she does', () => {
    const granted = readsWholeByAny(masked, 'plans', [
      { role: 'member', groups: [] },
      { role: 'finance', groups: [] },
    ])
    expect(['title', 'iban', 'budget'].filter(granted)).toEqual(['title', 'iban', 'budget'])
  })
})

describe('versionChangeOf, AI fields', () => {
  const aiApp = {
    name: 'news',
    tables: [
      {
        id: 1,
        name: 'articles',
        fields: [
          { id: 1, name: 'body', type: 'long-text' },
          { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], review: true },
          { id: 3, name: 'excerpt', type: 'ai-summary', sourceFields: ['body'] },
        ],
      },
    ],
  } as unknown as App

  test('a reviewed AI field is restored; an AI field the engine writes is never written', () => {
    const change = versionChangeOf({
      app: aiApp,
      tableName: 'articles',
      readsWhole: everything,
      version: { summary: 'Then', excerpt: 'Then' },
      current: { summary: 'Now', excerpt: 'Now' },
    })
    expect(change.candidates).toEqual({ summary: 'Then' })
    expect(change.neverWritten).toEqual(['excerpt'])
  })
})
