/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { stampedWritableWriteOnly, unreadFieldsOffered } from './writable-write-only-fields'
import type { App } from '@/domain/models/app'

const kept = (field: string, write: unknown) => ({ field, read: 'authenticated', write })

const societyWith = (more: object = {}) =>
  ({
    name: 'allotments',
    tables: [
      {
        id: 1,
        name: 'plots',
        fields: [
          { id: 1, name: 'plot', type: 'single-line-text' },
          { id: 2, name: 'word_left', type: 'single-line-text' },
          { id: 3, name: 'rent_state', type: 'single-line-text' },
          { id: 4, name: 'gate_code', type: 'single-line-text', writeOnly: true },
        ],
        permissions: {
          read: 'all',
          update: 'all',
          fields: [kept('word_left', 'all'), kept('rent_state', ['admin'])],
        },
      },
    ],
    ...more,
  }) as unknown as App

const asking = (...fields: readonly string[]) => ({ fields: fields.map((field) => ({ field })) })
const offered = (component: object, app = societyWith()) =>
  unreadFieldsOffered(component, 'plots', { app, reader: undefined })

test('a form asks its visitor a field its author names and she may write and not read', () => {
  expect(offered(asking('plot', 'wordLeft'))).toEqual(['word_left'])
})

test('it asks her no field she may not write, nor one its author does not name', () => {
  expect(offered(asking('rent_state'))).toEqual([])
  expect(offered({})).toEqual([])
})

test('in an app with sign-in it offers the write-only fields she may set, and no other', () => {
  const app = societyWith({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
  const reader = {
    userId: 'u1',
    role: 'member',
    groups: [],
    accessRoles: [],
    isUnrestricted: false,
  }
  expect(offered(asking('word_left'), app)).toEqual([])
  expect(unreadFieldsOffered(asking('word_left'), 'plots', { app, reader })).toEqual(['gate_code'])
})

test('a form carries the fields it was stamped to offer', () => {
  expect(stampedWritableWriteOnly({ props: { _writableWriteOnly: ['word_left'] } })).toEqual(
    new Set(['word_left'])
  )
  expect(stampedWritableWriteOnly({}).size).toBe(0)
})
