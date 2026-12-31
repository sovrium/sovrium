/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The labels of an app, wherever it shows them, brought to another word.
 *
 * A label is written in place, or once per language under a key. A word is
 * changed in the language it was said in: in that language's own words, and,
 * for the language the app opens in, in the texts written in place. Only what
 * a person reads is touched, never a stored name, an address, a value a record
 * holds or a key. Pure: a new document, the one given left as it is.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { pluralOf, singularOf } from '@/domain/kernel/matching/business-name-match'
import { humanize, wordReaderIn, type AppLanguage } from './edit-operation-app-words-service'
import { changeWord, type ChangedText, type WordChange } from './edit-operation-word-change-service'

type Node = Readonly<Record<string, unknown>>

/** The parts of an app whose texts a person reads. */
const PARTS_SHOWN: ReadonlySet<string> = new Set(['tables', 'pages', 'forms', 'components'])

/** The keys whose text a person reads. */
const TEXT_KEYS: ReadonlySet<string> = new Set([
  ...['label', 'labelPlural', 'title', 'subtitle', 'heading', 'content', 'text', 'term'],
  ...['description', 'message', 'placeholder', 'helpText', 'tooltip', 'caption', 'alt'],
  ...['ariaLabel', 'submitLabel', 'pendingLabel', 'triggerLabel', 'confirmLabel', 'cancelLabel'],
  ...['pickerLabel', 'confirm', 'empty', 'emptyLabel', 'emptyMessage', 'noMatchMessage'],
  ...['emptyColumnMessage', 'disabledReason'],
])

/** What is under these is read by the app, or written on a record: never a label. */
const NOT_SHOWN: ReadonlySet<string> = new Set([
  ...['dataSource', 'filter', 'filters', 'defaults', 'defaultValues', 'params', 'permissions'],
])

/** Labels to leave: keys, and details as `table.field`. */
export interface LabelsLeft {
  readonly keys: ReadonlySet<string>
  readonly fields: ReadonlySet<string>
}

const mapRecord = (node: Node, change: (value: unknown, key: string) => unknown): Node =>
  Object.fromEntries(Object.entries(node).map(([key, value]) => [key, change(value, key)]))

const mapList = (value: unknown, change: (item: Node) => Node): unknown =>
  Array.isArray(value)
    ? value.map((item: unknown) => (isRecord(item) ? change(item) : item))
    : value

/** `node` with every text a person reads in it changed. */
const mapTexts = (node: unknown, key: string, change: (text: string) => string): unknown => {
  if (typeof node === 'string') return TEXT_KEYS.has(key) ? change(node) : node
  if (Array.isArray(node)) return node.map((item: unknown) => mapTexts(item, '', change))
  if (!isRecord(node)) return node
  return mapRecord(node, (value, name) =>
    NOT_SHOWN.has(name) ? value : mapTexts(value, name, change)
  )
}

/** Every text a person reads in `node`. */
const textsIn = (node: unknown, key = ''): readonly string[] => {
  if (typeof node === 'string') return TEXT_KEYS.has(key) ? [node] : []
  if (Array.isArray(node)) return node.flatMap((item: unknown) => textsIn(item))
  if (!isRecord(node)) return []
  return Object.entries(node).flatMap(([name, value]) =>
    NOT_SHOWN.has(name) ? [] : textsIn(value, name)
  )
}

/** A table with its texts changed, a name it shows from its stored one written as a label. */
const tableChanged =
  (change: (text: string) => string, left: LabelsLeft) =>
  (table: Node): Node => {
    const name = String(table['name'])
    const shown = humanize(name)
    const named = change(shown)
    const isNameless = table['label'] === undefined && table['labelPlural'] === undefined
    const { fields, ...rest } = table
    return {
      ...(mapTexts(rest, '', change) as Node),
      ...(isNameless && named !== shown
        ? { label: singularOf(named), labelPlural: pluralOf(named) }
        : {}),
      ...(fields === undefined
        ? {}
        : { fields: mapList(fields, fieldChanged(name, change, left)) }),
    }
  }

