/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the person importing may read of a table, for a row or a name of her
 * file to be compared with it. Whatever she may not read is not there: a
 * hidden record is never found, never counted and never named.
 */

import { Effect } from 'effect'
import { maskedFieldNamesFor } from '@/domain/models/app/tables/field-read-filter-service'
import { translatableFieldNamesOf } from '@/domain/models/app/tables/translatable-write-service'
import { callerReadScope } from '../permissions/caller-read-authority'
import { readerRowsOf } from '../row-read-admission'
import type { LinkReader } from '../linked-row-visibility'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

/** Who imports, into which table. */
export interface ImportContext {
  readonly app: App
  readonly tableName: string
  readonly reader: LinkReader
  /** The language of the page she imports from: what a rule refuses is said in it. */
  readonly pageLanguage?: string | undefined
}

/** What the reader may compare in one table. */
export interface ImportReach {
  /** Her read rules, as filters on the records looked up. */
  readonly rules: readonly QueryFilterNode[]
  /** Whether she reads a field's value, and reads it unmasked. */
  readonly compares: (field: string) => boolean
}

/** What `reader` may compare in `tableName`; `undefined` when she reads none of its records. */
export const importReachOf = ({ app, tableName, reader }: ImportContext) =>
  Effect.gen(function* () {
    const scope = yield* callerReadScope(app, reader.session, tableName)
    if (scope === undefined || scope.clause === 'nothing') return undefined
    const { admission } = yield* readerRowsOf(app, tableName, reader)
    if (admission.kind === 'no-row') return undefined
    const masked = maskedFieldNamesFor(app, tableName, [
      { role: reader.role, groups: reader.groups ?? [] },
    ])
    const granted: readonly QueryFilterNode[] =
      admission.kind === 'granted-rows'
        ? [{ field: 'id', operator: 'in', value: admission.ids }]
        : []
    const reach: ImportReach = {
      rules: [...(scope.clause === undefined ? [] : [scope.clause]), ...granted],
      compares: (field) => scope.readsColumn(field) && !masked.has(field),
    }
    return reach
  }).pipe(Effect.withSpan('tables.import-reach', { attributes: { 'table.name': tableName } }))

/** The language read of each field of `tableName` stored per language: the app's default. */
export const importLanguagesOf = (
  app: App,
  tableName: string
): Readonly<Record<string, string>> => {
  const language = app.languages?.default
  return language === undefined
    ? {}
    : Object.fromEntries(translatableFieldNamesOf(app, tableName).map((name) => [name, language]))
}

/** The most values one lookup lists: a longer file is looked up a slice at a time. */
const VALUES_PER_LOOKUP = 5000

/** `values` cut in slices of {@link VALUES_PER_LOOKUP}. */
export const slicesOf = <T>(values: readonly T[]): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(values.length / VALUES_PER_LOOKUP) }, (_, index) =>
    values.slice(index * VALUES_PER_LOOKUP, (index + 1) * VALUES_PER_LOOKUP)
  )
