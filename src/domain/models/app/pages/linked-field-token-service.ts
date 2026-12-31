/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `$record.<link>.<field>`: a token naming a field of the record a link points
 * at. A link holds that record's id and no other field, so the token stands for
 * nothing. A page is drawn with such a token replaced by one that prints
 * nothing ({@link withoutLinkedFieldTokens}), and its author is told to declare
 * a lookup (`linked-field-token-validation.ts`).
 *
 * Only a token whose two words are declared is one: a relationship field of the
 * table the record comes from, then a field of the table it links. Any other
 * word after a dot is text (`$record.title.pdf`) or a key of the value itself
 * (`$record.address.city`, `$record.photo.name`), and is left as written.
 *
 * The table is the one the nearest binding names. A row endpoint, and a
 * `repeat` that does not name its element, give `$record` another record, whose
 * keys no table declares: nothing under them is read.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { referencedTemplateName } from './component-places-service'

type Node = Readonly<Record<string, unknown>>

/** The table a record is read from, through one of its views or not. */
export interface TokenBinding {
  readonly table: string
  readonly view?: string
}

/** One token naming a field through a link, and where it is written. */
export interface LinkedFieldToken {
  /** Its place, spelled `components[2].content`. */
  readonly path: string
  readonly token: string
  readonly binding: TokenBinding
  readonly link: string
  readonly relatedTable: string
  readonly field: string
}

/** What a walk reads beside the tree: the tables, the route's parameters, the templates a node may place. */
export interface TokenContext {
  readonly tables: unknown
  readonly params?: Readonly<Record<string, string>>
  readonly templates?: unknown
}

/**
 * A record token with a word after its field, and what follows it. An escaped
 * token is text. One static literal; the field charset is the substituter's.
 */
const TOKEN_WITH_PATH = /(?<!\\)\$record\.(\w+)\.(\w+)(?:\.\w+)*/g

/**
 * A token of the substituter's grammar that no record can fill: a field name
 * starts with a letter. It is drawn as a field the record does not hold.
 */
const EMPTY_TOKEN = '$record._'

/** Each table's fields by name, a relationship with the table it links. */
type DeclaredFields = ReadonlyMap<string, ReadonlyMap<string, string | undefined>>

