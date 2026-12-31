/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  admitsNothing,
  admitsSignedOut,
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  narrowRequestedColumns,
  stripRestrictedColumns,
  TRASH_READ_POLICY,
  type ReadPrincipal,
  type TableLike,
} from './read-access-plan-service'
import type { App } from '@/domain/models/app'

const principal = (role: string, groups: readonly string[] = []): ReadPrincipal => ({
  role,
  effectiveRoles: [role, ...groups.map((g) => `group:${g}`)],
  isAuthenticated: role !== '',
})

/**
 * A table every role may READ, so each test isolates the control it is about.
 * `read: 'authenticated'` rather than a bare block on purpose: the bare-table
 * default denies `viewer` at the TABLE gate, which would mask every
 * field-level assertion below.
 */
const employees = (overrides: Partial<TableLike> = {}): TableLike => ({
  name: 'employees',
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'salary', type: 'currency' },
    { name: 'email', type: 'email' },
  ],
  ...overrides,
  permissions: {
    read: 'authenticated',
    ...((overrides.permissions ?? {}) as Record<string, unknown>),
  } as TableLike['permissions'],
})

/** A resolved row-level context. */
const rowCtx = (userId: string, isUnrestricted: boolean) => ({
  userId,
  email: undefined,
  role: isUnrestricted ? 'admin' : 'member',
  isUnrestricted,
  assignments: new Map<string, readonly string[]>(),
  heldFields: new Map(),
})

const appWith = (table: TableLike): App => ({ name: 'test', tables: [table] }) as unknown as App

describe('buildReadAccessPlan — table gate', () => {
  test('denies a role absent from the read grant, and reports every column restricted', () => {
    const table = employees({ permissions: { read: ['admin'] } as TableLike['permissions'] })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.allowed).toBe(false)
    expect(plan.columnWhitelist).toEqual([])
    expect([...plan.restrictedColumns].sort()).toEqual(['email', 'name', 'salary'])
  })

  test('a component reading through shares stays for a signed-in reader, and the server reads no row', () => {
    const table = employees({ permissions: { read: ['admin'] } as TableLike['permissions'] })
    const planFor = (who: ReadPrincipal) =>
      buildReadAccessPlan({
        app: appWith(table),
        table,
        principal: who,
        policy: CANONICAL_READ_POLICY,
        readsSharedRecords: true,
      })
    const signedIn = planFor(principal('member'))
    expect(signedIn.allowed).toBe(true)
    expect(signedIn.rowPredicate).toBe('empty')
    expect(planFor(principal('')).allowed).toBe(false)
  })

  test('a group grant satisfies the gate for a member of the group', () => {
    const table = employees({
      permissions: { read: ['admin', 'group:finance'] } as TableLike['permissions'],
    })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member', ['finance']),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.allowed).toBe(true)
  })

  test("'authenticated' refuses a principal without a session, and admits any session", () => {
    const table = employees()
    const planFor = (who: ReadPrincipal) =>
      buildReadAccessPlan({
        app: appWith(table),
        table,
        principal: who,
        policy: CANONICAL_READ_POLICY,
      })
    expect(planFor(principal('')).allowed).toBe(false)
    expect(planFor(principal('member')).allowed).toBe(true)
  })

  test("in an app with auth, only a resolved 'all' admits a principal without a session", () => {
    const open = employees({ permissions: { read: 'all' } as TableLike['permissions'] })
    const bare: TableLike = { name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] }
    const roles = employees({ permissions: { read: ['member'] } as TableLike['permissions'] })
    const inheritsOpen: TableLike = {
      name: 'reviews',
      fields: [{ name: 'body', type: 'long-text' }],
      permissions: { inherit: 'employees' } as TableLike['permissions'],
    }
    const allowedFor = (table: TableLike, tables: readonly TableLike[] = [table]) =>
      buildReadAccessPlan({
        app: { name: 'test', auth: { strategies: [] }, tables } as unknown as App,
        table,
        principal: principal(''),
        policy: CANONICAL_READ_POLICY,
      }).allowed
    expect(allowedFor(open)).toBe(true)
    expect(allowedFor(inheritsOpen, [open, inheritsOpen])).toBe(true)
    expect(allowedFor(bare)).toBe(false)
    expect(allowedFor(roles)).toBe(false)
  })

  test("in an app with no auth, only 'all' opens a table to a principal without a session", () => {
    const open = employees({ permissions: { read: 'all' } as TableLike['permissions'] })
    const bare: TableLike = { name: 'notes', fields: [{ name: 'title', type: 'single-line-text' }] }
    const allowedFor = (table: TableLike) =>
      buildReadAccessPlan({
        app: appWith(table),
        table,
        principal: principal(''),
        policy: CANONICAL_READ_POLICY,
      }).allowed
    expect(allowedFor(open)).toBe(true)
    expect(allowedFor(bare)).toBe(false)
  })

  test("an inherited 'authenticated' grant refuses a principal without a session too", () => {
    const parent = employees()
    const child: TableLike = {
      name: 'reviews',
      fields: [{ name: 'body', type: 'long-text' }],
      permissions: { inherit: 'employees' } as TableLike['permissions'],
    }
    const plan = buildReadAccessPlan({
      app: { name: 'test', tables: [parent, child] } as unknown as App,
      table: child,
      principal: principal(''),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.allowed).toBe(false)
  })

  test('an undefined table is denied, never silently open', () => {
    const plan = buildReadAccessPlan({
      app: appWith(employees()),
      table: undefined,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.allowed).toBe(false)
  })
})

