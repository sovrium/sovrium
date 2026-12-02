/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveTranslationTokensDeep } from '@/domain/models/app/languages/translation-resolver'
import { declaredFieldLabel } from '@/presentation/design/field-display'
import { humanizeFieldName } from '@/presentation/design/string-utils'
import type { Languages } from '@/domain/models/app/languages'
import type { Tables } from '@/domain/models/app/tables'

/** An entry as the binding pass stamped it: a written pair, a field, or the derived fields. */
interface StampedItem {
  readonly field?: string
  readonly fieldsFrom?: string
  readonly _recordTable?: string
  /** The record's fields, each stamped as a `field` entry (`derivedFieldsStamp`). */
  readonly _derived?: readonly (Readonly<Record<string, unknown>> & { readonly field: string })[]
}

/** What the derived pairs are named and ordered by. */
interface DerivedContext {
  readonly tables: Tables | undefined
  readonly lang: string
  readonly languages: Languages | undefined
}

/**
 * A `{ fieldsFrom: table }` entry turned into one `field` pair per field of the
 * bound record's table the reader may read, in the order the table declares
 * them, each under its field's label or its name made readable (the heading a
 * derived grid column takes). The record the binding pass read for her holds
 * no value for a field she may not read, so such a field draws no pair; a
 * field another entry of the list names is not drawn twice. An entry with no
 * record bound from a table draws nothing (boot validation refuses it).
 */
export function expandDerivedItems<T extends StampedItem>(
  items: readonly T[],
  context: DerivedContext
): readonly T[] {
  if (!items.some((item) => item.fieldsFrom !== undefined)) return items
  const named = new Set(
    items.flatMap((item) => (typeof item.field === 'string' ? [item.field] : []))
  )
  return items.flatMap((item) =>
    item.fieldsFrom === undefined ? [item] : (derivedPairs(item, named, context) as readonly T[])
  )
}

function derivedPairs(
  item: StampedItem,
  named: ReadonlySet<string>,
  context: DerivedContext
): readonly Readonly<Record<string, unknown>>[] {
  const table = context.tables?.find((candidate) => candidate.name === item._recordTable)
  if (table === undefined) return []
  const held = new Map((item._derived ?? []).map((entry) => [entry.field, entry]))
  return table.fields.flatMap((field) => {
    const entry = held.get(field.name)
    if (entry === undefined || named.has(field.name)) return []
    const label = declaredFieldLabel(field)
    const term =
      label === undefined
        ? humanizeFieldName(field.name)
        : String(resolveTranslationTokensDeep(label, context.lang, context.languages))
    return [{ ...entry, term }]
  })
}
