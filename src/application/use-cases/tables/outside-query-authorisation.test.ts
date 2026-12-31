/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  authoriseOutsideCreate,
  authoriseOutsideGet,
  authoriseOutsideList,
  authoriseOutsideWriteTarget,
} from './outside-query-authorisation'
import { listOutsideRecords } from './outside-record-programs'
import type { OutsideTable } from './outside-query-authorisation'
import type { AuthorisedQuery } from '@/application/ports/repositories/tables/table-source'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

const customers = {
  id: 40,
  name: 'customers',
  source: {
    connection: 'ops-db',
    table: 'crm.customers',
    primaryKey: 'customer_id',
    columns: { email: 'email_address' },
    write: ['update'],
  },
  fields: [
    { id: 1, name: 'customer_id', type: 'integer' },
    { id: 2, name: 'company', type: 'single-line-text' },
    { id: 3, name: 'email', type: 'email' },
    { id: 4, name: 'tier', type: 'single-select', options: ['standard', 'gold'] },
    { id: 5, name: 'credit_limit', type: 'decimal' },
  ],
  permissions: {
    read: ['admin', 'member'],
    update: ['admin'],
    fields: [{ field: 'credit_limit', read: ['admin'] }],
  },
  rowLevelPermissions: {
    read: { when: { field: 'tier', operator: 'neq', value: 'gold' }, exemptRoles: ['admin'] },
  },
} as unknown as OutsideTable

const app = {
  name: 'atelier',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [customers],
} as unknown as App

/** Repositories that hold no grant and no attribute: the schema alone decides. */
const answering = (value: unknown) =>
  new Proxy(
    {},
    {
      get() {
        return function answered() {
          return Effect.succeed(value)
        }
      },
    }
  ) as never

/** A source that counts every statement it is asked to run. */
const spySource = () => {
  const calls = { count: 0 }
  const counted = () => {
    calls.count += 1
    return Effect.succeed({ rows: [], total: 0 })
  }
  const layer = Layer.succeed(TableSource, {
    list: counted,
    get: counted,
    create: counted,
    update: counted,
    delete: counted,
    // Reads the column type the start read: no statement, never counted.
    keyColumnType: () => Effect.succeed('integer'),
  } as never)
  return { calls, layer }
}

const ports = Layer.mergeAll(
  Layer.succeed(DataSourceRepository, answering([])),
  Layer.succeed(AuthRepository, answering(undefined)),
  Layer.succeed(TableSource, { keyColumnType: () => Effect.succeed('integer') } as never)
)

const caller = (userRole: string) => ({
  session: { userId: `user-${userRole}` },
  userRole,
  userGroups: [] as readonly string[],
})

const page = { sort: [], limit: 100, offset: 0 }

