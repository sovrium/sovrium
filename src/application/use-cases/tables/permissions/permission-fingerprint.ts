/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The permission fingerprint: who an answer was computed for.
 *
 * An answer kept in memory may be served again only to a caller for whom the
 * authorisation evaluator would decide exactly as it did then. So the
 * fingerprint carries every fact the evaluator reads about a caller, one
 * input per kind of `CALLER_FACT_KINDS` (her role, her groups, her assignment
 * roles, her email, her account attributes, her assignments in every scope the
 * app's rules name, the organisation she works in and her role there), beside her account itself, whether she is signed out, and
 * what the request alone says of her (the read passwords she unlocked, the
 * language she reads in).
 *
 * It is computed on every request, through the same readers the evaluator
 * uses, which answer from the request's memory of its caller: a fact the
 * identity stamp vouches for costs no statement, and a fact that changed (a
 * role lowered, a group left, an assignment revoked, by the engine or by an
 * SQL client) reads differently at once. Nothing is flushed: she simply asks
 * under another fingerprint, and misses.
 *
 * A fact is read only when the app's config can make an answer depend on it:
 * assignment roles when a table declares row-level rules, her email and her
 * attributes when the config names them. The rest is free.
 */

import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { rememberedForCaller } from '@/application/ports/services/identity-stamp'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { findUserAttributesById } from '@/application/use-cases/auth/find-user-attributes'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  reachKeyOf,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { assignmentScopeKeysOfRule } from '@/domain/models/app/tables/row-level-evaluator-service'
import { logError } from '@/infrastructure/logging'
import { getUserAccessRoles } from '../user-groups'
import { loadContextWithKnownEmail } from './row-level-enforcement'
import type { CallerFactKind } from '@/application/ports/services/identity-stamp'
import type { App } from '@/domain/models/app'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'

/** The caller a fingerprint is taken of, as the table routes resolved her. */
export interface FingerprintCaller {
  readonly userId: string
  /** Her effective role, as the request resolved it. */
  readonly role: string
  /** The names of her groups, as the request resolved them. */
  readonly groups: readonly string[]
  /** What the request alone says of her: unlocked read passwords, language. */
  readonly request?: readonly string[]
}

/** Which facts about a caller an app's config can make an answer depend on. */
export interface FingerprintNeeds {
  readonly accessRoles: boolean
  readonly email: boolean
  readonly attributes: boolean
  /** The row-level rules of every table whose rules name an assignment scope. */
  readonly scoped: readonly RowLevelPermissions[]
  /** The tables whose rows a record grant opens (`auth.scopeTables`). */
  readonly scopeTables: readonly string[]
  /**
   * Whether the config may make an answer depend on WHICH account reads it,
   * beyond the facts above: it names `$currentUser`, or declares a bucket
   * whose download condition may name a file's owner.
   */
  readonly namesTheReader: boolean
}

const rulesOf = (rules: RowLevelPermissions) => [
  rules.read?.when,
  rules.write?.when,
  rules.create?.when,
  rules.delete?.when,
]

/** Her address as a rule names it: `$currentUser.email`, or `{ kind: 'scalar', name: 'email' }`. */
const NAMES_HER_ADDRESS =
  /user\.email|"kind":"scalar","name":"email"|"name":"email","kind":"scalar"/i

/** `$currentUser` in any spelling an author may carry over: the reader, named. */
const NAMES_THE_READER = /currentuser|current_user/i

/**
 * The facts `app`'s config can read about a caller. A pure reading of the
 * config: a caller that asks often keeps it per app (the table routes do).
 */
export const fingerprintNeedsOf = (app: App): FingerprintNeeds => {
  const declared = (app.tables ?? []).flatMap((table) =>
    table.rowLevelPermissions === undefined ? [] : [table.rowLevelPermissions]
  )
  const text = JSON.stringify(app)
  const scopeTables = app.auth?.scopeTables ?? []
  return {
    // Her grant roles decide under row-level rules, and on a table her grants open.
    accessRoles: declared.length > 0 || scopeTables.length > 0,
    // A config that never names the address or an attribute cannot compare one.
    // Both spellings a rule names her address in: the reference, and its object form.
    email: NAMES_HER_ADDRESS.test(text),
    attributes: /attributes/i.test(text),
    scoped: declared.filter(
      (rules) => rulesOf(rules).flatMap(assignmentScopeKeysOfRule).length > 0
    ),
    scopeTables,
    namesTheReader: NAMES_THE_READER.test(text) || (app.buckets ?? []).length > 0,
  }
}

/**
 * The inputs of a fingerprint, by the kind of fact each carries. Every kind
 * the identity stamp may remember has its input here: a unit test holds this
 * record's keys equal to `CALLER_FACT_KINDS`.
 */
export type FingerprintFacts = Readonly<Record<CallerFactKind, unknown>>

/**
 * Her assignments in every scope a rule of the app names, read through the
 * evaluator's own loader (one read per scope, shared with it for the request).
 */
const assignmentsOf = (caller: FingerprintCaller, scoped: readonly RowLevelPermissions[]) =>
  Effect.map(
    Effect.forEach(scoped, (rules) =>
      loadContextWithKnownEmail(
        { userId: caller.userId, role: caller.role, isUnrestricted: false },
        rules
      )
    ),
    (contexts) =>
      [
        ...new Map(
          contexts.flatMap((context) =>
            [...context.assignments].map(([scope, ids]) => [scope, ids.toSorted()] as const)
          )
        ),
      ].toSorted(([a], [b]) => a.localeCompare(b))
  )

/**
 * Her record grants on every table her grants open (`auth.scopeTables`), under
 * each grant role she holds: the rows she reads of such a table are the ones
 * they name (`row-read-admission.ts`), so a grant narrowed or withdrawn must
 * read differently at once. A grant that cannot be read is answered as a value
 * no other request shares: nothing computed beside it is served again.
 */
const scopeGrantsOf = (
  caller: FingerprintCaller,
  scopeTables: readonly string[],
  accessRoles: readonly string[]
) =>
  Effect.gen(function* () {
    const scopes = scopeTables.flatMap((table) => accessRoles.map((role) => [table, role] as const))
    if (scopes.length === 0) return []
    const repo = yield* DataSourceRepository
    return yield* Effect.forEach(scopes, ([table, role]) =>
      rememberedForCaller(
        // The key her row admission reads the same grant under: one reading serves both.
        { kind: 'assignments', scope: JSON.stringify([table, role]) },
        caller.userId,
        repo.fetchUserAssignments(caller.userId, table, role)
      ).pipe(
        Effect.map((ids) => ids.map(String).toSorted()),
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[PERMISSIONS] A record grant could not be read for a kept answer', cause, {
              tableSlug: table,
              userId: caller.userId,
            })
          )
        ),
        // effect-swallow: the read itself decides what she sees; here an unread grant only makes this request share no kept answer.
        Effect.orElseSucceed(() => [`unread:${crypto.randomUUID()}`]),
        Effect.map((ids) => [`${table}.${role}`, ids] as const)
      )
    )
  })

