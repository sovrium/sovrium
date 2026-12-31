/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a page is drawn for, and the reader it is drawn through, read before
 * anything is drawn.
 *
 * A page drawn for a signed-in reader reads two things of hers: the assignment
 * roles her session is overlaid with (`page-access-gating.tsx`), and, when the
 * page holds a keyed grid, the arrangements she keeps of its grids
 * (`kept-view-state-pass.ts`). Both are hers, both are known from the matched
 * page, so they are read in ONE statement here: her session is overlaid with
 * its roles, and the reader the rest of the render goes through answers the
 * arrangement pass from its kept rows instead of reading them again.
 *
 * The answer lives on this render's reader only: nothing is kept across
 * requests or shared between readers, so an arrangement she stores or forgets
 * is what her next page reads. A key the pass asks that was not read here, or
 * another reader, falls through to the reader's own read.
 */

import { withAccessRoles } from '@/domain/models/app/auth/access-role-overlay-service'
import {
  keptViewStateKeysOf,
  withKeptViewStatesAnsweredBy,
} from '@/presentation/render/resolve/kept-view-state-pass'
import { resolveOverlayedSession } from './page-access-gating'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/** The page's reader and her session, overlaid; the render goes on through `db`. */
interface PageReader {
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb | undefined
}

/**
 * `rawSession` overlaid with her assignment roles, and the reader `page` is
 * drawn through: `db`, answering the arrangement pass from the one read that
 * fetched her roles when the page holds a keyed grid for her.
 */
export async function readerOfPage(
  rawSession: SessionInfo | undefined,
  page: Page,
  db: DataSourceDb | undefined,
  { app, hostApp }: { readonly app: App; readonly hostApp?: App | undefined }
): Promise<PageReader> {
  const read = db?.readReaderPageFacts
  const keys =
    db === undefined || read === undefined
      ? []
      : keptViewStateKeysOf(page, { app, session: rawSession, db, hostApp })
  if (rawSession === undefined || db === undefined || read === undefined || keys.length === 0) {
    return { session: await resolveOverlayedSession(rawSession, db), db }
  }
  // A failed joint read degrades as the role read alone does: the overlay reads
  // again (and absorbs its failure), and the pass reads her arrangements itself.
  const facts = await read(rawSession.userId, keys).catch(() => undefined)
  if (facts === undefined) return { session: await resolveOverlayedSession(rawSession, db), db }
  return {
    session: withAccessRoles(rawSession, facts.roles),
    db: withKeptViewStatesAnsweredBy(db, { userId: rawSession.userId, keys, kept: facts.kept }),
  }
}
