/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The composition root of the Better Auth hooks' decisions.
 *
 * The hooks (`infrastructure/auth/better-auth/`) observe and refuse what Better
 * Auth writes, but WHAT to refuse and WHAT to record are application use-cases.
 * The server is the infrastructure area allowed to name use-cases, so it binds
 * them here into the {@link AuthHookPolicies} record every auth instance is
 * built with, and the hooks hold no use-case import of their own.
 *
 * Each policy runs on the server's resolved domain services when the instance
 * has them (the instance serving HTTP); an instance built without them (the
 * `Auth` service layer, the seed and provisioning adapters) binds the three
 * repositories the reads and records need, over the `Database` that instance
 * was built with. The automation dispatch needs the whole automation runtime
 * and so runs only on the domain services; without them it starts nothing.
 */

import { Effect, Layer } from 'effect'
import { depthsOf } from '@/application/ports/services/app-self-dispatch'
import { underMessageRun } from '@/application/ports/services/message-run'
import {
  recordConsentAnswer,
  recordRefreshRefused,
} from '@/application/use-cases/auth/ai-client-trail'
import { judgeKeyLimits, keyLimitsStand } from '@/application/use-cases/auth/api-key-limits'
import { countActiveAdmins } from '@/application/use-cases/auth/count-admins'
import { eraseRowsElsewhereAtOnce } from '@/application/use-cases/auth/erase-rows-elsewhere'
import { readUserRoleById } from '@/application/use-cases/auth/get-user-role'
import { accountRemovalRefusal } from '@/application/use-cases/auth/last-admin-rail'
import { endOAuthConnections } from '@/application/use-cases/auth/oauth-connections'
import {
  approvableOrganizations,
  judgeProgramApproval,
} from '@/application/use-cases/auth/program-approval'
import { readUserBannedById } from '@/application/use-cases/auth/read-user-ban-state'
import {
  recordAccountDeletionRequest,
  recordBan,
  recordGuestAccountUpgrade,
  recordPhoneNumberConfirmed,
  recordImpersonation,
  recordPasswordSet,
  recordRoleChange,
  recordSessionsReplaced,
  recordUnban,
} from '@/application/use-cases/auth/record-user-acts'
import { triggerAuthEventAutomations } from '@/application/use-cases/automations/trigger-auth-event'
import { erasesRowsElsewhere } from '@/application/use-cases/tables/outside-personal-data-programs'
import { updateUserRole } from '@/application/use-cases/tables/user-role'
import { hasReachLimits } from '@/domain/models/app/auth/api-key-limits-service'
import { ErasureNotCommitted } from '@/infrastructure/database/account-purge-transaction'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { AuditLogRepositoryLive } from '@/infrastructure/database/repositories/admin/audit-log-repository-live'
import { AuthRepositoryLive } from '@/infrastructure/database/repositories/auth/auth-repository-live'
import { OAuthConnectionRepositoryLive } from '@/infrastructure/database/repositories/auth/oauth-connection-repository-live'
import { OrganizationMemberRepositoryLive } from '@/infrastructure/database/repositories/auth/organization-member-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import { runOnDomain, servicesOfNobody } from './request-services'
import { selfRequestMarkInScope } from './self-request-handler'
import type { DomainContext } from './domain-runtime'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OAuthConnectionRepository } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import type { App } from '@/domain/models/app'

/** The repositories a hook's reads, records and role write need. */
type HookServices =
  AuthRepository | AuditLogRepository | OAuthConnectionRepository | OrganizationMemberRepository

/** The repositories over the database the instance was built with. */
const hookServicesOver = (database: DatabaseService) =>
  Layer.mergeAll(
    AuthRepositoryLive,
    AuditLogRepositoryLive,
    OAuthConnectionRepositoryLive,
    OrganizationMemberRepositoryLive
  ).pipe(Layer.provide(Layer.succeed(Database, database)))

/** Run a hook program on the domain services, or on the repositories it needs. */
const hookRunner = (database: DatabaseService, domainContext: DomainContext | undefined) => {
  const hookServices = hookServicesOver(database)
  return <A, E>(program: Effect.Effect<A, E, HookServices>): Promise<A> =>
    domainContext === undefined
      ? Effect.runPromise(Effect.provide(program, hookServices))
      : runOnDomain(domainContext, program)
}

/**
 * The three policies about OAuth connections: ending them, recorded with the
 * act's cause and its author (the system when no account acted), and the two
 * entries the consent screen and the token endpoint write.
 */
const oauthConnectionPolicies = (
  run: ReturnType<typeof hookRunner>
): Pick<
  AuthHookPolicies,
  'endOAuthConnections' | 'recordOAuthConsentAnswer' | 'recordOAuthRefreshRefused'
> => ({
  endOAuthConnections: ({ userId, cause, actorId }) =>
    run(
      endOAuthConnections({
        userId,
        ending: {
          cause,
          author: actorId === undefined ? { kind: 'system' } : { kind: 'user', userId: actorId },
        },
      })
    ).then(() => undefined),
  recordOAuthConsentAnswer: (input) => run(recordConsentAnswer(input)),
  recordOAuthRefreshRefused: (input) => run(recordRefreshRefused(input)),
})

/**
 * The policies about an API key's limits and the sign-ins that carry them, over
 * the app and the services of the server the key is presented to. An instance
 * built outside one serves no key: it mints none with limits, none stands
 * there, and it approves no sign-in.
 */
