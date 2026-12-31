/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Take entries out of a YAML text: items of a list, or keys of a mapping, in
 * any layout (`yaml-open-path.ts`). Everything beside them keeps its bytes. The
 * caller sees to it that no list or mapping is left empty: YAML would read it
 * as nothing at all.
 */

import { findKey } from './yaml-line-edit'
import { blockAt, editInAnyLayout } from './yaml-open-path'
import type { Pointer } from './ref-tree-compare'

type Lines = readonly string[]

/** The lines of one entry, and the marker its item opens with when it is the item's first key. */
interface Entry {
  readonly start: number
  readonly end: number
  readonly marker?: string
}

const entryAt = (lines: Lines, steps: Pointer): Entry | undefined => {
  const last = steps.at(-1)
  if (typeof last !== 'string') return blockAt(lines, steps)
  const holder = blockAt(lines, steps.slice(0, -1))
  const found = holder === undefined ? undefined : findKey(lines, holder, last)
  if (holder === undefined || found === undefined) return undefined
  const entry = { start: found.line, end: Math.max(found.line + 1, found.body.end) }
  return holder.item === true && found.line === holder.start
    ? { ...entry, marker: (lines[found.line] ?? '').slice(0, holder.indent) }
    : entry
}

const withoutEntry = (lines: Lines, { start, end, marker }: Entry): Lines => {
  const [next = '', ...rest] = lines.slice(end)
  return marker === undefined
    ? [...lines.slice(0, start), ...lines.slice(end)]
    : [...lines.slice(0, start), `${marker}${next.trimStart()}`, ...rest]
}

/**
 * `text` without the entries `placesOf` names; `undefined` when it names none,
 * or when one of them cannot be found with certainty.
 */
export const withoutEntries = (
  text: string,
  placesOf: (doc: unknown) => readonly Pointer[] | undefined
): string | undefined => {
  const edited = editInAnyLayout(
    text,
    (doc) => placesOf(doc)?.map((steps) => ({ steps, last: 'keep' as const })),
    (lines, doc) => {
      const places = placesOf(doc) ?? []
      const entries = places.flatMap((steps) => entryAt(lines, steps) ?? [])
      return entries.length < places.length
        ? undefined
        : entries.toSorted((a, b) => b.start - a.start).reduce<Lines>(withoutEntry, lines)
    }
  )
  return edited.ok ? edited.text : undefined
}