const fieldChanged =
  (table: string, change: (text: string) => string, left: LabelsLeft) =>
  (field: Node): Node => {
    const name = String(field['name'])
    if (left.fields.has(`${table}.${name}`)) return field
    const shown = humanize(name)
    const named = change(shown)
    return {
      ...(mapTexts(field, '', change) as Node),
      ...(field['label'] === undefined && named !== shown ? { label: named } : {}),
    }
  }

/** The document with the words of one language changed, key by key. */
const withDictionary = (
  doc: Node,
  language: AppLanguage | undefined,
  change: (word: unknown, key: string) => unknown
): Node => {
  const { languages } = doc
  if (language === undefined || !isRecord(languages)) return doc
  const { translations } = languages
  if (!isRecord(translations)) return doc
  return {
    ...doc,
    languages: {
      ...languages,
      translations: mapRecord(translations, (words, code) =>
        code === language.code && isRecord(words) ? mapRecord(words, change) : words
      ),
    },
  }
}

const dictionaryOf = (doc: Node, code: string | undefined): Node => {
  const translations = isRecord(doc['languages']) ? doc['languages']['translations'] : undefined
  const words = isRecord(translations) && code !== undefined ? translations[code] : undefined
  return isRecord(words) ? words : {}
}

/** The document with a word changed in every label of `language`, and how many longer texts still say it. */
export const changeLabels = (
  doc: Node,
  language: AppLanguage | undefined,
  word: WordChange,
  left: LabelsLeft
): { readonly doc: Node; readonly longer: number } => {
  const changed = (text: string): ChangedText => changeWord(text, word)
  const change = (text: string): string => changed(text).text
  const spoken = withDictionary(doc, language, (text, key) =>
    typeof text === 'string' && !left.keys.has(key) ? change(text) : text
  )
  const isInPlace = language === undefined || language.isDefault
  const next = isInPlace
    ? mapRecord(spoken, (part, key) =>
        key === 'tables'
          ? mapList(part, tableChanged(change, left))
          : PARTS_SHOWN.has(key)
            ? mapTexts(part, '', change)
            : part
      )
    : spoken
  const texts = [
    ...Object.values(dictionaryOf(doc, language?.code)),
    ...(isInPlace ? [...PARTS_SHOWN].flatMap((part) => textsIn(doc[part])) : []),
  ]
  return {
    doc: next,
    longer: texts.filter((text) => typeof text === 'string' && changed(text).isLeft).length,
  }
}

/** A kind of thing, or one of its details, by stored name. */
interface LabelPlace {
  readonly table: string
  readonly field?: string
}

/** The table a node is about: its own source, or the one its form fills, else the one around it. */
const tableOf = (node: Node, around: string | undefined): string | undefined => {
  const source = isRecord(node['dataSource']) ? node['dataSource']['table'] : undefined
  const filled = isRecord(node['submitTo']) ? node['submitTo']['table'] : undefined
  return typeof source === 'string' ? source : typeof filled === 'string' ? filled : around
}

/** `node` with each mapping under it changed, told the table it is about. */
const mapNodes = (
  node: unknown,
  table: string | undefined,
  change: (node: Node, table: string | undefined) => Node
): unknown => {
  if (Array.isArray(node)) return node.map((item: unknown) => mapNodes(item, table, change))
  if (!isRecord(node)) return node
  const about = tableOf(node, table)
  return change(
    mapRecord(node, (value) => mapNodes(value, about, change)),
    about
  )
}

/** The document with the thing at `place` changed. */
const withNamed = (doc: Node, place: LabelPlace, change: (node: Node) => Node): Node => ({
  ...doc,
  tables: mapList(doc['tables'], (table) => {
    if (table['name'] !== place.table) return table
    if (place.field === undefined) return change(table)
    return {
      ...table,
      fields: mapList(table['fields'], (field) =>
        field['name'] === place.field ? change(field) : field
      ),
    }
  }),
})

/** The document with each column and form question of the detail at `place` changed. */
const withHeads = (doc: Node, { table, field }: LabelPlace, change: (node: Node) => Node): Node =>
  field === undefined
    ? doc
    : mapRecord(doc, (part, key) =>
        key !== 'tables' && PARTS_SHOWN.has(key)
          ? mapNodes(part, undefined, (node, about) =>
              about === table && (node['field'] === field || node['column'] === field)
                ? change(node)
                : node
            )
          : part
      )

