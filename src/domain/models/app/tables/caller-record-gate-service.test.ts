/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  callerReaderFromSession,
  callerTableGate,
  effectiveRolesOnTable,
  gateAdmitsRecord,
  noAuthColumnsReadable,
  noAuthReadPlan,
  tableReadPrincipal,
  type CallerReader,
} from './caller-record-gate-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type TableLike,
} from './read-access-plan-service'
import { readerContextOf } from './reader-row-rule-service'
import type { App } from '@/domain/models/app'

const field = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const app = {
  name: 'agency',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'engineer', level: 80 }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [field(1, 'name')],
      permissions: { read: ['admin', 'auditor'] },
      rowLevelPermissions: {
        read: { when: { field: 'id', operator: 'in', value: '$currentUser.assignments.clients' } },
      },
    },
    {
      id: 2,
      name: 'secrets',
      fields: [field(1, 'label')],
      permissions: { read: ['admin', 'auditor'] },
    },
    {
      id: 3,
      name: 'cases',
      fields: [field(1, 'subject'), field(2, 'requester_email')],
      permissions: { read: ['admin', 'member', 'engineer'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'requester_email', operator: 'eq', value: '$currentUser.email' },
        },
      },
    },
  ],
} as unknown as App

const reader = (overrides: Partial<CallerReader> = {}): CallerReader => ({
  userId: 'u1',
  role: 'member',
  email: 'alice@acme.example',
  groups: [],
  accessRoles: [],
  isUnrestricted: false,
  ...overrides,
})

const NONE = new Map<string, readonly string[]>()

describe('effectiveRolesOnTable', () => {
  test('counts assignment roles only on a table with row-level rules', () => {
    const caller = { role: 'member', groups: ['finance'], accessRoles: ['auditor'] }
    expect(effectiveRolesOnTable({ rowLevelPermissions: {} }, caller)).toEqual([
      'member',
      'group:finance',
      'auditor',
    ])
    expect(effectiveRolesOnTable({}, caller)).toEqual(['member', 'group:finance'])
  })
})

describe('callerReaderFromSession', () => {
  test('reads the assignment roles off the page overlay, never the role or a group', () => {
    const read = callerReaderFromSession(
      {
        userId: 'u1',
        role: 'member',
        email: 'mia@agency.example',
        groups: ['ops'],
        effectiveRoles: ['member', 'auditor', 'group:ops'],
      },
      app
    )
    expect(read?.accessRoles).toEqual(['auditor'])
    expect(read?.email).toBe('mia@agency.example')
    expect(read?.groups).toEqual(['ops'])
  })

  test("marks the app's top role unrestricted", () => {
    expect(callerReaderFromSession({ userId: 'u', role: 'engineer' }, app)?.isUnrestricted).toBe(
      true
    )
    expect(callerReaderFromSession({ userId: 'u', role: 'member' }, app)?.isUnrestricted).toBe(
      false
    )
  })

  test('answers no reader for no session', () => {
    expect(callerReaderFromSession(undefined, app)).toBeUndefined()
  })
})

describe('tableReadPrincipal', () => {
  test('is anonymous without a reader', () => {
    expect(tableReadPrincipal({}, undefined).isAuthenticated).toBe(false)
  })
})

