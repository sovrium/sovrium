/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a program will be able to do with the key it asks for, read from the
 * limits it asked with: the lines the approval page draws, in their order.
 *
 * Pure, and in names only: a table and an automation are named by their
 * identifier, and whoever draws a line puts the app's own word in its place.
 */

import { keyTableReach } from '@/domain/models/app/tables/key-record-reach-service'
import { hasReachLimits } from './api-key-limits-service'
import { scopeAdmitsSurface } from './api-key-scope-service'
import { customersRead } from './organizations-service'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'
import type { App } from '@/domain/models/app'

/** One line of what a key may do. */
export type KeyAbility =
  /** All its owner may do. */
  | { readonly kind: 'everything' }
  /** All its owner may read. */
  | { readonly kind: 'read-everything' }
  /** Read, or change, some records of a table and what is linked to them. */
  | {
      readonly kind: 'read-records' | 'change-records'
      readonly table: string
      readonly count: number
    }
  /** Read every record of these tables, common to every organisation. */
  | { readonly kind: 'read-tables'; readonly tables: readonly string[] }
  /** Start these automations, or whichever its owner may start. */
  | { readonly kind: 'start'; readonly automations: readonly string[] }
  | { readonly kind: 'start-any' }
  /** Work for an AI assistant alone, or for none. */
  | { readonly kind: 'only-assistant' | 'never-assistant' }
  | { readonly kind: 'nothing-else' }

type Limits = Readonly<ApiKeyScopeAnswer>
type KeyRecords = NonNullable<Limits['records']>

/** The tables a key kept to `records` still reads whole: those common to every organisation. */
const commonTables = (app: App, records: KeyRecords): readonly KeyAbility[] => {
  const tables = (app.tables ?? [])
    .filter(
      (table) =>
        keyTableReach(app, table.name, records).kind === 'shared' && customersRead(app, table)
    )
    .map(({ name }) => name)
  return tables.length === 0 ? [] : [{ kind: 'read-tables', tables }]
}

/** What it reads, and what it changes. */
const recordLines = (app: App, { access, records, automations }: Limits): readonly KeyAbility[] => {
  // A key kept to some automations changes nothing but by starting them.
  const changes = access === 'full' && automations === undefined
  if (records === undefined) return [{ kind: changes ? 'everything' : 'read-everything' }]
  const named = { table: records.table, count: records.ids.length }
  return [
    { kind: 'read-records', ...named },
    ...commonTables(app, records),
    ...(changes ? [{ kind: 'change-records', ...named } as const] : []),
  ]
}

/** What it starts: said only where the lines before leave it out. */
const startLines = (app: App, { access, records, automations }: Limits): readonly KeyAbility[] => {
  if (automations !== undefined) return [{ kind: 'start', automations }]
  if (records === undefined || access === 'read') return []
  // Kept to some records, a key still starts what its owner may: the run keeps to them too.
  const startable = (app.automations ?? []).some(({ triggers }) =>
    triggers.some(({ type }) => type === 'webhook' || type === 'manual')
  )
  return startable ? [{ kind: 'start-any' }] : []
}

/** Where it works, when it does not work everywhere. */
const surfaceLines = (scope: Limits): readonly KeyAbility[] => {
  const api = scopeAdmitsSurface(scope, 'api')
  const mcp = scopeAdmitsSurface(scope, 'mcp')
  if (api === mcp) return []
  return [{ kind: mcp ? 'only-assistant' : 'never-assistant' }]
}

/**
 * The lines of a key asked for with `scope`; `undefined` asked for no limit.
 * The last says it does nothing else, when something keeps it to less than its
 * owner does. A key that works nowhere has that line alone.
 */
export const keyAbilities = (app: App, scope: Limits | undefined): readonly KeyAbility[] => {
  if (scope === undefined) return [{ kind: 'everything' }]
  if (scope.surfaces.length === 0) return [{ kind: 'nothing-else' }]
  const narrowed = scope.access === 'read' || hasReachLimits(scope)
  return [
    ...recordLines(app, scope),
    ...startLines(app, scope),
    ...surfaceLines(scope),
    ...(narrowed ? [{ kind: 'nothing-else' } as const] : []),
  ]
}