/** How often `text` is written in `node`. */
const countOf = (node: unknown, text: string): number => {
  if (node === text) return 1
  if (typeof node !== 'object' || node === null) return 0
  return Object.values(node).reduce((sum: number, each) => sum + countOf(each, text), 0)
}

/** One label to change: whose, the property holding it, as written, what it shows now, and what it will. */
interface OwnLabel {
  readonly place: LabelPlace
  readonly property: 'label' | 'labelPlural'
  readonly written: unknown
  readonly shown: string
  readonly to: string
}

const keyOf = (written: unknown): string | undefined =>
  typeof written === 'string' ? /^\$t:([\w.-]+)$/.exec(written)?.[1] : undefined

/** A key like `key` no language has a word under. */
const freeKey = (doc: Node, key: string): string => {
  const translations = isRecord(doc['languages']) ? doc['languages']['translations'] : undefined
  const taken = new Set(
    Object.values(isRecord(translations) ? translations : {}).flatMap((words) =>
      isRecord(words) ? Object.keys(words) : []
    )
  )
  const candidates = Array.from({ length: taken.size + 1 }, (_, index) => `${key}-${index + 2}`)
  return candidates.find((candidate) => !taken.has(candidate)) ?? `${key}-2`
}

/** The document with every language's word for `key` also under `copy`. */
const withKeyCopied = (doc: Node, key: string, copy: string): Node => {
  const { languages } = doc
  if (!isRecord(languages) || !isRecord(languages['translations'])) return doc
  return {
    ...doc,
    languages: {
      ...languages,
      translations: mapRecord(languages['translations'], (words) =>
        isRecord(words) && words[key] !== undefined ? { ...words, [copy]: words[key] } : words
      ),
    },
  }
}

/**
 * The document with the label of one thing changed, and of what heads it with
 * the same word. A word under a key is changed in its language's own words; one
 * that other things use too is first given a key of its own, so they keep it.
 */
export const changeOwnLabel = (
  doc: Node,
  language: AppLanguage | undefined,
  label: OwnLabel
): Node => {
  const { place, property, written, shown, to } = label
  const read = wordReaderIn(doc, language)
  const isHeaded = (node: Node): boolean =>
    (written !== undefined && node[property] === written) ||
    read(node[property])?.toLowerCase() === shown.toLowerCase()
  const relabel = (given: Node, now: unknown): Node =>
    withHeads(
      withNamed(given, place, (node) => ({ ...node, [property]: now })),
      place,
      (node) => (isHeaded(node) ? { ...node, [property]: now } : node)
    )
  const key = keyOf(written)
  if (key === undefined) return relabel(doc, to)
  const say = (given: Node, name: string): Node =>
    withDictionary(given, language, (word, each) => (each === name ? to : word))
  const isShared = countOf(relabel(doc, undefined), `$t:${key}`) > 0
  if (!isShared) return say(relabel(doc, `$t:${key}`), key)
  const copy = freeKey(doc, key)
  return say(relabel(withKeyCopied(doc, key, copy), `$t:${copy}`), copy)
}

/** Every key of words a text under `node` names. */
const keysNamed = (node: unknown): readonly string[] => {
  if (typeof node === 'string')
    return [...node.matchAll(/\$t:([\w.-]+)/g)].flatMap(([, key]) => key ?? [])
  return typeof node === 'object' && node !== null ? Object.values(node).flatMap(keysNamed) : []
}

/** The document without the words only `removed`, already out of it, showed. */
export const withoutUnreadWords = (doc: Node, removed: unknown): Node => {
  const { languages, ...rest } = doc
  if (!isRecord(languages) || !isRecord(languages['translations'])) return doc
  const read = keysNamed(rest)
  // A key put together as the page is drawn (`$t:kind.$kind`) reads every key it may become.
  const isRead = (key: string): boolean =>
    read.some((each) => each === key || (each.endsWith('.') && key.startsWith(each)))
  const unread = new Set(keysNamed(removed).filter((key) => !isRead(key)))
  if (unread.size === 0) return doc
  return {
    ...doc,
    languages: {
      ...languages,
      translations: mapRecord(languages['translations'], (words) =>
        isRecord(words)
          ? Object.fromEntries(Object.entries(words).filter(([key]) => !unread.has(key)))
          : words
      ),
    },
  }
}