describe('callerTableGate', () => {
  test('refuses a table opened to her only by an assignment role, when it has no rule', () => {
    expect(callerTableGate(app, 'secrets', reader({ accessRoles: ['auditor'] })).kind).toBe(
      'refused'
    )
  })

  test('opens a table with a rule to an assignment role, then the rule picks the rows', () => {
    const auditor = reader({ accessRoles: ['auditor'] })
    const gate = callerTableGate(app, 'clients', auditor)
    expect(gate.kind).toBe('open')
    const assigned = readerContextOf(auditor, new Map([['clients', ['c1']]]))
    expect(gateAdmitsRecord(gate, { id: 'c1' }, assigned)).toBe(true)
    expect(gateAdmitsRecord(gate, { id: 'c2' }, assigned)).toBe(false)
  })

  test('a rule on the email admits her own row and never an empty one', () => {
    const gate = callerTableGate(app, 'cases', reader())
    const alice = readerContextOf(reader(), NONE)
    expect(gateAdmitsRecord(gate, { requester_email: 'alice@acme.example' }, alice)).toBe(true)
    expect(gateAdmitsRecord(gate, { requester_email: '' }, alice)).toBe(false)
    const withoutEmail = reader({ email: undefined })
    const noEmail = callerTableGate(app, 'cases', withoutEmail)
    expect(
      gateAdmitsRecord(noEmail, { requester_email: '' }, readerContextOf(withoutEmail, NONE))
    ).toBe(false)
  })

  test('an unrestricted reader is admitted every row', () => {
    const engineer = reader({ role: 'engineer', isUnrestricted: true })
    const gate = callerTableGate(app, 'cases', engineer)
    const context = readerContextOf(engineer, NONE)
    expect(gateAdmitsRecord(gate, { requester_email: 'bob@globex.example' }, context)).toBe(true)
  })

  test('refuses an anonymous reader a rule naming the signed-in person, and an unknown table', () => {
    expect(callerTableGate(app, 'cases', undefined).kind).toBe('refused')
    expect(callerTableGate(app, 'nope', reader()).kind).toBe('refused')
    expect(gateAdmitsRecord({ kind: 'refused' }, {}, readerContextOf(reader(), NONE))).toBe(false)
  })

  test('in an app without auth, opens only a table whose read is all, every row of it', () => {
    const closed = { ...app, auth: undefined } as unknown as App
    expect(callerTableGate(closed, 'secrets', undefined).kind).toBe('refused')
    const open = {
      ...closed,
      tables: (closed.tables ?? []).map((table) =>
        table.name === 'secrets' ? { ...table, permissions: { read: 'all' } } : table
      ),
    } as unknown as App
    const gate = callerTableGate(open, 'secrets', undefined)
    expect(gate.kind === 'open' && gate.plan?.restrictedColumns.size === 0).toBe(true)
    expect(gateAdmitsRecord(gate, { id: 1 }, readerContextOf(undefined, NONE))).toBe(true)
  })

  test('a mounted console app without auth stays open: the host app judged its caller', () => {
    const mounted = { ...app, auth: undefined, mountBasePath: '/_admin' } as unknown as App
    expect(callerTableGate(mounted, 'secrets', undefined).kind).toBe('open')
  })

  test('withholds a write-only column even in an app without auth', () => {
    const open = {
      name: 'open',
      tables: [
        {
          id: 1,
          name: 'apps',
          permissions: { read: 'all' },
          fields: [
            { id: 1, name: 'slug', type: 'single-line-text' },
            { id: 2, name: 'token', type: 'single-line-text', writeOnly: true },
          ],
        },
      ],
    } as unknown as App
    const gate = callerTableGate(open, 'apps', undefined)
    expect(gate.kind === 'open' && [...(gate.plan?.restrictedColumns ?? [])]).toEqual(['token'])
    expect(gate.kind === 'open' && [...(gate.plan?.presenceColumns ?? [])]).toEqual(['token'])
  })
})

