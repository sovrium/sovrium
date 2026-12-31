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
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { labelRecordGroups } from './record-group-labels'
import type { GroupPartition } from './aggregation-helpers'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

/**
 * Orders grouped by their client (a relationship) or their owner (a user
 * field). A member reads the clients marked `team` only, and never their
 * private `code`.
 */
const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { id: 3, name: 'owner', type: 'user' },
      ],
      permissions: { read: ['member'] },
    },
    {
      id: 2,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'code', type: 'single-line-text' },
        { id: 3, name: 'visibility', type: 'single-line-text' },
      ],
      permissions: { read: ['member'], fields: [{ field: 'code', read: ['admin'] }] },
      rowLevelPermissions: {
        read: { when: { field: 'visibility', operator: 'eq', value: 'team' } },
      },
    },
  ],
} as unknown as App

/** The clients stored: Acme the member may read, Hidden Co she may not; 9 no longer exists. */
const CLIENTS: Readonly<Record<string, { readonly name: string; readonly visibility: string }>> = {
  '1': { name: 'Acme', visibility: 'team' },
  '2': { name: 'Hidden Co', visibility: 'private' },
}

const session = { id: 's1', userId: 'u1', email: 'member@desk.example' } as unknown as UserSession

/** Who reads the groups: a signed-in member, unless named otherwise. */
const audience = (
  requested: readonly { fieldName: string; displayField: string }[],
  role: string
) => ({
  reader: { role, groups: [], signedOut: false },
  requested,
  linkReader: { session, role, groups: [] },
  language: undefined,
})

const group = (name: string, path: readonly string[] = [name]): GroupPartition => ({
  name,
  path,
  count: 1,
})

/** What the label pass asked the repositories, statement by statement. */
interface Asked {
  readonly labelReads: (readonly (string | number)[])[]
  rowReads: number
  readonly accountReads: (readonly string[])[]
}

/** Any method not named below answers an empty list. */
const emptyByDefault = <T extends object>(named: T) =>
  new Proxy(named, {
    get: (target, key) =>
      key in target ? target[key as keyof T] : () => Effect.succeed([] as readonly unknown[]),
  })

const servicesRecording = (asked: Asked) =>
  Layer.mergeAll(
    Layer.succeed(
      TableRepository,
      emptyByDefault({
        listRecords: (config: { readonly filter?: unknown }) => {
          asked.rowReads += 1
          const ids = JSON.stringify(config.filter).match(/"value":\[(.*?)\]/)?.[1] ?? ''
          const rows = Object.entries(CLIENTS)
            .filter(([id]) => ids.includes(`"${id}"`))
            .map(([id, row]) => ({ id: Number(id), ...row }))
          return Effect.succeed(rows)
        },
        readRelatedLabels: (
          requests: readonly {
            relatedTable: string
            displayField: string
            ids: readonly (string | number)[]
          }[]
        ) => {
          requests.forEach((request) => asked.labelReads.push(request.ids))
          return Effect.succeed(
            Object.fromEntries(
              requests.map((request) => [
                `${request.relatedTable}.${request.displayField}`,
                Object.fromEntries(
                  request.ids.flatMap((id) => {
                    const row = CLIENTS[String(id)] as Record<string, string> | undefined
                    const label = row?.[request.displayField]
                    return label === undefined ? [] : [[String(id), label]]
                  })
                ),
              ])
            )
          )
        },
      }) as unknown as TableRepository['Service']
    ),
    Layer.succeed(
      AuthRepository,
      emptyByDefault({
        getUserDisplayLabels: (ids: readonly string[]) => {
          asked.accountReads.push(ids)
          return Effect.succeed(new Map(ids.flatMap((id) => (id === 'u7' ? [[id, 'Ada']] : []))))
        },
      }) as unknown as AuthRepository['Service']
    ),
    Layer.succeed(DataSourceRepository, emptyByDefault({}) as DataSourceRepository['Service'])
  )

const labelsOf = async (
  levels: readonly string[],
  groups: readonly GroupPartition[],
  requested: readonly { fieldName: string; displayField: string }[] = [],
  role = 'member'
) => {
  const asked: Asked = { labelReads: [], rowReads: 0, accountReads: [] }
  const labelled = await Effect.runPromise(
    labelRecordGroups({
      ...{ app, tableName: 'orders', levels, groups },
      audience: audience(requested, role),
    }).pipe(Effect.provide(servicesRecording(asked)), withinReach(NEUTRAL_REACH))
  )
  return { labels: labelled.map((one) => one.label), asked }
}

describe('labelRecordGroups', () => {
  test('titles a group by the linked record its reader may read, and no other', async () => {
    const { labels, asked } = await labelsOf(
      ['client'],
      [group('1'), group('2'), group('9'), group('')]
    )
    // Hidden Co is never named, record 9 (gone) keeps its key, the empty group has no title.
    expect(labels).toEqual(['Acme', undefined, undefined, undefined])
    // One read of the related table's rows and one of its labels, over the groups answered:
    // only the record she may read is ever asked its label.
    expect(asked.rowReads).toBe(1)
    expect(asked.labelReads).toEqual([['1']])
  })

  test('gives no title to a key that names no record, even to a reader of every row', async () => {
    const { labels, asked } = await labelsOf(['client'], [group('2'), group('9')], [], 'admin')
    expect(labels).toEqual(['Hidden Co', undefined])
    expect(asked.labelReads).toEqual([['2', '9']])
  })

  test('titles a group as the relationship names it, for a field its reader may not read', async () => {
    const { labels, asked } = await labelsOf(
      ['client'],
      [group('1')],
      [{ fieldName: 'client', displayField: 'code' }]
    )
    expect(labels).toEqual(['Acme'])
    expect(asked.labelReads).toEqual([['1']])
  })

  test('titles a group over a user field by the account name, in one read', async () => {
    const { labels, asked } = await labelsOf(['owner'], [group('u7'), group('u8'), group('')])
    expect(labels).toEqual(['Ada', undefined, undefined])
    expect(asked.accountReads).toEqual([['u7', 'u8']])
  })

  test('titles each level of a nested grouping, reading each key once', async () => {
    const groups = [group('1'), group('u7', ['1', 'u7']), group('2'), group('u7', ['2', 'u7'])]
    const { labels, asked } = await labelsOf(['client', 'owner'], groups)
    expect(labels).toEqual(['Acme', 'Ada', undefined, 'Ada'])
    expect(asked.accountReads).toEqual([['u7']])
  })

  test('leaves a grouping over any other field untouched, reading nothing', async () => {
    const groups = [group('A-1')]
    const { labels, asked } = await labelsOf(['reference'], groups)
    expect(labels).toEqual([undefined])
    expect(asked).toEqual({ labelReads: [], rowReads: 0, accountReads: [] })
  })
})