const menuTable = (read?: unknown): TableLike => ({
  name: 'menu',
  fields: [{ name: 'dish', type: 'single-line-text' }],
  ...(read !== undefined && { permissions: { read } as TableLike['permissions'] }),
})

const authAppWith = (t: TableLike): App =>
  ({ name: 'test', auth: { strategies: [] }, tables: [t] }) as unknown as App

describe('admitsSignedOut', () => {
  const table = menuTable
  const withAuth = authAppWith

  test("in an app with auth, only a resolved read of 'all' admits a visitor without a session", () => {
    expect(admitsSignedOut(withAuth(table('all')), table('all'))).toBe(true)
    expect(admitsSignedOut(withAuth(table('authenticated')), table('authenticated'))).toBe(false)
    expect(admitsSignedOut(withAuth(table(['member'])), table(['member']))).toBe(false)
    expect(admitsSignedOut(withAuth(table()), table())).toBe(false)
  })

  test("in an app without auth, only a resolved read of 'all' admits her too", () => {
    expect(admitsSignedOut(appWith(table('all')), table('all'))).toBe(true)
    expect(admitsSignedOut(appWith(table()), table())).toBe(false)
    expect(admitsSignedOut(appWith(table('authenticated')), table('authenticated'))).toBe(false)
  })
})

describe('buildReadAccessPlan — field defaults', () => {
  test('the BUILT-IN default rules restrict a viewer even with no permissions.fields', () => {
    // A table that declares no field grants is still narrowed for a viewer, by
    // the built-in default rules.
    const table = employees()
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('viewer'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.allowed).toBe(true)
    expect(plan.columnWhitelist).toEqual(['name'])
    expect([...plan.restrictedColumns].sort()).toEqual(['email', 'salary'])
  })

  test('a member cannot read a salary currency column', () => {
    const table = employees()
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.restrictedColumns.has('salary')).toBe(true)
    expect(plan.restrictedColumns.has('email')).toBe(false)
  })

  test('an explicit permissions.fields declaration replaces the defaults', () => {
    const table = employees({
      permissions: {
        fields: [{ field: 'salary', read: ['admin'] }],
      } as TableLike['permissions'],
    })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('viewer'),
      policy: CANONICAL_READ_POLICY,
    })
    // `email` is not stripped: a declared block turns the defaults off.
    expect(plan.columnWhitelist).toEqual(['name', 'email'])
  })

  test('every column readable collapses the whitelist to undefined', () => {
    const table = employees()
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.columnWhitelist).toBeUndefined()
    expect(plan.restrictedColumns.size).toBe(0)
  })
})

