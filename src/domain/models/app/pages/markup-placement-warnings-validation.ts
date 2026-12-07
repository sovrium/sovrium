/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { emptyValuePlacesOf, type MarkupPlace } from './markup-places-service'

/**
 * The warning a filled value earns where an author's HTML does not read it as
 * text: inside a `<script>` or `<style>`, in a `style` or `on…` attribute, an
 * `srcdoc`, a tag or attribute name, an SVG animation value
 * ({@link emptyValuePlacesOf}). The page writes it empty there; the config
 * still validates and starts ([internal ref] D1), and the release that will refuse it
 * is named.
 *
 * A value is one the engine fills: a `$param`, `$query`, `$app`, `$record`,
 * `$parent`, invitation, front matter or signing reference, and in a
 * template, a `$<name>` one of its placements passes (`vars`). A token the
 * engine does not fill (`$el`, `${x}` in a script) is the author's text.
 */

/** One warning, worded for the person who wrote the config. */
export interface MarkupPlacementWarning {
  readonly message: string
}

/**
 * The release the warning ships in, and the one from which the decode refuses
 * the same placements ([internal ref] D1 step 2): the warning names the second.
 */
export const MARKUP_PLACEMENT_DEPRECATION = {
  deprecatedIn: '0.48',
  removedIn: '0.50',
} as const

/** The namespaces of the references a page pass fills into an author's HTML. */
const FILLED_NAMESPACES: ReadonlySet<string> = new Set([
  'param',
  'query',
  'app',
  'record',
  'parent',
  'invitation',
  'frontmatter',
  'signing',
])

/** A scoped reference, its namespace capture 1; an escaped one (`\$`) is text. */
const SCOPED_REFERENCE = /(?<!\\)\$([a-zA-Z_]\w*)(?:\.\w+)+/g

/** A template's own value, `$<name>` or a path into it, its name capture 1. */
const TEMPLATE_REFERENCE = /(?<!\\)\$([a-zA-Z][a-zA-Z0-9]*)(?:\.[a-zA-Z][a-zA-Z0-9]*)*(?![\w.])/g

/** Where an HTML content string sits, and which bare `$<name>`s are filled in it. */
interface Owner {
  readonly label: string
  readonly passed: ReadonlySet<string>
}

/** The filled references of `text`, a place's slice. */
const referencesIn = (text: string, owner: Owner): readonly string[] => [
  ...[...text.matchAll(SCOPED_REFERENCE)]
    .filter((match) => FILLED_NAMESPACES.has(match[1] ?? ''))
    .map(([token]) => token),
  ...[...text.matchAll(TEMPLATE_REFERENCE)]
    .filter((match) => owner.passed.has(match[1] ?? '') && !FILLED_NAMESPACES.has(match[1] ?? ''))
    .map(([token]) => token),
]

/** `a` or `an`, as the place's name is read aloud. */
const article = (place: string): string => (/^[aeiouS]|^srcdoc/.test(place) ? 'an' : 'a')

/** The data attribute a warning suggests for `token`: its last name, in lower case. */
const dataAttributeFor = (token: string): string =>
  `data-${(token.split('.').at(-1) ?? 'value').replace(/^\$/, '').toLowerCase()}`

const messageFor = (owner: Owner, path: string, token: string, place: string): string =>
  `${owner.label} (${path}): ${token} is placed in ${article(place)} ${place}, where it is written empty. Put it in a data attribute (${dataAttributeFor(token)}="${token}") and read it from the script or the style, or use a component's property. Refused from ${MARKUP_PLACEMENT_DEPRECATION.removedIn}.0.`

/** The warnings of one HTML content string: one per reference and place, however often written. */
const warningsOfContent = (
  content: string,
  path: string,
  owner: Owner
): readonly MarkupPlacementWarning[] => {
  const found = emptyValuePlacesOf(content).flatMap((place: MarkupPlace) =>
    referencesIn(content.slice(place.start, place.end), owner).map((token) =>
      messageFor(owner, path, token, place.place)
    )
  )
  return [...new Set(found)].map((message) => ({ message }))
}

/** Every `content` string written as HTML under `node`, with its path. */
const htmlContentsOf = (
  node: unknown,
  path: string
): readonly { readonly content: string; readonly path: string }[] => {
  if (Array.isArray(node))
    return node.flatMap((item, index) => htmlContentsOf(item, `${path}[${index}]`))
  if (!isRecord(node)) return []
  return Object.entries(node).flatMap(([key, value]) =>
    key === 'content' && typeof value === 'string' && value.trim().startsWith('<')
      ? [{ content: value, path: `${path}.content` }]
      : htmlContentsOf(value, `${path}.${key}`)
  )
}

/** Each template's name, with the names its placements pass, across the whole config. */
const passedNamesOf = (node: unknown): ReadonlyMap<string, ReadonlySet<string>> => {
  const placements = (value: unknown): readonly (readonly [string, readonly string[]])[] => {
    if (Array.isArray(value)) return value.flatMap(placements)
    if (!isRecord(value)) return []
    const { component, vars } = value
    const own =
      typeof component === 'string' && isRecord(vars)
        ? [[component, Object.keys(vars)] as const]
        : []
    return [...own, ...Object.values(value).flatMap(placements)]
  }
  return placements(node).reduce<ReadonlyMap<string, ReadonlySet<string>>>(
    (names, [template, passed]) =>
      new Map([...names, [template, new Set([...(names.get(template) ?? []), ...passed])]]),
    new Map()
  )
}

const NO_NAMES: ReadonlySet<string> = new Set()

/** The pages' warnings: each page's components and layout. */
const pageWarnings = (pages: unknown): readonly MarkupPlacementWarning[] =>
  Array.isArray(pages)
    ? pages.flatMap((page: unknown, index) => {
        if (!isRecord(page)) return []
        const name = [page['name'], page['id'], page['path']].find((v) => typeof v === 'string')
        const owner = { label: `page "${String(name ?? index)}"`, passed: NO_NAMES }
        return (['components', 'layout'] as const).flatMap((key) =>
          htmlContentsOf(page[key], `pages[${index}].${key}`).flatMap(({ content, path }) =>
            warningsOfContent(content, path, owner)
          )
        )
      })
    : []

/** The templates' warnings, each naming the template and its own values. */
const templateWarnings = (
  templates: unknown,
  passed: ReadonlyMap<string, ReadonlySet<string>>
): readonly MarkupPlacementWarning[] =>
  Array.isArray(templates)
    ? templates.flatMap((template: unknown, index) => {
        if (!isRecord(template)) return []
        const name = typeof template['name'] === 'string' ? template['name'] : String(index)
        const owner = { label: `template "${name}"`, passed: passed.get(name) ?? NO_NAMES }
        return htmlContentsOf(
          Object.fromEntries(Object.entries(template).filter(([key]) => key !== 'name')),
          `components[${index}]`
        ).flatMap(({ content, path }) => warningsOfContent(content, path, owner))
      })
    : []

/**
 * Every filled value a raw config places where its HTML does not read it as
 * text, one warning per placement, pages first, then templates.
 *
 * @param config - The config as parsed, before it is decoded
 * @returns One warning per placement; empty when there is none
 */
export const collectMarkupPlacementWarnings = (
  config: unknown
): readonly MarkupPlacementWarning[] => {
  if (!isRecord(config)) return []
  return [
    ...pageWarnings(config['pages']),
    ...templateWarnings(config['components'], passedNamesOf(config)),
  ]
}
