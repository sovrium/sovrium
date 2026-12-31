/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import {
  DataSourceDatabaseError,
  DataSourceRepository,
} from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  callerListsTable,
  callerReadsRecord,
  callerReadsRecordField,
  callerRecordJudge,
} from './caller-record-gate'
import type { App } from '@/domain/models/app'

interface Account {
  readonly role: string
  readonly email?: string
  /** `user_access` record ids per scope table. */
  readonly assignments?: Readonly<Record<string, readonly string[]>>
  readonly accessRoles?: readonly string[]
}

interface Faults {
  readonly assignments?: boolean
  readonly email?: boolean
}

/** The ports the gate reads, over an in-memory account table. */
const layerOf = (accounts: Readonly<Record<string, Account>>, faults: Faults = {}) =>
  Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      isActiveUser: (userId: string) => Effect.succeed(accounts[userId] !== undefined),
      getUserRole: (userId: string) => Effect.succeed(accounts[userId]?.role),
      getUserGroups: () => Effect.succeed([]),
      findUserEmailById: (userId: string) =>
        faults.email === true
          ? Effect.fail(new AuthDatabaseError({ cause: 'connection lost' }))
          : Effect.succeed(accounts[userId]?.email),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAssignments: (userId: string, tableSlug: string) =>
        faults.assignments === true
          ? Effect.fail(new DataSourceDatabaseError({ cause: 'column does not exist' }))
          : Effect.succeed(accounts[userId]?.assignments?.[tableSlug] ?? []),
      fetchUserAccessRoles: (userId: string) => Effect.succeed(accounts[userId]?.accessRoles ?? []),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {} as unknown as TableRepository['Service'])
  )

const field = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const app = {
  name: 'field-service',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'engineer', level: 80 }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [field(1, 'name'), field(2, 'owner')],
      permissions: { read: ['admin', 'member', 'engineer'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    {
      id: 2,
      name: 'briefs',
      fields: [field(1, 'title'), field(2, 'owner_email')],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner_email', operator: 'eq', value: '$currentUser.email' } },
      },
    },
    {
      id: 3,
      name: 'clients',
      fields: [field(1, 'name')],
      permissions: { read: ['admin', 'auditor'] },
      rowLevelPermissions: {
        read: { when: { field: 'id', operator: 'in', value: '$currentUser.assignments.clients' } },
      },
    },
    {
      id: 4,
      name: 'secrets',
      fields: [field(1, 'label')],
      permissions: { read: ['admin', 'auditor'] },
    },
  ],
} as unknown as App

const accounts: Readonly<Record<string, Account>> = {
  erin: { role: 'engineer', email: 'erin@field.example' },
  alice: { role: 'member', email: 'alice@acme.example' },
  noemail: { role: 'member' },
  mia: {
    role: 'member',
    email: 'mia@agency.example',
    assignments: { clients: ['c1'] },
    accessRoles: ['auditor'],
  },
}

/** `app` with its `secrets` table opened to everyone for read. */
const openedSecrets = (base: App): App =>
  ({
    ...base,
    tables: (base.tables ?? []).map((table) =>
      table.name === 'secrets' ? { ...table, permissions: { read: 'all' } } : table
    ),
  }) as unknown as App

