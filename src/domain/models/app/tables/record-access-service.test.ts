/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredRolesHighestFirst,
  evaluateRecordAccess,
  roleReader,
} from './record-access-service'
import type { App, Table } from '@/domain/models/app'

const claims = {
  id: 1,
  name: 'claims',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'amount', type: 'decimal' },
    { id: 3, name: 'submitted_by', type: 'created-by' },
    { id: 4, name: 'reviewer_notes', type: 'long-text' },
  ],
  permissions: {
    read: ['admin', 'member', 'viewer'],
    create: ['admin', 'member'],
    update: ['admin', 'member'],
    delete: ['admin'],
    fields: [{ field: 'reviewer_notes', read: ['admin'], write: ['admin'] }],
  },
  rowLevelPermissions: {
    write: { when: { field: 'submitted_by', operator: 'eq', value: '$currentUser.id' } },
  },
} as unknown as Table

const app = (table: Table, auth: Record<string, unknown> = {}): App =>
  ({
    name: 'claims-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }], ...auth },
    tables: [table],
  }) as unknown as App

const record = {
  id: '1',
  row: { id: 1, title: 'Ferry', amount: 184.5, submitted_by: 'u-1', reviewer_notes: 'ok' },
}

/** A member who is a person: every rule naming her is answered for her. */
const person = (userId: string) => ({
  ...roleReader('member'),
  person: {
    userId,
    email: undefined,
    role: 'member',
    isUnrestricted: false,
    assignments: new Map(),
  },
})

describe('declaredRolesHighestFirst', () => {
  test('lists the built-in three highest first', () => {
    expect(declaredRolesHighestFirst(app(claims))).toEqual(['admin', 'member', 'viewer'])
  })

  test('ranks a declared role by its level, a level-less one as a member', () => {
    const roles = declaredRolesHighestFirst(
      app(claims, { roles: [{ name: 'editor', level: 60 }, { name: 'client' }] })
    )
    expect(roles).toEqual(['admin', 'editor', 'member', 'client', 'viewer'])
  })
})

describe('evaluateRecordAccess', () => {
  test('an admin does everything and reads every field', () => {
    const entry = evaluateRecordAccess(app(claims), claims, record, roleReader('admin'))
    expect(entry).toMatchObject({ read: 'yes', update: 'yes', delete: 'yes' })
    expect(entry.readableFields).toEqual(['title', 'amount', 'submitted_by', 'reviewer_notes'])
    expect(entry.writableFields).toEqual(['title', 'amount', 'reviewer_notes'])
    expect(entry.condition).toBeUndefined()
  })

  test('a member changes the record only when she filed it, and the row says so', () => {
    const entry = evaluateRecordAccess(app(claims), claims, record, roleReader('member'))
    expect(entry).toMatchObject({ read: 'yes', update: 'depends', delete: 'no' })
    expect(entry.readableFields).toEqual(['title', 'amount', 'submitted_by'])
    expect(entry.writableFields).toEqual(['title', 'amount'])
    expect(entry.condition).toBe("Changed only when submitted_by is the reader's id.")
  })

  test('a value Sovrium does not recognise is described as one, never as a set value', () => {
    const typo = {
      ...claims,
      rowLevelPermissions: {
        write: { when: { field: 'submitted_by', operator: 'eq', value: '$currentUser.name' } },
      },
    } as unknown as Table
    const entry = evaluateRecordAccess(app(typo), typo, record, roleReader('member'))
    expect(entry.update).toBe('depends')
    expect(entry.condition).toBe(
      'Changed only when submitted_by is a value Sovrium does not recognise, under which the rule admits no row.'
    )
  })

  test('a viewer reads and sets nothing', () => {
    const entry = evaluateRecordAccess(app(claims), claims, record, roleReader('viewer'))
    expect(entry).toMatchObject({ read: 'yes', update: 'no', delete: 'no', writableFields: [] })
    expect(entry.condition).toBeUndefined()
  })

  test('a person is answered exactly: the rule naming her is evaluated', () => {
    expect(evaluateRecordAccess(app(claims), claims, record, person('u-1')).update).toBe('yes')
    expect(evaluateRecordAccess(app(claims), claims, record, person('u-2')).update).toBe('no')
  })

  test('a rule against a set value is answered against the record, never as depends', () => {
    const published = {
      ...claims,
      rowLevelPermissions: {
        read: { when: { field: 'title', operator: 'eq', value: 'Hotel' } },
      },
    } as unknown as Table
    const entry = evaluateRecordAccess(app(published), published, record, roleReader('member'))
    expect(entry).toMatchObject({ read: 'no', update: 'no', readableFields: [] })
  })

  test('a role whose fields only a grant opens reads a scope-table record through it', () => {
    const projects = {
      id: 2,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { fields: [{ field: 'name', read: ['client'] }] },
    } as unknown as Table
    const scoped = app(projects, { roles: [{ name: 'client' }], scopeTables: ['projects'] })
    const row = { id: '7', row: { id: 7, name: 'Harbour' } }
    const asRole = evaluateRecordAccess(scoped, projects, row, roleReader('member'))
    expect(asRole.read).toBe('depends')
    expect(asRole.condition).toContain('granted this record')
    const granted = evaluateRecordAccess(scoped, projects, row, {
      ...roleReader('member'),
      effectiveRoles: ['member', 'client'],
      recordGrantRoles: ['client'],
      person: {
        userId: 'u-9',
        email: undefined,
        role: 'member',
        isUnrestricted: false,
        assignments: new Map(),
      },
    })
    expect(granted).toMatchObject({ read: 'yes', readableFields: ['name'] })
  })
})

/** Claims with a list of reviewers and labels, changed under `when`. */
const ruled = (when: Record<string, unknown>) =>
  ({
    ...claims,
    fields: [
      ...claims.fields,
      { id: 5, name: 'reviewers', type: 'user', allowMultiple: true },
      {
        id: 6,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
    rowLevelPermissions: { write: { when } },
  }) as unknown as Table

/** The update verdict on a claim naming `reviewers`. */
const updateOf = (table: Table, reviewers: unknown, reader: ReturnType<typeof roleReader>) =>
  evaluateRecordAccess(app(table), table, { id: '1', row: { ...record.row, reviewers } }, reader)
    .update

describe('evaluateRecordAccess — a rule on a field holding several values', () => {
  test('is judged for a person by the people the record names', () => {
    const table = ruled({ field: 'reviewers', operator: 'neq', value: '$currentUser.id' })
    expect(updateOf(table, ['u-2'], person('u-1'))).toBe('yes')
    expect(updateOf(table, ['u-2', 'u-1'], person('u-1'))).toBe('no')
    expect(updateOf(table, [], person('u-1'))).toBe('no')
  })

  test('is judged for a role when it names no one, and depends when it reads links', () => {
    const named = ruled({ field: 'reviewers', operator: 'eq', value: 'u-9' })
    expect(updateOf(named, ['u-2', 'u-9'], roleReader('member'))).toBe('yes')
    const labelled = ruled({ field: 'labels', operator: 'neq', value: 1 })
    expect(updateOf(labelled, [], roleReader('member'))).toBe('depends')
  })
})
