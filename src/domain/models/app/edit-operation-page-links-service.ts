/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What led to a page that is taken out of the app.
 *
 * Its line goes from every menu, with a group it leaves empty and the words
 * nothing else reads. A button or a link anywhere else is a choice somebody
 * made, so it stays as it is and the answer names the pages that hold one.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { editToTree } from '@/domain/kernel/config-parsing/yaml-tree-edit'
import { withoutUnreadWords } from './edit-operation-app-labels-service'
import { withoutMenuLines } from './edit-operation-menu-service'
import { firstNamed, partsUsed } from './edit-operation-new-detail-service'
import { leadsToPrunedPage } from './pages/sidebar-requires-service'
import type { AppParts } from './edit-operation-app-parts-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'

type Node = Readonly<Record<string, unknown>>

/** The rules of who may open a page say where a visitor is sent: neither a button nor a link. */
const NOT_A_LINK: ReadonlySet<string> = new Set(['access', 'languages'])

/** Whether something under `node` leads to a page taken out. */
const holdsLink = (node: unknown, leads: (address: unknown) => boolean): boolean => {
  if (typeof node === 'string') return leads(node)
  if (Array.isArray(node)) return node.some((each) => holdsLink(each, leads))
  if (!isRecord(node)) return false
  return Object.entries(node).some(
    ([key, value]) => !NOT_A_LINK.has(key) && holdsLink(value, leads)
  )
}

const nameOf = (part: unknown): string => (isRecord(part) ? String(part['name']) : '')

/** The stored names of the pages and forms that hold a link, those wearing a shared part that holds one included. */
const screensLinking = (
  doc: Node,
  leads: (address: unknown) => boolean
): { readonly pages: ReadonlySet<string>; readonly forms: ReadonlySet<string> } => {
  const shared = arrayOf(doc['components'])
  const linking = new Set(shared.filter((part) => holdsLink(part, leads)).map(nameOf))
  const pages = arrayOf(doc['pages']).filter(
    (page) => holdsLink(page, leads) || partsUsed(page, shared).some((name) => linking.has(name))
  )
  const forms = arrayOf(doc['forms']).filter((form) => holdsLink(form, leads))
  return { pages: new Set(pages.map(nameOf)), forms: new Set(forms.map(nameOf)) }
}

/** "A button or a link on Home still leads there, and opens nothing now." */
const linksWords = (names: readonly string[]): string =>
  names.length === 0
    ? ''
    : ` A button or a link on ${firstNamed(names)} still leads there, and opens nothing now.`

/**
 * The app as `text` holds it, the pages or forms `gone` already out of it, with
 * nothing left in its menus that leads to one, and the sentence naming the
 * pages where a button or a link still does. `undefined` when the menus are
 * written in a way that cannot be edited with certainty.
 */
export const withoutLinesTo = (
  text: string,
  gone: readonly ScreenPart[],
  parts: AppParts
): { readonly text: string; readonly words: string } | undefined => {
  const doc = readYaml(text)
  if (!isRecord(doc) || gone.length === 0) return { text, words: '' }
  const isKept = (screen: ScreenPart): boolean => !gone.includes(screen)
  const pages = parts.pages.filter(isKept)
  const forms = parts.forms.filter(isKept)
  const paths = {
    dropped: gone.map(({ path }) => path),
    kept: [...pages, ...forms].map(({ path }) => path),
  }
  const leads = (address: unknown): boolean => leadsToPrunedPage(address, paths)
  const cut = withoutMenuLines({ pages: doc['pages'], components: doc['components'] }, leads)
  const placed = Object.entries(isRecord(cut.node) ? cut.node : {}).filter(
    ([, value]) => value !== undefined
  )
  const next = withoutUnreadWords({ ...doc, ...Object.fromEntries(placed) }, cut.removed)
  const edited = cut.removed.length === 0 ? text : editToTree(text, next)
  if (edited === undefined) return undefined
  const linking = screensLinking(next, leads)
  const names = [
    ...pages.filter(({ name }) => linking.pages.has(name)),
    ...forms.filter(({ name }) => linking.forms.has(name)),
  ].map(({ display }) => display)
  return { text: edited, words: linksWords(names) }
}
