/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a detail just added shows.
 *
 * A list, a record sheet or a form that names the details of its kind of thing
 * one by one does not show a new one by itself: it is added there, after the
 * last detail named. In an app people sign in to, what a visitor sees does not
 * grow by itself: a form anyone can open, and a page anyone can open that shows
 * records anyone can read, are left as they are and the answer names them.
 *
 * Read and changed on the parsed document, whatever file each part is kept in.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isOpenToEveryone, toPermissionValue } from './auth/permission-evaluation'

type Raw = Readonly<Record<string, unknown>>

/** The detail added, and what decides where it can show. */
export interface NewDetail {
  readonly table: string
  readonly field: string
  readonly type: string
  /** Never shown once written: only a form asks for it. */
  readonly isSecret: boolean
  /** Filled by the app: no form asks for it. */
  readonly isFilledByApp: boolean
}

/** What names the details of a kind of thing one by one. */
type PlaceKind = 'list' | 'record sheet' | 'page form' | 'form'

/** One place, by the stored name of the page or the form that holds it. */
export interface DetailPlace {
  readonly kind: PlaceKind
  readonly screen: string
}

/** The document with the detail in it, where it now shows, and what was left as it is. */
export interface DetailShown {
  readonly doc: unknown
  readonly shown: readonly DetailPlace[]
  readonly leftAlone: readonly DetailPlace[]
}

