/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where an app names a detail, and what for.
 *
 * A detail that is only listed or filled (a column, a line of a record, a
 * question of a form, a value an automation writes) can leave those places
 * with nothing else changing: they are LISTED. Anywhere else something is
 * worked out or decided from it (a formula, a rollup, a filter, a condition,
 * the order of a list, a sentence quoting it): there it is NEEDED, and so is
 * the last entry of a list or of what an action writes, which would be left
 * with nothing to do.
 *
 * Names are read in the kind of thing they belong to: a page's by the records
 * it shows, a step's by the table it acts on, a rollup's by the linked one.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import type { Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'

type Node = Readonly<Record<string, unknown>>

/** The detail looked for, by its stored names. */
export interface DetailName {
  readonly table: string
  readonly field: string
}

/** Every place naming a detail, but its own definition. */
export interface DetailUses {
  /** The entries that leave with it. */
  readonly listed: readonly Pointer[]
  /** The places that need it. */
  readonly needed: readonly Pointer[]
}

/** What the names and the expressions of a place are read in. */
interface Scope {
  readonly detail: DetailName
  /** The kind of thing whose details are named here. */
  readonly table: string | undefined
  /** The kind of thing `$record` is one of. */
  readonly record: string | undefined
  /** In an automation: whether it starts from a record of the detail's own kind, or only acts on one. */
  readonly run?: 'starts-from-it' | 'acts-on-it' | undefined
}

const NO_USE: DetailUses = { listed: [], needed: [] }

/** Lists of details shown, asked or watched: an entry leaves without the others changing. */
const LISTS = new Set([
  'columns',
  'fields',
  'recordFields',
  'items',
  'watchFields',
  'searchFields',
  'includeFields',
  'excludeFields',
])

/** Mappings of details to the values written in them. */
const FILLED = new Set(['data', 'values'])

/** Lists of such mappings, in an automation writing several records. */
const FILLED_LISTS = new Set(['items', 'records'])

/** Keys whose text names details as words of an expression. */
const EXPRESSIONS = new Set(['formula', 'check', 'code'])

/** The keys of a detail naming those of the kind of thing it links to. */
const ON_THE_LINKED = new Set([
  'relatedField',
  'displayField',
  'reciprocalField',
  'filter',
  'filters',
  'conditions',
  'sort',
])

/** Keys holding the name of a detail: what orders and groups, a booking's moments, a card's title. */
const NAMING_KEYS = new Set([
  'field',
  'column',
  'groupBy',
  'sortBy',
  'orderBy',
  'unique',
  'title',
  'subtitle',
  'start',
  'end',
  'rangeEnd',
  'seat',
  'status',
  'timezone',
  'predecessors',
  'email',
  'keepInPlace',
  'signedFile',
  'proofFile',
])

/** Mappings of a form whose values name details: the questions' columns, what fills them beforehand. */
const NAMING_MAPS = ['mapping', 'prefetch']

const isNamingKey = (key: string, at: Pointer): boolean =>
  NAMING_KEYS.has(key) ||
  NAMING_MAPS.some((map) => at.includes(map)) ||
  LISTS.has(key) ||
  /[a-z](?:Fields?|Column)$/.test(key)

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const tableIn = (value: unknown): string | undefined =>
  isRecord(value) ? textOf(value['table']) : undefined

const merged = (uses: readonly DetailUses[]): DetailUses => ({
  listed: uses.flatMap(({ listed }) => listed),
  needed: uses.flatMap(({ needed }) => needed),
})

const listedAt = (...listed: readonly Pointer[]): DetailUses => ({ listed, needed: [] })
const neededAt = (...needed: readonly Pointer[]): DetailUses => ({ listed: [], needed })

/** The key a place is under, the indexes of its lists left out. */
const keyOf = (at: Pointer): string =>
  at.findLast((step): step is string => typeof step === 'string') ?? ''

const wordsOf = (text: string): readonly string[] => text.match(/\w+/g) ?? []

/** The details `$record` quotes in a text. */
const quotedBy = (text: string): readonly string[] =>
  [...text.matchAll(/\$record\.(\w+)/g)].map((match) => match[1] ?? '')

/** The words between double braces, those of the record a run started from left out when it is another kind of thing. */
const bracedWords = (text: string, run: Scope['run']): readonly string[] =>
  [...text.matchAll(/\{\{([^}]*)\}\}/g)].flatMap((match) =>
    wordsOf(
      run === 'acts-on-it'
        ? (match[1] ?? '').replaceAll(/\btrigger(?:\.\w+)+/g, '')
        : (match[1] ?? '')
    )
  )

