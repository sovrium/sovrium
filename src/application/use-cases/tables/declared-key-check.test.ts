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
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  keepReadableLinkTargets,
  refuseUnreadableLinkTargets,
  type LinkTargetWrite,
} from './link-target-check'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

/**
 * What a write may name in an app serving several customer organisations, over
 * a fake database whose reads keep to the organisation they are made within.
 */

type Row = Readonly<Record<string, unknown>>
interface Condition {
  readonly field: string
  readonly value: readonly unknown[]
}

const link = (id: number, name: string, relatedTable: string, more: object = {}) => ({
  ...{ id, name, type: 'relationship', relatedTable, relationType: 'many-to-one' },
  ...more,
})

const appOf = (organizations: object | undefined, siteRules: object = {}): App =>
  ({
    name: 'portal',
    auth: { strategies: [{ type: 'emailAndPassword' }], organizations },
    tables: [
      { id: 1, name: 'sites', fields: [], permissions: { read: 'authenticated' }, ...siteRules },
      { id: 2, name: 'plans', fields: [], permissions: { read: 'authenticated' } },
      { id: 3, name: 'rooms', fields: [], permissions: { read: 'authenticated' } },
      {
        id: 4,
        name: 'visits',
        fields: [
          link(1, 'site', 'sites'),
          link(2, 'plan', 'plans'),
          link(3, 'coded', 'sites', { relatedField: 'code' }),
          { id: 4, name: 'room', type: 'integer' },
          { id: 5, name: 'floor', type: 'integer' },
        ],
        foreignKeys: [
          {
            name: 'fk_room',
            fields: ['room', 'floor'],
            referencedTable: 'rooms',
            referencedFields: ['number', 'level'],
          },
        ],
      },
    ],
  }) as unknown as App

const app = appOf({ sharedTables: ['plans'] })

const tables: Readonly<Record<string, readonly Row[]>> = {
  sites: [
    { id: 1, code: 'A', owner: 'u1', organization_id: 'one' },
    { id: 2, code: 'B', owner: 'u1', organization_id: 'two' },
    { id: 3, code: 'C', owner: 'u9', organization_id: 'one' },
  ],
  plans: [{ id: 5 }],
  rooms: [
    { id: 1, number: 10, level: 1, organization_id: 'one' },
    { id: 2, number: 11, level: 1, organization_id: 'two' },
    { id: 3, number: 12, level: 2, organization_id: 'one' },
  ],
}

const session = { userId: 'u1' } as unknown as UserSession
const member: LinkReader = { session, role: 'member', groups: [] }

const database = () => {
  const reads: string[] = []
  const layer = Layer.mergeAll(
    Layer.succeed(TableRepository, {
      listRecords: (config: { tableName: string; filter?: { and: readonly Condition[] } }) =>
        Effect.map(OrganizationBoundary, (reach) => {
          reads.push(config.tableName)
          return (tables[config.tableName] ?? []).filter(
            (row) =>
              (reach.kind !== 'one' ||
                row['organization_id'] === undefined ||
                row['organization_id'] === reach.organizationId) &&
              (config.filter?.and ?? []).every(({ field, value }) =>
                value.map(String).includes(String(row[field]))
              )
          )
        }),
    } as unknown as TableRepository['Service']),
    Layer.succeed(DataSourceRepository, {} as unknown as DataSourceRepository['Service']),
    Layer.succeed(AuthRepository, {} as unknown as AuthRepository['Service'])
  )
  return { reads, layer }
}

const judge = async (
  write: LinkTargetWrite,
  reader: LinkReader | undefined = member,
  {
    of = app,
    reach = reachOfOrganization(of, { id: 'one' }),
  }: {
    readonly of?: App
    readonly reach?: OrganizationReach
  } = {}
) => {
  const { reads, layer } = database()
  const answer = await Effect.runPromise(
    refuseUnreadableLinkTargets({
      ...{ app: of, session, tableName: 'visits', writes: [write], reader },
    }).pipe(
      Effect.as('ok'),
      Effect.catch((error) => Effect.succeed(error.message)),
      Effect.provide(layer),
      withinReach(reach)
    )
  )
  return { answer, reads }
}

const holding = (fields: Row, row: Row): LinkTargetWrite => ({ fields, held: Effect.succeed(row) })

