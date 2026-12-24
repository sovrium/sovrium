/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each record-sheet control holds, and what it sends.
 *
 * Every control holds a string, as every form control does. Most hold the
 * stored value as text; five hold something else, and this module is the one
 * place that knows it:
 *
 *  - a multi-select, a multi-valued link and a field holding several people
 *    hold their list JSON-encoded — the shape the form's checkbox group, record
 *    picker and the grid's people picker read — and send the list;
 *  - a duration holds `h:mm`, the way a person reads one, and sends seconds;
 *  - a JSON value holds its text, indented, and sends the parsed value — after
 *    {@link invalidJsonFields} has refused text that does not parse;
 *  - a cleared single link sends `null`, never an empty key;
 *  - a translatable field holds one string per language: the default
 *    language's under its name, every other under `<name>.<code>`, and sends
 *    them as one object of languages, an emptied one as `''`, which removes it.
 */

import {
  durationToSeconds,
  formatDurationValue,
  type DurationDisplayFormat,
} from '@/domain/kernel/format/duration-format'
import { sameIdSet } from '@/domain/kernel/matching/same-id-set'
import { fieldWidgetOf, omitsEmptyValue } from '@/presentation/design/field-type-behavior'
import { readLinkedIds } from '../parts/crud-form/record-picker-value'

export type Values = Record<string, string>

/** The parts of a sheet entry its value is read and written by. */
export interface ValueEntry {
  readonly name: string
  readonly type: string
  readonly relatedTable?: string
  readonly allowMultiple?: boolean
  readonly displayFormat?: string
  /** A translatable field's languages, the default first. */
  readonly languages?: ReadonlyArray<{ readonly code: string }>
}

/**
 * The key a translatable field's value in `code` is held under: its name for
 * the default language — so a `required` check reads it as it reads any
 * field — and `<name>.<code>` for every other.
 */
export const languageValueKey = (entry: ValueEntry, code: string): string =>
  code === entry.languages?.[0]?.code ? entry.name : `${entry.name}.${code}`

/** A translatable cell's map: a string read before the field was translatable is the default's. */
const languageMapOf = (entry: ValueEntry, value: unknown): Readonly<Record<string, unknown>> => {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Readonly<Record<string, unknown>>
  }
  const code = entry.languages?.[0]?.code
  return typeof value === 'string' && code !== undefined ? { [code]: value } : {}
}

/** What a translatable field's controls hold: one string per language. */
const languageFormValues = (entry: ValueEntry, value: unknown): Values => {
  const map = languageMapOf(entry, value)
  return Object.fromEntries(
    (entry.languages ?? []).map(({ code }) => [
      languageValueKey(entry, code),
      toFormValue(map[code]),
    ])
  )
}

/**
 * A record as the drawer draws it: each translatable field in the default
 * language, else its first language holding a value — the read serves the
 * whole map (`?lang=*`) for the controls, and a title or a read-only value
 * prints one string.
 */
export function toDisplayRecord(
  record: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<ValueEntry>
): Readonly<Record<string, unknown>> {
  const translatable = entries.filter((entry) => entry.languages !== undefined)
  if (translatable.length === 0) return record
  const shown = (entry: ValueEntry): unknown => {
    const map = languageMapOf(entry, record[entry.name])
    const codes = [entry.languages?.[0]?.code, ...Object.keys(map)]
    return codes.map((code) => (code === undefined ? undefined : map[code])).find(Boolean) ?? null
  }
  return {
    ...record,
    ...Object.fromEntries(translatable.map((entry) => [entry.name, shown(entry)])),
  }
}

/**
 * The storage key of an attachment as the records API reads it back —
 * `{ key, signedUrl }` — or `undefined` for any other value.
 */
const storageKeyOf = (value: unknown): string | undefined => {
  const key = (value as { readonly key?: unknown } | null | undefined)?.key
  return typeof value === 'object' && typeof key === 'string' ? key : undefined
}

/**
 * The address the records API answered for the file `key` of a stored
 * attachment value — a private bucket's signed download link, a public one's
 * `url` — or `undefined` when it answered none (a file just uploaded).
 */
export function answeredAddressOf(stored: unknown, key: string): string | undefined {
  const file = (Array.isArray(stored) ? stored : [stored]).find(
    (entry) => storageKeyOf(entry) === key
  ) as { readonly signedUrl?: unknown; readonly url?: unknown } | undefined
  const address = file?.signedUrl ?? file?.url
  return typeof address === 'string' ? address : undefined
}

/**
 * A stored value as plain text. An attachment holds its storage key — what the
 * file picker shows and the records API takes back — and a list of them the
 * JSON list of keys, never `[object Object]`.
 */
export function toFormValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  const key = storageKeyOf(value)
  if (key !== undefined) return key
  if (Array.isArray(value) && value.length > 0 && value.every((entry) => storageKeyOf(entry))) {
    return JSON.stringify(value.map(storageKeyOf))
  }
  // A file a form stored as its metadata (`{ name, url, … }`), never `[object Object]`.
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

/**
 * Whether an entry holds a LIST, sent as one: a multi-select, a multi-valued
 * link, or a field holding several people (their account ids).
 */
const holdsList = (entry: ValueEntry): boolean =>
  entry.type === 'multi-select' ||
  ((entry.type === 'relationship' || entry.type === 'user') && entry.allowMultiple === true)

