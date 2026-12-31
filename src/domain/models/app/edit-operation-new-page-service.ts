/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A page an operation adds, made a page of the app: it wears the frame the
 * other pages wear, says its title there and on its tab, and has a line in
 * their menu. An app whose pages share no frame gets the page alone.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { editToTree } from '@/domain/kernel/config-parsing/yaml-tree-edit'
import { isOpenToEveryone, toPermissionValue } from './auth/permission-evaluation'
import { appWordReaderOf, type AppLanguage } from './edit-operation-app-words-service'
import { withMenuLine } from './edit-operation-menu-service'
import {
  isWrittenByKey,
  untranslatedWords,
  withNewKeys,
  wordIn,
} from './edit-operation-new-words-service'
import { ownListLayout, pagesAbout } from './edit-operation-own-list-service'
import { pageFrameOf, shownInside, wearing } from './edit-operation-page-frame-service'
import { DEFAULT_LOGIN_PAGE } from './edit-operation-sign-in-service'
import { appendPageComponent, appendRootItems, setTableValue } from './edit-operation-yaml-service'
import type { EntityPart } from './edit-operation-app-parts-service'
import type { PlanInput } from './edit-operation-plan-service'

type Node = Readonly<Record<string, unknown>>

/** A page or a form to add. */
export interface NewPage {
  readonly slug: string
  /** Its title as a person reads it, in the language the app opens in. */
  readonly title: string
  /** Its title as the app already writes it, when it is a name of the app. */
  readonly written?: string | undefined
  /** The kind of thing it is about. */
  readonly table: string
  readonly forAnyone: boolean
  /** The one component of a page, or the form itself. */
  readonly shows: { readonly component: Node } | { readonly form: Node }
}

/** The app with a page added, and what the answer says of it. */
export interface PageAdded {
  readonly text: string
  /** " It opens from the menu." (" They open from the menu." of several), or nothing when the app has no menu to put it in. */
  readonly menu: string
  /** What is left to translate, or nothing. */
  readonly words: string
}

const ICONS: Readonly<Record<string, string>> = {
  kanban: 'kanban',
  'event-calendar': 'calendar',
  kpi: 'chart-column',
  chart: 'chart-column',
}

const iconOf = (shows: NewPage['shows']): string =>
  'form' in shows ? 'file-plus' : (ICONS[String(shows.component['type'])] ?? 'list')

const pagesOf = (doc: Node): readonly Node[] => arrayOf(doc['pages']).filter(isRecord)

const metaOf = (page: Node): Node => (isRecord(page['meta']) ? page['meta'] : {})

/** The one value `values` all hold, when more than half of `total` do. */
const sharedBy = (values: readonly unknown[], total: number): unknown => {
  const [first] = values
  return values.length * 2 > total && values.every((value) => value === first) ? first : undefined
}

/** What the tab of most pages says after its title (" · Atelier Lune"), or nothing. */
const tabEnding = (doc: Node): string => {
  const read = appWordReaderOf(doc)
  const titles = pagesOf(doc).flatMap((page) => read(metaOf(page)['title']) ?? [])
  const endings = titles.flatMap((title) => /\s[·|–—-]\s[^·|–—]+$/.exec(title)?.[0] ?? [])
  const most = [...new Set(endings)].find(
    (ending) => endings.filter((each) => each === ending).length * 2 > titles.length
  )
  return most ?? ''
}

/** Its title and its tab as the app writes its words, and the document holding them. */
const named = (doc: Node, page: NewPage) => {
  const titles = pagesOf(doc).flatMap((each) => metaOf(each)['title'] ?? [])
  const labels = arrayOf(doc['tables']).flatMap((each) =>
    isRecord(each) ? (each['labelPlural'] ?? each['label'] ?? []) : []
  )
  const ending = tabEnding(doc)
  const own = page.written ?? page.title
  const isOwn = own.startsWith('$t:')
  const plain = { doc, title: own, tab: `${page.title}${ending}`, words: '' }
  if (!isWrittenByKey(doc, titles.length > 0 ? titles : labels)) return plain
  const say = wordIn(doc, own, page.title)
  const keys = withNewKeys(doc, page.slug, {
    ...(isOwn ? {} : { title: say }),
    // A form has no tab of its own words: its title is what the tab says.
    ...('form' in page.shows
      ? {}
      : { tab: (language: AppLanguage) => `${say(language)}${ending}` }),
  })
  return {
    doc: keys.doc,
    title: keys.written['title'] ?? own,
    tab: keys.written['tab'] ?? plain.tab,
    words: isOwn ? '' : untranslatedWords(doc),
  }
}