/** The words of an expression a text holds, read where the detail is one of those it can name. */
const expressionWords = (text: string, key: string, scope: Scope): readonly string[] => {
  const { detail, table, record, run } = scope
  const isRun = run !== undefined
  return [
    ...(EXPRESSIONS.has(key) && (isRun || table === detail.table) ? wordsOf(text) : []),
    ...(isRun || record === detail.table ? bracedWords(text, run) : []),
    ...(record === detail.table ? quotedBy(text) : []),
  ]
}

/** Whether a text works with the detail: by its name, or in an expression. */
const isNaming = (text: string, at: Pointer, scope: Scope): boolean =>
  (scope.table === scope.detail.table &&
    isNamingKey(keyOf(at), at) &&
    text === scope.detail.field) ||
  expressionWords(text, keyOf(at), scope).includes(scope.detail.field)

/** Whether an entry of a list stands for the detail: its name, or a column, a line or a question of it. */
const isEntryOf = (entry: unknown, key: string, { detail, record }: Scope): boolean => {
  const { field, table } = detail
  if (!isRecord(entry)) return entry === field
  return (
    entry['field'] === field ||
    entry['column'] === field ||
    (key === 'recordFields' && entry['name'] === field) ||
    (record === table && entry['detail'] === `$record.${field}`)
  )
}

/** A list of details: its entries for this one leave, unless nothing would be left. */
const usesInList = (list: readonly unknown[], at: Pointer, scope: Scope): DetailUses => {
  const key = keyOf(at)
  const isList = LISTS.has(key) && scope.table === scope.detail.table
  const own = isList
    ? list.flatMap((entry, index) => (isEntryOf(entry, key, scope) ? [index] : []))
    : []
  const others = list.flatMap((entry, index) =>
    own.includes(index) ? [] : [usesAt(entry, [...at, index], scope)]
  )
  if (own.length === 0) return merged(others)
  // The rules of a kind of thing about its details: with no rule left, the list of them leaves.
  if (own.length === list.length) return at.at(-2) === 'permissions' ? listedAt(at) : neededAt(at)
  return merged([listedAt(...own.map((index) => [...at, index])), ...others])
}

/** Whether a mapping gives details their values. */
const isFilled = (at: Pointer, scope: Scope): boolean =>
  scope.table === scope.detail.table &&
  (typeof at.at(-1) === 'string'
    ? FILLED.has(keyOf(at)) || (scope.run !== undefined && keyOf(at) === 'fields')
    : scope.run !== undefined && FILLED_LISTS.has(keyOf(at)))

/** The scope of what a part holds under `key`. */
const scopeUnder = (node: Node, key: string, scope: Scope): Scope => {
  const shown = tableIn(node['dataSource'])
  const inside = {
    ...scope,
    table:
      shown ??
      tableIn(node['submitTo']) ??
      textOf(node['table']) ??
      tableIn(node['props']) ??
      scope.table,
    record: shown ?? scope.record,
  }
  // What a list is narrowed by quotes the record around it, not one of its own.
  if (key === 'dataSource') return { ...inside, record: scope.record }
  return key === 'fields' ? { ...inside, table: tableIn(node['action']) ?? inside.table } : inside
}

