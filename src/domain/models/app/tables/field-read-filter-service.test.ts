/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  callerFieldReaderOf,
  declaresFieldRuleFor,
  declaresFieldRules,
  filterChangesReadableByAny,
  filterFieldsReadableByAny,
  filterReadableChanges,
  filterReadableFields,
  isFieldReadableByCaller,
  isFieldAdminOnly,
  isFieldReadByNoOne,
  isFieldReadableUnderFieldRules,
  withoutAdminOnlyFields,
  withoutFieldsReadByNoOne,
  writeOnlyBlock,
  writeOnlyPresence,
  unmaskedFieldReader,
} from './field-read-filter-service'
import type { App } from '@/domain/models/app'

const app = (permissions?: unknown): App =>
  ({
    name: 'test',
    tables: [
      {
        name: 'employees',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'title', type: 'single-line-text' },
          { name: 'notes', type: 'long-text' },
          { name: 'salary', type: 'currency' },
          { name: 'email', type: 'email' },
        ],
        ...(permissions !== undefined ? { permissions } : {}),
      },
    ],
  }) as unknown as App

describe('isFieldReadableByCaller — built-in default rules', () => {
  test('viewer reads only name/title on a table with no field grants', () => {
    const a = app()
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'name')).toBe(true)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'title')).toBe(true)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'notes')).toBe(false)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'salary')).toBe(false)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'email')).toBe(false)
  })

  test('member is restricted only from a salary currency column', () => {
    const a = app()
    expect(isFieldReadableByCaller(a, 'employees', { role: 'member' }, 'salary')).toBe(false)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'member' }, 'email')).toBe(true)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'member' }, 'notes')).toBe(true)
  })

  test('a custom role is untouched by the default rules', () => {
    const a = app()
    expect(isFieldReadableByCaller(a, 'employees', { role: 'engineer' }, 'salary')).toBe(true)
  })

  test('an anonymous caller (empty role) is untouched by the default rules', () => {
    // The rules key off the built-in `viewer` / `member` names and are inert
    // for every other value, the empty string included. They therefore strip
    // nothing from a public `read: 'all'` page.
    const a = app()
    expect(isFieldReadableByCaller(a, 'employees', { role: '' }, 'salary')).toBe(true)
  })

  test('admin bypasses every field-level restriction', () => {
    const a = app({ fields: [{ field: 'salary', read: ['hr'] }] })
    expect(isFieldReadableByCaller(a, 'employees', { role: 'admin' }, 'salary')).toBe(true)
  })
})

describe('isFieldReadableByCaller — declared grants replace the defaults', () => {
  test('a declared permissions.fields block turns the default rules off', () => {
    const a = app({ fields: [{ field: 'salary', read: ['hr'] }] })
    // `email` would be stripped for a viewer by the DEFAULT rules; with a
    // declared block present, only the declared entry restricts.
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'email')).toBe(true)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'salary')).toBe(false)
    expect(isFieldReadableByCaller(a, 'employees', { role: 'hr' }, 'salary')).toBe(true)
  })

  test('an entry without a read grant inherits the table permission', () => {
    const a = app({ fields: [{ field: 'salary', write: ['hr'] }] })
    expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, 'salary')).toBe(true)
  })

  test('a field absent from the table is readable — existence is a separate concern', () => {
    expect(isFieldReadableByCaller(app(), 'employees', { role: 'viewer' }, 'nonexistent')).toBe(
      true
    )
  })

  test('system fields are always readable', () => {
    const a = app({ fields: [{ field: 'salary', read: ['hr'] }] })
    for (const field of ['id', 'created_at', 'updated_at', 'created_by', 'deleted_by']) {
      expect(isFieldReadableByCaller(a, 'employees', { role: 'viewer' }, field)).toBe(true)
    }
  })
})

