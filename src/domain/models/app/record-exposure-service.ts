/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change would open to more people over records that may already
 * exist: who could reach each kind of thing and each detail, before and after,
 * as the engine itself decides it.
 *
 * "Anyone" is everyone who needs no one's say to get in: a visitor who is not
 * signed in, a person who signs themselves up through any way in whose sign-up
 * is open (they hold the app's default role), and a guest of the anonymous
 * way in (they hold its role). Each is judged by the records API's own gates,
 * on the RESOLVED grants (`inherit` and `override` applied, an omitted rule
 * read as the engine reads it): the table evaluator for each role and for the
 * signed-out visitor (`anonymousGrant` when the app has no sign-in), and the
 * field read rules with their defaults.
 * Opened to anyone:
 *
 * - seeing a kind of thing;
 * - a detail anyone may now see, on a kind of thing anyone sees;
 * - changing or deleting a kind of thing.
 *
 * Adding a record is never listed: it opens nothing that exists, and it is how
 * a public form works.
 *
 * Kinds of thing are matched as the engine moves their rows: a table whose id
 * its author wrote is the stored table holding that id, whatever its name;
 * any other is the table of the same name. A kind of thing matching nothing
 * holds no record yet and is listed only when `newKinds` asks for it (the
 * desktop builder's door): once, marked `fresh`, so nothing is counted for it.
 * With no configuration before (it does not exist or does not load), every
 * kind of thing anyone could reach is an opening: the records may be there all
 * the same.
 *
 * Each exposure names the kind of thing by the table its records are in (the
 * name it had before) and by the label the person knows it by: the label in
 * `namesAsOf` when given (the app as it was before the request), else the one
 * it had before this change, else its new one.
 */

import {
  anonymousGrant,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { anonymousStrategyOf } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  forRoles,
  type PermissionOperation,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { resolveSignUpAllowed } from '@/domain/models/app/auth/sign-up-service'
import {
  audienceReadsField,
  VISITOR_AUDIENCE,
  type ReadAudience,
} from '@/domain/models/app/tables/read-audience-service'
import { readAppParts, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

/** What anyone could now do to records that exist. */
export type ExposedAction = 'see' | 'change' | 'delete'

/** One opening over existing records. */
export interface RecordExposure {
  /** The table the records are in. */
  readonly table: string
  /** How the person names several of them, in lower case. */
  readonly label: string
  readonly action: ExposedAction
  /** The detail anyone could now see, when the opening is one detail. */
  readonly field?: { readonly name: string; readonly label: string } | undefined
  /** A kind of thing this change adds: it holds no record yet. */
  readonly fresh?: true | undefined
}

const OPERATIONS: Readonly<Record<ExposedAction, PermissionOperation>> = {
  see: 'read',
  change: 'update',
  delete: 'delete',
}

type Table = NonNullable<App['tables']>[number]

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const records = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** Whether any way in lets a stranger create an account: each door's own setting, then the app's. */
export const anyoneCanSignUp = (app: App): boolean => {
  const { auth } = app
  if (!isRecord(auth)) return false
  const appWide = auth['allowSignUp'] === true ? true : undefined
  const doors = [...records(auth['strategies']), ...records(auth['sso'])]
  const doorOpens = doors.some(
    (door) =>
      resolveSignUpAllowed(
        typeof door['allowSignUp'] === 'boolean' ? door['allowSignUp'] : undefined,
        appWide
      ) && door['type'] !== 'anonymous'
  )
  return appWide === true || doorOpens
}

/** Everyone who needs no one's say to get in, as the evaluators name them. */
export const strangersOf = (app: App): readonly ReadAudience[] => {
  const guest = anonymousStrategyOf(app)
  return [
    VISITOR_AUDIENCE,
    ...(anyoneCanSignUp(app)
      ? [{ kind: 'role', role: app.auth?.defaultRole ?? 'member' } as const]
      : []),
    ...(guest === undefined ? [] : [{ kind: 'role', role: guest.role } as const]),
  ]
}

/** Whether `audience` may do `operation` to `table`, by the engine's own gate. */
const audienceMay = (
  app: App,
  table: Table,
  operation: PermissionOperation,
  audience: ReadAudience
): boolean => {
  if (audience.kind === 'role') return forRoles(operation)(table, [audience.role], app)
  return servesNoAuthVisitor(app)
    ? anonymousGrant(table, operation, app)
    : forRoles(operation)(table, [SIGNED_OUT_VISITOR_ROLE], app)
}

const anyoneMay = (app: App, table: Table, action: ExposedAction): boolean =>
  strangersOf(app).some((audience) => audienceMay(app, table, OPERATIONS[action], audience))

const anyoneSees = (app: App, table: Table, field: string): boolean =>
  strangersOf(app).some(
    (audience) =>
      audienceMay(app, table, 'read', audience) &&
      audienceReadsField(app, table.name, field, audience)
  )

/** The stored table each candidate table is, matched as the engine moves rows. */
const storedTableOf = (
  before: App,
  table: Table,
  authoredTableIds: AuthoredTableIds
): Table | undefined => {
  const tables = before.tables ?? []
  const byId =
    table.id !== undefined && authoredTableIds.has(table.id)
      ? tables.find((old) => old.id === table.id)
      : undefined
  return byId ?? tables.find((old) => old.name === table.name)
}

const fieldsOf = (table: Table): readonly FieldPart[] =>
  readAppParts({ tables: [table] }).entities[0]?.fields ?? []

/** The same detail in another version: by id when both carry one, else by name. */
const sameField = (fields: readonly FieldPart[], field: FieldPart): FieldPart | undefined =>
  fields.find((other) =>
    other.id !== undefined && field.id !== undefined
      ? other.id === field.id
      : other.name === field.name
  )

const entityOf = (table: Table | undefined): EntityPart | undefined =>
  table === undefined ? undefined : readAppParts({ tables: [table] }).entities[0]

interface Pair {
  readonly before: App | undefined
  readonly after: App
  readonly stored: Table | undefined
  readonly now: Table
  readonly known: EntityPart | undefined
}

const tableExposures = (pair: Pair, label: string): readonly RecordExposure[] =>
  (Object.keys(OPERATIONS) as ExposedAction[]).flatMap((action) => {
    const was =
      pair.before !== undefined &&
      pair.stored !== undefined &&
      anyoneMay(pair.before, pair.stored, action)
    const table = pair.stored?.name ?? pair.now.name
    return anyoneMay(pair.after, pair.now, action) && !was ? [{ table, label, action }] : []
  })

/** Details anyone may now see, on a kind of thing anyone already saw. */
const fieldExposures = (pair: Pair, label: string): readonly RecordExposure[] => {
  const { before, stored } = pair
  if (before === undefined || stored === undefined) return []
  const nowFields = fieldsOf(pair.now)
  return fieldsOf(stored).flatMap((field): readonly RecordExposure[] => {
    const now = sameField(nowFields, field)
    if (now === undefined || !anyoneSees(pair.after, pair.now, now.name)) return []
    if (anyoneSees(before, stored, field.name)) return []
    const known = pair.known === undefined ? undefined : sameField(pair.known.fields, field)
    return [
      {
        table: stored.name,
        label,
        action: 'see',
        field: { name: field.name, label: (known ?? field).display.toLowerCase() },
      },
    ]
  })
}

/** The same kind of thing in the app as the person knew it: by id when both carry one, else by name. */
const knownAs = (known: readonly EntityPart[], table: Table): EntityPart | undefined =>
  known.find((entity) =>
    entity.id !== undefined && typeof table.id === 'number'
      ? entity.id === table.id
      : entity.name === table.name
  )

/** A kind of thing the change adds, listed once when anyone could reach it and `newKinds` asks. */
const freshExposure = (inputs: ExposureInputs, now: Table): readonly RecordExposure[] => {
  if (inputs.newKinds !== true) return []
  const label = entityOf(now)?.display.toLowerCase() ?? now.name
  const pair: Pair = {
    before: undefined,
    after: inputs.candidate,
    stored: undefined,
    now,
    known: undefined,
  }
  const first = tableExposures(pair, label)[0]
  return first === undefined ? [] : [{ ...first, fresh: true }]
}

/** What the comparison reads: both decoded apps, the ids the candidate's author wrote. */
export interface ExposureInputs {
  /** The app as it is; `undefined` when it does not exist or does not load. */
  readonly before: App | undefined
  readonly candidate: App
  readonly authoredTableIds: AuthoredTableIds
  /** The app as the person knew it before the request, as parsed. */
  readonly namesAsOf?: unknown
  /** List a kind of thing the change adds, which anyone could reach, once and marked fresh. */
  readonly newKinds?: boolean | undefined
}

/**
 * Every opening to anyone the candidate makes over records that may exist,
 * worded with the labels of `namesAsOf` when given.
 */
export const findRecordExposures = (inputs: ExposureInputs): readonly RecordExposure[] => {
  const { before, candidate } = inputs
  const known = inputs.namesAsOf === undefined ? [] : readAppParts(inputs.namesAsOf).entities
  return (candidate.tables ?? []).flatMap((now) => {
    const stored =
      before === undefined ? undefined : storedTableOf(before, now, inputs.authoredTableIds)
    if (before !== undefined && stored === undefined) return freshExposure(inputs, now)
    const asKnown = knownAs(known, stored ?? now)
    const label = (asKnown ?? entityOf(stored) ?? entityOf(now))?.display.toLowerCase() ?? now.name
    const pair: Pair = { before, after: candidate, stored, now, known: asKnown }
    const whole = tableExposures(pair, label)
    return whole.some((exposure) => exposure.action === 'see')
      ? whole
      : [...whole, ...fieldExposures(pair, label)]
  })
}
