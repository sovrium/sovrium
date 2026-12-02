/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'

/** The field types a `maxPerTarget: { field }` limit may be read from. */
const NUMBER_FIELD_TYPES: ReadonlySet<string> = new Set(['integer', 'number', 'decimal'])

/**
 * The relationship types a link cap is refused on: a one-to-one link is already
 * capped at one, and a one-to-many field is the "one" side, whose cap belongs on
 * the linking field of the many side.
 */
const UNCAPPED_RELATION_TYPES: ReadonlySet<string> = new Set(['one-to-one', 'one-to-many'])

/** The structural shape this rule reads off a declared field. */
type LooseField = {
  readonly name: string
  readonly type: string
  readonly relatedTable?: string
  readonly relationType?: string
  readonly maxPerTarget?: number | { readonly field: string }
}

type LooseTable = { readonly name: string; readonly fields: readonly LooseField[] }

/** The refusal for one capped relationship field, or `undefined` when it is sound. */
const refusalOf = (
  tables: readonly LooseTable[],
  table: LooseTable,
  field: LooseField
): string | undefined => {
  const { maxPerTarget } = field
  if (maxPerTarget === undefined) return undefined
  const where = `${table.name}.${field.name}`
  const relationType = field.relationType ?? 'many-to-one'
  if (UNCAPPED_RELATION_TYPES.has(relationType)) {
    return `maxPerTarget is not allowed on the ${relationType} relationship ${where}: declare it on the linking field of the table that holds many links`
  }
  if (typeof maxPerTarget === 'number') return undefined
  const related = tables.find((candidate) => candidate.name === field.relatedTable)
  // A related table the app does not declare is refused by its own rule.
  if (related === undefined) return undefined
  const limitField = related.fields.find((candidate) => candidate.name === maxPerTarget.field)
  if (limitField === undefined) {
    return `maxPerTarget of ${where} names the field '${maxPerTarget.field}', which table '${related.name}' does not have`
  }
  if (!NUMBER_FIELD_TYPES.has(limitField.type)) {
    return `maxPerTarget of ${where} names the field '${limitField.name}' of table '${related.name}', a ${limitField.type} field: it must be an integer, number or decimal field`
  }
  return undefined
}

/**
 * Every `maxPerTarget` resolves: it sits on a many-to-one or many-to-many
 * relationship, and a `{ field }` limit names a number field of the related
 * table. The first refusal, in declaration order.
 */
export const validateMaxPerTargetDeclarations = (app: Pick<App, 'tables'>): true | string => {
  const tables = (app.tables ?? []) as readonly LooseTable[]
  const refusal = tables
    .flatMap((table) =>
      table.fields
        .filter((field) => field.type === 'relationship')
        .map((field) => refusalOf(tables, table, field))
    )
    .find((verdict): verdict is string => verdict !== undefined)
  return refusal ?? true
}