interface Placed {
  readonly node: unknown
  readonly kinds: readonly PlaceKind[]
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const tableOf = (source: unknown): string | undefined =>
  isRecord(source) ? textOf(source['table']) : undefined

/** `list` with `entry` after the last one `isDetail` recognises; `undefined` when it names none. */
const afterLast = (
  list: unknown,
  entry: unknown,
  isDetail: (each: Raw) => boolean
): readonly unknown[] | undefined => {
  const entries = arrayOf(list)
  const last = entries.findLastIndex((each) => isRecord(each) && isDetail(each))
  return last === -1 ? undefined : entries.toSpliced(last + 1, 0, entry)
}

const namesColumn = (each: Raw): boolean => textOf(each['field']) !== undefined

const namesQuestion = (each: Raw): boolean =>
  each['kind'] === 'table-field' && textOf(each['column']) !== undefined

/** The last name `list` gives under `key`: the detail the new one comes after. */
const lastNamed = (list: unknown, key: 'field' | 'column'): string | undefined =>
  arrayOf(list)
    .flatMap((each) => (isRecord(each) ? (textOf(each[key]) ?? []) : []))
    .at(-1)

/** Parts of a form that list its questions by name: the new one joins the part of the one before it, else the last. */
const inParts = (parts: unknown, field: string, before: string | undefined): unknown => {
  const list = arrayOf(parts)
  const beside = list.findIndex(
    (part) => isRecord(part) && arrayOf(part['fields']).includes(before)
  )
  return list.map((part, index) =>
    isRecord(part) && index === (beside === -1 ? list.length - 1 : beside)
      ? { ...part, fields: [...arrayOf(part['fields']), field] }
      : part
  )
}

/** What a component holding `detail`'s kind of thing names its details in, with the new one. */
const ownKeys = (node: Raw, detail: NewDetail): ReadonlyArray<readonly [PlaceKind, Raw]> => {
  if (detail.isSecret || tableOf(node['dataSource']) !== detail.table) return []
  const { field, type } = detail
  const columns = afterLast(node['columns'], { field }, namesColumn)
  const lines = afterLast(
    node['recordFields'],
    { name: field, type },
    (each) => textOf(each['name']) !== undefined
  )
  const asked =
    node['type'] === 'form' && !detail.isFilledByApp
      ? afterLast(node['fields'], { field }, namesColumn)
      : undefined
  return [
    ...(columns === undefined ? [] : [['list', { columns }] as const]),
    ...(lines === undefined ? [] : [['record sheet', { recordFields: lines }] as const]),
    ...(asked === undefined
      ? []
      : [
          [
            'page form',
            {
              fields: asked,
              ...(Array.isArray(node['sections'])
                ? { sections: inParts(node['sections'], field, lastNamed(node['fields'], 'field')) }
                : {}),
            },
          ] as const,
        ]),
  ]
}

/** `node` with the detail in every list, record sheet and form of its kind of thing under it. */
const placeUnder = (node: unknown, detail: NewDetail): Placed => {
  if (Array.isArray(node)) {
    const placed = node.map((each) => placeUnder(each, detail))
    return { node: placed.map((each) => each.node), kinds: placed.flatMap((each) => each.kinds) }
  }
  if (!isRecord(node)) return { node, kinds: [] }
  const own = ownKeys(node, detail)
  const changed: Raw = Object.assign({}, ...own.map(([, keys]) => keys))
  const under = Object.entries(node).map(
    ([key, value]) =>
      [key, key in changed ? { node: changed[key], kinds: [] } : placeUnder(value, detail)] as const
  )
  return {
    node: Object.fromEntries(under.map(([key, placed]) => [key, placed.node])),
    kinds: [...own.map(([kind]) => kind), ...under.flatMap(([, placed]) => placed.kinds)],
  }
}

/** A form with one more question, or `undefined` when it does not ask the details of that kind of thing. */
const formAsking = (form: Raw, detail: NewDetail): Raw | undefined => {
  if (detail.isFilledByApp || tableOf(form['submitTo']) !== detail.table) return undefined
  const question = { kind: 'table-field', column: detail.field }
  const fields = afterLast(form['fields'], question, namesQuestion)
  if (fields === undefined) return undefined
  const before = lastNamed(form['fields'], 'column')
  const isGrouped = arrayOf(form['fieldGroups']).some(
    (group) => isRecord(group) && arrayOf(group['fields']).includes(before)
  )
  return {
    ...form,
    fields,
    ...(arrayOf(form['steps']).length > 0
      ? { steps: inParts(form['steps'], detail.field, before) }
      : {}),
    ...(isGrouped ? { fieldGroups: inParts(form['fieldGroups'], detail.field, before) } : {}),
  }
}

/** Whether anyone opens a page or a form: its `access` says so, or says nothing. */
export const isOpen = (access: unknown): boolean => {
  const rule = isRecord(access) ? access['require'] : access
  return rule === undefined || isOpenToEveryone(toPermissionValue(rule))
}

const nameOf = (part: unknown): string | undefined =>
  isRecord(part) ? textOf(part['name']) : undefined

/** The shared parts named under `node`, those they name in turn included. */
export const partsUsed = (
  node: unknown,
  shared: readonly unknown[],
  seen: readonly string[] = []
): readonly string[] => {
  if (Array.isArray(node))
    return node.reduce<readonly string[]>((known, each) => partsUsed(each, shared, known), seen)
  if (!isRecord(node)) return seen
  const placed = new Set([node['component'], node['$ref']])
  const added = shared.filter((part) => {
    const name = nameOf(part)
    return name !== undefined && placed.has(name) && !seen.includes(name)
  })
  const known = added.reduce<readonly string[]>(
    (all, part) => partsUsed(part, shared, [...all, nameOf(part) ?? '']),
    seen
  )
  return Object.values(node).reduce<readonly string[]>(
    (all, value) => partsUsed(value, shared, all),
    known
  )
}

/** Whether anyone reads the records of a kind of thing. */
const isReadByAnyone = (doc: Raw, table: string): boolean => {
  const found = arrayOf(doc['tables']).find((each) => nameOf(each) === table)
  const rules = isRecord(found) ? found['permissions'] : undefined
  return isRecord(rules) && isOpenToEveryone(toPermissionValue(rules['read']))
}

const placesOn = (screen: string, kinds: readonly PlaceKind[]): readonly DetailPlace[] =>
  [...new Set(kinds)].map((kind) => ({ kind, screen }))

/** The pages of the app, each with the shared parts it wears. */
const placeInPages = (doc: Raw, detail: NewDetail, signIn: boolean): DetailShown => {
  const shared = arrayOf(doc['components'])
  const isKept = signIn && isReadByAnyone(doc, detail.table)
  const pages = arrayOf(doc['pages']).map((page) => ({
    page,
    name: nameOf(page) ?? '',
    isLeft: isKept && isRecord(page) && isOpen(page['access']),
    uses: partsUsed(page, shared),
    placed: placeUnder(page, detail),
  }))
  const parts = shared.map((part) => {
    const wearing = pages.filter(({ uses }) => uses.includes(nameOf(part) ?? ''))
    return {
      part,
      placed: placeUnder(part, detail),
      wearing,
      isLeft: wearing.some(({ isLeft }) => isLeft),
    }
  })
  const placesOf = (wanted: boolean): readonly DetailPlace[] => [
    ...pages
      .filter(({ isLeft }) => isLeft === wanted)
      .flatMap(({ name, placed }) => placesOn(name, placed.kinds)),
    ...parts
      .filter(({ isLeft }) => isLeft === wanted)
      .flatMap(({ placed, wearing }) =>
        wearing.flatMap(({ name }) => placesOn(name, placed.kinds))
      ),
  ]
  return {
    doc: {
      ...doc,
      ...(pages.length === 0
        ? {}
        : { pages: pages.map(({ page, isLeft, placed }) => (isLeft ? page : placed.node)) }),
      ...(parts.length === 0
        ? {}
        : { components: parts.map(({ part, isLeft, placed }) => (isLeft ? part : placed.node)) }),
    },
    shown: placesOf(false),
    leftAlone: placesOf(true),
  }
}

/** The forms of the app that ask the details of that kind of thing. */
const placeInForms = (doc: Raw, detail: NewDetail, signIn: boolean): DetailShown => {
  const forms = arrayOf(doc['forms']).map((form) => {
    const asking = isRecord(form) ? formAsking(form, detail) : undefined
    return {
      form,
      asking,
      isLeft: signIn && isRecord(form) && isOpen(form['access']),
      place: { kind: 'form', screen: nameOf(form) ?? '' } as const,
    }
  })
  const asked = forms.filter(({ asking }) => asking !== undefined)
  return {
    doc:
      forms.length === 0
        ? doc
        : {
            ...doc,
            forms: forms.map(({ form, asking, isLeft }) => (isLeft ? form : (asking ?? form))),
          },
    shown: asked.filter(({ isLeft }) => !isLeft).map(({ place }) => place),
    leftAlone: asked.filter(({ isLeft }) => isLeft).map(({ place }) => place),
  }
}

/**
 * The app with a new detail wherever the details of its kind of thing are named
 * one by one.
 *
 * @param doc - the app as parsed, the detail already in its kind of thing.
 * @param detail - the detail added.
 * @param signIn - whether people sign in to the app.
 */
export const showNewDetail = (doc: unknown, detail: NewDetail, signIn: boolean): DetailShown => {
  if (!isRecord(doc)) return { doc, shown: [], leftAlone: [] }
  const pages = placeInPages(doc, detail, signIn)
  const forms = placeInForms(isRecord(pages.doc) ? pages.doc : doc, detail, signIn)
  return {
    doc: forms.doc,
    shown: [...pages.shown, ...forms.shown],
    leftAlone: [...pages.leftAlone, ...forms.leftAlone],
  }
}

/** How many names of one sort an answer gives before it counts the rest. */
const NAMES_SAID = 3

const joined = (words: readonly string[]): string =>
  words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** "Home, Deals, Contacts and 4 more": the first names, each once, and the rest counted. */
export const firstNamed = (said: readonly string[]): string => {
  const names = [...new Set(said)]
  return names.length <= NAMES_SAID + 1
    ? joined(names)
    : `${names.slice(0, NAMES_SAID).join(', ')} and ${names.length - NAMES_SAID} more`
}

const namesIn = (places: readonly DetailPlace[], nameSaid: ScreenNames): string =>
  firstNamed(places.map((place) => nameSaid(place)))

/** The name a person knows a page or a form by. */
export type ScreenNames = (place: DetailPlace) => string

/** "It shows in the list on Companies and in the form New company. …", or nothing when no place is concerned. */
export const detailPlacesWords = (
  { shown, leftAlone }: Pick<DetailShown, 'shown' | 'leftAlone'>,
  nameSaid: ScreenNames
): string => {
  const said = (kind: PlaceKind, opening: string): readonly string[] => {
    const places = shown.filter((place) => place.kind === kind)
    return places.length === 0 ? [] : [`${opening} ${namesIn(places, nameSaid)}`]
  }
  const where = [
    ...said('list', 'in the list on'),
    ...said('record sheet', 'on the record sheet of'),
    ...said('page form', 'in the form on'),
    ...said('form', 'in the form'),
  ]
  const open = leftAlone.length === 0 ? '' : namesIn(leftAlone, nameSaid)
  return [
    where.length === 0 ? '' : ` It shows ${joined(where)}.`,
    open === '' ? '' : ` Anyone can open ${open}, so it was not added there.`,
  ].join('')
}