describe('isFieldReadableByCaller — group grants', () => {
  test('a group grant is satisfied by MEMBERSHIP, never by a role string', () => {
    // A role that matches no entry is not enough: the grant names a group,
    // and only the caller's memberships can satisfy it.
    const a = app({ fields: [{ field: 'salary', read: ['group:finance'] }] })
    expect(isFieldReadableByCaller(a, 'employees', { role: 'member' }, 'salary')).toBe(false)
    expect(
      isFieldReadableByCaller(a, 'employees', { role: 'member', groups: ['finance'] }, 'salary')
    ).toBe(true)
    expect(
      isFieldReadableByCaller(a, 'employees', { role: 'member', groups: ['other'] }, 'salary')
    ).toBe(false)
  })

  test('an undeclared read on a declared block still inherits, caller or not', () => {
    const a = app({ fields: [{ field: 'notes', read: ['hr'] }] })
    expect(isFieldReadableByCaller(a, 'employees', { role: 'member' }, 'salary')).toBe(true)
  })
})

describe('filterReadableFields', () => {
  test('omits every field the role may not read', () => {
    const record = { id: '1', name: 'Ada', salary: 100, email: 'a@b.c' }
    expect(
      filterReadableFields({
        app: app(),
        tableName: 'employees',
        caller: { role: 'viewer' },
        record,
      })
    ).toEqual({ id: '1', name: 'Ada' })
  })

  test('keeps a group-granted field for a member of that group only', () => {
    const a = app({ fields: [{ field: 'salary', read: ['group:finance'] }] })
    const record = { id: '1', name: 'Ada', salary: 100 }
    const filter = (groups: readonly string[]) =>
      filterReadableFields({
        app: a,
        tableName: 'employees',
        caller: { role: 'member', groups },
        record,
      })
    expect(filter(['finance'])).toEqual(record)
    expect(filter(['marketing'])).toEqual({ id: '1', name: 'Ada' })
    expect(filter([])).toEqual({ id: '1', name: 'Ada' })
  })

  test('is a pass-through for an admin', () => {
    const record = { id: '1', name: 'Ada', salary: 100 }
    expect(
      filterReadableFields({
        app: app(),
        tableName: 'employees',
        caller: { role: 'admin' },
        record,
      })
    ).toEqual(record)
  })
})

const guarded = () => app({ fields: [{ field: 'salary', read: ['admin'] }] })

describe('filterReadableChanges', () => {
  test('drops an unreadable field from both sides of a before/after change set', () => {
    const changes = {
      before: { name: 'Lucie', salary: 90_000 },
      after: { name: 'Lucie', salary: 92_500 },
    }
    expect(
      filterReadableChanges({
        app: guarded(),
        tableName: 'employees',
        caller: { role: 'member' },
        changes,
      })
    ).toEqual({ before: { name: 'Lucie' }, after: { name: 'Lucie' } })
  })

  test('drops an unreadable field from a per-field diff', () => {
    const changes = { salary: { old: 1, new: 2 }, notes: { old: 'a', new: 'b' } }
    expect(
      filterReadableChanges({
        app: guarded(),
        tableName: 'employees',
        caller: { role: 'member' },
        changes,
      })
    ).toEqual({ notes: { old: 'a', new: 'b' } })
  })

  test('keeps every field for an admin', () => {
    const changes = { after: { name: 'Lucie', salary: 92_500 } }
    expect(
      filterReadableChanges({
        app: guarded(),
        tableName: 'employees',
        caller: { role: 'admin' },
        changes,
      })
    ).toEqual(changes)
  })

  test('returns a change set that is not a value map as it came', () => {
    expect(
      filterReadableChanges({
        app: guarded(),
        tableName: 'employees',
        caller: { role: 'member' },
        changes: null,
      })
    ).toBeNull()
  })
})

const payrollApp = () => app({ fields: [{ field: 'salary', read: ['admin', 'payroll'] }] })

