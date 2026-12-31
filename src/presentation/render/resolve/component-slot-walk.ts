/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  cardListsOf,
  rewritePlaces,
  slotPlacesOf,
  type PlaceWalk,
} from '@/domain/models/app/pages/component-places-service'
import { componentSlotsOf } from '@/domain/models/app/pages/components/component-types/component-type-union'
import { componentFields, type ComponentEntry } from './component-rewrite'
import type { Component } from '@/domain/models/app/pages/components'

/** One entry of a component list: a component, an unexpanded reference, or a string child. */
export type ComponentListEntry = ComponentEntry

/**
 * A pass applied to one component list. `position` names the list (`footer`,
 * `responsive.md`) for a pass that keys something by where a node sits.
 */
export type ComponentListWalk = (
  entries: readonly ComponentListEntry[],
  position: string
) => readonly ComponentListEntry[]

/**
 * A component's SLOTS — the component lists a type holds beside `children`
 * (a card's `footer`, a sidebar's `header`) — each passed through `walk`, the
 * same function a tree pass applies to `children`.
 *
 * A pass that rewrites a tree before it is drawn (the page record's `$record.*`,
 * a row's) must reach a slot exactly as it reaches `children`: the renderer
 * lays the slots out beside the children only at draw time
 * (`elements/slot-children.ts`), so a pass that walks `children` alone leaves
 * every token in a slot printed literally. The slot list is read from the
 * component-type union, never restated, so a type gaining a slot is walked
 * without a second edit here.
 *
 * Returns a PARTIAL holding only the slots the component carries. A slot that
 * holds ONE component (`card.action`) is walked as a one-entry list and comes
 * back as its single entry, or `undefined` when `walk` dropped it (a
 * `visibility.record` gate, for instance). A value that is neither a list nor a
 * component is returned untouched rather than guessed at.
 *
 * Each `responsive.<breakpoint>.children` is one more such list: the renderer
 * swaps it in for `children` at draw time, so a pass walking `children` alone
 * would leave it unfilled and ungated. The partial then holds `responsive`.
 */
export function walkComponentSlots(
  component: Component,
  walk: ComponentListWalk
): Readonly<Record<string, unknown>> {
  const source = componentFields(component)
  const slots = Object.fromEntries(
    componentSlotsOf(component.type)
      .filter((slot) => source[slot] !== undefined)
      .map((slot): readonly [string, unknown] => {
        const value = source[slot]
        if (Array.isArray(value)) return [slot, walk(value as readonly ComponentListEntry[], slot)]
        if (typeof value !== 'object' || value === null) return [slot, value]
        return [slot, walk([value as ComponentListEntry], slot)[0]]
      })
  )
  const { responsive } = source
  return isRecord(responsive)
    ? { ...slots, responsive: walkBreakpointChildren(responsive, walk) }
    : slots
}

/**
 * {@link walkComponentSlots} for a pass that REWRITES a tree and keeps an
 * untouched node by reference: `component` itself when `walk` handed every slot
 * list and every breakpoint's `children` back unchanged (by reference), else a
 * copy carrying the walked slots. `walk` must return an unchanged list as the
 * same array for the identity to hold; a copy is still correct, only wasteful.
 */
export function rewriteComponentSlots<C extends object>(component: C, walk: ComponentListWalk): C {
  const source = componentFields(component)
  const walked = walkComponentSlots(component as Component, walk)
  const changed = Object.entries(walked).some(([key, value]) =>
    key === 'responsive'
      ? breakpointChildrenChanged(source['responsive'], value)
      : value !== source[key]
  )
  return changed ? ({ ...component, ...walked } as C) : component
}

/** Whether any breakpoint's `children` came back as a different list. */
const breakpointChildrenChanged = (before: unknown, after: unknown): boolean =>
  isRecord(before) &&
  isRecord(after) &&
  Object.entries(after).some(
    ([breakpoint, override]) =>
      isRecord(override) && override['children'] !== keyChildren(before[breakpoint])
  )

const keyChildren = (override: unknown): unknown =>
  isRecord(override) ? override['children'] : undefined

