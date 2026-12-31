/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium check <path> --as <who>`: what one person may do with each kind of
 * thing of the app, from the configuration alone.
 *
 * Each verdict is the table permissions use-case's own
 * ({@link createGetPermissionsProgram}, the one behind
 * `GET /api/tables/{table}/permissions`), asked with a caller built the way the
 * server builds one: a signed-in person holding the role, the signed-out
 * visitor of an app with sign-in, or the visitor of an app nobody signs in
 * to. Its not-found answer is the hidden kind of thing. No rule is evaluated
 * here a second time.
 */

import { Data, Effect } from 'effect'
import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import {
  ACCESS_CHECK_ANYONE,
  type AccessCheckAnswer,
} from '@/domain/models/api/tables/access-check'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { getEffectivePermissions } from '@/domain/models/app/auth/permission-inheritance-service'
import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import {
  readAppParts,
  resolveEntity,
  resolveField,
  type AppParts,
  type EntityPart,
} from '@/domain/models/app/edit-operation-app-parts-service'
import { findGlossaryEntry } from '@/domain/models/app/glossary/glossary-service'
import {
  accessCheckSummary,
  fitAccessCheckAnswer,
} from '@/domain/models/app/tables/access-check-answer-service'
import {
  accessCheckRoleNames,
  accessCheckTableOf,
  rowRuleWords,
  type GrantedAccess,
} from '@/domain/models/app/tables/access-check-service'
import {
  TableNotFoundError,
  createGetPermissionsProgram,
  type TableCaller,
} from './table-operations'
import type { App } from '@/domain/models/app'

/** A question the configuration cannot answer as asked: what is wrong, and the call that answers. */
export class AccessCheckRefusal extends Data.TaggedError('AccessCheckRefusal')<{
  readonly headline: string
  readonly guidance: string
}> {}

/** What `sovrium check` was asked. */
export interface AccessCheckRequest {
  readonly as: string
  readonly about?: string | undefined
}

/** The caller the server builds for `as`, or the refusal of a role this app cannot hold. */
const callerFor = (app: App, as: string): Effect.Effect<TableCaller, AccessCheckRefusal> => {
  if (as === ACCESS_CHECK_ANYONE)
    return Effect.succeed(
      servesNoAuthVisitor(app)
        ? { role: GUEST_USER_ID, groups: [], anonymous: true }
        : { role: SIGNED_OUT_VISITOR_ROLE, groups: [], anonymous: true }
    )
  if (servesNoAuthVisitor(app))
    return Effect.fail(
      new AccessCheckRefusal({
        headline: `Nobody signs in to this app, so no one holds the "${as}" role: every person is a visitor.`,
        guidance: `Ask what a visitor may do with: sovrium check <path> --as ${ACCESS_CHECK_ANYONE}`,
      })
    )
  const roles = accessCheckRoleNames(BUILT_IN_ROLES, app)
  if (roles.includes(as))
    return Effect.succeed({ role: as, groups: [], accessRoles: [], anonymous: false })
  return Effect.fail(
    new AccessCheckRefusal({
      headline: `"${as}" is not a role of this app. Its roles are ${roles.join(', ')}.`,
      guidance: `Ask as one of them, or as a visitor who is not signed in with --as ${ACCESS_CHECK_ANYONE}.`,
    })
  )
}

/** What `--about` named: the kinds of thing asked about, and the detail when it named one. */
interface AboutScope {
  readonly entities: readonly EntityPart[]
  readonly detail?: string
}

/** Resolve `--about` like `where_is`: the app's own names first, then the glossary's words. */
const scopeFor = (
  parts: AppParts,
  app: App,
  about: string | undefined
): Effect.Effect<AboutScope, AccessCheckRefusal> => {
  const { entities } = parts
  if (about === undefined) return Effect.succeed({ entities })
  const named = resolveEntity(parts, about)
  if ('entity' in named) return Effect.succeed({ entities: [named.entity] })
  const holding = entities.filter((entity) => resolveField(entity, about) !== undefined)
  const [first] = holding
  if (first !== undefined)
    return Effect.succeed({
      entities: holding,
      detail: resolveField(first, about)?.display ?? about,
    })
  const viaGlossary = findGlossaryEntry(app.glossary, about)?.entry
  const target = entities.find((entity) => entity.name === viaGlossary?.table)
  if (target !== undefined) {
    const field = target.fields.find((candidate) => candidate.name === viaGlossary?.field)
    return Effect.succeed(
      field === undefined ? { entities: [target] } : { entities: [target], detail: field.display }
    )
  }
  const nearest = nearestBusinessNames(about, [
    ...entities.map((entity) => entity.display),
    ...entities.flatMap((entity) => entity.fields.map((field) => field.display)),
  ])
  return Effect.fail(
    new AccessCheckRefusal({
      headline: `This app has nothing called "${about}".`,
      guidance:
        nearest.length > 0
          ? `The nearest names are ${nearest.join(', ')}. Ask about one of them with --about.`
          : `Ask about one of its kinds of thing: ${entities.map((entity) => entity.display).join(', ')}.`,
    })
  )
}

/** The use-case's answer for one table, `undefined` where it answers not found. */
const grantedFor = (app: App, table: string, caller: TableCaller) =>
  createGetPermissionsProgram(table, app, caller).pipe(
    Effect.map((granted): GrantedAccess | undefined => granted),
    Effect.catchIf(
      (error): error is TableNotFoundError => error instanceof TableNotFoundError,
      () => Effect.undefined
    )
  )

/** What one person may do with each kind of thing asked about, sized for a small reader. */
export const createAccessCheckProgram = (
  app: App,
  request: AccessCheckRequest
): Effect.Effect<AccessCheckAnswer, AccessCheckRefusal | Error> =>
  Effect.gen(function* () {
    const caller = yield* callerFor(app, request.as)
    const scope = yield* scopeFor(readAppParts(app), app, request.about)
    const tables = yield* Effect.forEach(scope.entities, (entity) =>
      Effect.map(grantedFor(app, entity.name, caller), (granted) => {
        const table = app.tables?.find((candidate) => candidate.name === entity.name)
        const details = entity.fields.map((field) => ({ name: field.name, display: field.display }))
        return accessCheckTableOf({
          display: entity.display,
          details,
          rules: getEffectivePermissions(table, app) as
            Readonly<Record<string, unknown>> | undefined,
          granted,
          someRecords: rowRuleWords(table?.rowLevelPermissions, details, caller.role),
          noSignIn: servesNoAuthVisitor(app),
        })
      })
    )
    const summary = accessCheckSummary(request.as, tables, scope.detail)
    return fitAccessCheckAnswer(request.as, summary, tables)
  }).pipe(Effect.withSpan('tables.create-access-check-program'))