describe('filterChangesReadableByAny', () => {
  const changes = {
    before: { name: 'Lucie', salary: 90_000 },
    after: { name: 'Lucie', salary: 92_500 },
  }

  test('keeps a field one of the roles the row is read under may read, on every side', () => {
    expect(
      filterChangesReadableByAny({
        app: payrollApp(),
        tableName: 'employees',
        callers: [{ role: 'member' }, { role: 'payroll' }],
        changes,
      })
    ).toEqual(changes)
  })

  test('drops a field none of them may read, as one caller does', () => {
    const callers = [{ role: 'member' }, { role: 'viewer' }]
    const filtered = filterChangesReadableByAny({
      app: payrollApp(),
      tableName: 'employees',
      callers,
      changes,
    })
    expect(filtered).toEqual({ before: { name: 'Lucie' }, after: { name: 'Lucie' } })
    expect(
      filterReadableChanges({
        app: payrollApp(),
        tableName: 'employees',
        caller: { role: 'member' },
        changes,
      })
    ).toEqual(filtered)
  })

  test('reads nothing of a change when no caller is given', () => {
    expect(
      filterChangesReadableByAny({
        app: payrollApp(),
        tableName: 'employees',
        callers: [],
        changes,
      })
    ).toEqual({})
  })
})

const listed = (changes: unknown, role: string) =>
  filterChangesReadableByAny({
    app: payrollApp(),
    tableName: 'employees',
    callers: [{ role }],
    changes,
  })

describe('filterChangesReadableByAny — the names an entry lists', () => {
  test('a side lists the details the table declares and the engine columns, for an admin as for a member', () => {
    const changes = {
      before: { id: 4, name: 'Lucie', nickname: 'Lu', created_at: '2026-10-05' },
      after: { id: 4, name: 'Lucia', nickname: 'Lulu', created_at: '2026-10-05' },
    }
    for (const role of ['admin', 'member']) {
      expect(listed(changes, role)).toEqual({
        before: { id: 4, name: 'Lucie', created_at: '2026-10-05' },
        after: { id: 4, name: 'Lucia', created_at: '2026-10-05' },
      })
    }
  })

  test('what the engine writes beside the sides stays, and a name nobody has goes', () => {
    const changes = {
      form: 'onboarding',
      submission: 's-1',
      nickname: 'Lu',
      acceptedProposals: ['notes', 'nickname'],
      before: { notes: 'a' },
      after: { notes: 'b' },
    }
    for (const role of ['admin', 'member']) {
      expect(listed(changes, role)).toEqual({
        form: 'onboarding',
        submission: 's-1',
        acceptedProposals: ['notes'],
        before: { notes: 'a' },
        after: { notes: 'b' },
      })
    }
  })

  test('a diff per detail stays under a declared name only', () => {
    const changes = { notes: { old: 'a', new: 'b' }, nickname: { old: 'Lu', new: 'Lulu' } }
    expect(listed(changes, 'admin')).toEqual({ notes: { old: 'a', new: 'b' } })
  })

  test('one name of a record itself still passes where no entry is judged', () => {
    const record = { id: '1', name: 'Lucie', nickname: 'Lu' }
    expect(
      filterReadableFields({
        app: payrollApp(),
        tableName: 'employees',
        caller: { role: 'member' },
        record,
      })
    ).toEqual(record)
  })
})

const staffDirectoryApp = {
  name: 'staff-directory',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'payroll' }],
    groups: [{ name: 'security' }],
  },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'salary_band', type: 'single-line-text' },
        { id: 3, name: 'badge_pin', type: 'single-line-text' },
        { id: 4, name: 'net_pay', type: 'single-line-text' },
        { id: 5, name: 'door_code', type: 'single-line-text' },
        { id: 6, name: 'alarm_code', type: 'single-line-text' },
        { id: 7, name: 'department', type: 'single-line-text' },
      ],
      permissions: {
        fields: [
          { field: 'salary_band', read: ['admin'] },
          { field: 'badge_pin', read: ['door-controller'] },
          { field: 'net_pay', read: ['payroll'] },
          { field: 'door_code', read: ['group:security'] },
          { field: 'alarm_code', read: ['group:night-watch'] },
          { field: 'department', read: 'authenticated' },
        ],
      },
    },
  ],
} as unknown as App

