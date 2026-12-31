/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A choice written with other capitals or accents, followed where the app names
 * it: the conditions testing its detail, what a button or an automation writes
 * in it, the menus and questions repeating its choices, and the comparisons of a
 * formula. It is the same choice, so none of them may be left with a spelling no
 * record holds any more. The places are those the detail is used in
 * (`edit-operation-detail-uses-service.ts`), and the menus filtering a list of
 * its kind by it. Pure: a new document, the one given left as it is.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { valueAt, type Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { detailUsesIn, type DetailName } from './edit-operation-detail-uses-service'

type Node = Readonly<Record<string, unknown>>

/** Each choice written otherwise, by its old spelling. */
export type Respelled = ReadonlyMap<string, string>

/** The keys of a condition, a menu or a board that hold choices of the detail it is about. */
const HOLDS_CHOICES: ReadonlySet<string> = new Set([
  ...['value', 'values', 'eq', 'neq', 'in', 'notIn', 'equals', 'notEquals'],
  ...['default', 'defaultValue', 'collapsed'],
])

/** What holds an expression comparing details. */
const EXPRESSIONS: ReadonlySet<unknown> = new Set(['formula', 'check', 'code'])

/** A choice, or a list of them, in the new spelling. */
const respell = (value: unknown, words: Respelled): unknown => {
  if (typeof value === 'string') return words.get(value) ?? value
  return Array.isArray(value) ? value.map((each: unknown) => respell(each, words)) : value
}

/** One choice of a menu: its value, and its label when it repeats the value. */
const respellOption = (option: unknown, words: Respelled): unknown =>
  isRecord(option)
    ? {
        ...option,
        value: respell(option['value'], words),
        ...(option['label'] === undefined ? {} : { label: respell(option['label'], words) }),
      }
    : respell(option, words)

/** `node`, about the detail, with the choices it holds respelled; what is under it about another detail is left. */
const respellIn = (node: Node, words: Respelled): Node =>
  Object.fromEntries(
    Object.entries(node).map(([key, value]) => {
      if (HOLDS_CHOICES.has(key)) return [key, respell(value, words)]
      if (key === 'options')
        return [key, Array.isArray(value) ? value.map((each) => respellOption(each, words)) : value]
      if (key === 'columnWidths' && isRecord(value))
        return [
          key,
          Object.fromEntries(
            Object.entries(value).map(([choice, width]) => [words.get(choice) ?? choice, width])
          ),
        ]
      return [key, respellUnder(value, words)]
    })
  )

const respellUnder = (value: unknown, words: Respelled): unknown => {
  if (Array.isArray(value)) return value.map((each) => respellUnder(each, words))
  if (!isRecord(value) || value['field'] !== undefined || value['column'] !== undefined)
    return value
  return respellIn(value, words)
}

/** The comparisons of `field` in an expression, `stage = 'Won'` or `stage IN ('Won', 'Lost')`, respelled. */
const respellComparisons = (text: string, field: string, words: Respelled): string => {
  const quoted = (part: string): string =>
    part.replace(/(['"])(.*?)\1/g, (all, mark: string, choice: string) =>
      words.has(choice) ? `${mark}${words.get(choice) ?? choice}${mark}` : all
    )
  const compared = new RegExp(
    String.raw`\b${field}\s*(?:(?:[=!]==?|=|<>)\s*(?:'[^']*'|"[^"]*")|(?:NOT\s+)?IN\s*\([^)]*\))`,
    'gi'
  )
  return text.replace(compared, quoted)
}

/** `node` with what is at `steps` changed. */
export const changedAt = (
  node: unknown,
  steps: Pointer,
  change: (value: unknown) => unknown
): unknown => {
  const [step, ...rest] = steps
  if (step === undefined) return change(node)
  if (Array.isArray(node))
    return node.map((each: unknown, index) =>
      index === step ? changedAt(each, rest, change) : each
    )
  if (!isRecord(node) || node[step] === undefined) return node
  return { ...node, [step]: changedAt(node[step], rest, change) }
}

/** What a use of the detail holds of its choices: where, and how it is respelled. */
interface Followed {
  readonly at: Pointer
  readonly change: (value: unknown) => unknown
}

const inNode =
  (words: Respelled) =>
  (node: unknown): unknown =>
    isRecord(node) ? respellIn(node, words) : node

/** The places around one use of `field`. */
const followedAt = (
  doc: unknown,
  use: Pointer,
  field: string,
  words: Respelled
): readonly Followed[] => {
  const last = use.at(-1)
  const used = valueAt(doc, use)
  // What a button or an automation writes: the value itself, or the mapping holding nothing else.
  if (last === field) return [{ at: use, change: (value) => respell(value, words) }]
  if (isRecord(used) && used[field] !== undefined)
    return [{ at: [...use, field], change: (value) => respell(value, words) }]
  if (isRecord(used)) return [{ at: use, change: inNode(words) }]
  if (EXPRESSIONS.has(last))
    return [{ at: use, change: (text) => respellComparisons(String(text), field, words) }]
  if (last !== 'field' && last !== 'column') return []
  const about = use.slice(0, -1)
  // A board's columns are the choices: so is what happens when a card is dropped in one.
  const beside = about.at(-1) === 'kanbanGroupBy' ? [[...about.slice(0, -1), 'drag']] : []
  return [about, ...beside].map((at) => ({ at, change: inNode(words) }))
}

/** Every mapping under `node`, with the steps to it. */
const nodesUnder = (
  node: unknown,
  at: Pointer
): readonly { readonly at: Pointer; readonly node: Node }[] => {
  if (Array.isArray(node)) return node.flatMap((each, index) => nodesUnder(each, [...at, index]))
  if (!isRecord(node)) return []
  return [
    { at, node },
    ...Object.entries(node).flatMap(([key, value]) => nodesUnder(value, [...at, key])),
  ]
}

/** What a list listens to, or a menu speaks on: the name in `bindTo`. */
const channelOf = (binding: unknown): string | undefined => {
  if (!isRecord(binding)) return undefined
  const { bindTo } = binding
  return typeof bindTo === 'string' ? bindTo : undefined
}

/** A list listening to a channel: which, and the kind of thing it shows. */
interface Listener {
  readonly channel: string
  readonly table: unknown
}

const listenersIn = (part: unknown): readonly Listener[] =>
  nodesUnder(part, []).flatMap(({ node: { dataSource } }) => {
    const channel = channelOf(dataSource)
    return channel === undefined || !isRecord(dataSource)
      ? []
      : [{ channel, table: dataSource['table'] }]
  })

/**
 * The menus that narrow a list of the detail's kind by it. A channel is heard
 * on its own page; one nothing hears there is heard by a part the page shares.
 */
export const menusIn = (doc: Node, { table, field }: DetailName): readonly Pointer[] => {
  const shared = listenersIn([doc['pages'], doc['components']])
  return ['pages', 'components'].flatMap((key) =>
    arrayOf(doc[key]).flatMap((part, index) => {
      const near = listenersIn(part)
      return nodesUnder(part, [key, index]).flatMap(({ at, node: { publishes } }) => {
        if (!isRecord(publishes) || publishes['field'] !== field) return []
        const onChannel = ({ channel }: Listener): boolean => channel === channelOf(publishes)
        const heard = near.some(onChannel) ? near : shared
        return heard.some((each) => onChannel(each) && each.table === table) ? [at] : []
      })
    })
  )
}

/** `doc` with each choice of `detail` in `words` written as it now is wherever the app names it. */
export const followRespelled = (doc: unknown, detail: DetailName, words: Respelled): unknown => {
  if (words.size === 0 || !isRecord(doc)) return doc
  const { listed, needed } = detailUsesIn(doc, detail)
  return [
    ...[...listed, ...needed].flatMap((use) => followedAt(doc, use, detail.field, words)),
    ...menusIn(doc, detail).map((at) => ({ at, change: inNode(words) })),
  ].reduce<unknown>((current, { at, change }) => changedAt(current, at, change), doc)
}
