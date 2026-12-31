/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  asOwnerToBe,
  closedOpeningWarnings,
  judgeOrganizationRecord,
  judgeOrganizationRecordNames,
  openerOf,
  openerRoleOf,
  requiredFieldsClosedTo,
  requiredFieldsToOpen,
} from './organization-record-service'
import type { App } from '@/domain/models/app'

const appWith = (table: string | undefined, required = false): App =>
  ({
    name: 'desk',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      organizations: table === undefined ? {} : { table },
    },
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [
          { id: 1, name: 'legal_name', type: 'single-line-text', required },
          { id: 2, name: 'status', type: 'single-line-text' },
          { id: 3, name: 'vat', type: 'single-line-text' },
        ],
        permissions: {
          read: ['admin', 'organization:member'],
          update: ['admin', 'organization:owner'],
          fields: [
            { field: 'status', read: ['admin', 'organization:member'], write: ['admin'] },
            { field: 'vat', read: ['organization:member'], write: ['organization:owner'] },
          ],
        },
      },
    ],
  }) as unknown as App

const person = { role: 'member', groups: [] }
const staff = { role: 'admin', groups: [] }

describe('judgeOrganizationRecord', () => {
  test('an app naming no table has no record, and refuses values for one', () => {
    expect(judgeOrganizationRecord(appWith(undefined), person, undefined)).toEqual({ kind: 'none' })
    expect(judgeOrganizationRecord(appWith(undefined), person, { legal_name: 'A' })).toEqual({
      kind: 'no-table',
    })
  })

  test('the owner sets what the table opens to her role inside the organisation', () => {
    const values = { legal_name: 'Aubert SAS', vat: 'FR12' }
    expect(judgeOrganizationRecord(appWith('customers'), person, values)).toEqual({
      kind: 'record',
      table: 'customers',
      values,
    })
  })

  test('a record is created even when no value is given', () => {
    expect(judgeOrganizationRecord(appWith('customers'), person, undefined)).toEqual({
      kind: 'record',
      table: 'customers',
      values: {},
    })
  })

  test('a value only staff set is refused to her and accepted from staff', () => {
    const values = { status: 'active' }
    expect(judgeOrganizationRecord(appWith('customers'), person, values).kind).toBe('refused')
    expect(judgeOrganizationRecord(appWith('customers'), staff, values).kind).toBe('record')
  })

  test('an undeclared name is refused alike to her, and named to staff', () => {
    const values = { nickname: 'x' }
    expect(judgeOrganizationRecord(appWith('customers'), person, values)).toEqual({
      kind: 'refused',
    })
    expect(judgeOrganizationRecord(appWith('customers'), staff, values)).toEqual({
      kind: 'undeclared',
      field: 'nickname',
    })
  })

  test('a required value nobody gave is named', () => {
    expect(judgeOrganizationRecord(appWith('customers', true), person, undefined)).toEqual({
      kind: 'missing',
      fields: ['legal_name'],
    })
  })
})

describe('judgeOrganizationRecordNames', () => {
  test('judges the names alone, and leaves a missing value to the rules of the table', () => {
    const app = appWith('customers', true)
    expect(judgeOrganizationRecordNames(app, person, undefined)).toEqual({
      kind: 'record',
      table: 'customers',
      values: {},
    })
    expect(judgeOrganizationRecordNames(app, person, { status: 'gold' }).kind).toBe('refused')
    expect(judgeOrganizationRecordNames(appWith(undefined), person, {}).kind).toBe('no-table')
  })
})

describe('asOwnerToBe', () => {
  test('adds the roles of an owner to the groups she is in, once', () => {
    const groups = asOwnerToBe({ role: 'member', groups: ['sales', 'organization:member'] }).groups
    expect(groups.toSorted()).toEqual(['organization:member', 'organization:owner', 'sales'])
  })
})

describe('requiredFieldsToOpen', () => {
  test('names the required fields the opener may set', () => {
    expect(requiredFieldsToOpen(appWith('customers', true), person)).toEqual(['legal_name'])
  })

  test('is empty when nothing is required, or when the app names no table', () => {
    expect(requiredFieldsToOpen(appWith('customers'), person)).toEqual([])
    expect(requiredFieldsToOpen(appWith(undefined), person)).toEqual([])
  })
})