describe('isFieldReadByNoOne', () => {
  test('a role list naming no defined role and no declared group admits no one', () => {
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'badge_pin')).toBe(true)
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'alarm_code')).toBe(true)
  })

  test('a built-in, declared role or declared group keeps the field — admin-only included', () => {
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'salary_band')).toBe(false)
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'net_pay')).toBe(false)
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'door_code')).toBe(false)
  })

  test('a keyword grant, a missing entry and an unknown table keep the field', () => {
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'department')).toBe(false)
    expect(isFieldReadByNoOne(staffDirectoryApp, 'employees', 'full_name')).toBe(false)
    expect(isFieldReadByNoOne(staffDirectoryApp, 'contractors', 'badge_pin')).toBe(false)
  })
})

describe('withoutFieldsReadByNoOne', () => {
  test('drops only the fields no one may read', () => {
    expect(
      withoutFieldsReadByNoOne(staffDirectoryApp, 'employees', {
        id: '1',
        full_name: 'Inès Moreau',
        salary_band: 'B3',
        badge_pin: '4417',
      })
    ).toEqual({ id: '1', full_name: 'Inès Moreau', salary_band: 'B3' })
  })
})

const controlPlane = (roles?: unknown): App =>
  ({
    name: 'hosting-console',
    ...(roles === undefined ? {} : { auth: { roles } }),
    tables: [
      {
        name: 'apps',
        permissions: {
          read: 'authenticated',
          fields: [
            { field: 'auth_secret', read: ['admin'] },
            { field: 'sealed', read: [] },
            { field: 'owner_key', read: ['owner', 'admin'] },
            { field: 'region', read: ['admin', 'member'] },
            { field: 'billing', read: ['admin', 'group:finance'] },
            { field: 'name', read: 'all' },
            { field: 'tier', read: 'authenticated' },
            { field: 'notes', write: ['admin'] },
          ],
        },
        fields: [
          { name: 'auth_secret', type: 'single-line-text' },
          { name: 'name', type: 'single-line-text' },
        ],
      },
    ],
  }) as unknown as App

describe('isFieldAdminOnly', () => {
  test('a read list naming only admin, or nobody, is admin-only', () => {
    expect(isFieldAdminOnly(controlPlane(), 'apps', 'auth_secret')).toBe(true)
    expect(isFieldAdminOnly(controlPlane(), 'apps', 'sealed')).toBe(true)
  })

  test("a role equal to the app's top role counts as admin", () => {
    const withOwner = controlPlane([{ name: 'owner', level: 100 }])
    expect(isFieldAdminOnly(withOwner, 'apps', 'owner_key')).toBe(true)
    expect(isFieldAdminOnly(controlPlane(), 'apps', 'owner_key')).toBe(false)
  })

  test('a role below the admin tier, a group or a keyword keeps the field', () => {
    const a = controlPlane()
    expect(isFieldAdminOnly(a, 'apps', 'region')).toBe(false)
    expect(isFieldAdminOnly(a, 'apps', 'billing')).toBe(false)
    expect(isFieldAdminOnly(a, 'apps', 'name')).toBe(false)
    expect(isFieldAdminOnly(a, 'apps', 'tier')).toBe(false)
  })

  test('no entry, an entry without read, a system column and an unknown table keep the field', () => {
    const a = controlPlane()
    expect(isFieldAdminOnly(a, 'apps', 'demo')).toBe(false)
    expect(isFieldAdminOnly(a, 'apps', 'notes')).toBe(false)
    expect(isFieldAdminOnly(a, 'apps', 'id')).toBe(false)
    expect(isFieldAdminOnly(a, 'drains', 'auth_secret')).toBe(false)
  })

  test('a field declared under an engine column name follows its own read rule', () => {
    const visits = {
      name: 'harbour-visits',
      tables: [
        {
          name: 'site_visits',
          permissions: { fields: [{ field: 'created_by', read: ['admin'] }] },
          fields: [{ name: 'created_by', type: 'created-by' }],
        },
      ],
    } as unknown as App
    expect(isFieldAdminOnly(visits, 'site_visits', 'created_by')).toBe(true)
    expect(isFieldAdminOnly(visits, 'site_visits', 'updated_by')).toBe(false)
    expect(isFieldAdminOnly(visits, 'site_visits', 'id')).toBe(false)
    expect(
      withoutAdminOnlyFields(visits, 'site_visits', {
        id: '7',
        place: 'South quay',
        created_by: 'u1',
      })
    ).toEqual({ id: '7', place: 'South quay' })
  })

  test('withoutAdminOnlyFields drops the admin-only fields and keeps the rest', () => {
    expect(
      withoutAdminOnlyFields(controlPlane(), 'apps', {
        id: '1',
        name: 'atelier-crm',
        region: 'fr-par',
        auth_secret: 'as_7Qk2',
        sealed: 'x',
      })
    ).toEqual({ id: '1', name: 'atelier-crm', region: 'fr-par' })
  })
})

