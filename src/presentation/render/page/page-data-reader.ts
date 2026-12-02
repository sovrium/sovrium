/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data reader a page renders with, built in ONE place for every road that
 * draws a page from the instance's data — an addressed page, a custom
 * not-found page — so none of them can be handed the bare database:
 *
 *  - an outside table is never read from the app's own database;
 *  - a reply summary is drawn only to a reader of the thread's comments, and
 *    says whether she may write in it, judged with her assignment roles: the
 *    reader is her session as the page overlays it ({@link overlaidReader}).
 */

import {
  withCommentReadersApplied,
  type CommentReader,
} from '@/presentation/render/resolve/comment-reader-render-gate'
import { withOutsideTablesKeptOut } from '@/presentation/render/resolve/outside-rows-guard'
import { resolveOverlayedSession } from './page-access-gating'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/**
 * The reader to judge summaries by: her session overlaid with her assignment
 * roles, as the page overlays it, asked of `db`. The caller holds it once per
 * page (the overlay is a read).
 */
export const overlaidReader =
  (db: DataSourceDb, session: SessionInfo | undefined) => (): Promise<SessionInfo | undefined> =>
    resolveOverlayedSession(session, db)

/** The page reader over the caller's database, judging summaries by `reader`. */
export function pageDataReaderFor(db: DataSourceDb, app: App, reader: CommentReader): DataSourceDb {
  return withCommentReadersApplied(withOutsideTablesKeptOut(db, app), app, reader)
}