describe('buildReadAccessPlan — roles a field grant is matched against', () => {
  test('a GROUP grant is satisfied — membership is not a role', () => {
    // `evaluatePermission` matches a `group:` grant entry against
    // `caller.groups`, so a plan that passed `group:finance` as a ROLE would
    // satisfy nothing and every group-scoped field grant would silently become
    // inert.
    const table = employees({
      permissions: {
        fields: [{ field: 'salary', read: ['group:finance'] }],
      } as TableLike['permissions'],
    })
    const input = {
      app: appWith(table),
      table,
      principal: principal('member', ['finance']),
    }
    expect(
      buildReadAccessPlan({ ...input, policy: CANONICAL_READ_POLICY }).restrictedColumns.has(
        'salary'
      )
    ).toBe(false)
  })

  test('an OVERLAY ROLE opens no field: it is held on rows, never on the whole table', () => {
    const table = employees({
      permissions: {
        fields: [{ field: 'salary', read: ['finance-lead'] }],
      } as TableLike['permissions'],
    })
    // Primary role `member`, plus a `user_access` overlay role `finance-lead`.
    const input = {
      app: appWith(table),
      table,
      principal: {
        role: 'member',
        effectiveRoles: ['member', 'finance-lead'],
        isAuthenticated: true,
      },
    }
    const plan = buildReadAccessPlan({ ...input, policy: CANONICAL_READ_POLICY })
    expect(plan.allowed).toBe(true)
    expect(plan.restrictedColumns.has('salary')).toBe(true)
  })
})

describe('buildReadAccessPlan — deletion scope', () => {
  test('includeDeleted is false under every policy but trash', () => {
    const table = employees()
    const base = { app: appWith(table), table, principal: principal('admin') }
    expect(buildReadAccessPlan({ ...base, policy: CANONICAL_READ_POLICY }).includeDeleted).toBe(
      false
    )
    expect(buildReadAccessPlan({ ...base, policy: TRASH_READ_POLICY }).includeDeleted).toBe(true)
  })
})

describe('buildReadAccessPlan — row-level predicate', () => {
  test('a table with no rowLevelPermissions reports none', () => {
    const table = employees()
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.rowPredicate).toBe('none')
  })

  test('a predicate with no resolved context fails CLOSED as unresolved', () => {
    const table = employees({
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
      } as TableLike['rowLevelPermissions'],
    })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.rowPredicate).toBe('unresolved')
    expect(admitsNothing(plan.rowPredicate)).toBe(true)
  })

  test('an unrestricted context bypasses the predicate', () => {
    const table = employees({
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
      } as TableLike['rowLevelPermissions'],
    })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
      rowContext: rowCtx('u1', true),
    })
    expect(plan.rowPredicate).toBe('bypass')
  })

  test('a resolvable predicate projects to a clause', () => {
    const table = employees({
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
      } as TableLike['rowLevelPermissions'],
    })
    const plan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
      rowContext: rowCtx('u1', false),
    })
    expect(plan.rowPredicate).toEqual({ field: 'owner', operator: 'equals', value: 'u1' })
  })
})

describe('narrowRequestedColumns', () => {
  const table = employees()
  const viewerPlan = buildReadAccessPlan({
    app: appWith(table),
    table,
    principal: principal('viewer'),
    policy: CANONICAL_READ_POLICY,
  })

  test('an ABSENT client selection yields the server whitelist, not everything', () => {
    // Omitting `?fields=` must not mean "send every column": the client
    // parameter NARROWS the whitelist, it never replaces it.
    expect(narrowRequestedColumns(viewerPlan, undefined)).toEqual(['name'])
  })

  test('a client selection can only narrow, never widen', () => {
    expect(narrowRequestedColumns(viewerPlan, ['name', 'salary', 'email'])).toEqual(['name'])
  })

  test('with no restrictions the client selection stands', () => {
    const adminPlan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(narrowRequestedColumns(adminPlan, ['salary'])).toEqual(['salary'])
    expect(narrowRequestedColumns(adminPlan, undefined)).toBeUndefined()
  })
})

