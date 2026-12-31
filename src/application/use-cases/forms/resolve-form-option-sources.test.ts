/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  readAdmittedSourceRows,
  resolveSourceFilter,
  visitorFilterValue,
  visitorReaderOf,
} from './resolve-form-option-sources'
import type { App } from '@/domain/models/app'
import type { SelectOptionSource } from '@/domain/models/app/table-option-source'

/** A client list whose read rule keeps the private clients off the site. */
const clientsApp = (extra: Readonly<Record<string, unknown>> = {}): App =>
  ({
    name: 'studio',
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
        ],
        permissions: { read: 'all' },
        rowLevelPermissions: {
          read: { when: { field: 'status', operator: 'eq', value: 'public' } },
        },
      },
    ],
    ...extra,
  }) as unknown as App

const ROWS = [
  { id: 1, name: 'Open Co', status: 'public' },
  { id: 2, name: 'Quiet Co', status: 'private' },
]

/** A row rule leaf as the database is asked it. */
interface RuleLeaf {
  readonly field: string
  readonly operator: string
  readonly value: unknown
}

/**
 * The names a visitor with no session is offered from the clients table. The
 * store answers as the database would: the rows the rule it is handed admits
 * (an `equals` leaf here), and every row when it is handed none.
 */
const offeredNames = async (app: App): Promise<readonly unknown[]> => {
  const store = {
    fetchRecords: (_table: string, options?: { readonly rowRule?: RuleLeaf }) => {
      const rule = options?.rowRule
      if (rule === undefined) return Effect.succeed(ROWS)
      expect(rule).toEqual({ field: 'status', operator: 'equals', value: 'public' })
      return Effect.succeed(ROWS.filter((row) => row[rule.field as 'status'] === rule.value))
    },
  }
  const rows = await Effect.runPromise(
    readAdmittedSourceRows(
      app,
      { table: 'clients', options: { fields: ['id', 'name'] } } as never,
      undefined
    ).pipe(
      Effect.provideService(DataSourceRepository, store as never),
      Effect.provideService(AuthRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return rows.map((row) => row['name'])
}

describe('readAdmittedSourceRows', () => {
  test('with no auth block, a visitor is offered only the rows the read rule admits her', async () => {
    expect(await offeredNames(clientsApp())).toEqual(['Open Co'])
  })

  test('with an auth block, a signed-out visitor is offered the same rows', async () => {
    const app = clientsApp({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    expect(await offeredNames(app)).toEqual(['Open Co'])
  })

  test('the operator console mounted into an app reads every row', async () => {
    expect(await offeredNames(clientsApp({ mountBasePath: '/_admin' }))).toEqual([
      'Open Co',
      'Quiet Co',
    ])
  })
})

/** A choice source whose one condition compares `owner` with `value` under `neq`. */
const sourceWith = (value: unknown): SelectOptionSource =>
  ({
    table: 'clients',
    valueField: 'id',
    displayField: 'name',
    filter: [{ field: 'owner', operator: 'neq', value }],
  }) as unknown as SelectOptionSource

describe('resolveSourceFilter', () => {
  test('a list holding a spelling the engine does not resolve offers no choices', () => {
    expect(
      resolveSourceFilter(sourceWith(['a', '$currentUser.nme']), { userId: 'u-1', role: '' })
    ).toBeUndefined()
    expect(
      resolveSourceFilter(sourceWith('$CurrentUser.id'), { userId: 'u-1', role: '' })
    ).toBeUndefined()
  })

  test('a literal list stands as written', () => {
    expect(
      resolveSourceFilter(sourceWith(['a', 'b']), { userId: 'u-1', role: '' })?.filter
    ).toEqual([{ field: 'owner', operator: 'neq', value: ['a', 'b'] }])
  })
})

describe('visitorFilterValue', () => {
  const ada = { userId: 'u-1', role: '', email: 'ada@example.com' }

  test('resolves a known reference inside a list entry by entry', () => {
    expect(visitorFilterValue(['$currentUser.email', 'desk@example.com'], ada)).toEqual([
      'ada@example.com',
      'desk@example.com',
    ])
  })

  test('a list naming the visitor offers nothing when she is not signed in', () => {
    expect(visitorFilterValue(['$currentUser.email', 'desk@example.com'], undefined)).toBe(
      undefined
    )
  })

  test('a list naming a value she does not have, or an assignment scope, offers nothing', () => {
    expect(visitorFilterValue(['$currentUser.role', 'x'], ada)).toBeUndefined()
    expect(visitorFilterValue(['$currentUser.assignments.projects'], ada)).toBeUndefined()
  })

  test('a literal stands as written', () => {
    expect(visitorFilterValue('open', ada)).toBe('open')
    expect(visitorFilterValue(['a', 'b'], ada)).toEqual(['a', 'b'])
  })
})

describe('visitorReaderOf', () => {
  test('reads the visitor as every rule reads a reader, her top role unrestricted', () => {
    expect(
      visitorReaderOf({ id: 'u-1', role: 'admin', email: 'ada@example.com' }, clientsApp())
    ).toEqual({
      userId: 'u-1',
      role: 'admin',
      isUnrestricted: true,
      email: 'ada@example.com',
    })
    expect(visitorReaderOf({ id: 'u-2', role: 'member' }, clientsApp())).toEqual({
      userId: 'u-2',
      role: 'member',
      isUnrestricted: false,
    })
  })

  test('reads nobody when no one is signed in', () => {
    expect(visitorReaderOf(undefined, clientsApp())).toBeUndefined()
    expect(visitorReaderOf({ email: 'ada@example.com' }, clientsApp())).toBeUndefined()
  })

  test('a choice filter on $currentUser.isUnrestricted resolves as on a page', () => {
    const reader = visitorReaderOf({ id: 'u-1', role: 'admin' }, clientsApp())
    expect(visitorFilterValue('$currentUser.isUnrestricted', reader)).toBe(true)
    const member = visitorReaderOf({ id: 'u-2', role: 'member' }, clientsApp())
    expect(visitorFilterValue('$currentUser.isUnrestricted', member)).toBe(false)
  })
})

describe('an account value in a choice filter', () => {
  test('reads the signed-in visitor value, and a value she does not hold offers nothing', () => {
    const value = '$currentUser.attributes.region'
    const north = visitorReaderOf({ id: 'u1', attributes: { region: 'north' } }, clientsApp())
    expect(visitorFilterValue(value, north)).toBe('north')
    const none = visitorReaderOf({ id: 'u2', attributes: {} }, clientsApp())
    expect(visitorFilterValue(value, none)).toBeUndefined()
    expect(visitorFilterValue(value, visitorReaderOf(undefined, clientsApp()))).toBeUndefined()
  })
})
