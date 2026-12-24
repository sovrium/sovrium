/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useSyncExternalStore } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  dispatch,
  subscribe,
  type OpenDrawerDetail,
  type OpeningListDetail,
} from '@/presentation/islands/runtime/event-bus'

/**
 * The record a drawer is open on that has left the list it walks (someone
 * filtered it out or deleted it), by drawer id, and where it stood: its steps
 * lead to the rows on either side of that place (`at`, an index into the list
 * as it stands now), and it has no position.
 */
const LEFT = new Map<string, { readonly record: string; readonly at: number }>()

/**
 * The list that last opened each drawer, by drawer id: the ids on screen and
 * where they sit in the whole list. Recorded by a listener registered when this
 * module loads — before any row is clicked — so the FIRST open is captured too:
 * the navigation is not on screen to hear it, because the drawer only draws it
 * once it has opened.
 */
const OPENING_LISTS = new Map<string, OpenDrawerDetail>()
subscribe('sovrium:open-drawer', (detail) => {
  OPENING_LISTS.set(detail.id, detail)
  LEFT.delete(detail.id)
})

/**
 * The list a drawer opened from its address (`?record=`) walks, by drawer id:
 * the one a click on that row would have handed it, announced by the first
 * grid of the page that opens the drawer and shows the record. The grid draws
 * those rows from the answer the page carried, so nothing is read again. A
 * click or a step records its own list above, which wins until the drawer is
 * next opened from its address: then both lists are forgotten, and the grids
 * on screen now answer (see {@link askOpeningList}).
 */
const ADDRESS_LISTS = new Map<string, OpeningListDetail>()
const listeners = new Set<() => void>()
const changes = { count: 0 }
const announceChange = (): void => {
  changes.count += 1
  listeners.forEach((listener) => listener())
}

subscribe('sovrium:opening-list', (detail) => {
  const kept = ADDRESS_LISTS.get(detail.id)
  if (kept !== undefined && kept.record === detail.record && kept.rank < detail.rank) return
  ADDRESS_LISTS.set(detail.id, detail)
  announceChange()
})

/** The list drawer `id` walks, and the record it is open on, whichever way it opened. */
const walkedList = (
  id: string
): { readonly siblings: readonly string[]; readonly record: string } | undefined => {
  const clicked = OPENING_LISTS.get(id)
  if (clicked !== undefined) {
    return { siblings: clicked.siblings ?? [], record: String(clicked.record['id'] ?? '') }
  }
  return ADDRESS_LISTS.get(id)
}

/**
 * Where `record` stands in `after` once it has left it: after every row that
 * stood before it in `before` and is still listed. `undefined` when `before`
 * did not hold it either.
 */
const placeLeft = (
  before: readonly string[],
  after: readonly string[],
  record: string
): number | undefined => {
  const at = before.indexOf(record)
  return at === -1 ? undefined : before.slice(0, at).filter((id) => after.includes(id)).length
}

/**
 * The grid that handed drawer `id` its list draws other rows: the drawer walks
 * them now. A record it is open on that the grid no longer draws keeps its
 * place between the rows that stood around it. A drawer that walks no list,
 * or another grid's, is left alone.
 */
subscribe('sovrium:opening-list-change', (detail) => {
  const walked = walkedList(detail.id)
  if (walked === undefined || walked.siblings.length === 0) return
  if (walked.siblings.join(' ') !== detail.before.join(' ')) return
  const { record } = walked
  const left = LEFT.get(detail.id)
  // The list as the drawer saw it, its record back where it stood if it had left.
  const seen =
    left?.record === record
      ? [...walked.siblings.slice(0, left.at), record, ...walked.siblings.slice(left.at)]
      : walked.siblings
  const at = detail.siblings.includes(record) ? undefined : placeLeft(seen, detail.siblings, record)
  if (at === undefined) LEFT.delete(detail.id)
  else LEFT.set(detail.id, { record, at })
  const list = { siblings: detail.siblings, offset: detail.offset, total: detail.total }
  const clicked = OPENING_LISTS.get(detail.id)
  if (clicked !== undefined) OPENING_LISTS.set(detail.id, { ...clicked, ...list })
  else {
    const addressed = ADDRESS_LISTS.get(detail.id)
    if (addressed !== undefined) ADDRESS_LISTS.set(detail.id, { ...addressed, ...list })
  }
  announceChange()
})

