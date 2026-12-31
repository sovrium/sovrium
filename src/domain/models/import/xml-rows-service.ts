/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sheetSize, sheetSizeRefusal } from './sheet-size-service'
import type { RawCell } from './inferred-types-service'

/**
 * An XML export as a grid `adaptTabularGrid` reads: the root
 * element's children are the rows, whatever each is named; a row's attributes
 * and child elements are its columns, in the order first met across the file.
 *
 * The input is the document as `parseXmlDocument` read it, its elements two
 * levels deep forced into arrays (`arrayDepth: 2`): `{ root: { row: [ … ] } }`,
 * attributes under `@name`, text under `#text`. A child that itself holds
 * elements is kept as its text, and named in `nested` for the report; a child
 * written twice in one row is kept as its texts joined by `, `.
 *
 * Every row is padded to the union of the columns, so the size of the grid is
 * its rows (the header included) times that union, counted and bounded
 * (`sheet-size-service.ts`) BEFORE any row is padded.
 */

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The text a value holds: its own, or every text under it, in order, joined by spaces. */
const textOf = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(textOf).join(', ')
  if (!isNode(value)) return ''
  return Object.entries(value)
    .filter(([key]) => !key.startsWith('@'))
    .map(([, child]) => textOf(child))
    .filter((text) => text !== '')
    .join(' ')
}

/** Whether a child holds elements of its own (beyond attributes and text). */
const holdsElements = (value: unknown): boolean =>
  (Array.isArray(value) ? value : [value]).some(
    (item) =>
      isNode(item) && Object.keys(item).some((key) => !key.startsWith('@') && key !== '#text')
  )

/** One row's columns, by name, in its own order. */
const columnsOf = (row: unknown): readonly (readonly [string, unknown])[] =>
  isNode(row)
    ? Object.entries(row)
        .filter(([key]) => key !== '#text')
        .map(([key, value]) => [key.startsWith('@') ? key.slice(1) : key, value] as const)
    : []

export type XmlRowsGrid =
  | {
      readonly ok: true
      readonly grid: readonly (readonly RawCell[])[]
      /** The columns kept as their text because they held elements. */
      readonly nested: readonly string[]
    }
  | { readonly ok: false; readonly refusal: string }

/** The rows of a parsed XML export, or why it holds none. */
export const xmlRowsGrid = (document: Node): XmlRowsGrid => {
  const roots = Object.entries(document).filter(([key]) => !key.startsWith('@') && key !== '#text')
  const [root] = roots
  if (roots.length !== 1 || root === undefined || !isNode(root[1])) {
    return { ok: false, refusal: 'it holds no root element whose children are rows' }
  }
  const rows = Object.entries(root[1])
    .filter(([key]) => !key.startsWith('@') && key !== '#text')
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
  if (rows.length === 0) return { ok: false, refusal: 'its root element holds no rows' }
  const perRow = rows.map(columnsOf)
  const header = [...new Set(perRow.flatMap((columns) => columns.map(([name]) => name)))]
  // Every row is padded to the header: the grid's size is counted before it is built.
  const refusal = sheetSizeRefusal(sheetSize(perRow.length + 1, header.length))
  if (refusal !== undefined) return { ok: false, refusal }
  const holding = new Set(
    perRow.flatMap((columns) =>
      columns.filter(([, value]) => holdsElements(value)).map(([name]) => name)
    )
  )
  const nested = header.filter((name) => holding.has(name))
  const body = perRow.map((columns) => {
    const byName = new Map(columns)
    return header.map((name): RawCell => {
      const text = byName.has(name) ? textOf(byName.get(name)).trim() : ''
      return text === '' ? undefined : text
    })
  })
  return { ok: true, grid: [header, ...body], nested }
}
