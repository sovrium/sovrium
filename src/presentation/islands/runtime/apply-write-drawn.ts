/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Receipt } from './apply-write-words'

/**
 * What the SERVER drew of the tables a write changed: the page's own record
 * (a record page's heading and text, its main region stamped `data-reads`) and
 * the parts of the page drawn from a read (`data-sovrium-region`: a list, a
 * section of cards). The page's write entry point (`apply-write-refresh.ts`)
 * hands the write to the page's navigation, which draws them again in place
 * (`navigation/spa-nav-regions.ts`): the parts reading what was written, in
 * one request, or the page itself when its own record is concerned.
 *
 * Asked by event, never imported, as a refresh of the page is
 * (`page-refresh.ts`). A page holding neither asks nothing, so a page of
 * islands alone sends no page request after a write. Without a navigation on
 * the page, or when its navigation cannot be loaded, the page stays as it is:
 * a write never loads the document again.
 */

/** Anything the server drew from a read: the page's own record, or a part of the page. */
const DRAWN = '#main-content[data-reads],[data-sovrium-region]'

/** A write as the page's navigation is told of it. */
interface WroteDetail {
  readonly quiet: true
  readonly wrote: {
    readonly tables: Receipt['tables']
    readonly deleted?: boolean | undefined
    readonly incomplete?: boolean | undefined
  }
}

/** What a page is asked for after a write, and how the ask is sent. */
interface Page {
  readonly holds: (selector: string) => boolean
  readonly ask: (detail: WroteDetail) => void
}

const browserPage = (): Page | undefined =>
  typeof document === 'undefined'
    ? undefined
    : {
        holds: (selector) => document.querySelector(selector) !== null,
        // On `window`, under the name a write is announced by: only the page's navigation
        // listens there (`navigation/spa-nav-interceptor.ts`), and it treats what it hears
        // under that name as a write. The islands listen on `document`, which this never reaches.
        ask: (detail) =>
          void window.dispatchEvent(new CustomEvent('sovrium:crud-success', { detail })),
      }

/**
 * Ask the page's navigation to draw again what the server drew of the tables
 * `write` changed. Nothing is asked for a write announced on the bus (the
 * navigation heard the announcement itself), or on a page the server drew
 * nothing of that kind on. A write naming no table is handed over too: the
 * navigation draws again what only an answer can name the reads of.
 */
export function refreshDrawn(
  write: {
    readonly receipt: Receipt
    readonly deleted?: boolean | undefined
    readonly announced?: boolean | undefined
  },
  page: Page | undefined = browserPage()
): void {
  if (page === undefined || write.announced === true) return
  const { tables } = write.receipt
  if (!page.holds(DRAWN)) return
  page.ask({
    quiet: true,
    wrote: { tables, deleted: write.deleted, incomplete: write.receipt.incomplete },
  })
}