/** An app with a write-only secret and an empty write-only key. */
const secretApp = (permissions?: unknown): App =>
  ({
    name: 'cloud',
    tables: [
      {
        name: 'apps',
        fields: [
          { name: 'slug', type: 'single-line-text' },
          { name: 'sso_client_secret', type: 'single-line-text', writeOnly: true },
          { name: 'signing_key', type: 'long-text', writeOnly: true },
        ],
        ...(permissions !== undefined ? { permissions } : {}),
      },
    ],
  }) as unknown as App
describe('write-only fields', () => {
  const admin = { role: 'admin', groups: [] }

  test('no caller reads it, the admin included, while the field rules still admit them', () => {
    const a = secretApp()
    expect(isFieldReadableByCaller(a, 'apps', admin, 'sso_client_secret')).toBe(false)
    expect(isFieldReadableUnderFieldRules(a, 'apps', admin, 'sso_client_secret')).toBe(true)
    expect(isFieldReadableByCaller(a, 'apps', admin, 'slug')).toBe(true)
  })

  test('a record loses it unless the reader is an automation nobody started', () => {
    const record = { id: 1, slug: 'a', sso_client_secret: 'cs_live_x' }
    const a = secretApp()
    expect(filterReadableFields({ app: a, tableName: 'apps', caller: admin, record })).toEqual({
      id: 1,
      slug: 'a',
    })
    expect(
      filterReadableFields({
        app: a,
        tableName: 'apps',
        caller: admin,
        record,
        includeWriteOnly: true,
      })
    ).toEqual(record)
  })

  test('the presence block says set or not set, to a reader the field rules admit', () => {
    const record = { slug: 'a', sso_client_secret: 'cs_live_x', signing_key: null }
    expect(
      writeOnlyPresence({ app: secretApp(), tableName: 'apps', caller: admin, record })
    ).toEqual({
      sso_client_secret: true,
      signing_key: false,
    })
    const ruled = secretApp({ fields: [{ field: 'signing_key', read: ['admin'] }] })
    expect(
      writeOnlyPresence({
        app: ruled,
        tableName: 'apps',
        caller: { role: 'member', groups: [] },
        record,
      })
    ).toEqual({ sso_client_secret: true })
  })

  test('the history keeps a write-only change named, masked, never a value', () => {
    const changes = {
      before: { slug: 'a', sso_client_secret: '***' },
      after: { slug: 'b', sso_client_secret: '***', signing_key: 'leaked' },
    }
    expect(
      filterReadableChanges({ app: secretApp(), tableName: 'apps', caller: admin, changes })
    ).toEqual({
      before: { slug: 'a', sso_client_secret: '***' },
      after: { slug: 'b', sso_client_secret: '***' },
    })
  })

  test('the block spread is the presence block under `_writeOnly`, built by hand or not', () => {
    const record = { slug: 'a', sso_client_secret: 'cs_live_x', signing_key: '' }
    const a = secretApp()
    const caller = { role: 'member', groups: ['ops'] }
    const byHand = writeOnlyPresence({ app: a, tableName: 'apps', caller, record })
    expect(
      writeOnlyBlock({
        app: a,
        tableName: 'apps',
        userRole: 'member',
        userGroups: ['ops'],
        record,
      })
    ).toEqual({ _writeOnly: byHand ?? {} })
    expect(byHand).toEqual({ sso_client_secret: true, signing_key: false })
  })

  test('the block is empty with no caller, no app, or no write-only field', () => {
    const record = { slug: 'a', sso_client_secret: 'x' }
    const a = secretApp()
    expect(writeOnlyBlock({ app: a, tableName: 'apps', record })).toEqual({})
    expect(writeOnlyBlock({ app: a, tableName: 'apps', userRole: '', record })).toEqual({})
    expect(writeOnlyBlock({ tableName: 'apps', userRole: 'admin', record })).toEqual({})
    expect(
      writeOnlyBlock({ app: app(), tableName: 'employees', userRole: 'admin', record })
    ).toEqual({})
  })

  test('a payload with no caller and a run trigger leave it out', () => {
    const a = secretApp()
    expect(isFieldReadByNoOne(a, 'apps', 'sso_client_secret')).toBe(true)
    expect(isFieldAdminOnly(a, 'apps', 'sso_client_secret')).toBe(true)
  })
})

