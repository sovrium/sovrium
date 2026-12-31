/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The places a component keeps other components: the ONE table of a page's
 * shape, read by the page renderer, by a press of one of the page's buttons and
 * by the rules that read the config at startup, so the three can never disagree
 * about what a page draws.
 *
 *  - its `children`;
 *  - the slots its type declares beside them (a card's `footer`, an item's
 *    `media`), from the slot table of the component union;
 *  - the lists its type holds INSIDE one of its own fields: the card a gallery,
 *    a carousel or a board draws once per record, and the component a specimen
 *    shows;
 *  - for a placement of a template, what it passes into each named slot;
 *  - each breakpoint's `responsive.<bp>.children`.
 *
 * Every other key of a node is the node's own ({@link ownFieldsOf}): a menu
 * item, a row action, an empty state hold no component, whatever they nest.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { componentSlotsOf } from './components/component-types/component-type-union'

type Node = Readonly<Record<string, unknown>>

/** Where a node keeps a component list, as the keys leading to it. */
export type PlacePath = readonly string[]

/** A pass over one component list. `position` spells the list's path (`galleryCard.children`). */
export type PlaceWalk = (entries: readonly unknown[], position: string) => readonly unknown[]

/**
 * The template a node places, or `undefined` for a node written inline. Keyed
 * on the VALUE being a string: a `specimen` carries a whole component object
 * under `component`, which is a child to draw, not a template name.
 */
export const referencedTemplateName = (node: Node): string | undefined => {
  if (typeof node['$ref'] === 'string') return node['$ref']
  return typeof node['component'] === 'string' ? node['component'] : undefined
}

/**
 * The card a component draws once per record, by component type: a gallery's and
 * a carousel's, with its hover overlay, and a board's. NOT slots: a card is
 * filled per record by the island, so a pass that fills `$record.*` leaves it
 * alone, while one that judges who reads the page walks it.
 */
const CARD_LISTS: Readonly<Record<string, readonly PlacePath[]>> = {
  gallery: [
    ['galleryCard', 'children'],
    ['galleryCard', 'hoverOverlay', 'children'],
  ],
  carousel: [
    ['galleryCard', 'children'],
    ['galleryCard', 'hoverOverlay', 'children'],
  ],
  kanban: [['card', 'children']],
}

/** The one component a type shows as its subject, written as a single object. */
const SUBJECTS: Readonly<Record<string, readonly PlacePath[]>> = { specimen: [['component']] }

/** The lists of the card a type draws once per record, as paths. */
export const cardListsOf = (type: string): readonly PlacePath[] => CARD_LISTS[type] ?? []

/** Every component list a type holds inside one of its own fields, as paths. */
export const templateListsOf = (type: string): readonly PlacePath[] => [
  ...cardListsOf(type),
  ...(SUBJECTS[type] ?? []),
]

/** The slots a node's type declares, as paths. */
export const slotPlacesOf = (node: Node): readonly PlacePath[] =>
  typeof node['type'] === 'string' ? componentSlotsOf(node['type']).map((slot) => [slot]) : []

/** The entries a place holds: a list as it is, a place taking ONE component as a one-entry list. */
const entriesOf = (value: unknown, path: PlacePath): readonly unknown[] | undefined => {
  if (Array.isArray(value)) return value as readonly unknown[]
  return isRecord(value) && path.at(-1) !== 'children' ? [value] : undefined
}

const valueAt = (node: unknown, path: PlacePath): unknown =>
  path.reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), node)

const entriesAt = (node: Node, path: PlacePath): readonly unknown[] | undefined =>
  entriesOf(valueAt(node, path), path)

/** The places beside `children` in which `node` keeps components, as paths. */
export const placesBesideChildrenOf = (node: Node): readonly PlacePath[] => {
  const { slots, responsive, type } = node
  const placed = referencedTemplateName(node) !== undefined
  const passed = placed && isRecord(slots) ? Object.keys(slots).map((name) => ['slots', name]) : []
  const declared = placed
    ? []
    : [...slotPlacesOf(node), ...templateListsOf(typeof type === 'string' ? type : '')]
  const breakpoints = isRecord(responsive)
    ? Object.keys(responsive).map((breakpoint) => ['responsive', breakpoint, 'children'])
    : []
  return [...passed, ...declared, ...breakpoints].filter(
    (path) => entriesAt(node, path) !== undefined
  )
}

/** Every place `node` keeps components in, `children` first, as paths. */
const placesOf = (node: Node): readonly PlacePath[] => [
  ...(Array.isArray(node['children']) ? [['children']] : []),
  ...placesBesideChildrenOf(node),
]

/** Every component list a node draws, `children` first (see the module header). */
export const renderedChildLists = (node: Node): readonly (readonly unknown[])[] =>
  placesOf(node).map((path) => entriesAt(node, path) ?? [])

/**
 * The component lists a node draws once, on the page itself: every one but the
 * card a type draws once per record ({@link cardListsOf}).
 */
export const pageChildLists = (node: Node): readonly (readonly unknown[])[] => {
  const { type } = node
  const cards = new Set(cardListsOf(typeof type === 'string' ? type : '').map(String))
  return placesOf(node)
    .filter((path) => !cards.has(String(path)))
    .map((path) => entriesAt(node, path) ?? [])
}

/** `value` without what `path` leads to. */
const without = (value: unknown, path: PlacePath): unknown => {
  const [head, ...rest] = path
  if (!isRecord(value) || head === undefined) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, held]) => {
      if (key !== head) return [[key, held]]
      return rest.length === 0 ? [] : [[key, without(held, rest)]]
    })
  )
}

/**
 * `node` less the components it keeps: what is its own, at any depth. A search
 * for something a node HOLDS (an action, a trigger) reads this, and meets each
 * component below as a node of its own, judged where it is drawn.
 */
export const ownFieldsOf = (node: Node): Node =>
  placesOf(node).reduce<Node>((own, path) => without(own, path) as Node, node)

/** The walked list as its place holds it back; the value itself when nothing changed. */
const heldBack = (value: unknown, entries: readonly unknown[], walked: readonly unknown[]) => {
  const unchanged =
    walked.length === entries.length && walked.every((entry, index) => entry === entries[index])
  if (unchanged) return value
  return Array.isArray(value) ? walked : walked[0]
}

const rewriteAt = (
  value: unknown,
  path: PlacePath,
  walkEntries: (held: unknown) => unknown
): unknown => {
  const [head, ...rest] = path
  if (!isRecord(value) || head === undefined) return value
  const held = value[head]
  const next = rest.length > 0 ? rewriteAt(held, rest, walkEntries) : walkEntries(held)
  return next === held ? value : { ...value, [head]: next }
}

/**
 * `node` with the component list at each of `places` passed through `walk`. The
 * node itself when `walk` handed every list back with the same entries; a place
 * holding ONE component `walk` dropped comes back `undefined`.
 */
export const rewritePlaces = <N extends object>(
  node: N,
  places: readonly PlacePath[],
  walk: PlaceWalk
): N =>
  places.reduce<N>(
    (current, path) =>
      rewriteAt(current, path, (held) => {
        const entries = entriesOf(held, path)
        return entries === undefined ? held : heldBack(held, entries, walk(entries, path.join('.')))
      }) as N,
    node
  )
