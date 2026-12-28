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

/** Run one read once the page request's read width has a place for it. */
export type ReadInTurn = <T>(read: () => Promise<T>) => Promise<T>

/**
 * The reads of a page reader that go to its data directly: the instance's
 * database, an outside one, the records API's programs run in process. Each
 * is a leaf: none of them calls another reader of the page, nor reads the
 * page's own API, whose reads take their places themselves (`fetchSystemPage`,
 * `fetchSystemAnswer` are never here), so a read holding a place never waits
 * for another one.
 */
const READS_IN_TURN = [
  'fetchRecords',
  'countRecords',
  'fetchSingleRecord',
  'fetchManyToManyLinks',
  'fetchOneToManyLinks',
  'fetchUserAssignments',
  'fetchUserAccessRoles',
  'fetchAccountChoices',
  'readViewStates',
  'readReaderPageFacts',
  'readReaderRows',
  'readQueryMasks',
  'loadRowRuleContext',
  'readTableAsCaller',
  'readOutsideRows',
  'readRecordLabels',
  'readReadPosition',
  'readAnsweredForms',
  'readOrganizationPages',
  'readOrganizationFacts',
  'readCommentSummaries',
  'readInvitation',
  'readTwoFactorAttempt',
] as const

/**
 * `db` with each of its direct reads ({@link READS_IN_TURN}) taking its place
 * in the page request's one read width, with the page's API reads: a page of
 * many components reads at most that width at once, wherever each read is
 * asked. A render outside a page request (`readInTurn` absent) reads as `db`.
 */
export const withReadsInTurn = <D extends DataSourceDb>(db: D, readInTurn?: ReadInTurn): D => {
  if (readInTurn === undefined) return db
  const methods = new Map<string, unknown>(Object.entries(db))
  const inTurn = READS_IN_TURN.flatMap((name) => {
    const read = methods.get(name)
    return typeof read === 'function'
      ? [[name, (...args: readonly unknown[]) => readInTurn(() => read(...args))] as const]
      : []
  })
  return { ...db, ...Object.fromEntries(inTurn) }
}