describe('callerFieldReaderOf', () => {
  test('reads a signed-in caller as her role and groups, and nothing else', () => {
    expect(callerFieldReaderOf({ role: 'member', groups: ['sales'] })).toEqual({
      role: 'member',
      groups: ['sales'],
    })
    expect(callerFieldReaderOf({ role: 'admin-viewer' })).toEqual({
      role: 'admin-viewer',
      groups: [],
    })
  })

  test('has no reader for a caller without a session', () => {
    expect(callerFieldReaderOf(undefined)).toBeUndefined()
  })
})

describe('a viewer and a link to many records', () => {
  test('the built-in defaults withhold a link to many records, as every other non-name field', () => {
    const a = {
      name: 'test',
      tables: [
        {
          name: 'clients',
          fields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'quotes', type: 'relationship', relationType: 'one-to-many' },
            { name: 'owner', type: 'relationship', relationType: 'many-to-one' },
          ],
        },
      ],
    } as unknown as App
    expect(isFieldReadableByCaller(a, 'clients', { role: 'viewer' }, 'name')).toBe(true)
    expect(isFieldReadableByCaller(a, 'clients', { role: 'viewer' }, 'quotes')).toBe(false)
    expect(isFieldReadableByCaller(a, 'clients', { role: 'viewer' }, 'owner')).toBe(false)
    expect(isFieldReadableByCaller(a, 'clients', { role: 'member' }, 'quotes')).toBe(true)
  })
})

describe('filterFieldsReadableByAny', () => {
  test('keeps every field any of the callers may read', () => {
    const record = { name: 'Ada', notes: 'n', salary: 1 }
    expect(
      filterFieldsReadableByAny({
        app: app(),
        tableName: 'employees',
        callers: [{ role: 'viewer' }, { role: 'member' }],
        record,
      })
    ).toEqual({ name: 'Ada', notes: 'n' })
    expect(
      filterFieldsReadableByAny({
        app: app(),
        tableName: 'employees',
        callers: [{ role: 'viewer' }],
        record,
      })
    ).toEqual({ name: 'Ada' })
  })
})

