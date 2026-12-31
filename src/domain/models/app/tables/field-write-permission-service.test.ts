/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fieldsReadOrWritable,
  forbiddenWriteFields,
  writableWriteOnlyFields,
} from './field-write-permission-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'priority', type: 'single-line-text' },
        { id: 3, name: 'budget', type: 'number' },
        { id: 4, name: 'feedback', type: 'long-text' },
      ],
      permissions: {
        fields: [
          { field: 'priority', write: ['admin'] },
          { field: 'budget', read: ['admin', 'group:finance'] },
          { field: 'feedback', read: ['admin'], write: ['member'] },
          { field: 'notes', write: ['group:finance'] },
        ],
      },
    },
    {
      id: 2,
      name: 'staff',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'salary', type: 'currency' },
      ],
    },
  ],
} as unknown as App

const member = { role: 'member', groups: [] }
const financeMember = { role: 'member', groups: ['finance'] }

describe('forbiddenWriteFields', () => {
  test('a field whose write audience excludes the role is forbidden', () => {
    expect(forbiddenWriteFields(app, 'tickets', member, { title: 'a', priority: 'high' })).toEqual([
      'priority',
    ])
  })

  test('a field the caller reads, with no write audience, is writable', () => {
    expect(forbiddenWriteFields(app, 'tickets', member, { title: 'a' })).toEqual([])
  })

  test('a field the caller may not read, with no write audience, is forbidden', () => {
    expect(forbiddenWriteFields(app, 'tickets', member, { budget: 1 })).toEqual(['budget'])
  })

  test('a field read through a group, with no write audience, is writable', () => {
    expect(forbiddenWriteFields(app, 'tickets', financeMember, { budget: 1 })).toEqual([])
  })

  test('a write audience naming the role keeps an unreadable field writable', () => {
    expect(forbiddenWriteFields(app, 'tickets', member, { feedback: 'x' })).toEqual([])
  })

  test('a write audience naming a group is matched against the role only', () => {
    expect(forbiddenWriteFields(app, 'tickets', financeMember, { notes: 'x' })).toEqual(['notes'])
  })

  test('a field hidden by the built-in default rules is forbidden', () => {
    expect(forbiddenWriteFields(app, 'staff', member, { name: 'a', salary: 1 })).toEqual(['salary'])
  })

  test('an admin-equivalent role owns every field', () => {
    expect(
      forbiddenWriteFields(app, 'tickets', { role: 'admin', groups: [] }, { budget: 1 })
    ).toEqual([])
  })

  test('an unknown table forbids nothing', () => {
    expect(forbiddenWriteFields(app, 'nope', member, { priority: 'high' })).toEqual([])
  })
})

describe('fieldsReadOrWritable', () => {
  const box = {
    name: 'incident-box',
    tables: [
      {
        id: 1,
        name: 'incidents',
        fields: [
          { id: 1, name: 'site', type: 'single-line-text' },
          { id: 2, name: 'account', type: 'long-text' },
          { id: 3, name: 'triage_note', type: 'single-line-text' },
        ],
        permissions: {
          read: ['admin'],
          create: ['admin', 'member'],
          fields: [
            { field: 'site', read: ['admin', 'member'], write: ['admin', 'member'] },
            { field: 'account', read: ['admin'], write: ['admin', 'member'] },
            { field: 'triage_note', read: ['admin'], write: ['admin'] },
          ],
        },
      },
    ],
  } as unknown as App

  test('keeps a field she reads and one she only writes, and leaves out one she may do neither with', () => {
    expect(fieldsReadOrWritable(box, 'incidents', { role: 'member', groups: [] })).toEqual([
      'site',
      'account',
    ])
  })

  test('offers an admin every field', () => {
    expect(fieldsReadOrWritable(box, 'incidents', { role: 'admin', groups: [] })).toEqual([
      'site',
      'account',
      'triage_note',
    ])
  })

  test('names no field of an unknown table', () => {
    expect(fieldsReadOrWritable(box, 'nowhere', { role: 'member', groups: [] })).toEqual([])
  })
})

describe('forbiddenWriteFields — the visitor of an app with no auth block', () => {
  const market = {
    name: 'market',
    tables: [
      {
        id: 1,
        name: 'stalls',
        fields: [
          { id: 1, name: 'trader', type: 'single-line-text' },
          { id: 2, name: 'checked', type: 'single-line-text' },
          { id: 3, name: 'feedback', type: 'long-text' },
          { id: 4, name: 'award', type: 'single-line-text' },
          { id: 5, name: 'pitch', type: 'single-line-text' },
        ],
        permissions: {
          fields: [
            { field: 'award', write: 'authenticated' },
            { field: 'pitch', write: ['admin'] },
            { field: 'checked', read: 'authenticated' },
            { field: 'feedback', read: 'authenticated', write: 'all' },
          ],
        },
      },
    ],
  } as unknown as App
  const visitor = { role: 'guest', groups: [] }

  test('may not write a field kept to signed-in readers that has no write rule', () => {
    expect(forbiddenWriteFields(market, 'stalls', visitor, { trader: 'x', checked: 'y' })).toEqual([
      'checked',
    ])
  })

  test('still writes a field whose write rule says all, unreadable or not', () => {
    expect(forbiddenWriteFields(market, 'stalls', visitor, { feedback: 'z' })).toEqual([])
  })

  test('may not write a field written by signed-in people, or by a role', () => {
    expect(forbiddenWriteFields(market, 'stalls', visitor, { award: 'x', pitch: 'y' })).toEqual([
      'award',
      'pitch',
    ])
  })

  test('is offered by a form the fields she may read or write, and no other', () => {
    expect(fieldsReadOrWritable(market, 'stalls', visitor)).toEqual([
      'trader',
      'feedback',
      'award',
      'pitch',
    ])
  })

  test('a mounted console writes a field its host opened to signed-in people', () => {
    const mounted = { ...market, mountBasePath: '/_admin' } as App
    const operator = { role: '', groups: [] }
    expect(forbiddenWriteFields(mounted, 'stalls', operator, { award: 'x' })).toEqual([])
  })

  test('a role named guest in an app with auth is judged as any member', () => {
    const withAuth = { ...market, auth: { strategies: [{ type: 'emailAndPassword' }] } } as App
    expect(forbiddenWriteFields(withAuth, 'stalls', visitor, { checked: 'y', award: 'x' })).toEqual(
      []
    )
  })
})

describe('writableWriteOnlyFields', () => {
  const vault = {
    name: 'vault',
    tables: [
      {
        name: 'keys',
        fields: [
          { name: 'label', type: 'single-line-text' },
          { name: 'secret', type: 'single-line-text', writeOnly: true },
          { name: 'pin', type: 'single-line-text', writeOnly: true },
        ],
        permissions: { fields: [{ field: 'pin', write: ['admin'] }] },
      },
    ],
  } as unknown as App

  test('lists the write-only fields the write predicate lets the reader set', () => {
    expect(writableWriteOnlyFields(vault, 'keys', { role: 'admin', groups: [] })).toEqual([
      'secret',
      'pin',
    ])
    expect(
      writableWriteOnlyFields(vault, 'keys', { role: 'member', groups: [] }).includes('pin')
    ).toBe(false)
  })

  test('lists none for a reader the page names nobody for', () => {
    expect(writableWriteOnlyFields(vault, 'keys', undefined)).toEqual([])
  })
})