describe('the outside permission compiler', () => {
  test('a role the table does not admit is refused before the source is asked', async () => {
    const { calls, layer } = spySource()
    const outcome = await Effect.runPromise(
      Effect.result(listOutsideRecords(app, customers, caller('viewer'), page)).pipe(
        Effect.provide(Layer.merge(ports, layer)),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(outcome._tag).toBe('Failure')
    expect(calls.count).toBe(0)
  })

  test("a member's list carries her row rule and never selects the field she may not read", async () => {
    const query = await Effect.runPromise(
      authoriseOutsideList(app, customers, caller('member'), page).pipe(
        Effect.provide(ports),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(query?.projection).toEqual(['customer_id', 'company', 'email', 'tier'])
    expect(JSON.stringify(query?.filter)).toContain('"tier"')
  })

  test('a filter on a field the caller may not read is refused', async () => {
    const outcome = await Effect.runPromise(
      Effect.result(
        authoriseOutsideList(app, customers, caller('member'), {
          ...page,
          filter: { field: 'credit_limit', operator: 'gt', value: 0 },
        })
      ).pipe(Effect.provide(ports), withinReach(NEUTRAL_REACH))
    )
    expect(outcome._tag).toBe('Failure')
  })

  test('an admin reads every field and every row', async () => {
    const query = await Effect.runPromise(
      authoriseOutsideGet(app, customers, caller('admin'), '2').pipe(
        Effect.provide(ports),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(query.projection).toContain('credit_limit')
    expect(query.filter).toBeUndefined()
  })

  test('a query built by hand does not type-check against the port', () => {
    const handBuilt = {
      operation: 'list' as const,
      table: { name: 'customers', source: customers.source, fields: [] },
      projection: ['credit_limit'],
      filter: undefined,
      sort: [],
      limit: 1,
      offset: 0,
    }
    // @ts-expect-error -- only the permission compiler applies the brand (ADR-064 D1)
    const unbranded: AuthorisedQuery<'list'> = handBuilt
    expect(unbranded.projection).toEqual(['credit_limit'])
  })
})

/** A visitor who is not signed in, with the table passwords she unlocked on a page. */
const visitor = (unlocked: readonly string[]) => ({
  session: { userId: 'guest' },
  userRole: 'guest',
  userGroups: [] as readonly string[],
  unlockedReadPasswords: new Set(unlocked),
})

const outcome = <A, E>(program: Effect.Effect<A, E, OrganizationBoundary>) =>
  Effect.runPromise(Effect.result(program).pipe(withinReach(NEUTRAL_REACH)))

/**
 * A page password unlocks an outside table's reads exactly as an own table's
 * (`readPasswordAdmits`, read by the shared read verdict), and never a write:
 * the doors hand the unlock only to the list, a record and its figures
 * (`readPasswordsForRecordsRead`), and a write grant names roles, never a
 * password, so even an unlock handed to a write is not counted.
 */
describe("a page password's unlock on an outside table", () => {
  const MEMBERS = '$env.MEMBERS_PASSWORD'
  const directory = {
    ...customers,
    source: { ...customers.source, write: ['create', 'update', 'delete'] },
    permissions: {
      readPassword: MEMBERS,
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
    rowLevelPermissions: undefined,
  } as unknown as OutsideTable
  const passwordApp = { ...app, tables: [directory] } as unknown as App

  test('opens the list and a record to the signed-out visitor who typed it', async () => {
    const list = await Effect.runPromise(
      authoriseOutsideList(passwordApp, directory, visitor([MEMBERS]), page).pipe(
        Effect.provide(ports),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(list?.operation).toBe('list')
    const record = await Effect.runPromise(
      authoriseOutsideGet(passwordApp, directory, visitor([MEMBERS]), '7').pipe(
        Effect.provide(ports),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(record.operation).toBe('get')
  })

  test('without the unlock the same visitor reads a missing table', async () => {
    const refused = await outcome(
      authoriseOutsideList(passwordApp, directory, visitor([]), page).pipe(Effect.provide(ports))
    )
    expect(refused._tag).toBe('Failure')
  })

  test('never opens a create, an update or a delete, even when an unlock reaches the write', async () => {
    const created = await outcome(
      authoriseOutsideCreate(passwordApp, directory, visitor([MEMBERS]), {
        company: 'Rowing club',
      }).pipe(Effect.provide(ports))
    )
    expect(created._tag).toBe('Failure')
    const kinds = ['update', 'delete'] as const
    const refused = await Promise.all(
      kinds.map((kind) =>
        outcome(
          authoriseOutsideWriteTarget(passwordApp, directory, visitor([MEMBERS]), {
            recordId: '7',
            kind,
          }).pipe(Effect.provide(ports))
        )
      )
    )
    expect(refused.map((result) => result._tag)).toEqual(['Failure', 'Failure'])
    // The control: the role the write grant names is let through the same doors
    const admin = await outcome(
      authoriseOutsideWriteTarget(passwordApp, directory, caller('admin'), {
        recordId: '7',
        kind: 'update',
      }).pipe(Effect.provide(ports))
    )
    expect(admin._tag).toBe('Success')
  })
})
