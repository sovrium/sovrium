/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  childrenAt,
  deref,
  discriminatedBranches,
  normalise,
  type JsonSchemaNode,
} from '@/domain/kernel/config-parsing/json-schema-path'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { compactJson, fitsWithin, utf8Bytes } from '@/domain/kernel/format/answer-window'

/**
 * A node of the config's JSON Schema as a small model can read it: whole when
 * it fits one answer, with every `$ref` written out; otherwise its INDEX, the
 * node's own description and its children by config path, each with a short
 * description as far as they fit. And a search of the whole document by word,
 * answering config paths.
 *
 * No answer carries a `$ref`: a pointer into `$defs` is a part the caller
 * cannot reach by config path, so it is either written out or replaced by the
 * path segments that lead to it.
 *
 * Pure: the document is passed in.
 */

/** How deep a `$ref` chain is written out before the node is indexed instead. */
const MAX_EXPANSION_DEPTH = 24

type Expanded = { readonly value: unknown; readonly bytes: number } | undefined

const expandArray = (
  items: ReadonlyArray<unknown>,
  root: JsonSchemaNode,
  budget: number,
  refs: ReadonlyArray<string>
): Expanded =>
  items.reduce<Expanded>(
    (sum, item) => {
      if (sum === undefined) return undefined
      const one = expand(item, root, budget - sum.bytes, refs)
      if (one === undefined || sum.bytes + one.bytes + 1 > budget) return undefined
      return {
        value: [...(sum.value as ReadonlyArray<unknown>), one.value],
        bytes: sum.bytes + one.bytes + 1,
      }
    },
    { value: [], bytes: 2 }
  )

const expandRecord = (
  record: Readonly<Record<string, unknown>>,
  root: JsonSchemaNode,
  budget: number,
  refs: ReadonlyArray<string>
): Expanded =>
  Object.keys(record)
    .filter((key) => key !== '$ref' && key !== '$defs')
    .reduce<Expanded>(
      (sum, key) => {
        if (sum === undefined) return undefined
        const one = expand(record[key], root, budget - sum.bytes, refs)
        if (one === undefined) return undefined
        const bytes = sum.bytes + one.bytes + utf8Bytes(compactJson(key)) + 2
        if (bytes > budget) return undefined
        return { value: { ...(sum.value as object), [key]: one.value }, bytes }
      },
      { value: {}, bytes: 2 }
    )

/** `value` with every `$ref` written out, or `undefined` once over `budget` bytes. */
const expand = (
  value: unknown,
  root: JsonSchemaNode,
  budget: number,
  refs: ReadonlyArray<string>
): Expanded => {
  if (budget <= 0) return undefined
  if (Array.isArray(value)) return expandArray(value, root, budget, refs)
  if (!isRecord(value)) {
    const bytes = utf8Bytes(compactJson(value))
    return bytes <= budget ? { value, bytes } : undefined
  }
  const ref = value['$ref']
  if (typeof ref !== 'string') return expandRecord(value, root, budget, refs)
  // A cycle, or a chain too deep to be worth writing out: index it instead.
  if (refs.includes(ref) || refs.length >= MAX_EXPANSION_DEPTH) return undefined
  const target = deref(value, root)
  if (target === value) return undefined
  const merged = {
    ...target,
    ...Object.fromEntries(Object.entries(value).filter(([k]) => k !== '$ref')),
  }
  return expandRecord(merged, root, budget, [...refs, ref])
}

/** `node` with every `$ref` written out, when that fits `budget` bytes. */
export const expandSchemaWithin = (
  node: JsonSchemaNode,
  root: JsonSchemaNode,
  budget: number
): JsonSchemaNode | undefined => {
  const expanded = expand(node, root, budget, [])
  return expanded === undefined ? undefined : (expanded.value as JsonSchemaNode)
}

/** The first sentence of a text, at most `max` characters. */
export const firstSentence = (text: string, max: number): string => {
  const sentence = text.split(/(?<=\.)\s/u)[0] ?? text
  const characters = [...sentence]
  return characters.length <= max ? sentence : `${characters.slice(0, max - 1).join('')}…`
}

/** A node's own words: its description, else its title. */
const describe = (node: JsonSchemaNode, root: JsonSchemaNode): string => {
  const here = normalise(node, root)
  const text = here['description'] ?? here['title'] ?? node['description'] ?? node['title']
  return typeof text === 'string' ? text : ''
}

/** What kind of node this is, in a few words. */
const kindOf = (node: JsonSchemaNode, root: JsonSchemaNode): string => {
  const here = normalise(node, root)
  const items = isRecord(here['items']) ? normalise(here['items'], root) : undefined
  const element = items ?? here
  const branches = discriminatedBranches(element, root)
  const shape =
    branches.length > 0
      ? `one of ${String(branches.length)} kinds, told apart by \`type\``
      : typeof element['type'] === 'string'
        ? element['type']
        : 'value'
  return items === undefined ? shape : `list; each item: ${shape}`
}