describe('declaresFieldRules', () => {
  test('is true only for a table declaring a `fields` block', () => {
    expect(declaresFieldRules(app(), 'employees')).toBe(false)
    expect(declaresFieldRules(app({ fields: [] }), 'employees')).toBe(true)
    expect(declaresFieldRules(app(), 'nowhere')).toBe(false)
  })
})

describe('declaresFieldRuleFor', () => {
  test('is true only for a field with an entry of its own', () => {
    const withRule = app({ fields: [{ field: 'salary', read: ['admin'] }] })
    expect(declaresFieldRuleFor(withRule, 'employees', 'salary')).toBe(true)
    expect(declaresFieldRuleFor(withRule, 'employees', 'name')).toBe(false)
    expect(declaresFieldRuleFor(app(), 'employees', 'salary')).toBe(false)
    expect(declaresFieldRuleFor(withRule, 'nowhere', 'salary')).toBe(false)
  })
})

describe('isFieldReadableByCaller on a field declared under an engine column name', () => {
  const harbour = {
    name: 'harbour',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'site_visits',
        fields: [
          { id: 1, name: 'place', type: 'single-line-text' },
          { id: 2, name: 'created_by', type: 'created-by' },
          { id: 3, name: 'updated_by', type: 'updated-by' },
        ],
        permissions: {
          read: 'authenticated',
          fields: [{ field: 'created_by', read: ['admin'], write: ['admin'] }],
        },
      },
    ],
  } as unknown as App
  const member = { role: 'member', groups: [] as readonly string[] }

  test('a field declared under an engine column name is read only by the audience its own rule names', () => {
    expect(isFieldReadableByCaller(harbour, 'site_visits', member, 'created_by')).toBe(false)
    expect(
      isFieldReadableByCaller(harbour, 'site_visits', { role: 'admin', groups: [] }, 'created_by')
    ).toBe(true)
  })

  test('with no rule of its own, or any other field, it reads as every read does', () => {
    expect(isFieldReadableByCaller(harbour, 'site_visits', member, 'updated_by')).toBe(true)
    expect(isFieldReadableByCaller(harbour, 'site_visits', member, 'place')).toBe(true)
  })
})

describe('the hand-colour column', () => {
  const admin = { role: 'admin', groups: [] }
  const row = { id: 1, name: 'Ada', _cell_colors: '{"name":"#fde68a"}' }

  test('is no field for any reader, the admin and an automation nobody started included', () => {
    expect(isFieldReadableByCaller(app(), 'employees', admin, '_cell_colors')).toBe(false)
    const read = filterReadableFields({
      ...{ app: app(), tableName: 'employees', caller: admin, record: row },
      includeWriteOnly: true,
    })
    expect(read).toEqual({ id: 1, name: 'Ada' })
  })

  test('never travels in a webhook payload or an automation record', () => {
    expect(isFieldReadByNoOne(app(), 'employees', '_cell_colors')).toBe(true)
    expect(withoutFieldsReadByNoOne(app(), 'employees', row)).toEqual({ id: 1, name: 'Ada' })
    expect(isFieldAdminOnly(app(), 'employees', '_cell_colors')).toBe(true)
    expect(withoutAdminOnlyFields(app(), 'employees', row)).toEqual({ id: 1, name: 'Ada' })
  })

  test('leaves a record trigger run its engine columns while it drops the colour column', () => {
    const stamped = { ...row, created_at: '2026-11-12T08:00:00Z', created_by: 'u1' }
    expect(withoutAdminOnlyFields(app(), 'employees', stamped)).toEqual({
      id: 1,
      name: 'Ada',
      created_at: '2026-11-12T08:00:00Z',
      created_by: 'u1',
    })
  })
})

describe('unmaskedFieldReader', () => {
  test('reads a field she may read, never one kept from her or the colour column', () => {
    const reads = unmaskedFieldReader(guarded(), 'employees', { role: 'member', groups: [] })
    expect(reads('name')).toBe(true)
    expect(reads('salary')).toBe(false)
    expect(reads('_cell_colors')).toBe(false)
  })
})

