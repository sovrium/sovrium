/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of a console page's interactables: stable keys, row repeats
 * collapsed, the shared chrome factored out. Pure — `explore.ts` reads the raw
 * elements off the live DOM and hands them here.
 *
 * ## The key
 *
 * `role:name` with the name normalised (lower case, whitespace collapsed,
 * digits → `#`, so "3 runs" and "4 runs" are one control), then the first
 * stable hook the element carries — `data-testid`, `data-action-type` + `id`,
 * the pathname of `href`, the `name` attribute — and `~n` for an exact
 * duplicate. A key that changes between two runs of an unchanged page is a
 * defect of this function: it is what joins a run to the next one.
 *
 * ## What is collapsed
 *
 * - **Row repeats**: a control that appears once per table row keeps the
 *   FIRST row only, with `repeatCount` — exploring the same "Open" forty times
 *   says nothing the first did not.
 * - **Chrome**: the sidebar, header and ⌘K trigger are on every page; they are
 *   explored once (on the first page that shows them) and referenced from the
 *   rest.
 */

export interface RawInteractable {
  readonly role: string
  readonly name: string
  readonly tag: string
  readonly testId?: string
  readonly actionType?: string
  readonly id?: string
  readonly href?: string
  readonly inputName?: string
  /** `data-variant`, when the element carries one. */
  readonly variant?: string
  /** Inside the sidebar, the header, or the palette trigger. */
  readonly chrome: boolean
  /** 0-based index of the table row it sits in, when it sits in one. */
  readonly row?: number
  /** A stable selector that re-finds the element in a fresh context. */
  readonly selector: string
}

export interface CensusItem extends RawInteractable {
  readonly key: string
  readonly repeatCount?: number
}

export interface PageCensus {
  readonly items: readonly CensusItem[]
  readonly chrome: readonly CensusItem[]
}

export const normaliseName = (name: string): string =>
  name.toLowerCase().replace(/\s+/g, ' ').replace(/\d+/g, '#').trim()

const hookOf = (raw: RawInteractable): string | undefined => {
  if (raw.testId !== undefined) return `testid=${raw.testId}`
  if (raw.actionType !== undefined && raw.id !== undefined) return `${raw.actionType}#${raw.id}`
  if (raw.href !== undefined)
    return `href=${URL.canParse(raw.href, 'http://x') ? new URL(raw.href, 'http://x').pathname : raw.href}`
  if (raw.inputName !== undefined) return `name=${raw.inputName}`
  return undefined
}

/** The key before duplicate numbering. */
export const baseKeyOf = (raw: RawInteractable): string => {
  const hook = hookOf(raw)
  return `${raw.role}:${normaliseName(raw.name)}${hook === undefined ? '' : `@${hook}`}`
}

/** Key, collapse and split one page's raw interactables, in DOM order. */
export const censusFrom = (raws: readonly RawInteractable[]): PageCensus => {
  const seen = new Map<string, number>()
  const rowFirst = new Map<string, CensusItem>()
  const repeats = new Map<string, number>()
  const out: CensusItem[] = []
  for (const raw of raws) {
    const base = baseKeyOf(raw)
    if (raw.row !== undefined) {
      repeats.set(base, (repeats.get(base) ?? 0) + 1)
      if (rowFirst.has(base)) continue
    }
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const item: CensusItem = { ...raw, key: n === 0 ? base : `${base}~${String(n + 1)}` }
    if (raw.row !== undefined) rowFirst.set(base, item)
    out.push(item)
  }
  const withRepeats = out.map((item) => {
    const count = item.row === undefined ? undefined : repeats.get(baseKeyOf(item))
    return count !== undefined && count > 1 ? { ...item, repeatCount: count } : item
  })
  return {
    items: withRepeats.filter((i) => !i.chrome),
    chrome: withRepeats.filter((i) => i.chrome),
  }
}