/** The duration presets a person types; a decimal one still edits as `h:mm`. */
const editedDurationFormat = (entry: ValueEntry): DurationDisplayFormat =>
  entry.displayFormat === 'h:mm:ss' ? 'h:mm:ss' : 'h:mm'

/** What an entry's control holds for a stored value. */
export function toEntryFormValue(entry: ValueEntry | undefined, value: unknown): string {
  if (entry === undefined) return toFormValue(value)
  if (holdsList(entry)) {
    return Array.isArray(value) ? JSON.stringify(value.map(String)) : toFormValue(value)
  }
  if (entry.type === 'duration')
    return formatDurationValue(value, editedDurationFormat(entry)) ?? ''
  if (entry.type === 'json' && typeof value === 'object' && value !== null) {
    return JSON.stringify(value, null, 2)
  }
  return toFormValue(value)
}

/** A stored record as the text every control holds, read per entry. */
export function toEntryFormValues(
  record: Readonly<Record<string, unknown>>,
  entries: ReadonlyArray<ValueEntry>
): Values {
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  return Object.fromEntries(
    Object.entries(record).flatMap(([key, value]) => {
      const entry = byName.get(key)
      return entry?.languages === undefined
        ? [[key, toEntryFormValue(entry, value)]]
        : Object.entries(languageFormValues(entry, value))
    })
  )
}

/**
 * Whether a control holds the same value as the record's own copy: a list
 * (a multi-select, a multi-valued link, a field holding several people) by
 * what it holds, whatever the order; anything else as its exact text. The one
 * comparison both Save's "nothing changed" and the fields a save sends read
 * (`record-drawer-changes.ts`), so the two cannot disagree.
 */
export const sameHeldValue = (
  entry: ValueEntry | undefined,
  held: string,
  loaded: string
): boolean =>
  entry !== undefined && holdsList(entry)
    ? sameIdSet(readLinkedIds(held, true), readLinkedIds(loaded, true))
    : held === loaded

/**
 * Whether a sheet still holds the record as it loaded: every control reads
 * what the record's own copy reads ({@link sameHeldValue}), a missing control
 * counting as empty. Values are compared rather than change events counted,
 * because a control typed back to its loaded value is unchanged though it
 * fired events on the way, and a person taken off and put back again leaves
 * the list as it was. No `baseline` (a new record, or one not read yet) is
 * never unchanged.
 */
export function holdsLoadedValues(
  values: Values,
  baseline: Values | undefined,
  entries: ReadonlyArray<ValueEntry>
): boolean {
  if (baseline === undefined) return false
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  const names = new Set([...Object.keys(values), ...Object.keys(baseline)])
  return [...names].every((name) =>
    sameHeldValue(byName.get(name), values[name] ?? '', baseline[name] ?? '')
  )
}

/** Whether an entry is a single-valued link, which clears to `null`. */
const isSingleLink = (entry: ValueEntry): boolean =>
  entry.type === 'relationship' && entry.relatedTable !== undefined && entry.allowMultiple !== true

/** Text that parses as JSON, or `undefined` when it does not. */
const parsedJson = (text: string): { readonly value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) as unknown }
  } catch {
    return undefined
  }
}

/** A duration's seconds, or a JSON value parsed — `undefined` for any other type. */
function parsedWireValue(entry: ValueEntry, held: string): { readonly value: unknown } | undefined {
  const text = held.trim()
  if (entry.type === 'duration') {
    const seconds = text === '' ? undefined : durationToSeconds(text)
    if (text === '') return { value: null }
    return { value: seconds === undefined ? held : String(seconds) }
  }
  if (entry.type !== 'json') return undefined
  return { value: text === '' ? null : (parsedJson(held)?.value ?? held) }
}

/** What a text an entry holds sends, by the kind of value it is — `undefined` for plain text. */
function typedWireValue(entry: ValueEntry, held: string): { readonly value: unknown } | undefined {
  const parsed = parsedWireValue(entry, held)
  if (parsed !== undefined) return parsed
  // A blank number, date, choice or other typed column is no value at all: it
  // is written empty (`null`), never as `''`, which such a column refuses — and
  // so is a cleared single link, never an empty key.
  const blank = held.trim() === ''
  return blank && (isSingleLink(entry) || omitsEmptyValue(entry)) ? { value: null } : undefined
}

/** The value an entry sends — the inverse of {@link toEntryFormValue}. */
export function toEntryWireValue(entry: ValueEntry, values: Values): unknown {
  // Every language the drawer loaded, so a save in one tab keeps the others.
  if (entry.languages !== undefined) {
    return Object.fromEntries(
      entry.languages.map(({ code }) => [code, values[languageValueKey(entry, code)] ?? ''])
    )
  }
  const held = values[entry.name] ?? ''
  if (fieldWidgetOf(entry.type) === 'file-multiple' || holdsList(entry)) {
    return readLinkedIds(held, true)
  }
  const typed = typedWireValue(entry, held)
  return typed === undefined ? held : typed.value
}

/** The JSON entries whose text does not parse — refused before anything is sent. */
export const invalidJsonFields = (
  entries: ReadonlyArray<ValueEntry>,
  values: Values
): readonly string[] =>
  entries
    .filter((entry) => entry.type === 'json')
    .filter((entry) => {
      const held = (values[entry.name] ?? '').trim()
      return held !== '' && parsedJson(held) === undefined
    })
    .map((entry) => entry.name)