const nodesIn = (value: unknown): readonly Node[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

const declaredFieldsOf = (tables: unknown): DeclaredFields =>
  new Map(
    nodesIn(tables).map((table) => [
      String(table['name']),
      new Map(
        nodesIn(table['fields']).map((field) => [
          String(field['name']),
          field['type'] === 'relationship' && typeof field['relatedTable'] === 'string'
            ? field['relatedTable']
            : undefined,
        ])
      ),
    ])
  )

/** A record token with a word after its field, and the records it may be read from, nearest first. */
interface Candidate {
  readonly path: string
  readonly token: string
  readonly link: string
  readonly field: string
  readonly bindings: readonly TokenBinding[]
}

interface Walk {
  readonly params: Readonly<Record<string, string>>
  readonly templates: readonly Node[]
}

/** `$record.<field>.raw` is the stored value of the field itself, whatever its table links. */
const STORED_VALUE = 'raw'

/** Where a string stands: its place, the records it may name (nearest first), the templates around it. */
interface Place {
  readonly path: string
  readonly bindings: readonly TokenBinding[]
  readonly within: readonly string[]
}

const ROUTE_PARAM = /^\$param\.(\w+)$/

/** The binding `source` declares: a table, a row endpoint (`'other'`), or none. */
const bindingIn = (source: unknown, params: Walk['params']): TokenBinding | 'other' | undefined => {
  if (!isRecord(source)) return undefined
  const { table, view } = source
  if (typeof table !== 'string') return 'other'
  const param = ROUTE_PARAM.exec(table)?.[1]
  const name = param === undefined ? table : params[param]
  if (name === undefined) return 'other'
  return { table: name, ...(typeof view === 'string' && { view }) }
}

/** The keys that hold a binding: what they name of `$record` is the record around the node. */
const BINDING_KEYS: ReadonlySet<string> = new Set(['dataSource', 'collection'])

const repeatsUnnamed = ({ repeat }: Node): boolean =>
  isRecord(repeat) && typeof repeat['as'] !== 'string'

/** The records `$record` may name under `key` of `node`. */
const bindingsUnder = (
  node: Node,
  key: string,
  around: readonly TokenBinding[],
  { params }: Walk
): readonly TokenBinding[] => {
  if (BINDING_KEYS.has(key)) return around
  if (key === 'contentFrom' || (key === 'children' && repeatsUnnamed(node))) return []
  const own = bindingIn(node['dataSource'], params) ?? bindingIn(node['collection'], params)
  if (own === undefined) return around
  return own === 'other' ? [] : [own, ...around]
}

const candidatesOf = (text: string, { path, bindings }: Place): readonly Candidate[] =>
  bindings.length === 0 || !text.includes('$record.')
    ? []
    : [...text.matchAll(TOKEN_WITH_PATH)].map(([token, link = '', field = '']) => ({
        path,
        token,
        link,
        field,
        bindings,
      }))

const candidatesUnder = (value: unknown, place: Place, walk: Walk): readonly Candidate[] => {
  if (typeof value === 'string') return candidatesOf(value, place)
  if (Array.isArray(value)) {
    return value.flatMap((entry: unknown, index) =>
      candidatesUnder(entry, { ...place, path: `${place.path}[${String(index)}]` }, walk)
    )
  }
  if (!isRecord(value)) return []
  const own = Object.entries(value).flatMap(([key, child]) =>
    candidatesUnder(
      child,
      {
        ...place,
        path: place.path === '' ? key : `${place.path}.${key}`,
        bindings: bindingsUnder(value, key, place.bindings, walk),
      },
      walk
    )
  )
  return [...own, ...candidatesOfTemplate(value, place, walk)]
}

/** The candidates of the template `node` places, read where it is placed. */
const candidatesOfTemplate = (node: Node, place: Place, walk: Walk): readonly Candidate[] => {
  const name = referencedTemplateName(node)
  if (name === undefined || place.within.includes(name)) return []
  const index = walk.templates.findIndex((template) => template['name'] === name)
  if (index < 0) return []
  return candidatesUnder(
    walk.templates[index],
    { ...place, path: `components[${String(index)}]`, within: [...place.within, name] },
    walk
  )
}

/** The candidate as a token naming a field through a link of the nearest table declaring its first word. */
const linkedFieldToken = (
  { bindings, ...candidate }: Candidate,
  declared: DeclaredFields
): readonly LinkedFieldToken[] => {
  const { link, field } = candidate
  if (field === STORED_VALUE) return []
  const binding = bindings.find(({ table }) => declared.get(table)?.has(link) === true)
  const relatedTable = binding && declared.get(binding.table)?.get(link)
  return binding !== undefined &&
    relatedTable !== undefined &&
    declared.get(relatedTable)?.has(field) === true
    ? [{ ...candidate, binding, relatedTable }]
    : []
}

/** Every token of `page` naming a field through a link, in the order they are written. */
export const linkedFieldTokensIn = (
  page: unknown,
  { tables, params = {}, templates }: TokenContext
): readonly LinkedFieldToken[] => {
  const candidates = candidatesUnder(
    page,
    { path: '', bindings: [], within: [] },
    { params, templates: nodesIn(templates) }
  )
  // Most pages hold no such token: the tables are then not read.
  if (candidates.length === 0) return []
  const declared = declaredFieldsOf(tables)
  return candidates.flatMap((candidate) => linkedFieldToken(candidate, declared))
}

type TokensByPath = ReadonlyMap<string, ReadonlySet<string>>

const emptiedUnder = (value: unknown, path: string, tokens: TokensByPath): unknown => {
  if (typeof value === 'string') {
    const here = tokens.get(path)
    return here === undefined
      ? value
      : value.replace(TOKEN_WITH_PATH, (token) => (here.has(token) ? EMPTY_TOKEN : token))
  }
  if (Array.isArray(value)) {
    const entries = value.map((entry: unknown, index) =>
      emptiedUnder(entry, `${path}[${String(index)}]`, tokens)
    )
    return entries.every((entry, index) => entry === value[index]) ? value : entries
  }
  if (!isRecord(value)) return value
  const changed = Object.entries(value).flatMap(([key, child]) => {
    const emptied = emptiedUnder(child, path === '' ? key : `${path}.${key}`, tokens)
    return emptied === child ? [] : [[key, emptied] as const]
  })
  return changed.length === 0 ? value : { ...value, ...Object.fromEntries(changed) }
}

/**
 * `page` with each of `tokens` ({@link linkedFieldTokensIn}) replaced where it
 * is written by a token that prints nothing. The words around it stay, the
 * other candidates of a fallback chain are still read, and a filter comparing
 * with it matches no row, as with any field a record leaves empty.
 */
export const withoutLinkedFieldTokens = <P>(page: P, tokens: readonly LinkedFieldToken[]): P => {
  if (tokens.length === 0) return page
  const byPath = Map.groupBy(tokens, ({ path }) => path)
  return emptiedUnder(
    page,
    '',
    new Map([...byPath].map(([path, held]) => [path, new Set(held.map(({ token }) => token))]))
  ) as P
}
