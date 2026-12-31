/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read grant a table subscription is opened under, and its re-check on
 * every change: which fields and which rows one subscriber may receive.
 */

import { Effect } from 'effect'
import { IdentityStamp } from '@/application/ports/services/identity-stamp'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { findUserAddressStanding } from '@/application/use-cases/auth/find-user-email'
import { sessionStandsUnderLimits } from '@/application/use-cases/auth/session-standing'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { buildEffectiveRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  accountStandsInAllowedDomains,
  restrictsEmailDomains,
} from '@/domain/models/app/auth/allowed-email-domains-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { reachKeyOf } from '@/domain/models/app/auth/organization-reach-service'
import { sessionLimitsOf } from '@/domain/models/app/auth/session-limits-service'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type ReadAccessPlan,
} from '@/domain/models/app/tables/read-access-plan-service'
import { grantFingerprint } from '@/domain/models/app/tables/realtime-grant-fingerprint-service'
import {
  withinAdmittedRows,
  withinOrganization,
  type RowReadRule,
} from '@/domain/models/app/tables/realtime-row-scope-service'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { withLiveVerdicts } from '@/domain/models/app/tables/row-rule-chain-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { logError } from '@/infrastructure/logging'
import { runDomainPromise, type RequestServices } from '@/infrastructure/logging/request-effect'
import { organizationHeldSince } from '@/presentation/api/middleware/caller-reach'
import { resolvesApiKeySession } from '@/presentation/api/middleware/request-credential'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { judgedPerBurst, type StampSource } from './ordered-delivery'
import { guardForTable, type GuardCaller, type RowLevelGuardContext } from './row-level-guard'
import { rowStreamColumnsOf, type RowStreamColumns } from './subscription-payload'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { RecheckSweep } from '@/application/ports/services/live-connections'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { RowReadAdmission } from '@/domain/models/app/tables/row-read-admission-service'
import type { Table } from '@/domain/models/app/tables/table'
import type { Context } from 'hono'

// ---------------------------------------------------------------------------
// Field-permission resolution
// ---------------------------------------------------------------------------

/**
 * Resolve the composed read plan for one subscription handshake, through the
 * canonical {@link buildReadAccessPlan} under {@link CANONICAL_READ_POLICY} —
 * the records list's own.
 *
 * The roles are the records API's: on a table with a row-level rule they are
 * the guard's (account role, groups AND `user_access` roles), so a caller the
 * records API admits through that overlay is admitted to the stream of the same
 * rows. They decide admission only — a field is matched against her own role
 * and groups, never a role she holds through a grant elsewhere — and a change
 * carries, row by row, the columns a list of that row returns her
 * (`rowStreamColumnsOf`). The rows are scoped per event by {@link liveReadRuleOf}.
 */
const resolveReadPlan = (
  table: Table,
  caller: { readonly userRole: string; readonly effectiveRoles: readonly string[] },
  app: App,
  guard: RowLevelGuardContext | undefined
): ReadAccessPlan =>
  buildReadAccessPlan({
    app,
    table,
    principal: {
      role: caller.userRole,
      effectiveRoles: caller.effectiveRoles,
      isAuthenticated: true,
    },
    policy: CANONICAL_READ_POLICY,
    rowContext: guard?.current,
  })

/**
 * The subscriber's row-level read rule, as a pure in-memory predicate over a
 * changed row, held to the rows a list admits them — or `undefined` when no
 * rule governs them and they read every row. Resolved once per connection, so
 * each fanned-out change costs one predicate evaluation and no database read.
 */
export const readRuleOf = (
  table: Table,
  { guard, rows, reach }: Pick<SubscriptionGrant, 'guard' | 'rows' | 'reach'>
): RowReadRule | undefined => {
  const rlp = table.rowLevelPermissions
  const ruled =
    rlp?.read?.when !== undefined && guard !== undefined && !guard.current.isUnrestricted
  // Judged as the records API reads the row: a SQLite `1`/`0` boolean is
  // `true`/`false` before the rule sees it, whichever row the event carries.
  const rule: RowReadRule | undefined = ruled
    ? (row) => rowPassesRule(rlp, 'read', readStoredValues(table, row), guard.current)
    : undefined
  return withinOrganization(withinAdmittedRows(rule, rows), reach, table.name)
}

/** The reader's context as an open connection may still judge her read rule by it. */
const liveContextOf = (table: Table, guard: RowLevelGuardContext) =>
  withLiveVerdicts(guard.current, table.rowLevelPermissions?.read?.when, table)

/**
 * {@link readRuleOf} for a connection that stays open. A comparison of a
 * many-to-many field was answered from the links as they stood at the
 * handshake, and a change does not carry its record's links: judged by those
 * verdicts, a record would be delivered after a link took it out of the rule.
 * Such a comparison therefore admits no change, and the reader sees it at her
 * next read of the table.
 */
export const liveReadRuleOf = (
  table: Table,
  { guard, rows, reach }: Pick<SubscriptionGrant, 'guard' | 'rows' | 'reach'>
): RowReadRule | undefined => {
  if (guard === undefined) return readRuleOf(table, { guard, rows, reach })
  const current = liveContextOf(table, guard)
  return readRuleOf(table, { guard: { ...guard, current }, rows, reach })
}