/** One child of an index: its segment and a short description. */
interface IndexEntry {
  readonly segment: string
  readonly description: string
}

/** The children of a node by segment, each described. */
export const schemaChildren = (
  node: JsonSchemaNode,
  root: JsonSchemaNode
): ReadonlyArray<IndexEntry> =>
  childrenAt(node, root).map(([segment, child]) => ({
    segment,
    description: describe(child, root),
  }))

/** What an index answer is made of; the caller adds `partial`. */
export interface SchemaIndex {
  readonly path: string
  readonly kind: string
  readonly description: string
  readonly entries: ReadonlyArray<IndexEntry>
}

/** The index of `node`, the node the dotted `path` named. */
export const indexSchemaNode = (
  node: JsonSchemaNode,
  root: JsonSchemaNode,
  path: string
): SchemaIndex => ({
  path,
  kind: kindOf(node, root),
  description: firstSentence(describe(node, root), 240),
  entries: schemaChildren(node, root),
})

/** The description widths an index tries, widest first; `0` names the children alone. */
const DESCRIPTION_WIDTHS = [120, 80, 48, 24, 0] as const

/**
 * The children of an index as one object, `{ segment: description }`, with the
 * widest descriptions that let `build` fit `ceiling`; when even the bare names
 * do not fit, as many names as do, in order.
 */
export const fitIndexChildren = (
  entries: ReadonlyArray<IndexEntry>,
  build: (children: Readonly<Record<string, string>>, shown: number) => unknown,
  ceiling: number
): unknown => {
  const childrenAtWidth = (width: number, count: number): Readonly<Record<string, string>> =>
    Object.fromEntries(
      entries
        .slice(0, count)
        .map((entry) => [entry.segment, width === 0 ? '' : firstSentence(entry.description, width)])
    )
  const width = DESCRIPTION_WIDTHS.find((candidate) =>
    fitsWithin(build(childrenAtWidth(candidate, entries.length), entries.length), ceiling)
  )
  if (width !== undefined) return build(childrenAtWidth(width, entries.length), entries.length)
  const count = entries
    .map((_, index) => entries.length - index)
    .find((candidate) => fitsWithin(build(childrenAtWidth(0, candidate), candidate), ceiling))
  return build(childrenAtWidth(0, count ?? 0), count ?? 0)
}

/** One path the search found. */
export interface SchemaMatch {
  readonly path: string
  readonly description: string
}

/** How deep the search walks: deep enough for `tables.fields.currency.precision`. */
const SEARCH_DEPTH = 5

/** How many nodes the search visits at most, so a word never walks the whole tree for ever. */
const SEARCH_VISITS = 40_000

interface Visit {
  readonly path: string
  readonly segment: string
  readonly node: JsonSchemaNode
}

/** Every node down to {@link SEARCH_DEPTH}, shallow first, by config path. */
const walkBreadthFirst = (root: JsonSchemaNode): ReadonlyArray<Visit> => {
  const level = (
    frontier: ReadonlyArray<Visit>,
    depth: number,
    seen: ReadonlyArray<Visit>
  ): ReadonlyArray<Visit> => {
    if (frontier.length === 0 || depth >= SEARCH_DEPTH || seen.length >= SEARCH_VISITS) return seen
    const next = frontier.flatMap((visit) =>
      childrenAt(visit.node, root).map(([segment, child]) => ({
        path: visit.path === '' ? segment : `${visit.path}.${segment}`,
        segment,
        node: child,
      }))
    )
    return level(next, depth + 1, [...seen, ...next].slice(0, SEARCH_VISITS))
  }
  return level([{ path: '', segment: '', node: root }], 0, [])
}

/**
 * The config paths whose key or description holds `word`, in any letter case:
 * a key that IS the word first, then keys that hold it, then descriptions;
 * shallow paths first within each.
 */
export const searchSchema = (root: JsonSchemaNode, word: string): ReadonlyArray<SchemaMatch> => {
  const wanted = word.trim().toLowerCase()
  if (wanted === '') return []
  const ranked = walkBreadthFirst(root).flatMap((visit) => {
    const key = visit.segment.toLowerCase()
    const description = describe(visit.node, root)
    const rank =
      key === wanted
        ? 0
        : key.includes(wanted)
          ? 1
          : description.toLowerCase().includes(wanted)
            ? 2
            : 3
    return rank === 3 ? [] : [{ rank, path: visit.path, description }]
  })
  // Each path is visited once (a tree walk), so no match repeats.
  return [0, 1, 2].flatMap((rank) =>
    ranked
      .filter((match) => match.rank === rank)
      .map((match) => ({ path: match.path, description: match.description }))
  )
}
