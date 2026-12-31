/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page `form`'s field entry bound to a `user` column draws the people picker
 * whatever it says: its `options` and `optionsSource` are read by no control.
 * Configs carrying them boot, so they stay valid; `sovrium validate` and
 * `sovrium start` say, once per field, that the keys do not apply and where
 * the narrowing they were probably reaching for lives (`candidates` on the
 * column).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { fieldNamesMatch } from '@/domain/models/app/tables/field-name-matching'

type Node = Readonly<Record<string, unknown>>

/** The slice of the app this sweep reads. */
interface AppForFormUserFieldOptions {
  readonly pages?: readonly unknown[]
  readonly tables?: readonly {
    readonly name: string
    readonly fields: readonly { readonly name: string; readonly type: string }[]
  }[]
}

/** The keys a user column ignores. */
const IGNORED_KEYS = ['options', 'optionsSource'] as const

/** Every object under `value`, itself included, at any depth. */
const objectsUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(objectsUnder)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(objectsUnder)]
}

/** The table a page form writes: its `dataSource.table`, else its `action.table`. */
const formTableOf = (node: Node): string | undefined => {
  const { dataSource, action } = node
  if (isRecord(dataSource) && typeof dataSource['table'] === 'string') return dataSource['table']
  if (isRecord(action) && typeof action['table'] === 'string') return action['table']
  return undefined
}

/** How a warning names the page. */
const pageLabelOf = (page: Node): string =>
  typeof page['name'] === 'string' ? `Page "${page['name']}"` : 'A page'

/** The warnings of one page form's field entries. */
const formWarnings = (
  app: AppForFormUserFieldOptions,
  page: Node,
  form: Node
): readonly string[] => {
  const table = app.tables?.find((candidate) => candidate.name === formTableOf(form))
  if (table === undefined || !Array.isArray(form['fields'])) return []
  return form['fields'].flatMap((entry: unknown) => {
    if (!isRecord(entry) || typeof entry['field'] !== 'string') return []
    const name = entry['field']
    const column = table.fields.find((field) => fieldNamesMatch(field.name, name))
    if (column?.type !== 'user') return []
    const keys = IGNORED_KEYS.filter((key) => entry[key] !== undefined)
    if (keys.length === 0) return []
    return [
      `${pageLabelOf(page)}, form field "${name}": ${keys.join(' and ')} do${keys.length === 1 ? 'es' : ''} not apply to a user column, which always draws the people picker. To narrow who can be picked, set candidates on the column "${column.name}" of table "${table.name}".`,
    ]
  })
}

/**
 * One warning per page form field bound to a `user` column that carries
 * `options` or `optionsSource`, naming the page, the field and the keys.
 * Valid config, so never a refusal.
 */
export const formUserFieldOptionWarnings = (app: AppForFormUserFieldOptions): readonly string[] =>
  (app.pages ?? []).flatMap((page) =>
    isRecord(page)
      ? objectsUnder(page['components'])
          .filter((node) => node['type'] === 'form')
          .flatMap((form) => formWarnings(app, page, form))
      : []
  )