const reads = (
  userId: string | undefined,
  tableName: string,
  record: Readonly<Record<string, unknown>>,
  options: { readonly faults?: Faults; readonly app?: App } = {}
) =>
  Effect.runPromise(
    callerReadsRecord({ app: options.app ?? app, tableName, userId, record }).pipe(
      Effect.provide(layerOf(accounts, options.faults)),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('callerReadsRecord', () => {
  test("the app's top role reads a row its rule would scope to another owner", async () => {
    expect(await reads('erin', 'projects', { id: 101, owner: 'bob' })).toBe(true)
  })

  test('a member reads her own row under an owner rule, and no other', async () => {
    expect(await reads('alice', 'projects', { id: 1, owner: 'alice' })).toBe(true)
    expect(await reads('alice', 'projects', { id: 2, owner: 'bob' })).toBe(false)
  })

  test('a rule on the email reads the address the account holds', async () => {
    expect(await reads('alice', 'briefs', { id: 300, owner_email: 'alice@acme.example' })).toBe(
      true
    )
    expect(await reads('alice', 'briefs', { id: 301, owner_email: 'bob@globex.example' })).toBe(
      false
    )
  })

  test('a row whose email is empty is nobody’s, an account without an email included', async () => {
    expect(await reads('alice', 'briefs', { id: 302, owner_email: '' })).toBe(false)
    expect(await reads('noemail', 'briefs', { id: 302, owner_email: '' })).toBe(false)
  })

  test('an email that cannot be read matches nothing, not even her own row', async () => {
    expect(
      await reads(
        'alice',
        'briefs',
        { id: 300, owner_email: 'alice@acme.example' },
        { faults: { email: true } }
      )
    ).toBe(false)
  })

  test('an assignment role opens the assigned row of a table with row-level rules', async () => {
    expect(await reads('mia', 'clients', { id: 'c1', name: 'Acme' })).toBe(true)
    expect(await reads('mia', 'clients', { id: 'c2', name: 'Globex' })).toBe(false)
  })

  test('an assignment role opens nothing on a table with no row-level rule', async () => {
    expect(await reads('mia', 'secrets', { id: 7, label: 'Production database' })).toBe(false)
  })

  test('assignments that cannot be read refuse the row, never fail the effect', async () => {
    expect(
      await reads('mia', 'clients', { id: 'c1', name: 'Acme' }, { faults: { assignments: true } })
    ).toBe(false)
  })

  test('an account that no longer exists reads nothing', async () => {
    expect(await reads('ghost', 'projects', { id: 1, owner: 'ghost' })).toBe(false)
  })

  test('a visitor with no session reads no row of a rule naming the signed-in person', async () => {
    expect(await reads(undefined, 'projects', { id: 1, owner: '' })).toBe(false)
  })

  test('an undeclared table answers false, and an app without auth reads only what opens read to all', async () => {
    expect(await reads('alice', 'unknown', { id: 1 })).toBe(false)
    const closed = { ...app, auth: undefined } as unknown as App
    expect(await reads(undefined, 'secrets', { id: 7 }, { app: closed })).toBe(false)
    expect(await reads(undefined, 'secrets', { id: 7 }, { app: openedSecrets(closed) })).toBe(true)
  })
})

const lists = (userId: string, tableName: string, options: { readonly app?: App } = {}) =>
  Effect.runPromise(
    callerListsTable({ app: options.app ?? app, tableName, userId }).pipe(
      Effect.provide(layerOf(accounts)),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('callerListsTable', () => {
  test('a table her read grant admits is one she may list', async () => {
    expect(await lists('alice', 'projects')).toBe(true)
  })

  test('a table her read grant refuses is not', async () => {
    expect(await lists('alice', 'secrets')).toBe(false)
  })

  test('a table the app does not declare is not, with or without auth', async () => {
    expect(await lists('alice', 'payroll_archive')).toBe(false)
    const closed = { ...app, auth: undefined } as unknown as App
    expect(await lists('alice', 'payroll_archive', { app: closed })).toBe(false)
    expect(await lists('alice', 'secrets', { app: closed })).toBe(false)
    expect(await lists('alice', 'secrets', { app: openedSecrets(closed) })).toBe(true)
  })

  test('an account that no longer exists lists nothing', async () => {
    expect(await lists('ghost', 'projects')).toBe(false)
  })
})

const judgeOf = (userId: string, tableName: string) => {
  const table = (app.tables ?? []).find((t) => t.name === tableName)!
  return Effect.runPromise(
    callerRecordJudge(app, table, userId).pipe(
      Effect.provide(layerOf(accounts)),
      withinReach(NEUTRAL_REACH)
    )
  )
}

describe('callerRecordJudge', () => {
  test('one judge answers each record as callerReadsRecord answers it alone', async () => {
    const judge = await judgeOf('alice', 'projects')
    const rows = [
      { id: 1, owner: 'alice' },
      { id: 2, owner: 'bob' },
    ]
    expect(rows.map(judge.admits)).toEqual([true, false])
    expect(await Promise.all(rows.map((row) => reads('alice', 'projects', row)))).toEqual([
      true,
      false,
    ])
    expect(judge.listsAnyRow).toBe(true)
  })

  test('on a scope table it admits the granted rows alone', async () => {
    const judge = await judgeOf('mia', 'clients')
    expect([{ id: 'c1' }, { id: 'c2' }].map(judge.admits)).toEqual([true, false])
  })

  test('a table her read grant refuses admits nothing and lists no row', async () => {
    const judge = await judgeOf('alice', 'secrets')
    expect(judge.admits({ id: 1 })).toBe(false)
    expect(judge.listsAnyRow).toBe(false)
  })

  test('an account that no longer exists is admitted nothing', async () => {
    const judge = await judgeOf('ghost', 'projects')
    expect(judge.admits({ id: 1, owner: 'ghost' })).toBe(false)
    expect(judge.listsAnyRow).toBe(false)
  })
})

describe('in an app without auth, every caller is a visitor with no session', () => {
  const studio = {
    name: 'studio',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [field(1, 'title'), field(2, 'status')],
        permissions: { read: 'all' },
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq', value: 'published' } },
        },
      },
      {
        id: 2,
        name: 'memos',
        fields: [field(1, 'subject'), field(2, 'addressee')],
        permissions: { read: 'all' },
        rowLevelPermissions: {
          read: { when: { field: 'addressee', operator: 'eq', value: '$currentUser.email' } },
        },
      },
    ],
  } as unknown as App
  const published = { id: 1, title: 'Out', status: 'published' }
  const draft = { id: 2, title: 'Soon', status: 'draft' }

  test('callerReadsRecord admits a published row and refuses a draft, whoever asks', async () => {
    for (const userId of [undefined, 'alice']) {
      expect(await reads(userId, 'notes', published, { app: studio })).toBe(true)
      expect(await reads(userId, 'notes', draft, { app: studio })).toBe(false)
    }
  })

  test('a rule naming the signed-in person admits no row', async () => {
    const memo = { id: 1, subject: 'Review', addressee: 'alice@acme.example' }
    expect(await reads('alice', 'memos', memo, { app: studio })).toBe(false)
  })

  test('callerRecordJudge admits a published row and refuses a draft', async () => {
    const notes = (studio.tables ?? []).find((t) => t.name === 'notes')!
    const judge = await Effect.runPromise(
      callerRecordJudge(studio, notes, 'alice').pipe(
        Effect.provide(layerOf(accounts)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect([published, draft].map(judge.admits)).toEqual([true, false])
    const memos = (studio.tables ?? []).find((t) => t.name === 'memos')!
    const refused = await Effect.runPromise(
      callerRecordJudge(studio, memos, 'alice').pipe(
        Effect.provide(layerOf(accounts)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(refused.admits({ id: 1, addressee: 'alice@acme.example' })).toBe(false)
  })

  test('the operator console mounted into an app reads every row', async () => {
    const mounted = { ...studio, mountBasePath: '/_admin' } as unknown as App
    expect(await reads(undefined, 'notes', draft, { app: mounted })).toBe(true)
  })
})

/** An app of nobody, its notes read by `read` and their `cost` by `cost`. */
const openApp = (read: string | readonly string[], cost?: readonly string[]) =>
  ({
    name: 'notice-board',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [field(1, 'title'), field(2, 'cost')],
        permissions: {
          read,
          ...(cost === undefined ? {} : { fields: [{ field: 'cost', read: cost }] }),
        },
      },
    ],
  }) as unknown as App
const readsField = (base: App, userId: string | undefined, name: string) =>
  Effect.runPromise(
    callerReadsRecordField({
      ...{ app: base, tableName: 'notes', userId, field: name },
      record: { id: 1, title: 'Fair', cost: '40' },
    }).pipe(Effect.provide(layerOf(accounts)), withinReach(NEUTRAL_REACH))
  )

describe('callerReadsRecordField in an app without auth', () => {
  test('an account id gets the answer of a visitor, whatever the table and the field say', async () => {
    const cases = [
      { base: openApp('all'), title: true, cost: true },
      { base: openApp('all', ['admin']), title: true, cost: false },
      { base: openApp(['admin']), title: false, cost: false },
      { base: openApp('authenticated'), title: false, cost: false },
    ]
    for (const { base, title, cost } of cases) {
      for (const userId of [undefined, 'alice', 'guest']) {
        expect(await readsField(base, userId, 'title')).toBe(title)
        expect(await readsField(base, userId, 'cost')).toBe(cost)
      }
    }
  })
})