const onListChange = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const listChanges = (): number => changes.count

/** Draws again when a grid announces the list of a drawer opened from its address. */
export const useOpeningLists = (): number =>
  useSyncExternalStore(onListChange, listChanges, listChanges)

/**
 * Asks the page's grids for the list of drawer `id`, opened from its address
 * on `record`. Any list it held before is forgotten first — one a row of
 * another grid handed it, or one the page the reader left announced — so only
 * the grids on screen now place the record.
 */
export const askOpeningList = (id: string, record: string): void => {
  OPENING_LISTS.delete(id)
  ADDRESS_LISTS.delete(id)
  LEFT.delete(id)
  announceChange()
  dispatch('sovrium:opening-list-request', { id, record })
}

/** The rows Previous and Next lead to; a side with no row has none. */
interface Steps {
  readonly previous?: string
  readonly next?: string
}

/** Where `recordId` stood in the list drawer `id` walks, when it has left it. */
const leftPlace = (id: string | undefined, recordId: string | undefined): number | undefined => {
  const left = id === undefined ? undefined : LEFT.get(id)
  return left !== undefined && left.record === recordId ? left.at : undefined
}

/**
 * The steps from the record at `index` of `siblings`, or from the place `at`
 * where a record that left them stood; none for a record the list never held.
 */
const stepsOf = (
  siblings: readonly string[],
  index: number,
  at: number | undefined
): Steps | undefined => {
  if (index === -1 && at === undefined) return undefined
  const [previous, next] =
    index === -1
      ? [siblings[(at ?? 0) - 1], siblings[at ?? 0]]
      : [siblings[index - 1], siblings[index + 1]]
  return { ...(previous !== undefined && { previous }), ...(next !== undefined && { next }) }
}

/**
 * The opening list's ids, where the record stands in it (`-1` when it is not
 * in it), and where those ids sit in the whole list (`offset`, `total`) when
 * the opener said — a step hands both on, so the place stays absolute. A
 * record that left the list after the drawer opened on it stands nowhere in
 * it, yet steps to the rows that stood on either side of it.
 */
export function openingPlace(
  id: string | undefined,
  recordId: string | undefined
): Pick<OpenDrawerDetail, 'offset' | 'total'> & {
  readonly siblings: readonly string[]
  readonly index: number
  /** The rows Previous and Next lead to, when the drawer walks a list. */
  readonly steps: Steps | undefined
} {
  const opened = id === undefined ? undefined : (OPENING_LISTS.get(id) ?? ADDRESS_LISTS.get(id))
  const siblings = opened?.siblings ?? []
  const index = recordId === undefined ? -1 : siblings.indexOf(recordId)
  return {
    siblings,
    index,
    offset: opened?.offset,
    total: opened?.total,
    steps: stepsOf(siblings, index, leftPlace(id, recordId)),
  }
}

/**
 * Where the record stands in the list that opened the drawer — `26 of 28` with
 * the host's words — counted through the whole list when the opener said where
 * its rows sit in it, else through the rows it had on screen; `undefined` when
 * the drawer knows no list holding it.
 */
export function drawerPosition(
  id: string | undefined,
  recordId: string | undefined,
  words: string | undefined
): string | undefined {
  const { siblings, index, offset, total } = openingPlace(id, recordId)
  if (index === -1) return undefined
  return fillPlaceholders(words ?? '{position} of {count}', {
    position: String((offset ?? 0) + index + 1),
    count: String(total ?? siblings.length),
  })
}