/** `appWith`, its `status` (staff's to write) required, and what `auth.organizations` adds. */
const closing = (status: object = {}, organizations: object = {}): App => {
  const app = appWith('customers', true)
  return {
    ...app,
    auth: { ...app.auth, organizations: { table: 'customers', ...organizations } },
    tables: app.tables!.map((table) => ({
      ...table,
      fields: table.fields.map((field) =>
        field.name === 'status' ? { ...field, required: true, ...status } : field
      ),
    })),
  } as unknown as App
}

describe('requiredFieldsClosedTo', () => {
  test('names the required fields without a default that the opener may not set', () => {
    expect(requiredFieldsClosedTo(closing(), person)).toEqual(['status'])
    expect(requiredFieldsClosedTo(closing({ default: 'pending' }), person)).toEqual([])
    expect(requiredFieldsClosedTo(closing({ required: false }), person)).toEqual([])
  })

  test('is empty for staff, and where no table describes the organisations', () => {
    expect(requiredFieldsClosedTo(closing(), staff)).toEqual([])
    expect(requiredFieldsClosedTo(appWith(undefined), person)).toEqual([])
  })
})

describe('closedOpeningWarnings', () => {
  test('says in one line which field, and the three ways out', () => {
    for (const creation of ['sign-up', 'members']) {
      const [warning, ...others] = closedOpeningWarnings(closing({}, { creation }))
      expect(others).toEqual([])
      for (const word of ['"customers"', '"status"', 'default', 'optional', 'organization:owner']) {
        expect(warning).toContain(word)
      }
      expect(warning).not.toContain('legal_name')
    }
  })

  test('judges the role a person signing up has, never an administrator', () => {
    const app = closing({}, { creation: 'members' })
    const signingUpAs = (defaultRole: string) =>
      ({ ...app, auth: { ...app.auth, defaultRole } }) as App
    expect(closedOpeningWarnings(signingUpAs('admin'))).toHaveLength(1)
  })

  test('says nothing where staff open them, or where nothing is closed', () => {
    expect(closedOpeningWarnings(closing())).toEqual([])
    expect(closedOpeningWarnings(closing({ default: 'a' }, { creation: 'members' }))).toEqual([])
  })
})

describe('openerOf', () => {
  const session = { role: 'admin', groups: ['desk'] }
  test('judges staff in her own role, with her groups', () => {
    const standing = { kind: 'staff' } as const
    expect(openerOf(appWith('customers'), { ...session, standing })).toEqual(session)
  })

  test('judges an administrator who does not stand as staff as somebody who signed up', () => {
    expect(openerOf(appWith('customers'), session).role).toBe('member')
    expect(openerOf(appWith('customers'), { role: 'viewer' })).toEqual({
      role: 'viewer',
      groups: [],
    })
  })
})

describe('openerRoleOf', () => {
  test('is her own role, for staff and for anybody else', () => {
    expect(openerRoleOf(appWith('customers'), 'admin', true)).toBe('admin')
    expect(openerRoleOf(appWith('customers'), 'viewer', false)).toBe('viewer')
  })

  test('is what a person signing up has, for an administrator who does not stand as staff', () => {
    const app = appWith('customers')
    const signingUpAs = (defaultRole: string) =>
      ({ ...app, auth: { ...app.auth, defaultRole } }) as App

    expect(openerRoleOf(app, 'admin', false)).toBe('member')
    expect(openerRoleOf(signingUpAs('viewer'), 'admin', false)).toBe('viewer')
    expect(openerRoleOf(signingUpAs('admin'), 'admin', false)).toBe('member')
  })

  test('so she sets what an owner may, and is told of nothing else', () => {
    const app = appWith('customers')
    const opener = { role: openerRoleOf(app, 'admin', false), groups: [] }

    expect(judgeOrganizationRecord(app, opener, { vat: 'FR1' }).kind).toBe('record')
    expect(judgeOrganizationRecord(app, opener, { status: 'gold' }).kind).toBe('refused')
    expect(judgeOrganizationRecord(app, opener, { nickname: 'A' }).kind).toBe('refused')
  })
})