// ---------------------------------------------------------------------------
// Grant resolution — one path, shared by the handshake and the re-check
// ---------------------------------------------------------------------------

/** What one resolution of a subscriber's grant on a table decided. */
export interface SubscriptionGrant {
  readonly guard: RowLevelGuardContext | undefined
  readonly plan: ReadAccessPlan
  /** The columns the stream may carry to this subscriber, row by row. */
  readonly columns: RowStreamColumns
  /** The rows a list of the table returns the subscriber (`readerRowsOf`). */
  readonly rows: RowReadAdmission
  /** Whose records the subscriber reaches, in an app serving several organisations. */
  readonly reach: OrganizationReach
  /** The grant reduced to one comparable string — see `grantFingerprint`. */
  readonly fingerprint: string
}

/**
 * Resolve a subscriber's grant on one table: the records API's roles and row
 * context (on a row-rule table the guard adds the caller's `user_access` roles
 * and loads what the rule reads), then the read plan. The handshake and the
 * periodic re-check both resolve through here, so a connection is never judged
 * by a second path that could drift from the first.
 */
export const subscriptionGrantOf = (
  session: Readonly<UserSession>,
  caller: GuardCaller,
  { table, app }: { readonly table: Table; readonly app: App }
): Effect.Effect<SubscriptionGrant, never, RequestServices> =>
  Effect.gen(function* () {
    const guard = yield* guardForTable(session, caller, table, app)
    const effectiveRoles =
      guard?.effectiveRoles ?? buildEffectiveRoles(caller.userRole, caller.userGroups)
    const admitted = resolveReadPlan(
      table,
      { userRole: caller.userRole, effectiveRoles },
      app,
      guard
    )
    const reach = yield* OrganizationBoundary
    const reader = { role: caller.userRole, groups: caller.userGroups }
    const { admission: rows, grants } = yield* readerRowsOf(app, table.name, { ...reader, session })
    const columns = rowStreamColumnsOf(app, table, reader, grants)
    // The handshake reports the columns her own role reads over the stream.
    const plan = { ...admitted, columnWhitelist: columns.own }
    const fingerprint = grantFingerprint({
      allowed: plan.allowed,
      columns: columns.own,
      rows,
      grants,
      rowContext: guard === undefined ? undefined : liveContextOf(table, guard),
      ...(reach.kind === 'neutral' ? {} : { reach: reachKeyOf(reach) }),
    })
    return { guard, plan, columns, rows, reach, fingerprint }
  }).pipe(Effect.withSpan('tables.subscription-grant-of'))

/** {@link subscriptionGrantOf} on the services of the request `c`. */
const resolveSubscriptionGrant = (
  c: Context,
  session: Readonly<UserSession>,
  caller: GuardCaller,
  target: { readonly table: Table; readonly app: App }
): Promise<SubscriptionGrant> => runDomainPromise(c, subscriptionGrantOf(session, caller, target))

/**
 * The grant at the handshake, or `undefined` when it could not be read.
 *
 * A fault answers exactly as a denial does, and a denial answers exactly as a
 * missing table: a `500` that only an existing table can produce would tell the
 * caller the table exists, which the `404` is there to hide.
 */
export const resolveHandshakeGrant = (
  c: Context,
  session: Readonly<UserSession>,
  caller: GuardCaller,
  { table, app }: { readonly table: Table; readonly app: App }
): Promise<SubscriptionGrant | undefined> =>
  resolveSubscriptionGrant(c, session, caller, { table, app }).catch(
    (cause: unknown): SubscriptionGrant | undefined => {
      // The refusal IS the answer — a grant that cannot be read is refused
      // exactly as a missing table is (see above), and the cause is logged on
      // the way past (E6).
      logError('[realtime] resolving a subscription grant failed; refusing it', cause, {
        table: table.name,
      })
      return undefined
    }
  )

/**
 * The caller's account role and groups, as the table middleware resolves them
 * for a request — on the services of the request that opened the connection.
 * The stored role is judged against the app's role vocabulary, as the records
 * API judges it: a name the app no longer declares grants nothing.
 */
export const resolveCaller = (c: Context, userId: string, app: App): Promise<GuardCaller> =>
  runDomainPromise(
    c,
    Effect.all({ userRole: getUserRole(userId, app), userGroups: getUserGroups(userId) })
  )

/**
 * The periodic re-check of one connection's grant: resolve it again from the
 * account up, and answer whether it is still the one the connection opened
 * with. The sweep memoises the caller per user and the grant per user and
 * table, so a user holding several connections to one table costs one
 * resolution per sweep, not one per connection. Whose records she reaches is
 * asked first, once per session: a connection that no longer works where it
 * was opened has no grant to compare.
 */
