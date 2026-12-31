/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a run's record steps are judged as, for a run acting for someone (the
 * person who started it by hand, or the account its automation names in
 * `runAs`): her session, her role and groups for the rule on the columns the
 * engine keeps, and for the table's business rules. Any other run is judged as
 * the system.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { loadSessionIdentity } from '@/application/use-cases/tables/permissions/caller-write-authority'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import { tableDeclaresRules } from '@/domain/models/app/tables/business-rule-service'
import { buildGuestSession, buildSyntheticSession } from '../../build-guest-session'
import type { AutomationContext } from '../shared'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App } from '@/domain/models/app'
import type { EngineNameWriter } from '@/domain/models/app/tables/field-name-write-validation'
import type { RulesWriter } from '@/domain/models/app/tables/rules-writer-service'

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

/**
 * A caller as a {@link LinkReader}: the signed-in user `userId` with her role as `app`
 * judges it, and her groups; or a signed-out visitor when `userId` is `undefined`.
 */
export const callerLinkReader = (
  app: App,
  userId: string | undefined
): Effect.Effect<LinkReader, never, AuthRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    if (userId === undefined) {
      return { session: buildGuestSession(), role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
    }
    const auth = yield* AuthRepository
    // effect-swallow: an unreadable role reads as no role at all, which grants nothing — it can only NARROW what is read.
    const role = yield* auth.getUserRole(userId).pipe(Effect.orElseSucceed(() => undefined))
    const groups = yield* getUserGroups(userId)
    return { session: buildSyntheticSession(userId), role: toGrantingRole(role, app), groups }
  }).pipe(Effect.withSpan('automations.caller-link-reader'))

/**
 * Whom the business rules of `tableName` judge a record step as: the role and
 * groups of whoever the run acts for, so a rule's `exemptRoles` frees her run
 * exactly as it frees her own write. A run acting for nobody has no role, and
 * every rule binds it. Nothing is read for a table without rules.
 */
export const rulesWriterOf = (
  app: App,
  automation: AutomationContext,
  tableName: string
): Effect.Effect<RulesWriter | undefined, never, AuthRepository | OrganizationBoundary> => {
  if (automation.startedByHand !== true || !tableDeclaresRules(app, tableName)) {
    return Effect.undefined
  }
  const asGuest = automation.startedAsGuest === true
  if (!asGuest && automation.userId === undefined) return Effect.undefined
  return callerLinkReader(app, asGuest ? undefined : automation.userId).pipe(
    Effect.map(({ role, groups }) => ({ role, groups: groups ?? [] })),
    Effect.withSpan('automations.rules-writer')
  )
}