/** A declared slot's components as a list, a one-component slot as a one-entry list. */
const slotEntries = (value: unknown): readonly ComponentListEntry[] | undefined => {
  if (Array.isArray(value)) return value as readonly ComponentListEntry[]
  return isRecord(value) ? [value as ComponentListEntry] : undefined
}

/**
 * {@link rewriteComponentSlots} over the declared SLOTS only, leaving every
 * breakpoint to a pass that walks `responsive` on its own and must not visit a
 * breakpoint twice. `component` itself when `walk` handed every slot back with
 * the same entries; a one-component slot `walk` emptied comes back `undefined`.
 */
export function rewriteSlotLists<C extends object>(component: C, walk: ComponentListWalk): C {
  return rewritePlaces(component, slotPlacesOf(componentFields(component)), walk as PlaceWalk)
}

/**
 * {@link rewriteSlotLists} for an ASYNC pass that may answer for the whole page
 * rather than for a list (a 401, a record that does not exist): the first such
 * answer `isStop` recognises, from any slot, is returned instead of the node.
 */
export async function rewriteSlotListsAsync<C extends object, S>(
  component: C,
  walk: (
    entries: readonly ComponentListEntry[],
    position: string
  ) => Promise<readonly ComponentListEntry[] | S>,
  isStop: (value: unknown) => value is S
): Promise<C | S> {
  const source = componentFields(component)
  const pending = slotPlacesOf(source).flatMap(([slot = '']) => {
    const entries = slotEntries(source[slot])
    return entries === undefined ? [] : [walk(entries, slot).then((next) => ({ slot, next }))]
  })
  // Most nodes hold no slot: no list to wait on, nothing to rebuild.
  if (pending.length === 0) return component
  const walked = await Promise.all(pending)
  const stop = walked.find(({ next }) => isStop(next))
  if (stop !== undefined) return stop.next as S
  return rewriteSlotLists(
    component,
    (entries, slot) =>
      (walked.find((entry) => entry.slot === slot)?.next as
        readonly ComponentListEntry[] | undefined) ?? entries
  )
}

/**
 * Every component list a node holds: `children`, its slots (a one-component slot
 * as a one-entry list) and each breakpoint's `children`. The lists
 * {@link walkComponentSlots} walks, for a pass that only reads them.
 */
export function componentEntryLists(
  component: Component
): readonly (readonly ComponentListEntry[])[] {
  const source = componentFields(component)
  const slots = componentSlotsOf(component.type).flatMap((slot) => {
    const value = source[slot]
    if (Array.isArray(value)) return [value as readonly ComponentListEntry[]]
    return typeof value === 'object' && value !== null ? [[value as ComponentListEntry]] : []
  })
  const { responsive } = source
  const breakpoints = isRecord(responsive)
    ? Object.values(responsive).flatMap((override) =>
        isRecord(override) && Array.isArray(override['children'])
          ? [override['children'] as readonly ComponentListEntry[]]
          : []
      )
    : []
  return [component.children ?? [], ...slots, ...breakpoints]
}

/**
 * Every per-record card list of `component` (the card a gallery, a carousel or
 * a board draws per record: `cardListsOf`) passed through `walk`, `position`
 * naming the path (`galleryCard.children`); a specimen's subject is left as
 * written. The node itself when `walk` handed every list back with the same
 * entries.
 */
export function rewriteCardLists<C extends object>(component: C, walk: ComponentListWalk): C {
  const { type } = componentFields(component)
  return rewritePlaces(
    component,
    cardListsOf(typeof type === 'string' ? type : ''),
    walk as PlaceWalk
  )
}

/** Each breakpoint with its `children` passed through `walk`; every other override untouched. */
const walkBreakpointChildren = (
  responsive: Readonly<Record<string, unknown>>,
  walk: ComponentListWalk
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(responsive).map(([breakpoint, override]) => [
      breakpoint,
      isRecord(override) && Array.isArray(override['children'])
        ? {
            ...override,
            children: walk(
              override['children'] as readonly ComponentListEntry[],
              `responsive.${breakpoint}`
            ),
          }
        : override,
    ])
  )
