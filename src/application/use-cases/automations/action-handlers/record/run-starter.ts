/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a hand-started run's record steps are judged as: the session of its
 * starter, and her role and groups on a table for the rule on the columns the
 * engine keeps. A run nobody started by hand is judged as the system.
 */

import { Effect } from 'effect'
import { loadSessionIdentity } from '@/application/use-cases/tables/permissions/caller-write-authority'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { buildGuestSession, buildSyntheticSession } from '../../build-guest-session'
import type { AutomationContext } from '../shared'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { EngineNameWriter } from '@/domain/models/app/tables/field-name-write-validation'

/**
 * The session a hand-started run's record steps are judged as: its starter's,
 * the visitor's for a run a visitor who is not signed in started (the records
 * API's rules for such a visitor), or `undefined` when it no longer names
 * anyone — a run that then reads and writes nothing.
 */
export const starterSessionOf = (automation: AutomationContext): UserSession | undefined => {
  if (automation.startedAsGuest === true) return buildGuestSession()
  return automation.userId === undefined ? undefined : buildSyntheticSession(automation.userId)
}

/** Whom a run that no longer names anyone is judged as: someone who may use no restricted field. */
const NOBODY: EngineNameWriter = { role: SIGNED_OUT_VISITOR_ROLE, groups: [] }

/**
 * Who a record step is judged as by the engine-name rule: the system, for a
 * run nobody started by hand (it writes as the system); the starter of a run
 * started by hand, with her role and groups on `tableName`.
 */
export const engineNameWriterOf = (
  app: App,
  automation: AutomationContext,
  tableName: string
): Effect.Effect<
  EngineNameWriter,
  never,
  AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary
> => {
  if (automation.startedByHand !== true) return Effect.succeed('system')
  const session = starterSessionOf(automation)
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (session === undefined || table === undefined) return Effect.succeed(NOBODY)
  return Effect.map(loadSessionIdentity(app, session.userId, table), (identity) =>
    identity === undefined ? NOBODY : { role: identity.role, groups: identity.groups }
  ).pipe(Effect.withSpan('automations.engine-name-writer'))
}