describe('callerTableGate in an app without auth: a visitor with no session', () => {
  const published = { field: 'status', operator: 'eq', value: 'published' }
  const studio = {
    name: 'studio',
    tables: [
      {
        id: 1,
        name: 'briefs',
        permissions: {
          read: 'all',
          fields: [
            { field: 'fee', read: 'authenticated' },
            { field: 'margin', read: ['admin'] },
          ],
        },
        rowLevelPermissions: { read: { when: published } },
        fields: [
          field(1, 'title'),
          field(2, 'status'),
          { id: 3, name: 'fee', type: 'integer' },
          { id: 4, name: 'margin', type: 'integer' },
          { id: 5, name: 'token', type: 'single-line-text', writeOnly: true },
        ],
      },
      {
        id: 2,
        name: 'memos',
        permissions: { read: 'all' },
        rowLevelPermissions: {
          read: { when: { field: 'addressee', operator: 'eq', value: '$currentUser.email' } },
        },
        fields: [field(1, 'subject'), field(2, 'addressee')],
      },
      {
        id: 3,
        name: 'notices',
        permissions: { read: 'all' },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or',
              conditions: [
                published,
                { field: 'author', operator: 'eq', value: '$currentUser.id' },
              ],
            },
          },
        },
        fields: [field(1, 'status'), field(2, 'author')],
      },
      { id: 4, name: 'teams', permissions: { read: 'all' }, fields: [field(1, 'name')] },
      { id: 5, name: 'ledger', permissions: { read: 'authenticated' }, fields: [field(1, 'n')] },
    ],
  } as unknown as App
  const visitor = readerContextOf(undefined, NONE)

  test('a rule naming no one opens the table and is judged as written', () => {
    const gate = callerTableGate(studio, 'briefs', undefined)
    expect(gate.kind === 'open' && gate.rule.kind).toBe('check')
    expect(gateAdmitsRecord(gate, { id: 1, status: 'published' }, visitor)).toBe(true)
    expect(gateAdmitsRecord(gate, { id: 2, status: 'draft' }, visitor)).toBe(false)
  })

  test('a rule naming the signed-in person, even in one branch of an or, refuses the table', () => {
    expect(callerTableGate(studio, 'memos', undefined).kind).toBe('refused')
    expect(callerTableGate(studio, 'notices', undefined).kind).toBe('refused')
  })

  test('a table with no rule is open, every row of it', () => {
    const gate = callerTableGate(studio, 'teams', undefined)
    expect(gate.kind === 'open' && gate.rule.kind).toBe('all')
  })

  test('a field kept to authenticated or to a list of roles is withheld, a write-only one too', () => {
    const gate = callerTableGate(studio, 'briefs', undefined)
    const withheld = gate.kind === 'open' ? [...(gate.plan?.restrictedColumns ?? [])] : []
    expect(withheld.toSorted()).toEqual(['fee', 'margin', 'token'])
    expect(gate.kind === 'open' && gate.plan?.columnWhitelist).toEqual(['title', 'status'])
  })

  test('a table that does not open read to everyone is still refused', () => {
    expect(callerTableGate(studio, 'ledger', undefined).kind).toBe('refused')
  })

  test('a mounted console reads every row and every column but a write-only one', () => {
    const mounted = { ...studio, mountBasePath: '/_admin' } as unknown as App
    const gate = callerTableGate(mounted, 'briefs', undefined)
    expect(gate.kind === 'open' && gate.rule.kind).toBe('all')
    expect(gate.kind === 'open' && [...(gate.plan?.restrictedColumns ?? [])]).toEqual(['token'])
    expect(callerTableGate(mounted, 'memos', undefined).kind).toBe('open')
    expect(callerTableGate(mounted, 'ledger', undefined).kind).toBe('open')
  })

  test('noAuthReadPlan and noAuthColumnsReadable answer as the gate', () => {
    expect(
      [...(noAuthReadPlan(studio, briefsOf(studio))?.restrictedColumns ?? [])].toSorted()
    ).toEqual(['fee', 'margin', 'token'])
    expect(noAuthColumnsReadable(studio, 'briefs', ['title', 'status'])).toBe(true)
    expect(noAuthColumnsReadable(studio, 'briefs', ['title', 'fee'])).toBe(false)
    expect(noAuthColumnsReadable(studio, 'memos', ['subject'])).toBe(false)
  })
})

/** The `briefs` table of an app, as the plan reads it. */
const briefsOf = (of: App): TableLike =>
  (of.tables ?? []).find((table) => table.name === 'briefs') as unknown as TableLike

describe('the table read grant the gate asks', () => {
  const grantApp = {
    name: 'grants',
    auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'owner', level: 90 }] },
    tables: [
      { id: 1, name: 'board', fields: [field(1, 'title')], permissions: { read: 'all' } },
      { id: 2, name: 'notes', fields: [field(1, 'body')], permissions: { read: 'authenticated' } },
      { id: 3, name: 'staff', fields: [field(1, 'name')], permissions: { read: ['member'] } },
      { id: 4, name: 'bare', fields: [field(1, 'name')] },
      { id: 5, name: 'pinned', fields: [field(1, 'name')], permissions: { inherit: 'board' } },
      { id: 6, name: 'orphan', fields: [field(1, 'name')], permissions: { inherit: 'gone' } },
      {
        id: 7,
        name: 'ruled',
        fields: [field(1, 'name')],
        permissions: { read: ['auditor'] },
        rowLevelPermissions: { read: { when: { field: 'name', operator: 'eq', value: 'x' } } },
      },
      {
        id: 8,
        name: 'grouped',
        fields: [field(1, 'name')],
        permissions: { read: ['group:ops'], override: { read: ['admin'] } },
      },
    ],
  } as unknown as App
  const readers: readonly (CallerReader | undefined)[] = [
    undefined,
    reader(),
    reader({ role: 'viewer' }),
    reader({ role: 'viewer', accessRoles: ['auditor'] }),
    reader({ role: 'viewer', groups: ['ops'] }),
    reader({ role: 'owner', isUnrestricted: true }),
    reader({ role: 'admin', isUnrestricted: true }),
  ]

  test("opens exactly the tables the records API's read plan grants each reader", () => {
    const disagreements = (grantApp.tables ?? []).flatMap((table) =>
      readers.flatMap((who) => {
        const plan = buildReadAccessPlan({
          app: grantApp,
          table: table as TableLike,
          principal: tableReadPrincipal(table, who),
          policy: CANONICAL_READ_POLICY,
        })
        const open = callerTableGate(grantApp, table.name, who).kind === 'open'
        return plan.allowed === open ? [] : [`${table.name}:${who?.role ?? 'signed-out'}`]
      })
    )
    expect(disagreements).toEqual([])
  })
})
