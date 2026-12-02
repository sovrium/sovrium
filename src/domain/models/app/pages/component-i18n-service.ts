/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveForLanguage } from '@/domain/models/app/languages/locale-lookup-service'

/**
 * How a component reads its `i18n.<lang>` entry when it is drawn in a language.
 *
 * The entry is matched as its `content` always was: the exact language first
 * (`fr-CA`), then its primary subtag (`fr`). Two of its keys change what is
 * drawn: `props` replaces the component's own props of the same name, whole
 * per key (a `className` is replaced, not appended to), and `hidden` leaves the
 * component and everything inside it out of that language's page.
 *
 * Pure: the walk reads a component as written, so the renderer and the page
 * search corpus ask the same questions of the same entry.
 */

/** The parts of one `i18n.<lang>` entry this module reads. */
interface LanguageEntry {
  readonly props?: Readonly<Record<string, unknown>> | undefined
  readonly hidden?: boolean | undefined
  readonly content?: unknown
}

const isEntry = (value: unknown): value is LanguageEntry =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The `i18n` entry a component carries for `lang`, or `undefined` when it has none. */
export const languageEntryOf = (
  component: unknown,
  lang: string | undefined
): LanguageEntry | undefined => {
  if (component === null || typeof component !== 'object') return undefined
  const { i18n } = component as { readonly i18n?: unknown }
  if (!isEntry(i18n)) return undefined
  const entry = resolveForLanguage<unknown>(
    i18n as Readonly<Record<string, unknown>>,
    lang,
    undefined
  )
  return isEntry(entry) ? entry : undefined
}

/** Whether the component is left out of the page drawn in `lang`. */
export const isHiddenInLanguage = (component: unknown, lang: string | undefined): boolean =>
  languageEntryOf(component, lang)?.hidden === true

/**
 * The component's props as drawn in `lang`: each prop the entry names replaces
 * the component's own, whole; every other prop keeps the component's value.
 * The component's own props, unchanged, when the entry names none.
 */
export const propsInLanguage = (
  props: Readonly<Record<string, unknown>> | undefined,
  entry: LanguageEntry | undefined
): Readonly<Record<string, unknown>> | undefined =>
  entry?.props === undefined || Object.keys(entry.props).length === 0
    ? props
    : { ...props, ...entry.props }

/**
 * One node of a component tree as drawn in `lang`, or `undefined` when it is
 * hidden there. A string child is returned as it is.
 */
const nodeInLanguage = (node: unknown, lang: string | undefined): unknown => {
  if (!isEntry(node)) return node
  const entry = languageEntryOf(node, lang)
  if (entry?.hidden === true) return undefined
  const { i18n: _languages, children, ...own } = node as Readonly<Record<string, unknown>>
  const props = propsInLanguage(
    own['props'] as Readonly<Record<string, unknown>> | undefined,
    entry
  )
  return {
    ...own,
    ...(props === undefined ? {} : { props }),
    ...(typeof entry?.content === 'string' ? { content: entry.content } : {}),
    ...(Array.isArray(children) ? { children: treeInLanguage(children, lang) } : {}),
  }
}

/**
 * A component tree as the page drawn in `lang` draws it, for a template handed
 * to the browser (a search list's rows): a component hidden in `lang` is
 * removed with everything inside it, the entry's `content` and `props` replace
 * the component's own, and no `i18n` entry is kept, so no other language's
 * copy travels with the page.
 */
export const treeInLanguage = (
  nodes: readonly unknown[],
  lang: string | undefined
): readonly unknown[] =>
  nodes.map((node) => nodeInLanguage(node, lang)).filter((node) => node !== undefined)

const isRecordValue = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * A node's own `props` and the `props` of each of its `i18n.<lang>` entries, as
 * written: in its language an entry's props replace the node's own, so a check
 * on a prop reads each of them as it reads the node's.
 */
export const propsInEveryLanguage = (
  node: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] => [
  ...(isRecordValue(node['props']) ? [node['props']] : []),
  ...(isRecordValue(node['i18n']) ? Object.values(node['i18n']) : [])
    .filter(isRecordValue)
    .map((entry) => entry['props'])
    .filter(isRecordValue),
]