describe('a link of a customer table', () => {
  test('names a record of its own organisation, for one read', async () => {
    expect(await judge({ fields: { site: '1' } })).toEqual({ answer: 'ok', reads: ['sites'] })
    expect(await judge({ fields: { title: 'Roof' } })).toEqual({ answer: 'ok', reads: [] })
  })

  test('to a record of another organisation is refused as a missing one, whoever writes', async () => {
    const admin: LinkReader = { ...member, role: 'admin' }
    for (const reader of [member, admin, undefined, { ...member, judgedByForm: true as const }]) {
      for (const site of ['2', '404', 'not-a-key']) {
        expect((await judge({ fields: { site } }, reader)).answer).toBe(
          'referenced site does not exist'
        )
      }
    }
  })

  test('to a shared record is read no more than before', async () => {
    expect(await judge({ fields: { plan: '5' } })).toEqual({ answer: 'ok', reads: [] })
  })

  test('the record holds already is kept', async () => {
    expect((await judge(holding({ site: '2' }, { site: 2 }))).answer).toBe('ok')
    expect((await judge(holding({ site: '2' }, { site: 1 }))).answer).toBe(
      'referenced site does not exist'
    )
  })

  test('is judged by the row rule of the related table too, in one read', async () => {
    const ruled = appOf(
      { sharedTables: ['plans'] },
      {
        rowLevelPermissions: {
          read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
        },
      }
    )
    expect(await judge({ fields: { site: '1' } }, member, { of: ruled })).toEqual({
      answer: 'ok',
      reads: ['sites'],
    })
    for (const site of ['2', '3']) {
      expect((await judge({ fields: { site } }, member, { of: ruled })).answer).toBe(
        'referenced site does not exist'
      )
    }
  })
})

describe('a declared key of a customer table', () => {
  test('names a record of its own organisation, by the columns it says', async () => {
    expect(await judge({ fields: { coded: 'A' } })).toEqual({ answer: 'ok', reads: ['sites'] })
    expect(await judge({ fields: { room: 10, floor: 1 } })).toEqual({
      answer: 'ok',
      reads: ['rooms'],
    })
  })

  test('of another organisation is refused as one no record holds', async () => {
    for (const coded of ['B', 'Z']) {
      expect((await judge({ fields: { coded } })).answer).toBe('referenced coded does not exist')
    }
    for (const room of [11, 99]) {
      expect((await judge({ fields: { room, floor: 1 } })).answer).toBe(
        'referenced room does not exist'
      )
    }
    // Two parts that exist, on two records.
    expect((await judge({ fields: { room: 10, floor: 2 } })).answer).toBe(
      'referenced room does not exist'
    )
  })

  test('changed in part is judged with the parts the record holds', async () => {
    expect((await judge(holding({ floor: 2 }, { room: 12, floor: 1 }))).answer).toBe('ok')
    expect((await judge(holding({ room: 11 }, { room: 10, floor: 1 }))).answer).toBe(
      'referenced room does not exist'
    )
    expect((await judge(holding({ room: 11 }, { room: 11, floor: 1 }))).answer).toBe('ok')
    expect(await judge(holding({ floor: null }, { room: 11, floor: 1 }))).toEqual({
      answer: 'ok',
      reads: [],
    })
  })
})

describe('an app serving no organisations', () => {
  test('reads nothing more, and leaves the keys to the database', async () => {
    const plain = appOf(undefined)
    const fields = { site: '404', coded: 'Z', room: 99, floor: 9 }
    expect(await judge({ fields }, member, { of: plain })).toEqual({ answer: 'ok', reads: [] })
  })
})

describe('keepReadableLinkTargets', () => {
  test('leaves out of a copy every key of another organisation', async () => {
    const { layer } = database()
    const kept = await Effect.runPromise(
      keepReadableLinkTargets({
        ...{ app, session, tableName: 'visits', reader: member },
        rows: [
          { title: 'Hers', site: 1, coded: 'A', room: 10, floor: 1 },
          { title: 'Across', site: 2, coded: 'B', room: 11, floor: 1 },
        ],
      }).pipe(Effect.provide(layer), withinReach(reachOfOrganization(app, { id: 'one' })))
    )
    expect(kept).toEqual([
      { title: 'Hers', site: 1, coded: 'A', room: 10, floor: 1 },
      { title: 'Across' },
    ])
  })

  test('a job naming no organisation is not limited here: it writes nothing on such a table', async () => {
    const { answer } = await judge({ fields: { site: '2' } }, undefined, {
      reach: reachOfInstanceJob(app),
    })
    expect(answer).toBe('ok')
  })
})
