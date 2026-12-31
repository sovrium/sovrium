/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The regions answer of a page: some of its regions alone, each exactly as the
 * whole page draws it for the reader asking.
 *
 * A page that draws regions (`render/page/region-render.ts`) is asked for them
 * at its own address, with `X-Sovrium-Partial: regions` and either the tables
 * a write changed (`X-Sovrium-Tables`), regions by id (`X-Sovrium-Regions`), or
 * both. The ask is made in headers only: a request that names it any other way
 * is answered the page, as any other request for it. Which region reads which
 * table is the server's to know: the request names tables, the tables its
 * reader may read among them are kept (`pages/regions-tables-read.ts`), and the
 * page's own compiled regions decide which of them are concerned.
 *
 * The answer is cut out of the page as the page pipeline drew it for that
 * reader, past every gate the document passes, with nothing read for what is
 * not answered. It is never a second way of drawing a region, so it can show
 * nothing the page would not; a region the page does not draw for her is not
 * in it, and nothing says so.
 */

import {
  REGION_ATTRIBUTE,
  regionsConcerned,
  type RegionsAsked,
} from '@/domain/models/app/pages/data-plan/region-read-sets-service'
import { PARTIAL_HEADER, elementsCarrying } from '@/presentation/api/runtime/content-partial'
import type { PageRegions } from '@/application/ports/services/page-regions'
import type { Context } from 'hono'

/** The value of the partial header that asks for regions. */
export const REGIONS_VALUE = 'regions'

/** The tables a write changed, comma-separated. */
const TABLES_HEADER = 'X-Sovrium-Tables'

/** Regions asked for by id, comma-separated. */
const REGIONS_HEADER = 'X-Sovrium-Regions'

/** The ids asked for that the answer does not hold: the page asking draws itself again whole. */
export const REGIONS_MISSING_HEADER = 'X-Sovrium-Regions-Missing'

/** The session mark a regions answer was drawn under: it holds no region of the page to carry it. */
export const REGIONS_MARK_HEADER = 'X-Sovrium-Session-Mark'

/** How many tables, and how many ids, one request may name. */
const MAX_NAMED = 20

/** A region id, as the page writes it. */
const REGION_ID = /^[A-Za-z0-9_-]{16}$/

/** A table as a receipt names it: nothing a header or a log line could be bent with. */
const TABLE_NAME = /^[\w .-]{1,128}$/

const listOf = (value: string | undefined): readonly string[] => [
  ...new Set(
    (value ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item !== '')
  ),
]

/** Whether a request asks a page for some of its regions alone. */
export const asksForRegions = (c: Context): boolean =>
  c.req.header(PARTIAL_HEADER) === REGIONS_VALUE

/**
 * What a request asks of a page's regions: `undefined` when it asks for none
 * (any other page request), `'refused'` when it names more than a request may
 * or an id no page writes, else the tables and ids it names. A table name that
 * could be none is ignored.
 */
export function regionsAskedOf(c: Context): RegionsAsked | 'refused' | undefined {
  if (!asksForRegions(c)) return undefined
  const tables = listOf(c.req.header(TABLES_HEADER))
  const ids = listOf(c.req.header(REGIONS_HEADER))
  if (tables.length > MAX_NAMED || ids.length > MAX_NAMED) return 'refused'
  if (ids.some((id) => !REGION_ID.test(id))) return 'refused'
  return { tables: tables.filter((table) => TABLE_NAME.test(table)), ids }
}

/** The regions of a drawn page a request is answered with. */
export interface RegionsAnswer {
  /** The concerned regions' elements, in page order; empty when the page draws none of them. */
  readonly body: string
  /**
   * The ids asked for that the answer does not hold: the page compiles no such
   * region any more, or does not draw it for this reader. One answer for both.
   */
  readonly missing: readonly string[]
}

/** One regions request: what its render is asked, and its answer cut from the page drawn. */
export interface RegionsRun {
  readonly request: PageRegions
  readonly answer: (html: string) => RegionsAnswer
}

/**
 * The run of one regions request, `asked.tables` being the tables asked that
 * its reader may read. `alone` draws the concerned regions with nothing read
 * around them; without it the whole page is drawn and cut. A request that
 * concerns no region reads for none, whoever asks.
 */
export function regionsRun(asked: RegionsAsked, alone: boolean): RegionsRun {
  const state: { ids: ReadonlySet<string> } = { ids: new Set() }
  return {
    request: {
      only: (compiled) => {
        state.ids = new Set(regionsConcerned(compiled, asked).ids)
        return alone || state.ids.size === 0 ? state.ids : undefined
      },
    },
    answer: (html) => {
      // A region is the element whose own opening tag carries its id: text spelling one is none.
      const drawn = elementsCarrying(html, REGION_ATTRIBUTE, state.ids)
      const held = new Set(drawn.map(({ value }) => value))
      return {
        body: drawn.map(({ element }) => element).join(''),
        missing: asked.ids.filter((id) => !held.has(id)),
      }
    },
  }
}
