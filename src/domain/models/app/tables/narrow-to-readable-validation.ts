/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'

/** The relationship types `narrowToReadable` is accepted on: the links to many records. */
const TO_MANY_RELATION_TYPES: ReadonlySet<string> = new Set(['many-to-many', 'one-to-many'])

/** The structural shape this rule reads off a declared field. */
type LooseField = {
  readonly name: string
  readonly type: string
  readonly relationType?: string
  readonly narrowToReadable?: boolean
}

type LooseTable = { readonly name: string; readonly fields: readonly LooseField[] }

/** The refusal for one relationship field, or `undefined` when it is sound. */
const refusalOf = (table: LooseTable, field: LooseField): string | undefined => {
  if (field.narrowToReadable !== true) return undefined
  const relationType = field.relationType ?? 'many-to-one'
  if (TO_MANY_RELATION_TYPES.has(relationType)) return undefined
  return `narrowToReadable is not allowed on the ${relationType} relationship ${table.name}.${field.name}: it shows a link to many records`
}

/**
 * Every `narrowToReadable: true` sits on a link to many records (many-to-many or
 * one-to-many): a link to one record has no linked records to narrow. The first
 * refusal, in declaration order.
 */
export const validateNarrowToReadableDeclarations = (app: Pick<App, 'tables'>): true | string => {
  const tables = (app.tables ?? []) as readonly LooseTable[]
  const refusal = tables
    .flatMap((table) =>
      table.fields
        .filter((field) => field.type === 'relationship')
        .map((field) => refusalOf(table, field))
    )
    .find((verdict): verdict is string => verdict !== undefined)
  return refusal ?? true
}
