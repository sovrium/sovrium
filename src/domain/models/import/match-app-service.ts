/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The app as an import into its own tables reads it: each table and field with
 * the names it answers to, its own (the name and the labels, in every language
 * of the app) kept apart from the words its `import.yaml` lists, since an own
 * name always wins over a word.
 *
 * It reads the config as authored, before the schema decode: the import is
 * planned first, and the app it gives is judged once, whole.
 */

import {
  optionLabel,
  optionValue,
  type SelectOptionLike,
} from '@/domain/models/app/tables/select-option'
import { tableLabelPlural } from '@/domain/models/app/tables/table-display-name-service'
import { joinedPartsOf, matchKeyOf, matchKeysOf, ownNamesOf } from './match-name-service'
import type { ConfigEntry } from './field-settings-service'
import type { ImportMatchFile } from './import-match-file'

type Json = Readonly<Record<string, unknown>>

/** One field of the app. */
export interface AppField {
  readonly name: string
  /** What the app calls it on screen. */
  readonly label: string
  readonly type: string
  readonly entry: ConfigEntry
  readonly own: ReadonlySet<string>
  readonly words: ReadonlySet<string>
  /** The words that put several source fields together, each as its parts. */
  readonly joins: readonly (readonly string[])[]
  /** The choices it offers, each with the names it answers to. */
  readonly choices: readonly { readonly value: string; readonly own: ReadonlySet<string> }[]
  /** The listed words of its choices: the word as compared, then the choice. */
  readonly choiceWords: ReadonlyMap<string, string>
}

/** One table of the app. */
export interface AppTable {
  readonly name: string
  /** What the app calls the list on screen. */
  readonly label: string
  /** Its place in the config's `tables`. */
  readonly position: number
  readonly entry: ConfigEntry
  readonly own: ReadonlySet<string>
  readonly words: ReadonlySet<string>
  readonly fields: readonly AppField[]
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const objectsOf = (value: unknown): readonly Json[] =>
  Array.isArray(value) ? value.filter(isObject) : []

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

/** Reads a declared label, plain or `$t:<key>`: in every language, and in the app's first one. */
export interface LabelReader {
  readonly all: (label: string) => readonly string[]
  readonly shown: (label: string) => string
}

const TRANSLATED = '$t:'

/** The label reader of an app, over its `languages` block. */
export const labelReaderOf = (parsed: unknown): LabelReader => {
  const languages = isObject(parsed) ? parsed['languages'] : undefined
  const block = isObject(languages) ? languages : {}
  const translations = isObject(block['translations']) ? block['translations'] : {}
  const first = textOf(block['default'])
  const codes = [...(first === undefined ? [] : [first]), ...Object.keys(translations)]
  const all = (label: string): readonly string[] => {
    if (!label.startsWith(TRANSLATED)) return [label]
    const key = label.slice(TRANSLATED.length)
    return codes.flatMap((code) => {
      const catalog = translations[code]
      const text = isObject(catalog) ? textOf(catalog[key]) : undefined
      return text === undefined ? [] : [text]
    })
  }
  return { all, shown: (label) => all(label)[0] ?? label }
}

type Words = NonNullable<ImportMatchFile['words']>[string]

/** The listed words of a field's choices, each with the choice it is a word of. */
const choiceWordsOf = (words: Words | undefined, field: string): ReadonlyMap<string, string> =>
  new Map(
    Object.entries(words?.choices?.[field] ?? {}).flatMap(([choice, listed]) =>
      listed.map((word) => [matchKeyOf(word), choice] as const)
    )
  )

/** The choices a field offers, by value, each with its value and labels as names. */
const choicesOf = (entry: Json, labels: LabelReader): AppField['choices'] =>
  (Array.isArray(entry['options']) ? (entry['options'] as readonly unknown[]) : [])
    .filter((option): option is SelectOptionLike => {
      const value = isObject(option) ? option['value'] : option
      return typeof value === 'string'
    })
    .map((option) => ({
      value: optionValue(option),
      own: matchKeysOf([optionValue(option), ...labels.all(optionLabel(option))]),
    }))

const fieldOf = (entry: Json, words: Words | undefined, labels: LabelReader): AppField => {
  const name = String(entry['name'])
  const label = textOf(entry['label'])
  const listed = words?.fields?.[name] ?? []
  return {
    name,
    label: label === undefined ? name : labels.shown(label),
    type: String(entry['type']),
    entry,
    own: ownNamesOf(name, label === undefined ? [] : labels.all(label)),
    words: matchKeysOf(listed.filter((word) => joinedPartsOf(word) === undefined)),
    joins: listed.flatMap((word) => {
      const parts = joinedPartsOf(word)
      return parts === undefined ? [] : [parts]
    }),
    choices: choicesOf(entry, labels),
    choiceWords: choiceWordsOf(words, name),
  }
}

/** The tables of the app, in config order, with the words listed for each. */
export const appTablesOf = (
  parsed: unknown,
  words: ImportMatchFile['words']
): readonly AppTable[] => {
  const labels = labelReaderOf(parsed)
  const tables = isObject(parsed) ? parsed['tables'] : undefined
  return (Array.isArray(tables) ? tables : []).flatMap((entry: unknown, position) => {
    // A table whose rows live in an outside database never receives a record here.
    if (!isObject(entry) || textOf(entry['name']) === undefined || entry['source'] !== undefined) {
      return []
    }
    const name = String(entry['name'])
    const label = textOf(entry['label'])
    const labelPlural = textOf(entry['labelPlural'])
    const listed = words?.[name]
    return [
      {
        name,
        label: tableLabelPlural({ name, label, labelPlural }, labels.shown),
        position,
        entry,
        own: ownNamesOf(
          name,
          [label, labelPlural].flatMap((one) => (one === undefined ? [] : labels.all(one)))
        ),
        words: matchKeysOf(listed?.names ?? []),
        fields: objectsOf(entry['fields']).map((field) => fieldOf(field, listed, labels)),
      },
    ]
  })
}

/** The types whose value the database or the engine writes: an import gives them nothing. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set([
  'formula',
  'rollup',
  'lookup',
  'count',
  'button',
  'created-at',
  'updated-at',
  'deleted-at',
  'created-by',
  'updated-by',
  'deleted-by',
])

/** Whether a link reads the pair another field stores: the far side of a link. */
const isFarSide = (field: AppField): boolean => field.entry['relationType'] === 'one-to-many'

/** Whether a field stores a link to another table of the app. */
export const isStoredLink = (field: AppField): boolean =>
  field.type === 'relationship' && !isFarSide(field)

/** Whether nothing an import holds can be written in this field. */
export const isComputedAppField = (field: AppField): boolean =>
  COMPUTED_TYPES.has(field.type) || (field.type === 'relationship' && isFarSide(field))

/** The table a link points to. */
export const linkedTableOf = (field: AppField): string | undefined =>
  textOf(field.entry['relatedTable'])

/** Whether one record may link to several through this field. */
export const linksToSeveral = (field: AppField): boolean =>
  field.entry['relationType'] === 'many-to-many'