/** The page as the app holds it: its address, who opens it, its tab, its frame and what it shows. */
const pageOf = (
  input: PlanInput,
  doc: Node,
  page: NewPage,
  {
    component,
    title,
    tab,
  }: { readonly component: Node; readonly title: string; readonly tab: string }
): Node => {
  const others = pagesOf(doc)
  const frame = pageFrameOf(doc, input.signIn && page.forAnyone)
  const titled = others.filter((each) => metaOf(each)['title'] !== undefined)
  const favicon = sharedBy(
    titled.map((each) => metaOf(each)['favicon']),
    others.length
  )
  const isTitled = frame !== undefined || titled.length * 2 > others.length
  const shown =
    component['type'] === 'table' ? { ...component, ...ownListLayout(doc, page.table) } : component
  return {
    name: page.slug,
    path: `/${page.slug}`,
    ...(page.forAnyone
      ? {}
      : {
          access: { require: 'authenticated', redirectTo: input.loginPage ?? DEFAULT_LOGIN_PAGE },
        }),
    ...(isTitled ? { meta: { title: tab, ...(favicon === undefined ? {} : { favicon }) } } : {}),
    components: frame === undefined ? [shown] : wearing(frame, title, [shown]),
  }
}

/** `text` with the page or the form at the end of its list, its title written as `names` has it. */
const withRootItem = (
  input: PlanInput,
  { text, doc }: { readonly text: string; readonly doc: Node },
  page: NewPage,
  names: { readonly title: string; readonly tab: string; readonly isInMenu: boolean }
): string | undefined => {
  const { shows } = page
  if (!('form' in shows))
    return appendRootItems(text, 'pages', [
      pageOf(input, doc, page, { ...names, component: shows.component }),
    ])
  // The words of a form that no menu leads to stay in the form.
  const form = names.isInMenu ? { ...shows.form, title: names.title } : shows.form
  return appendRootItems(text, 'forms', [form])
}

/**
 * `text` with one more page or form, belonging to the app. `undefined` when the
 * app is written in a way it cannot be placed in with certainty.
 */
export const withNewPage = (
  input: PlanInput,
  text: string,
  page: NewPage
): PageAdded | undefined => {
  const doc = readYaml(text)
  if (!isRecord(doc)) return undefined
  const names = named(doc, page)
  const line = withMenuLine(
    { components: names.doc['components'], pages: names.doc['pages'] },
    { label: names.title, href: `/${page.slug}`, icon: iconOf(page.shows) },
    pagesAbout(doc, page.table)
  )
  const isForm = 'form' in page.shows
  const added = withRootItem(input, { text, doc }, page, { ...names, isInMenu: line.isPlaced })
  if (added === undefined) return undefined
  if (!line.isPlaced && isForm) return { text: added, menu: '', words: '' }
  const next = line.isPlaced || names.doc !== doc ? withChanges(added, names.doc, line.node) : added
  const menu = line.isPlaced ? ' It opens from the menu.' : ''
  return next === undefined ? undefined : { text: next, menu, words: names.words }
}

/**
 * `text` with each of `pages` added in turn, and what the answer says of them
 * all. `undefined` when one of them cannot be placed with certainty.
 */
export const withNewPages = (
  input: PlanInput,
  text: string,
  pages: readonly NewPage[]
): PageAdded | undefined => {
  const added = pages.reduce<PageAdded | undefined>(
    (before, page) => (before === undefined ? undefined : withNewPage(input, before.text, page)),
    { text, menu: '', words: '' }
  )
  return added === undefined || added.menu === '' || pages.length === 1
    ? added
    : { ...added, menu: ' They open from the menu.' }
}

/** `added`, a page or a form longer, with the menus and the words of the app brought to `menus` and `named`. */
const withChanges = (added: string, words: Node, menus: unknown): string | undefined => {
  const doc = readYaml(added)
  if (!isRecord(doc) || !isRecord(menus)) return undefined
  const kept = arrayOf(menus['pages'])
  return editToTree(added, {
    ...doc,
    ...(doc['languages'] === undefined ? {} : { languages: words['languages'] }),
    ...(doc['components'] === undefined ? {} : { components: menus['components'] }),
    ...(kept.length === 0 ? {} : { pages: [...kept, ...arrayOf(doc['pages']).slice(kept.length)] }),
  })
}

/**
 * `text` with one more part on a page the app has: inside the frame the page
 * wears, under what it already shows, or at the end of a page that wears none.
 */
export const withPartOnPage = (text: string, name: string, component: Node): string | undefined => {
  const doc = readYaml(text)
  const page = isRecord(doc) ? pagesOf(doc).find((each) => each['name'] === name) : undefined
  const parts = arrayOf(page?.['components'])
  const [root] = parts
  if (!isRecord(doc) || !isRecord(root) || shownInside(parts) === parts)
    return appendPageComponent(text, name, component)
  const worn = { ...root, children: [...arrayOf(root['children']), component] }
  return editToTree(text, {
    ...doc,
    pages: arrayOf(doc['pages']).map((each) =>
      each === page ? { ...page, components: [worn] } : each
    ),
  })
}

/** `text` with a kind of thing opened to visitors, and whether it was not yet. */
export const openedToAnyone = (
  text: string,
  entity: EntityPart
): { readonly text: string | undefined; readonly isChanged: boolean } =>
  isOpenToEveryone(toPermissionValue(entity.permissions['read']))
    ? { text, isChanged: false }
    : { text: setTableValue(text, entity.name, ['permissions', 'read'], 'all'), isChanged: true }