const usesInNode = (node: Node, at: Pointer, scope: Scope): DetailUses => {
  const { field } = scope.detail
  const isOwn = isFilled(at, scope) && node[field] !== undefined
  const entries = Object.entries(node)
  if (isOwn && entries.length === 1) return neededAt(at)
  const uses = merged(
    entries.map(([key, value]) =>
      isOwn && key === field
        ? listedAt([...at, key])
        : usesAt(value, [...at, key], scopeUnder(node, key, scope))
    )
  )
  // Permissions that held nothing but the rule leave with it.
  const isRuleAlone =
    keyOf(at) === 'permissions' &&
    entries.length === 1 &&
    uses.listed.some((steps) => steps.length === at.length + 1)
  return isRuleAlone ? listedAt(at) : uses
}

const usesAt = (node: unknown, at: Pointer, scope: Scope): DetailUses => {
  if (typeof node === 'string') return isNaming(node, at, scope) ? neededAt(at) : NO_USE
  if (Array.isArray(node)) return usesInList(node, at, scope)
  return isRecord(node) ? usesInNode(node, at, scope) : NO_USE
}

/** The kind of thing a detail links to: its own link, or the one it reads through. */
const linkedBy = (field: Node, fields: readonly unknown[]): string | undefined => {
  const through = fields.find(
    (other) => isRecord(other) && other['name'] === field['relationshipField']
  )
  return (
    textOf(field['relatedTable']) ??
    (isRecord(through) ? textOf(through['relatedTable']) : undefined)
  )
}

/** The uses in one kind of thing: its details, and its rules, lists and constraints. */
const usesInTable = (table: Node, at: Pointer, detail: DetailName): DetailUses => {
  const name = textOf(table['name'])
  const scope: Scope = { detail, table: name, record: name }
  const fields = arrayOf(table['fields'])
  const inFields = fields.flatMap((field, index) => {
    if (!isRecord(field) || (name === detail.table && field['name'] === detail.field)) return []
    const linked = linkedBy(field, fields)
    return Object.entries(field).map(([key, value]) =>
      usesAt(value, [...at, 'fields', index, key], {
        ...scope,
        table: ON_THE_LINKED.has(key) ? linked : name,
      })
    )
  })
  const inRules = Object.entries(table)
    .filter(([key]) => key !== 'fields')
    .map(([key, value]) => usesAt(value, [...at, key], scope))
  return merged([...inFields, ...inRules])
}

/** Every kind of thing named under `node`. */
const tablesUnder = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(tablesUnder)
  if (!isRecord(node)) return []
  return [
    ...((textOf(node['table']) ?? '') ? [String(node['table'])] : []),
    ...Object.values(node).flatMap(tablesUnder),
  ]
}

/** The uses in one automation: none when it neither starts from that kind of thing nor acts on it. */
const usesInAutomation = (automation: unknown, at: Pointer, detail: DetailName): DetailUses => {
  if (!tablesUnder(automation).includes(detail.table)) return NO_USE
  const [startsFrom] = isRecord(automation) ? tablesUnder(automation['trigger']) : []
  const run = startsFrom === detail.table ? 'starts-from-it' : 'acts-on-it'
  return usesAt(automation, at, { detail, table: startsFrom, record: undefined, run })
}

/** Every place of a document that names a detail, its own definition left out. */
export const detailUsesIn = (doc: unknown, detail: DetailName): DetailUses => {
  if (!isRecord(doc)) return NO_USE
  // A kind of thing in a file of its own.
  if (doc['tables'] === undefined && doc['name'] === detail.table && doc['fields'] !== undefined)
    return usesInTable(doc, [], detail)
  const { tables, automations, ...rest } = doc
  return merged([
    ...arrayOf(tables).map((table, index) =>
      isRecord(table) ? usesInTable(table, ['tables', index], detail) : NO_USE
    ),
    usesAt(rest, [], { detail, table: undefined, record: undefined }),
    ...arrayOf(automations).map((automation, index) =>
      usesInAutomation(automation, ['automations', index], detail)
    ),
  ])
}