/** The facts of a signed-in caller the app's config can read, each through the evaluator's reader. */
export const fingerprintFactsOf = Effect.fn('tables.permission-fingerprint-facts')(function* (
  caller: FingerprintCaller,
  needs: FingerprintNeeds
) {
  const accessRoles = needs.accessRoles ? yield* getUserAccessRoles(caller.userId) : []
  const email = needs.email ? yield* findUserEmailById(caller.userId) : undefined
  const attributes = needs.attributes ? yield* findUserAttributesById(caller.userId) : {}
  const assignments = [
    ...(yield* assignmentsOf(caller, needs.scoped)),
    ...(yield* scopeGrantsOf(caller, needs.scopeTables, accessRoles)),
  ]
  return {
    role: caller.role,
    groups: caller.groups.toSorted(),
    accessRoles: accessRoles.toSorted(),
    email: email ?? null,
    attributes,
    assignments,
    organization: reachKeyOf(yield* OrganizationBoundary),
  } satisfies FingerprintFacts
})

/** The facts of a caller with no account: nothing about her resolves. */
const signedOutFactsOf = (
  caller: FingerprintCaller,
  reach: OrganizationReach
): FingerprintFacts => ({
  role: caller.role,
  groups: caller.groups.toSorted(),
  accessRoles: [],
  email: null,
  attributes: {},
  assignments: [],
  organization: reachKeyOf(reach),
})

/**
 * The fingerprint of `caller` on an app whose config reads `needs` about her:
 * one text, equal for two requests only when the evaluator would read the same
 * facts about both.
 *
 * It names her account unless `account` is `false`, which only a caller that
 * has established that no answer can depend on WHICH account reads it
 * ({@link answersMayNameTheAccount}) may pass: two people of the same role and
 * the same groups then read alike. The answers kept between writes always name
 * it.
 */
export const permissionFingerprintOf = Effect.fn('tables.permission-fingerprint')(function* (
  caller: FingerprintCaller,
  needs: FingerprintNeeds,
  options: { readonly account?: boolean } = {}
) {
  const signedOut = isGuestSession(caller.userId)
  const facts = signedOut
    ? signedOutFactsOf(caller, yield* OrganizationBoundary)
    : yield* fingerprintFactsOf(caller, needs)
  const who = options.account === false ? 'user' : `user:${caller.userId}`
  return JSON.stringify([signedOut ? 'visitor' : who, facts, [...(caller.request ?? [])]])
})

/** Whether the config reads any fact about a caller beyond her role and her groups. */
export const readsCallerFacts = (needs: FingerprintNeeds): boolean =>
  needs.accessRoles ||
  needs.email ||
  needs.attributes ||
  needs.scoped.length > 0 ||
  needs.scopeTables.length > 0

/**
 * Whether an answer to the read `readKey`, on an app whose config reads
 * `needs`, may depend on which account reads it, beyond her role and her
 * groups: a fact the config reads about her ({@link readsCallerFacts}), a
 * rule, filter or view naming `$currentUser` or a bucket
 * ({@link FingerprintNeeds.namesTheReader}), or a read naming her. In doubt,
 * it may. The config is read once per app (its `needs`), never per read.
 */
export const answersMayNameTheAccount = (needs: FingerprintNeeds, readKey: string): boolean =>
  readsCallerFacts(needs) || needs.namesTheReader || NAMES_THE_READER.test(decodedReadKey(readKey))

const decodedReadKey = (readKey: string): string => {
  try {
    return decodeURIComponent(readKey)
  } catch {
    return readKey
  }
}
