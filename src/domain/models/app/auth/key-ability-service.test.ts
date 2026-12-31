/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { keyAbilities } from './key-ability-service'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'

const table = (name: string, read: unknown = 'authenticated') => ({
  name,
  fields: [],
  permissions: { read },
})

/** An app whose tables and automations are named here, serving organisations or not. */
const appWith = (
  change: {
    readonly sharedTables?: readonly string[]
    readonly automations?: readonly string[]
  } = {}
): App =>
  ({
    name: 'workshop',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      ...(change.sharedTables === undefined
        ? {}
        : { organizations: { sharedTables: change.sharedTables } }),
    },
    tables: [table('jobs'), table('prices'), table('margins', ['admin'])],
    automations: (change.automations ?? []).map((type) => ({
      name: `${type}-one`,
      triggers: [{ type }],
      actions: [],
    })),
  }) as unknown as App

const both: ApiKeyScopeAnswer['surfaces'] = ['api', 'mcp']
const records = { table: 'jobs', ids: ['1', '2'] }
const automations = ['close-month']

const kindsOf = (scope: ApiKeyScopeAnswer | undefined, app: App = appWith()) =>
  keyAbilities(app, scope).map(({ kind }) => kind)

describe('keyAbilities', () => {
  test('says a request without limits does everything, and closes nothing', () => {
    expect(kindsOf(undefined)).toEqual(['everything'])
    expect(kindsOf({ access: 'full', surfaces: both })).toEqual(['everything'])
  })

  // Every combination of access, records and automations, worked on both surfaces.
  test.each([
    ['full', {}, ['everything']],
    ['read', {}, ['read-everything', 'nothing-else']],
    ['full', { records }, ['read-records', 'change-records', 'nothing-else']],
    ['read', { records }, ['read-records', 'nothing-else']],
    ['full', { automations }, ['read-everything', 'start', 'nothing-else']],
    ['full', { records, automations }, ['read-records', 'start', 'nothing-else']],
  ] as const)('%s access with %j', (access, limits, lines) => {
    const scope = { access, ...limits }
    expect(kindsOf({ ...scope, surfaces: both })).toEqual([...lines])
    const last = lines.at(-1) === 'nothing-else' ? (['nothing-else'] as const) : []
    const before = lines.filter((line) => line !== 'nothing-else')
    expect(kindsOf({ ...scope, surfaces: ['mcp'] })).toEqual([...before, 'only-assistant', ...last])
    expect(kindsOf({ ...scope, surfaces: ['api'] })).toEqual([
      ...before,
      'never-assistant',
      ...last,
    ])
  })

  test('names the table, how many of its records, and the automations', () => {
    expect(keyAbilities(appWith(), { access: 'full', surfaces: both, records })).toContainEqual({
      kind: 'change-records',
      table: 'jobs',
      count: 2,
    })
    expect(keyAbilities(appWith(), { access: 'full', surfaces: both, automations })).toContainEqual(
      {
        kind: 'start',
        automations,
      }
    )
  })

  test('names the tables common to every organisation, which a key kept to records reads', () => {
    const app = appWith({ sharedTables: ['prices', 'margins'] })
    expect(keyAbilities(app, { access: 'full', surfaces: both, records })).toEqual([
      { kind: 'read-records', table: 'jobs', count: 2 },
      // Not the margins, which only staff read.
      { kind: 'read-tables', tables: ['prices'] },
      { kind: 'change-records', table: 'jobs', count: 2 },
      { kind: 'nothing-else' },
    ])
  })

  test('says a key kept to records still starts what its owner may', () => {
    const app = appWith({ automations: ['webhook'] })
    expect(kindsOf({ access: 'full', surfaces: both, records }, app)).toContain('start-any')
    expect(kindsOf({ access: 'read', surfaces: both, records }, app)).not.toContain('start-any')
    const clock = appWith({ automations: ['cron'] })
    expect(kindsOf({ access: 'full', surfaces: both, records }, clock)).not.toContain('start-any')
  })

  test('says of a key that works nowhere that it does nothing', () => {
    expect(kindsOf({ access: 'read', surfaces: [] })).toEqual(['nothing-else'])
  })
})
