/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the focus goes when a part of the page is drawn again in place
 * (`spa-nav-refresh.ts`, `spa-nav-regions.ts`): back to the same element of
 * the part drawn, so the reader's next key acts where it acted before.
 */

/** The child indexes from `root` down to `node`, or `undefined` when it is not inside. */
function pathTo(node: Element | null, root: Element): readonly number[] | undefined {
  if (node === null || !root.contains(node)) return undefined
  const parent = node.parentElement
  if (node === root || parent === null) return []
  return [...(pathTo(parent, root) ?? []), [...parent.children].indexOf(node)]
}

/** The element at `path` under `root`. */
const elementAt = (root: Element, path: readonly number[]): Element | undefined =>
  path.reduce<Element | undefined>((node, index) => node?.children[index], root)

/** A row the server drew for one record (`render/resolve/row-record-stamp.ts`). */
const ROW = 'data-record-id'
const PART = 'data-sovrium-region'

/** Where the focus sits in a record's row: the part of the page, the record, and the path within its row. */
interface RowSpot {
  readonly part: string | null
  readonly record: string
  readonly path: readonly number[]
}

/** The record row holding `focus` inside `region`, or `undefined` when it sits in none. */
function rowSpotOf(focus: Element | null, region: Element): RowSpot | undefined {
  const row = focus?.closest(`[${ROW}]`)
  if (row === null || row === undefined || !region.contains(row)) return undefined
  const path = pathTo(focus, row)
  if (path === undefined) return undefined
  const part = row.closest(`[${PART}]`)?.getAttribute(PART) ?? null
  return { part, record: row.getAttribute(ROW) ?? '', path }
}

/** The same control in the same record's row of `next`, wherever that row now stands. */
function inRow(next: Element, spot: RowSpot): Element | undefined {
  const parts = [next, ...next.querySelectorAll(`[${PART}]`)]
  const scope = spot.part === null ? next : parts.find((el) => el.getAttribute(PART) === spot.part)
  const row = [...(scope?.querySelectorAll(`[${ROW}]`) ?? [])].find(
    (candidate) => candidate.getAttribute(ROW) === spot.record
  )
  return row === undefined ? undefined : elementAt(row, spot.path)
}

/**
 * Where the focus is in `region`, and the call that puts it back in the region
 * drawn next: on the same control of the same record's row when it sat in one
 * (a list drawn again in another order moves the row, not the record), else
 * the element of the same id, else the element at the same place.
 */
export function keepFocus(region: Element): (next: Element) => void {
  const focus = document.activeElement
  const id = focus?.id ?? ''
  const path = pathTo(focus, region)
  const spot = rowSpotOf(focus, region)
  return (next) => {
    const again =
      (spot === undefined ? undefined : inRow(next, spot)) ??
      (id === '' ? null : document.getElementById(id)) ??
      (path === undefined ? undefined : elementAt(next, path))
    if (again instanceof HTMLElement) again.focus({ preventScroll: true })
  }
}
