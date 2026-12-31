/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The frame the pages of an app wear: a part placed as the whole of a page,
 * which draws the menu and the title and puts the page's own parts inside. It
 * is found from what the pages share, never by a name, and tried out before it
 * is used: a new page wears it only when the frame draws what it is given.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isMenu } from './edit-operation-menu-service'
import { isOpen } from './edit-operation-new-detail-service'
import { drawnItems } from './pages/placement-expansion-service'

type Node = Readonly<Record<string, unknown>>

/** The frame of the app's pages: how a page wears it, and where its title goes. */
export interface PageFrame {
  readonly name: string
  /** The value it is given for the page's title; none when the frame shows no title. */
  readonly heading: string | undefined
  /** What every page gives it alike. */
  readonly vars: Node
  /** What each page gives it in its own words. */
  readonly worded: readonly string[]
}

/** The placement a page is made of, when it is one part and nothing beside it. */
const wornBy = (page: Node): Node | undefined => {
  const [root, ...others] = arrayOf(page['components'])
  return others.length === 0 && isRecord(root) && typeof root['component'] === 'string'
    ? root
    : undefined
}

/** What a frame is tried out with: a mark no app writes, one per value. */
const mark = (name: string): string => `\u2063${name}\u2063`
const INSIDE = mark('inside')

const nodesUnder = (value: unknown): readonly Node[] => {
  if (Array.isArray(value)) return value.flatMap(nodesUnder)
  return isRecord(value) ? [value, ...Object.values(value).flatMap(nodesUnder)] : []
}

/** The most placed part, among the pages that are one placement. */
const mostWorn = (worn: readonly Node[]): string | undefined => {
  const names = worn.map((each) => String(each['component']))
  const countOf = (name: string): number => names.filter((each) => each === name).length
  return [...new Set(names)].toSorted((one, other) => countOf(other) - countOf(one))[0]
}

/** The values a frame declares, its named slots aside. */
const inputNames = (part: Node, isKept: (input: Node) => boolean = () => true): readonly string[] =>
  Object.entries(isRecord(part['inputs']) ? part['inputs'] : {}).flatMap(([name, input]) =>
    isRecord(input) && input['kind'] !== 'slot' && isKept(input) ? [name] : []
  )

/** The values a frame must be given: the required ones it declares, else those every page gives. */
const givenNames = (part: Node, placements: readonly Node[]): readonly string[] => {
  if (isRecord(part['inputs'])) return inputNames(part, ({ required }) => required === true)
  const given = placements.map(({ vars }) => (isRecord(vars) ? Object.keys(vars) : []))
  return (given[0] ?? []).filter((name) => given.every((names) => names.includes(name)))
}

const valueIn = (placement: Node, name: string): unknown =>
  isRecord(placement['vars']) ? placement['vars'][name] : undefined

/**
 * The frame a new page wears, or `undefined` when the pages share none that can
 * be worn with a title alone.
 *
 * @param doc - the app as parsed.
 * @param forAnyone - whether the page is for visitors too: it then wears only
 *   what a page visitors open already wears, never the frame of the team.
 */
export const pageFrameOf = (doc: Node, forAnyone: boolean): PageFrame | undefined => {
  const pages = arrayOf(doc['pages']).filter(isRecord)
  const worn = pages
    .filter((page) => !forAnyone || isOpen(page['access']))
    .map(wornBy)
    .filter((each) => each !== undefined)
  const name = mostWorn(worn)
  const templates = arrayOf(doc['components'])
  const part = templates.find((each) => isRecord(each) && each['name'] === name)
  if (name === undefined || !isRecord(part)) return undefined
  const placements = worn.filter((each) => each['component'] === name)
  const required = givenNames(part, placements)
  const names = [...new Set([...required, ...inputNames(part)])]
  const drawn = nodesUnder(
    drawnItems(
      [
        {
          component: name,
          vars: Object.fromEntries(names.map((each) => [each, mark(each)])),
          children: [{ type: 'text', content: INSIDE }],
        },
      ],
      templates
    )
  )
  const isWorn = placements.length > 1 || drawn.some(isMenu)
  if (!isWorn || !drawn.some(({ content }) => content === INSIDE)) return undefined
  const title = drawn.find(({ element }) => element === 'h1')?.['content']
  const heading = names.find((each) => title === mark(each))
  const others = required
    .filter((each) => each !== heading)
    .map((each) => {
      const values = placements.map((placement) => valueIn(placement, each))
      const isShared = new Set(values.map((value) => JSON.stringify(value))).size === 1
      return { name: each, value: values[0], isShared }
    })
  if (others.some(({ value, isShared }) => !isShared && typeof value !== 'string')) return undefined
  return {
    name,
    heading,
    vars: Object.fromEntries(
      others.filter(({ isShared }) => isShared).map((each) => [each.name, each.value])
    ),
    worded: others.filter(({ isShared }) => !isShared).map((each) => each.name),
  }
}

/** The components of a page wearing `frame`, with its title and what it shows. */
export const wearing = (
  frame: PageFrame,
  title: string,
  shown: readonly unknown[]
): readonly unknown[] => {
  const named = [...(frame.heading === undefined ? [] : [frame.heading]), ...frame.worded]
  const vars = { ...Object.fromEntries(named.map((name) => [name, title])), ...frame.vars }
  return [
    {
      component: frame.name,
      ...(Object.keys(vars).length === 0 ? {} : { vars }),
      children:
        frame.heading === undefined
          ? [{ type: 'text', element: 'h1', content: title }, ...shown]
          : shown,
    },
  ]
}

/** What a page shows once its frame and its own title are set apart: what `wearing` was given. */
export const shownInside = (components: readonly unknown[]): readonly unknown[] => {
  const [root, ...others] = components
  return others.length === 0 &&
    isRecord(root) &&
    typeof root['component'] === 'string' &&
    Array.isArray(root['children'])
    ? root['children'].filter((each) => !isRecord(each) || each['element'] !== 'h1')
    : components
}