/** Payroll: `salary` admins only, two formulas built on it, one over a readable name. */
const payroll = (extraRules: readonly unknown[] = []): App =>
  ({
    name: 'payroll',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'employees',
        fields: [
          { name: 'full_name', type: 'single-line-text' },
          { name: 'salary', type: 'decimal' },
          { name: 'annual_salary', type: 'formula', formula: 'salary * 12' },
          { name: 'annual_label', type: 'formula', formula: "annual_salary || ' a year'" },
          { name: 'name_length', type: 'formula', formula: 'LENGTH(full_name)' },
        ],
        permissions: {
          read: 'all',
          fields: [{ field: 'salary', read: ['admin'] }, ...extraRules],
        },
      },
    ],
  }) as unknown as App
describe('a formula over a field a reader may not read', () => {
  const member = { role: 'member', groups: [] }
  const admin = { role: 'admin', groups: [] }

  test('is left out for that reader, directly and through another formula', () => {
    const config = payroll()
    expect(isFieldReadableByCaller(config, 'employees', member, 'salary')).toBe(false)
    expect(isFieldReadableByCaller(config, 'employees', member, 'annual_salary')).toBe(false)
    expect(isFieldReadableByCaller(config, 'employees', member, 'annual_label')).toBe(false)
    expect(isFieldReadableByCaller(config, 'employees', member, 'name_length')).toBe(true)
  })

  test('is left out even when its own rule admits the reader', () => {
    const config = payroll([{ field: 'annual_salary', read: 'all' }])
    expect(isFieldReadableByCaller(config, 'employees', member, 'annual_salary')).toBe(false)
  })

  test('is read by a reader who may read every field it reads', () => {
    const config = payroll()
    expect(isFieldReadableByCaller(config, 'employees', admin, 'annual_label')).toBe(true)
  })

  test('answers the filter, sort and group question as on the hidden field (one predicate)', () => {
    const config = payroll()
    // Every query door (`filter`, `sort`, `groupBy`, `aggregate`, `search`) asks
    // this predicate: the formula and its hidden input get the same answer.
    for (const caller of [member, admin, { role: 'viewer', groups: [] }]) {
      expect(isFieldReadableByCaller(config, 'employees', caller, 'annual_label')).toBe(
        isFieldReadableByCaller(config, 'employees', caller, 'salary')
      )
    }
  })

  test('is stripped from a record with the field it reads', () => {
    const record = { id: 1, full_name: 'Ada', salary: 10, annual_salary: 120, name_length: 3 }
    expect(
      filterReadableFields({
        app: payroll(),
        tableName: 'employees',
        caller: member,
        record,
      })
    ).toEqual({ id: 1, full_name: 'Ada', name_length: 3 })
  })

  test('follows a field nobody reads, and an admin-only field, where no caller is judged', () => {
    const hidden = payroll([{ field: 'full_name', read: [] }])
    expect(isFieldReadByNoOne(hidden, 'employees', 'name_length')).toBe(true)
    expect(isFieldReadByNoOne(hidden, 'employees', 'annual_salary')).toBe(false)
    expect(isFieldAdminOnly(payroll(), 'employees', 'annual_label')).toBe(true)
    expect(isFieldAdminOnly(payroll(), 'employees', 'name_length')).toBe(false)
  })

  test('follows the built-in default rules when the table declares no field rules', () => {
    const defaults = {
      name: 'defaults',
      tables: [
        {
          name: 'staff',
          fields: [
            { name: 'salary', type: 'currency' },
            { name: 'monthly', type: 'formula', formula: 'salary / 12' },
          ],
        },
      ],
    } as unknown as App
    expect(isFieldReadableByCaller(defaults, 'staff', member, 'monthly')).toBe(false)
    expect(isFieldReadableByCaller(defaults, 'staff', admin, 'monthly')).toBe(true)
  })
})
