/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { ViewStateRepository } from '@/application/ports/repositories/tables/view-state-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { commentTableKeysOf } from '@/domain/models/app/tables/comment-address-service'
import { readInvitationFactsIn } from '@/infrastructure/auth/better-auth/invitation-page-reader'
import { readTwoFactorAttemptIn } from '@/infrastructure/auth/better-auth/two-factor-attempt-reader'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { readCommentSummaries } from '@/infrastructure/database/table-queries/query-helpers/comment-summary-queries'
import {
  withinReachOf,
  type TenantDatabase,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { cachedLinkPreviews } from '@/infrastructure/egress/link-preview-cache'
import { rememberedForPageReader } from '@/infrastructure/server/cache/page-reader-memory'
import { signedOutReaderRows } from '@/presentation/render/resolve/reader-row-admission'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/** Run a repository read from the render's async code, on the services the Layer was built with. */
type RunRead = <A, E>(effect: Effect.Effect<A, E, OrganizationBoundary>) => Promise<A>

/**
 * Creates a DataSourceDb adapter from the Effect DataSourceRepository, the
 * auth repository and the `Database` service the Layer is built over.
 *
 * Bridges the Effect-based repository to the plain async interface the
 * presentation rendering layer expects. The render is Promise code with no
 * fiber of its own, so every read goes through ONE bridge, `run`: the
 * Layer's captured services (its tracer, logger and references), the way
 * `database/transaction.ts` runs a body on its caller's, rather than a fresh
 * root fiber with an empty context per call.
 *
 * It answers a function of whose records a render reads: one page is drawn for
 * one reader, so every read it makes stays within hers.
 */
export const pageDataSourceDb = (runWith: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>) =>
  Effect.gen(function* () {
    const repo = yield* DataSourceRepository
    const auth = yield* AuthRepository
    const viewStates = yield* ViewStateRepository
    const { client, dialect } = yield* Database
    return (reach: OrganizationReach): DataSourceDb => {
      const run: RunRead = (effect) => runWith(effect.pipe(withinReach(reach)))
      return {
        ...createDataSourceDbAdapter(repo, auth, run, {
          client,
          dialect: withinReachOf(dialect, reach),
        }),
        // A signed-in reader's kept grid arrangements for the page, in one read.
        readViewStates: (userId: string, keys: readonly string[]) =>
          run(
            viewStates
              .readMany(userId, keys)
              .pipe(Effect.map((kept) => new Map(kept.map((row) => [row.key, row.state] as const))))
          ),
        // Her assignment roles and those arrangements, in one read: the page's role overlay.
        readReaderPageFacts: (userId: string, keys: readonly string[]) =>
          run(
            viewStates.readManyWithAccessRoles(userId, keys).pipe(
              Effect.map(({ roles, kept }) => ({
                roles,
                kept: new Map(kept.map((row) => [row.key, row.state] as const)),
              }))
            )
          ),
      }
    }
  })

/** The adapter itself, over the services {@link pageDataSourceDb} read. */
function createDataSourceDbAdapter(
  repo: DataSourceRepository['Service'],
  auth: AuthRepository['Service'],
  run: RunRead,
  database: TenantDatabase
): DataSourceDb {
  const { client } = database
  return {
    fetchRecords: (tableName, options) => run(repo.fetchRecords(tableName, options)),
    countRecords: (tableName, filter, options) =>
      run(repo.countRecords(tableName, filter, options)),
    fetchSingleRecord: (tableName, paramField, paramValue, options) =>
      run(repo.fetchSingleRecord(tableName, paramField, paramValue, options)),
    fetchManyToManyLinks: (tableName, recordId, fields) =>
      run(repo.fetchManyToManyLinks(tableName, recordId, fields)),
    fetchOneToManyLinks: (input) => run(repo.fetchOneToManyLinks(input)),
    fetchUserAssignments: (userId, tableSlug, role) =>
      run(repo.fetchUserAssignments(userId, tableSlug, role)),
    // Her `user_access` roles, overlaid on her session role for the page's access
    // checks; answered from what the stamp vouched for her when it did.
    fetchUserAccessRoles: (userId) =>
      run(
        rememberedForPageReader({ kind: 'accessRoles' }, userId, repo.fetchUserAccessRoles(userId))
      ),
    // The accounts an embedded form's `user` picker offers a signed-in visitor.
    fetchAccountChoices: (limit, roles) => run(auth.listAccountChoices(limit, roles)),
    // A `page.invitation` page's lookup of the token in its address.
    readInvitation: readInvitationFactsIn(client),
    // A code page's lookup of the sign-in waiting for its code.
    readTwoFactorAttempt: readTwoFactorAttemptIn(client),
    // The rows a render bringing no reader of its own may list — a feed, a
    // mounted console surface: a signed-out visitor's. The page route folds its
    // request's own reader over it.
    readReaderRows: signedOutReaderRows,
    // The link-preview cards already read for a stored message; reads nothing.
    readLinkPreviews: async (addresses) => cachedLinkPreviews(addresses),
    // A conversation turn's reply summary: approved comments only.
    readCommentSummaries: (table, recordIds, read) =>
      readCommentSummaries(database, commentTableKeysOf(table), recordIds, read),
  }
}