describe('stripRestrictedColumns', () => {
  const table = employees()
  const viewerPlan = buildReadAccessPlan({
    app: appWith(table),
    table,
    principal: principal('viewer'),
    policy: CANONICAL_READ_POLICY,
  })

  test('strips restricted columns but PRESERVES system columns', () => {
    const record = {
      id: '42',
      created_at: 'x',
      created_by: 'u1',
      name: 'Ada',
      salary: 100,
      email: 'a@b.c',
    }
    expect(stripRestrictedColumns(viewerPlan, record)).toEqual({
      id: '42',
      created_at: 'x',
      created_by: 'u1',
      name: 'Ada',
    })
  })

  test('is identity when nothing is restricted', () => {
    const adminPlan = buildReadAccessPlan({
      app: appWith(table),
      table,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    const record = { id: '1', salary: 9 }
    expect(stripRestrictedColumns(adminPlan, record)).toBe(record)
  })
})

describe('buildReadAccessPlan — write-only fields', () => {
  const apps: TableLike = {
    name: 'apps',
    fields: [
      { name: 'slug', type: 'single-line-text' },
      { name: 'sso_client_secret', type: 'single-line-text', writeOnly: true } as never,
    ],
    permissions: { read: 'authenticated' } as TableLike['permissions'],
  }

  test('restricts the column for an admin too, and names it a presence column', () => {
    const plan = buildReadAccessPlan({
      app: appWith(apps),
      table: apps,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.columnWhitelist).toEqual(['slug'])
    expect(plan.restrictedColumns.has('sso_client_secret')).toBe(true)
    expect([...plan.presenceColumns]).toEqual(['sso_client_secret'])
  })

  test('restricts it under a policy that skips the default rules', () => {
    const plan = buildReadAccessPlan({
      app: appWith(apps),
      table: apps,
      principal: principal('member'),
      policy: { ...CANONICAL_READ_POLICY, fieldDefaultRules: 'skip' },
    })
    expect(plan.restrictedColumns.has('sso_client_secret')).toBe(true)
  })

  test('names no presence column to a caller the field rules keep out', () => {
    const ruled: TableLike = {
      ...apps,
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'sso_client_secret', read: ['admin'] }],
      } as TableLike['permissions'],
    }
    const plan = buildReadAccessPlan({
      app: appWith(ruled),
      table: ruled,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.presenceColumns.size).toBe(0)
  })
})

describe('buildReadAccessPlan — a formula over a field the caller may not read', () => {
  const payroll: TableLike = {
    name: 'employees',
    fields: [
      { name: 'full_name', type: 'single-line-text' },
      { name: 'salary', type: 'decimal' },
      {
        name: 'annual_salary',
        type: 'formula',
        formula: 'salary * 12',
      } as TableLike['fields'][number],
      {
        name: 'yearly_text',
        type: 'formula',
        formula: "annual_salary || ''",
      } as TableLike['fields'][number],
    ],
    permissions: {
      read: 'all',
      fields: [{ field: 'salary', read: ['admin'] }],
    } as TableLike['permissions'],
  }

  test('restricts the formula with its input, through another formula too', () => {
    const plan = buildReadAccessPlan({
      app: appWith(payroll),
      table: payroll,
      principal: principal('member'),
      policy: CANONICAL_READ_POLICY,
    })
    expect([...plan.restrictedColumns].sort()).toEqual(['annual_salary', 'salary', 'yearly_text'])
    expect(plan.columnWhitelist).toEqual(['full_name'])
  })

  test('leaves every column to an admin', () => {
    const plan = buildReadAccessPlan({
      app: appWith(payroll),
      table: payroll,
      principal: principal('admin'),
      policy: CANONICAL_READ_POLICY,
    })
    expect(plan.restrictedColumns.size).toBe(0)
  })
})
