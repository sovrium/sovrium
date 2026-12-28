/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who is submitting a form, as its hidden-value checks judge them
 * (`submit-form-hidden-pins.ts`, `submit-form-hidden-defaults.ts`,
 * `submit-form-kept-pins.ts`): their visitor facts, and, when signed in and
 * still standing, the session a page's `access` is judged against.
 */

import { Effect } from 'effect'
import { loadCallerIdentity } from '@/application/use-cases/tables/permissions/caller-write-authority'
import type { FormOptionVisitor } from './resolve-form-option-sources'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/** Who is submitting: their visitor facts, and — when signed in — their access session. */
export interface Submitter {
  readonly visitor: FormOptionVisitor | undefined
  readonly userId: string | undefined
  /** The session a page's `access` is judged against; absent for anyone not signed in. */
  readonly session: SessionInfo | undefined
}

/** What loading a submitter reads: their account, role and groups. */
export type SubmitterRequirements =
  AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary

/**
 * The submitter as a page's `access` sees them — role, groups, `user_access`
 * roles — or `undefined` for anyone not signed in or no longer standing. A form
 * bound to no table is judged under no table's row rules.
 */
const loadSubmitterSession = (
  app: App,
  userId: string | undefined,
  table: Table | undefined
): Effect.Effect<SessionInfo | undefined, never, SubmitterRequirements> =>
  Effect.gen(function* () {
    if (userId === undefined) return undefined
    const identity = yield* loadCallerIdentity(
      app,
      userId,
      table ?? { id: 0, name: '', fields: [] }
    )
    if (identity === undefined) return undefined
    return {
      userId,
      role: identity.role,
      groups: identity.groups,
      effectiveRoles: identity.effectiveRoles,
      isUnrestricted: identity.ctx.isUnrestricted,
    }
  })

/**
 * The submitter as the pins judge them. A session that no longer stands is
 * judged as nobody: no `$user`, no page that needs a session.
 */
export const loadSubmitter = (input: {
  readonly app: App
  readonly table: Table | undefined
  readonly visitor: FormOptionVisitor | undefined
  readonly submitterUserId: string | undefined
}): Effect.Effect<Submitter, never, SubmitterRequirements> =>
  Effect.map(
    loadSubmitterSession(input.app, input.submitterUserId, input.table),
    (session): Submitter => ({
      visitor: session === undefined ? undefined : input.visitor,
      userId: session === undefined ? undefined : input.submitterUserId,
      session,
    })
  ).pipe(Effect.withSpan('forms.load-submitter'))
