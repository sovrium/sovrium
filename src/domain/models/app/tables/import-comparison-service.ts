/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One record's values in the form an import compares them in: what a row of a
 * file gives, and what a stored record holds, each value as one text.
 *
 * Both sides are read as the app stores them: `12.50` in a number field is
 * `12.5`, a day is the same day whichever engine keeps it, a list is the same
 * list in any order. An empty text, an empty list and no value at all are the
 * same thing: nothing, and the field is absent from the answer. A field
 * written per language counts as one field per language (`name.fr`).
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { readStoredValues } from './stored-value-service'
import { isLanguageMapShape } from './translatable-field-service'

type Row = Readonly<Record<string, unknown>>

interface ComparedField {
  readonly name: string
  readonly type: string
}

/** A record's values by field, each as one text; an empty field is absent. */
export type ComparedValues = Readonly<Record<string, string>>

/** A list or a map kept as JSON text, as SQLite hands it back; any other value is itself. */
const parsedList = (value: unknown): unknown =>
  typeof value === 'string' && /^\s*[[{]/.test(value) ? (parseJsonText(value) ?? value) : value

const textOf = (value: unknown): string => {
  if (value === undefined || value === null) return ''
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/** `9:30` and `09:30:00` are the same time of day. */
const timeOf = (text: string): string => {
  const [hours, minutes, seconds] = text.split(':')
  return minutes === undefined
    ? text
    : `${(hours ?? '').padStart(2, '0')}:${minutes}:${(seconds ?? '00').slice(0, 2)}`
}

/** Types whose value may be a list or an object, which an engine may keep as text. */
const STRUCTURED = /^(multi|single-user|user|relationship|geo|array|json|attachment|tags|labels)/

const comparedOf = (type: string, value: unknown): string => {
  const read = STRUCTURED.test(type) ? parsedList(value) : value
  if (Array.isArray(read)) {
    const items = read.map(textOf).filter((item) => item !== '')
    return items.length === 0 ? '' : items.toSorted().join('\u0000')
  }
  const text = textOf(read)
  return type === 'time' ? timeOf(text) : text
}

const entriesOf = (
  field: ComparedField,
  value: unknown
): readonly (readonly [string, string])[] => {
  const map = field.type === 'single-line-text' || field.type === 'long-text' ? value : undefined
  if (!isLanguageMapShape(map) || map instanceof Date) {
    return [[field.name, comparedOf(field.type, value)]]
  }
  return Object.entries(map).map(([code, text]) => [`${field.name}.${code}`, textOf(text)])
}

/**
 * `row`'s values for the fields it names, as compared. `translatable` names
 * the fields stored per language, whose stored text is a map.
 */
export const comparedValues = (
  fields: readonly ComparedField[],
  row: Row,
  translatable: ReadonlySet<string>
): ComparedValues => {
  const read = readStoredValues({ fields }, row)
  return Object.fromEntries(
    fields
      .filter((field) => Object.hasOwn(read, field.name))
      .flatMap((field) =>
        entriesOf(
          field,
          translatable.has(field.name) ? parsedList(read[field.name]) : read[field.name]
        )
      )
      .filter(([, text]) => text !== '')
  )
}

/** The field a compared name belongs to: `name` for `name.fr`. */
export const fieldOfCompared = (compared: string, translatable: ReadonlySet<string>): string => {
  const [field = compared] = compared.split('.')
  return translatable.has(field) ? field : compared
}