const keyLimitPolicies = (
  app: App | undefined,
  domainContext: DomainContext | undefined
): Pick<
  AuthHookPolicies,
  'judgeKeyLimits' | 'keyLimitsStand' | 'approvableOrganizations' | 'judgeProgramApproval'
> =>
  app === undefined || domainContext === undefined
    ? {
        judgeKeyLimits: ({ scope }) =>
          Promise.resolve(
            hasReachLimits(scope) || scope.organization !== undefined
              ? { ok: false, reason: 'unknown-name' }
              : { ok: true, scope }
          ),
        keyLimitsStand: () => Promise.resolve(false),
        approvableOrganizations: () => Promise.resolve(undefined),
        judgeProgramApproval: () => Promise.resolve({ ok: false, reason: 'unknown-name' }),
      }
    : {
        judgeKeyLimits: ({ ownerId, activeOrganizationId, scope }) =>
          runOnDomain(
            domainContext,
            judgeKeyLimits(app, { userId: ownerId, activeOrganizationId }, scope)
          ),
        keyLimitsStand: ({ ownerId, scope }) =>
          runOnDomain(domainContext, keyLimitsStand(app, ownerId, scope)),
        approvableOrganizations: (userId) =>
          runOnDomain(domainContext, approvableOrganizations(app, userId)),
        judgeProgramApproval: (decision) =>
          runOnDomain(domainContext, judgeProgramApproval(app, decision)),
      }

/**
 * The outside step of an erasure at once. It needs the connections of the
 * instance serving HTTP: without them no source was tried and none can be named,
 * so the erasure fails, with nothing erased, rather than run without its rows.
 */
const rowsElsewhereEraser =
  (domainContext: DomainContext | undefined): AuthHookPolicies['eraseRowsElsewhere'] =>
  (userId, app) => {
    if (!erasesRowsElsewhere(app)) return Promise.resolve(undefined)
    return domainContext === undefined
      ? Promise.reject(
          new ErasureNotCommitted(
            new Error('this instance has no connection to an outside database')
          )
        )
      : runOnDomain(domainContext, eraseRowsElsewhereAtOnce(userId, app))
  }

/** The policies about what else holds a person: her connected clients, her API keys and her rows outside. */
const programPolicies = (
  run: Parameters<typeof oauthConnectionPolicies>[0],
  app: App | undefined,
  domainContext: DomainContext | undefined
) => ({
  ...oauthConnectionPolicies(run),
  ...keyLimitPolicies(app, domainContext),
  eraseRowsElsewhere: rowsElsewhereEraser(domainContext),
})

/**
 * The automations an auth event starts. Read while the hook runs inside the
 * in-process call that fired it: a run starts at that request's depths, as a
 * webhook's run does, and records the message that led to it. Nothing on the
 * user row or the request sets them.
 */
const authEventOfRequest = (input: Parameters<typeof triggerAuthEventAutomations>[0]) => {
  const mark = selfRequestMarkInScope()
  return triggerAuthEventAutomations({ ...input, ...depthsOf(mark) }).pipe(
    underMessageRun(mark?.messageRunId)
  )
}

/**
 * The policies for one auth instance.
 *
 * @param database - The `Database` the instance is built with: a hook with no
 *   domain services reads through the same one the instance's adapter writes to.
 * @param domainContext - The server's resolved services, when the instance is
 *   the one serving HTTP; absent for the instances built outside a request.
 * @param app - The app that instance serves, which an API key's limits name.
 */
export const makeAuthHookPolicies = (
  database: DatabaseService,
  domainContext?: DomainContext,
  app?: App
): AuthHookPolicies => {
  const run = hookRunner(database, domainContext)
  return {
    countActiveAdmins: (adminRoles) => run(countActiveAdmins(adminRoles)),
    readUserRole: (userId) => run(readUserRoleById(userId)),
    writeUserRole: (userId, role) => run(updateUserRole(userId, role)),
    recordRoleChange: (input) =>
      run(
        recordRoleChange({
          author: { kind: 'user', userId: input.actorId },
          userId: input.userId,
          previousRole: input.previousRole,
          role: input.role,
        })
      ),
    recordImpersonation: (input) => run(recordImpersonation(input)),
    isUserBanned: (userId) => run(readUserBannedById(userId)),
    recordBan: (input) =>
      run(
        recordBan({
          author: { kind: 'user', userId: input.adminId },
          userId: input.userId,
          expiresAt: input.expiresAt,
        })
      ),
    recordUnban: (input) =>
      run(recordUnban({ author: { kind: 'user', userId: input.adminId }, userId: input.userId })),
    recordPasswordSet: (input) => run(recordPasswordSet(input)),
    recordSessionsReplaced: (input) => run(recordSessionsReplaced(input)),
    refuseAccountRemoval: (userId, app) => run(accountRemovalRefusal(userId, app)),
    recordAccountDeletionRequest: (userId) => run(recordAccountDeletionRequest(userId)),
    recordGuestAccountUpgrade: (userId) => run(recordGuestAccountUpgrade(userId)),
    recordPhoneNumberConfirmed: (userId, replaced) =>
      run(recordPhoneNumberConfirmed(userId, replaced)),
    ...programPolicies(run, app, domainContext),
    dispatchAuthEvent: (input) =>
      domainContext === undefined
        ? Promise.resolve()
        : runOnDomain(servicesOfNobody(domainContext, input.app), authEventOfRequest(input)).catch(
            (err: unknown) => {
              // Swallowed on purpose: an automation must never fail the sign-in,
              // sign-out or reset it reacts to. The cause is logged for the operator.
              logError('[automation:auth-event] auth-event dispatch failed', err)
            }
          ),
  }
}