export const recheckGrant = (input: {
  readonly c: Context
  readonly session: Readonly<UserSession>
  readonly table: Table
  readonly app: App
  readonly grant: Pick<SubscriptionGrant, 'fingerprint' | 'reach'>
}): ((sweep: RecheckSweep) => Promise<boolean>) => {
  const { c, session, table, app } = input
  const { fingerprint, reach } = input.grant
  const held = organizationHeldSince(c, session)
  const at = reachKeyOf(reach)
  return async (sweep) => {
    if (held !== undefined && !(await sweep.memo(`reach:${session.id}:${at}`, held))) return false
    const caller = await sweep.memo(`caller:${session.userId}`, () =>
      resolveCaller(c, session.userId, app)
    )
    const grant = await sweep.memo(`grant:${session.userId}:${table.name}:${at}`, () =>
      resolveSubscriptionGrant(c, session, caller, { table, app })
    )
    return grant.fingerprint === fingerprint
  }
}

/**
 * Whether the subscriber's account still stands under `allowedEmailDomains`,
 * read fresh: an open connection is judged at each change it would carry, so
 * once its address has left the listed domains, by whatever road, or when it
 * was never proved, it carries nothing more. `undefined` on an app that lists no domain (nothing to judge).
 */
const addressStandingOf = (
  c: Context,
  session: Readonly<UserSession>,
  app: App
): (() => Promise<boolean>) | undefined =>
  restrictsEmailDomains(app.auth)
    ? () =>
        runDomainPromise(c, findUserAddressStanding(session.userId)).then(
          (account) => accountStandsInAllowedDomains(app.auth, account),
          // A standing that cannot be read is not one: the connection closes.
          () => false
        )
    : undefined

/**
 * Whether the connection's session still stands under `auth.sessions`, read
 * fresh at each change it would carry: its traffic is not a use, so a session
 * left idle past its timeout, opened past its absolute timeout, or replaced by
 * a newer sign-in carries nothing more. `undefined` without limits, for a
 * connection opened with an API key, which the limits do not bound: it lives
 * while its key is accepted (the re-check sweep judges that), and for a
 * signed-out visitor reading a public table, who holds no session at all: the
 * limits end sessions, and there is none to end, so the visitor keeps the
 * stream as she keeps the page.
 */
const sessionStandingOf = (
  c: Context,
  session: Readonly<UserSession>,
  app: App
): (() => Promise<boolean>) | undefined => {
  // Read with the environment: a session whose identity provider is no longer on has ended.
  // `app` is the one the connection subscribed with, captured for its lifetime: a provider
  // renamed, removed or turned off is a change of `auth` or `env`, both in `RESTART_KEYS`
  // (`classify-config-change.ts`), so it restarts the server and drops every socket before
  // a stale `app` could keep a session standing. The census in
  // `classify-config-change.test.ts` fails if either key leaves that list.
  const limits = sessionLimitsOf(app.auth, buildEnvLookup(app.env, requestEnv(c)))
  return limits === undefined || isGuestSession(session.userId) || resolvesApiKeySession(c)
    ? undefined
    : () =>
        runDomainPromise(c, sessionStandsUnderLimits(session.id, limits)).then(
          (stands) => stands,
          // A session that cannot be judged does not stand: the connection closes.
          () => false
        )
}

/**
 * Whether a connection's holder still works in the organisation it was opened
 * in, with the role she had there, judged before anything it would carry: a
 * person removed, given another role or working elsewhere since is sent nothing
 * more. One judgement answers a burst, or as long as the identity stamp has not
 * moved, which each of those acts moves. `undefined` in an app serving no
 * organisations, and for a signed-out visitor, who belongs to none.
 */
export const organizationStandingOf = (
  c: Context,
  session: Readonly<UserSession>
): (() => Promise<boolean>) | undefined => {
  const held = isGuestSession(session.userId) ? undefined : organizationHeldSince(c, session)
  if (held === undefined) return undefined
  const judged = stampSourceOf(c).then((stamp) => judgedPerBurst(held, { stamp }))
  return async () => (await judged)()
}

/**
 * The connection's standing, read at each change it would carry: its account
 * under `allowedEmailDomains`, its session under `auth.sessions`, and the
 * organisation it works in. `undefined` when the app sets none of them
 * (nothing to judge).
 */
export const accountStandingOf = (
  c: Context,
  session: Readonly<UserSession>,
  app: App
): (() => Promise<boolean>) | undefined => {
  const checks = [
    addressStandingOf(c, session, app),
    sessionStandingOf(c, session, app),
    organizationStandingOf(c, session),
  ].filter((check): check is () => Promise<boolean> => check !== undefined)
  if (checks.length === 0) return undefined
  return async () => (await Promise.all(checks.map((check) => check()))).every(Boolean)
}

/**
 * The newest identity stamp this server has read, as a live connection
 * compares it before judging its reader again (`ordered-delivery.ts`), or
 * `undefined` when the stamp vouches for nothing on this app: one that limits
 * its sessions (judged where the auth library reads each one, and partly by
 * time, which moves no stamp), or a server running without the stamp.
 */
export const stampSourceOf = async (c: Context): Promise<StampSource | undefined> =>
  runDomainPromise(
    c,
    Effect.map(IdentityStamp, (stamp) => (stamp.remembers ? stamp.newestStamp : undefined))
  ).catch(() => undefined)
