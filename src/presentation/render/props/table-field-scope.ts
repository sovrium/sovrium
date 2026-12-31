/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One table as one reader may read it: the scope the walk over a component's
 * configuration and over an island's props judges a name in
 * (`island-props-for-reader.ts`). Its input is the set of fields she is served,
 * whatever serves them: the table's own answer, or one of its views.
 */

import type { ReaderFieldScope } from './island-props-reader-scope'
import type { Tables } from '@/domain/models/app/tables'

type Table = Tables[number]

/** One attribute of each option of a field, where it is a text: a bare option is its own value. */
function optionTexts(
  field: Table['fields'][number],
  attribute: 'value' | 'label'
): readonly string[] {
  const { options } = field as { readonly options?: unknown }
  if (!Array.isArray(options)) return []
  return options
    .map((option: unknown) =>
      typeof option === 'object' && option !== null
        ? (option as { readonly value?: unknown; readonly label?: unknown })[attribute]
        : option
    )
    .filter((text): text is string => typeof text === 'string')
}

/** The strings a field is known by: its label, its option values. */
export function termsOf(field: Table['fields'][number]): readonly string[] {
  const { label } = field as { readonly label?: unknown }
  return [...(typeof label === 'string' ? [label] : []), ...optionTexts(field, 'value')]
}

/** What a field's options are written as: their values and their labels. */
const optionWordsOf = (field: Table['fields'][number]): readonly string[] => [
  ...optionTexts(field, 'value'),
  ...optionTexts(field, 'label'),
]

/**
 * What a reader served the fields `read` is not served, less what she is. A
 * write-only field the field rules open to her is named to her by the records
 * API (its `_writeOnly` flag, an edit form's set-or-replace control), never its
 * value, so its name is not hidden from her (`named`).
 */
export function tableScopeOf(
  table: Table,
  read: readonly string[],
  named: ReadonlySet<string> = new Set()
): ReaderFieldScope {
  const readable = new Set([...read, ...named])
  const hidden = table.fields.filter((field) => !readable.has(field.name))
  const shown = table.fields.filter((field) => readable.has(field.name))
  const shownTerms = new Set(shown.flatMap((field) => [field.name, ...termsOf(field)]))
  return {
    hiddenNames: new Set(hidden.map((field) => field.name)),
    hiddenTerms: new Set(hidden.flatMap(termsOf).filter((term) => !shownTerms.has(term))),
    fieldNames: new Set(table.fields.map((field) => field.name)),
    terms: new Set(table.fields.flatMap((field) => [...termsOf(field), ...optionWordsOf(field)])),
    shownOptions: new Set(shown.flatMap(optionWordsOf)),
  }
}
