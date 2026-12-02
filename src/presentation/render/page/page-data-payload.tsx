/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { plannedReadsOf } from '@/domain/models/app/pages/data-plan/planned-reads-service'

/**
 * The page's data block: the answers its
 * islands would read at mount, once, in one JSON block, the last child of
 * `main#main-content` so an in-app navigation's partial carries it with its
 * region.
 *
 * `<script type="application/json">` is data: the browser never runs it and a
 * Content-Security-Policy `script-src` does not govern it, so it adds no
 * executable inline script. Every `<` inside it is written `<` (with `>`
 * and `&` for good measure, and the two JavaScript line separators), so no
 * value can close the element.
 */

/** The id of the data block, read by `islands/runtime/batched-read.ts`. */
export const PAGE_DATA_BLOCK_ID = 'sovrium-page-data'

/**
 * The attribute an island's host carries when the page data plan answers its
 * reads at mount: their keys, separated by a space (a key never holds one: its
 * query is URL-encoded). The plan runs the keys it finds, in page order.
 */
export const PLANNED_READ_ATTRIBUTE = 'data-planned-read'

/** An answer the block carries, by key. */
export type PageDataAnswers = Readonly<
  Record<string, { readonly status: number; readonly body: unknown }>
>

/**
 * The host attribute naming an island's planned first read, or nothing when
 * the plan cannot answer it (`domain/models/app/pages/data-plan/`).
 */
export const plannedReadHostMark = (
  type: string,
  inputs: Readonly<Record<string, unknown>>
): { readonly [PLANNED_READ_ATTRIBUTE]?: string } => {
  const planned = plannedReadsOf(type, inputs)
  return planned.length === 0
    ? {}
    : { [PLANNED_READ_ATTRIBUTE]: planned.map((read) => read.key).join(' ') }
}

const SCRIPT_UNSAFE: ReadonlyArray<readonly [RegExp, string]> = [
  [/</g, '\\u003c'],
  [/>/g, '\\u003e'],
  [/&/g, '\\u0026'],
  [/\u2028/g, '\\u2028'],
  [/\u2029/g, '\\u2029'],
]

/** JSON written so it can sit inside a `<script>` element and never end it. */
export const scriptSafeJson = (value: unknown): string =>
  SCRIPT_UNSAFE.reduce(
    (json, [unsafe, escaped]) => json.replace(unsafe, escaped),
    JSON.stringify(value)
  )

/**
 * The data block carrying `answers`, as HTML. Written by hand rather than
 * drawn by React: its content is JSON made script-safe by `scriptSafeJson`,
 * not markup, and nothing else in the element varies.
 */
export const pageDataBlockHtml = (answers: PageDataAnswers): string =>
  `<script type="application/json" id="${PAGE_DATA_BLOCK_ID}">${scriptSafeJson({ answers })}</script>`

/**
 * The attribute every data block of a page sent in parts carries: each part of
 * its main region ends with its own block, holding the answers of the islands
 * that part draws. The first also carries the block's id.
 */
export const PAGE_DATA_PART_ATTRIBUTE = 'data-sovrium-page-data'

/** The data block one part of a page ends with. */
export const pagePartDataBlockHtml = (answers: PageDataAnswers, first: boolean): string =>
  `<script type="application/json"${first ? ` id="${PAGE_DATA_BLOCK_ID}"` : ''} ${PAGE_DATA_PART_ATTRIBUTE}="">${scriptSafeJson({ answers })}</script>`
