/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  createAllowed,
  existingRowIsGoverned,
  existingRowWriteAllowed,
  rowAsCreated,
  rowAsWritten,
  rowLevelRuleFor,
  rowPassesRule,
} from './row-level-write-decision-service'
import { withHeldFields } from './row-rule-held-fields-service'
import type { CurrentUserContext } from './row-level-evaluator-service'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'

const ctx = (overrides: Partial<CurrentUserContext> = {}): CurrentUserContext => ({
  userId: 'user-1',
  email: 'alice@example.com',
  role: 'member',
  isUnrestricted: false,
  assignments: new Map([['clients', ['c1']]]),
  heldFields: new Map(),
  ...overrides,
})

const scoped: RowLevelPermissions = {
  read: { when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' } },
  write: {
    when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
  },
  create: {
    when: { field: 'client_id', operator: 'in', value: '$currentUser.assignments.clients' },
  },
}

describe('rowLevelRuleFor', () => {
  test('returns the rule of each operation, or undefined', () => {
    expect(rowLevelRuleFor(scoped, 'write')).toBe(scoped.write?.when)
    expect(rowLevelRuleFor(scoped, 'delete')).toBeUndefined()
    expect(rowLevelRuleFor(undefined, 'read')).toBeUndefined()
  })
})

describe('rowPassesRule', () => {
  test('a row inside the rule passes, one outside fails', () => {
    expect(rowPassesRule(scoped, 'read', { client_id: 'c1' }, ctx())).toBe(true)
    expect(rowPassesRule(scoped, 'read', { client_id: 'c2' }, ctx())).toBe(false)
  })

  test('no rule passes; an unrestricted caller passes; no identity fails a rule', () => {
    expect(rowPassesRule(scoped, 'delete', { client_id: 'c2' }, ctx())).toBe(true)
    expect(rowPassesRule(scoped, 'read', { client_id: 'c2' }, ctx({ isUnrestricted: true }))).toBe(
      true
    )
    expect(rowPassesRule(scoped, 'read', { client_id: 'c1' }, undefined)).toBe(false)
  })
})

describe('existingRowWriteAllowed', () => {
  test('an update that keeps the row in scope is allowed', () => {
    expect(
      existingRowWriteAllowed({
        instanceZone: 'UTC',
        table: { fields: [], rowLevelPermissions: scoped },
        op: 'write',
        existing: { client_id: 'c1', title: 'a' },
        change: { title: 'b' },
        ctx: ctx(),
      })
    ).toBe(true)
  })

  test('an update that moves the row out of scope is refused', () => {
    expect(
      existingRowWriteAllowed({
        instanceZone: 'UTC',
        table: { fields: [], rowLevelPermissions: scoped },
        op: 'write',
        existing: { client_id: 'c1' },
        change: { client_id: 'c2' },
        ctx: ctx(),
      })
    ).toBe(false)
  })

  test('a row out of read scope is refused whatever the change', () => {
    expect(
      existingRowWriteAllowed({
        instanceZone: 'UTC',
        table: { fields: [], rowLevelPermissions: scoped },
        op: 'delete',
        existing: { client_id: 'c2' },
        ctx: ctx(),
      })
    ).toBe(false)
  })
})

describe('helpers', () => {
  test('rowAsWritten lays the change over the stored row', () => {
    expect(rowAsWritten({ a: 1, b: 2 }, { b: 3 })).toEqual({ a: 1, b: 3 })
  })

  test('existingRowIsGoverned sees a read or operation rule', () => {
    expect(existingRowIsGoverned(scoped, 'delete')).toBe(true)
    expect(existingRowIsGoverned(undefined, 'write')).toBe(false)
  })

  test('createAllowed checks the proposed row', () => {
    const tickets = { name: 'tickets', fields: [], rowLevelPermissions: scoped }
    expect(createAllowed(tickets, { client_id: 'c1' }, ctx(), 'UTC')).toBe(true)
    expect(createAllowed(tickets, { client_id: 'c2' }, ctx(), 'UTC')).toBe(false)
  })
})

/** Whether an instant sent for a day may be created, and may be written over another day. */
const dayJudged = (
  operator: 'eq' | 'neq',
  day: string,
  sent: string,
  zones: { readonly instance: string; readonly field?: string }
) => {
  const when = { field: 'visited', operator, value: day } as const
  const own = zones.field === undefined ? {} : { timeZone: zones.field }
  const table = {
    name: 'visits',
    fields: [{ name: 'visited', type: 'date', ...own }],
    rowLevelPermissions: { create: { when }, write: { when } },
  }
  const reader = withHeldFields(ctx(), table, { tables: [table] })
  const created = createAllowed(table, { visited: sent }, reader, zones.instance)
  const changed = existingRowWriteAllowed({
    table,
    op: 'write',
    existing: { visited: operator === 'eq' ? day : '2020-01-01' },
    change: { visited: sent },
    ctx: reader,
    instanceZone: zones.instance,
  })
  return { created, changed }
}

describe('a value as sent is judged as its column will keep it', () => {
  // [field type, the rule's value, as sent, as sent for another value]
  test.each([
    ['time', '17:30', '17:30:00', '08:00'],
    ['time', '17:30:00', '17:30', '8:00'],
    ['single-line-text', 75, '75', '13'],
    ['checkbox', 'true', 1, 0],
    ['checkbox', true, 'true', 'false'],
    ['date', '2026-03-01', '20260301', '2026-01-01T09:30:00'],
    ['date', '2026-03-01T09:30:00.000Z', '1 March 2026', '2026-01-01'],
    ['datetime', '2026-03-01T09:30:00.000Z', '2026-03-01T10:30:00+01:00', '2026-03-01'],
    ['decimal', 4.5, '4.50', '4'],
    ['duration', 4, '0:00:04', '2'],
  ])('%s, a rule naming %p', (type, value, same, other) => {
    const person = ctx()
    const judged = (operator: 'eq' | 'neq', sent: unknown) => {
      const when = { field: 'kept', operator, value } as const
      const table = {
        name: 'orders',
        fields: [{ name: 'kept', type }],
        rowLevelPermissions: { create: { when }, write: { when } },
      }
      const reader = withHeldFields(person, table, { tables: [table] })
      const asWritten = existingRowWriteAllowed({
        instanceZone: 'UTC',
        table,
        op: 'write',
        existing: { kept: operator === 'eq' ? same : other },
        change: { kept: sent },
        ctx: reader,
      })
      return { created: createAllowed(table, { kept: sent }, reader, 'UTC'), asWritten }
    }
    expect(judged('eq', same).created).toBe(true)
    expect(judged('eq', other)).toEqual({ created: false, asWritten: false })
    expect(judged('neq', same)).toEqual({ created: false, asWritten: false })
    expect(judged('neq', other)).toEqual({ created: true, asWritten: true })
  })

  describe('an instant sent for a day is judged as the day the write keeps', () => {
    const inside = { created: true, changed: true }
    const outside = { created: false, changed: false }

    // [the instance's zone, the instant sent, the day kept, the day in UTC]
    test.each([
      ['Europe/Paris', '2026-03-01T23:30:00.000Z', '2026-03-02', '2026-03-01'],
      ['America/New_York', '2026-03-02T03:30:00.000Z', '2026-03-01', '2026-03-02'],
      ['Pacific/Auckland', '2026-03-01T11:30:00.000Z', '2026-03-02', '2026-03-01'],
    ])('in the time zone of the instance: %s, %s', (instance, sent, kept, other) => {
      expect(dayJudged('eq', kept, sent, { instance })).toEqual(inside)
      expect(dayJudged('eq', other, sent, { instance })).toEqual(outside)
      expect(dayJudged('neq', kept, sent, { instance })).toEqual(outside)
      expect(dayJudged('neq', other, sent, { instance })).toEqual(inside)
    })

    test('on this side of midnight the two days are one', () => {
      const sent = '2026-03-01T22:30:00.000Z'
      const zones = { instance: 'Europe/Paris' }
      expect(dayJudged('eq', '2026-03-01', sent, zones)).toEqual(inside)
      expect(dayJudged('neq', '2026-03-01', sent, zones)).toEqual(outside)
      expect(dayJudged('eq', '2026-03-02', sent, zones)).toEqual(outside)
      expect(dayJudged('neq', '2026-03-02', sent, zones)).toEqual(inside)
    })

    test('a day, a clock with no zone and midnight UTC are the day written, in any zone', () => {
      for (const sent of ['2026-03-01', '2026-03-01T23:30', '2026-03-01T00:00:00.000Z']) {
        for (const instance of ['Europe/Paris', 'America/New_York']) {
          expect(dayJudged('eq', '2026-03-01', sent, { instance })).toEqual(inside)
          expect(dayJudged('neq', '2026-03-01', sent, { instance })).toEqual(outside)
        }
      }
    })

    test('the time zone a field declares rules over the one of the instance', () => {
      const sent = '2026-03-01T23:30:00.000Z'
      const inParis = { instance: 'UTC', field: 'Europe/Paris' }
      const inNewYork = { instance: 'Europe/Paris', field: 'America/New_York' }
      expect(dayJudged('eq', '2026-03-02', sent, inParis)).toEqual(inside)
      expect(dayJudged('neq', '2026-03-02', sent, inParis)).toEqual(outside)
      expect(dayJudged('eq', '2026-03-01', sent, inNewYork)).toEqual(inside)
      expect(dayJudged('neq', '2026-03-01', sent, inNewYork)).toEqual(outside)
    })
  })

  test.each([
    ['2026-03-01', true],
    ['2026-03-02', false],
  ])('a default written as an instant is the day its column writes: %s, %p', (value, allowed) => {
    const visits = {
      name: 'visits',
      fields: [{ name: 'visited', type: 'date', default: '2026-03-01T23:30:00.000Z' }],
      rowLevelPermissions: { create: { when: { field: 'visited', operator: 'eq', value } } },
    } as const
    const reader = withHeldFields(ctx(), visits, { tables: [visits] })
    expect(createAllowed(visits, {}, reader, 'Europe/Paris')).toBe(allowed)
  })

  test('a value sent to a table kept in an outside database is judged as sent', () => {
    const table = {
      name: 'orders',
      source: { connection: 'shop' },
      fields: [{ name: 'opens', type: 'time' }],
      rowLevelPermissions: {
        create: { when: { field: 'opens', operator: 'eq', value: '17:30' } },
      } as const,
    }
    const reader = withHeldFields(ctx(), table, { tables: [table] })
    expect(createAllowed(table, { opens: '17:30' }, reader, 'UTC')).toBe(true)
    expect(createAllowed(table, { opens: '17:30:00' }, reader, 'UTC')).toBe(false)
  })
})

describe('create.when on the row as it will be stored', () => {
  const notDraft: RowLevelPermissions = {
    create: { when: { field: 'status', operator: 'neq', value: 'draft' } },
  }
  const documents = (status: Record<string, unknown>) => ({
    name: 'documents',
    fields: [
      { name: 'title', type: 'single-line-text' },
      { name: 'status', type: 'single-select', ...status },
    ],
    rowLevelPermissions: notDraft,
  })

  test('a ruled field left out is judged with its default', () => {
    expect(createAllowed(documents({ default: 'published' }), { title: 'a' }, ctx(), 'UTC')).toBe(
      true
    )
    expect(createAllowed(documents({ default: 'draft' }), { title: 'a' }, ctx(), 'UTC')).toBe(false)
  })

  test('a ruled field left out with no default is empty, and fails neq', () => {
    expect(createAllowed(documents({}), { title: 'a' }, ctx(), 'UTC')).toBe(false)
  })

  test('a value the caller names wins over the default, an explicit null included', () => {
    expect(
      createAllowed(documents({ default: 'draft' }), { status: 'published' }, ctx(), 'UTC')
    ).toBe(true)
    expect(createAllowed(documents({ default: 'published' }), { status: null }, ctx(), 'UTC')).toBe(
      false
    )
  })

  test('rowAsCreated fills defaults, the caller and authorship, never a clock', () => {
    const table = {
      name: 'tasks',
      fields: [
        { name: 'priority', type: 'integer', default: 3 },
        { name: 'done', type: 'checkbox', default: false },
        { name: 'due', type: 'date', default: 'CURRENT_DATE' },
        { name: 'starts', type: 'date', default: '' },
        { name: 'owner', type: 'user', default: '$currentUser' },
        { name: 'author', type: 'created-by' },
        { name: 'progress', type: 'progress', required: true },
      ],
    }
    expect(rowAsCreated(table, { priority: 1 }, 'user-1')).toEqual({
      priority: 1,
      done: false,
      owner: 'user-1',
      author: 'user-1',
      progress: 0,
    })
  })

  test('an unrestricted caller and a table without a create rule pass', () => {
    expect(createAllowed(documents({}), { title: 'a' }, ctx({ isUnrestricted: true }), 'UTC')).toBe(
      true
    )
    expect(createAllowed({ name: 'notes', fields: [] }, {}, ctx(), 'UTC')).toBe(true)
  })
})
