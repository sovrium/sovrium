/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pages and forms of an app as an edit operation sees them: what each one
 * shows, and every word the app calls it by, in each of its languages.
 *
 * A person knows a page by its line in the menu, the title of its tab or the
 * heading at its top, never by the name it is stored under, so the first of
 * these that has a word is what an answer calls it.
 */

import { humanize } from './edit-operation-app-words-service'
import type { AppShownWordsReader } from './edit-operation-app-words-service'
import type { NameTiers } from './edit-operation-said-name-service'

/** A page or a form, and the kinds of thing it shows. */
export interface ScreenPart {
  readonly name: string
  readonly path: string
  readonly display: string
  /** Every word the app shows for it: what it is called, its menu lines, its title, its headings. */
  readonly shown: NameTiers
  /** Table name → the fields it shows, `'all'` when every one. */
  readonly shows: ReadonlyMap<string, readonly string[] | 'all'>
  /** Its top-level components as written; none for a form. */
  readonly components: readonly unknown[]
  /** The page as the file holds it, for an operation that rewrites it whole. */
  readonly raw: Readonly<Record<string, unknown>>
}

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

const nodes = (value: unknown): readonly Node[] =>
  Array.isArray(value) ? value.filter(isNode) : []

/** Every mapping under `value`, itself first. */
const nodesUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesUnder)
  return isNode(value) ? [value, ...Object.values(value).flatMap(nodesUnder)] : []
}

const FIELD_KEYS = new Set(['field', 'dateField', 'endDateField', 'labelField', 'column'])

/** Every field name a component subtree mentions. */
const fieldsMentioned = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(fieldsMentioned)
  if (!isNode(node)) return []
  return Object.entries(node).flatMap(([key, value]) =>
    FIELD_KEYS.has(key) && typeof value === 'string' ? [value] : fieldsMentioned(value)
  )
}

/** Each table a component tree shows, with the fields it names (`'all'` for none named). */
const tablesShown = (
  node: unknown
): ReadonlyArray<readonly [string, readonly string[] | 'all']> => {
  if (Array.isArray(node)) return node.flatMap(tablesShown)
  if (!isNode(node)) return []
  const source = isNode(node['dataSource']) ? text(node['dataSource']['table']) : undefined
  if (source !== undefined) {
    const named = fieldsMentioned(node)
    return [[source, named.length === 0 ? 'all' : named]]
  }
  return Object.values(node).flatMap(tablesShown)
}

/** The lines of the app's menus: the label of each entry, by the address it opens. */
const menuLinesOf = (root: Node): ReadonlyMap<string, readonly unknown[]> =>
  nodesUnder([root['pages'], root['components']]).reduce<ReadonlyMap<string, readonly unknown[]>>(
    (lines, { label, href, type }) =>
      typeof href === 'string' && typeof label === 'string' && type === undefined
        ? new Map([...lines, [href, [...(lines.get(href) ?? []), label]]])
        : lines,
    new Map()
  )

/** A text naming what a component is given (`$heading`), as the page gives it. */
const givenText = (content: unknown, vars: unknown): unknown => {
  const name = /^\$(\w+)$/.exec(text(content) ?? '')?.[1]
  return name !== undefined && isNode(vars) && name in vars ? vars[name] : content
}

/** The main headings of a page, those of the shared components it places included. */
const headingsOf = (page: Node, shared: readonly Node[]): readonly unknown[] =>
  nodesUnder(page['components']).flatMap((node) => {
    const placed = shared.find((each) => each['name'] === node['component'])
    return [
      ...(node['element'] === 'h1' ? [node['content']] : []),
      ...nodesUnder(node['component'] === undefined ? undefined : placed)
        .filter((each) => each['element'] === 'h1')
        .map((each) => givenText(each['content'], node['vars'])),
    ]
  })

/** A tab's title says the page, then the app: "Clients · Atelier Lune" is also Clients. */
const beforeSeparator = (title: string): readonly string[] => {
  const [first = ''] = title.split(/\s+[·|–—-]\s+/)
  return first === '' || first === title ? [title] : [first, title]
}

/** What the engine fills in when the page is read (`$record.name`) is no name of it. */
const isWorded = (word: string): boolean => !/[$]|\{\{/.test(word)

/** A name's tiers, and the first word in them: what an answer calls the thing. */
const called = (
  tiers: NameTiers,
  stored: string
): { readonly display: string; readonly shown: NameTiers } => {
  const shown = tiers.map((words) => [...new Set(words.filter(isWorded))])
  const display = shown.find((words) => words.length > 0)?.[0] ?? humanize(stored)
  return { display, shown: [[display], ...shown] }
}

/** The pages of the app, and its forms, in the order the configuration declares them. */
export const readScreens = (
  root: Node,
  words: AppShownWordsReader
): { readonly pages: readonly ScreenPart[]; readonly forms: readonly ScreenPart[] } => {
  const menu = menuLinesOf(root)
  const shared = nodes(root['components'])
  const menuWords = (path: string) => (menu.get(path) ?? []).flatMap(words)
  const pages = nodes(root['pages']).flatMap((raw) => {
    const name = text(raw['name'])
    const path = text(raw['path'])
    if (name === undefined || path === undefined) return []
    const title = isNode(raw['meta']) ? raw['meta']['title'] : undefined
    const titles = words(title).flatMap(beforeSeparator)
    return [
      {
        name,
        path,
        ...called([menuWords(path), titles, headingsOf(raw, shared).flatMap(words)], name),
        shows: new Map(tablesShown(raw['components'])),
        components: Array.isArray(raw['components']) ? raw['components'] : [],
        raw,
      },
    ]
  })
  const forms = nodes(root['forms']).flatMap((raw) => {
    const name = text(raw['name'])
    if (name === undefined) return []
    const path = text(raw['path']) ?? `/forms/${name}`
    const table = isNode(raw['submitTo']) ? text(raw['submitTo']['table']) : undefined
    return [
      {
        name,
        path,
        ...called([words(raw['title']), menuWords(path)], name),
        shows: new Map(table === undefined ? [] : [[table, 'all' as const]]),
        components: [],
        raw,
      },
    ]
  })
  return { pages, forms }
}
