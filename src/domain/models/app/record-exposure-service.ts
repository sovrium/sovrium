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
 * Kinds of thing and details are matched as the engine moves their rows and
 * their values, by name first (`identity-pairing-service.ts`). A detail that goes
 * opens nothing. A kind of thing matching nothing holds no record yet and is
 * listed only when `newKinds` asks for it (the desktop builder's door): once,
 * marked `fresh`, so nothing is counted for it.
 * The records are as the database last took them, which may be older than the
 * configuration before: `lastTaken` adds what the candidate opens since then and
 * the configuration before did not, compared detail by detail, each opening
 * listed once.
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
import { pairDetails, pairKinds } from '@/domain/models/app/tables/identity-pairing-service'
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

/** The table each table of `after` was in `before`, matched as the engine moves rows. */
const storedTables = (
  before: App | undefined,
  after: App,
  authoredTableIds: AuthoredTableIds
): ReadonlyMap<Table, Table> => {
  const pairs = pairKinds(before?.tables ?? [], after.tables ?? [], ({ id }) =>
    id !== undefined && authoredTableIds.has(id) ? id : undefined
  )
  return new Map([...pairs].map(([stored, now]) => [now, stored] as const))
}

const fieldsOf = (table: Table): readonly FieldPart[] =>
  readAppParts({ tables: [table] }).entities[0]?.fields ?? []

const entityOf = (table: Table | undefined): EntityPart | undefined =>
  table === undefined ? undefined : readAppParts({ tables: [table] }).entities[0]

interface Pair {
  readonly before: App | undefined
  readonly after: App
  readonly stored: Table | undefined
  readonly now: Table
  readonly known: EntityPart | undefined
}

/** One opening, and the detail of the candidate it opens, when it is one detail. */
interface Opening {
  readonly exposure: RecordExposure
  readonly now: { readonly table: string; readonly field?: string | undefined }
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
const fieldOpenings = (pair: Pair, label: string): readonly Opening[] => {
  const { before, stored } = pair
  if (before === undefined || stored === undefined) return []
  const storedFields = fieldsOf(stored)
  const nowFields = pairDetails(storedFields, fieldsOf(pair.now))
  const knownFields = pairDetails(storedFields, pair.known?.fields ?? [])
  return storedFields.flatMap((field): readonly Opening[] => {
    const now = nowFields.get(field)
    if (now === undefined || !anyoneSees(pair.after, pair.now, now.name)) return []
    if (anyoneSees(before, stored, field.name)) return []
    const words = (knownFields.get(field) ?? field).display.toLowerCase()
    return [
      {
        exposure: {
          table: stored.name,
          label,
          action: 'see',
          field: { name: field.name, label: words },
        },
        now: { table: pair.now.name, field: now.name },
      },
    ]
  })
}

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
  /** List the details opened even on a kind of thing that opens as a whole. */
  readonly everyDetail?: boolean | undefined
  /** What the database holds: it may have taken an older version than `before`. */
  readonly lastTaken?: LastTaken | undefined
}

/** What the database last took, and the ids the author of `before` wrote. */
export interface LastTaken {
  /** Its tables, alone; when it cannot say, those of each version it may have taken, newest first. */
  readonly versions: ReadonlyArray<NonNullable<App['tables']>>
  readonly authoredTableIdsBefore: AuthoredTableIds
}

/** What is opened from one version to the candidate, worded with the labels of `namesAsOf` when given. */
const openingsOf = (inputs: ExposureInputs): readonly Opening[] => {
  const { before, candidate } = inputs
  const known = inputs.namesAsOf === undefined ? [] : readAppParts(inputs.namesAsOf).entities
  const stored = storedTables(before, candidate, inputs.authoredTableIds)
  // The same kinds of thing in the app as the person knew it.
  const knownAs = pairKinds((before ?? candidate).tables ?? [], known)
  return (candidate.tables ?? []).flatMap((now): readonly Opening[] => {
    const was = stored.get(now)
    const table = { table: now.name }
    if (before !== undefined && was === undefined)
      return freshExposure(inputs, now).map((exposure) => ({ exposure, now: table }))
    const asKnown = knownAs.get(was ?? now)
    const label = (asKnown ?? entityOf(was) ?? entityOf(now))?.display.toLowerCase() ?? now.name
    const pair: Pair = { before, after: candidate, stored: was, now, known: asKnown }
    const whole = tableExposures(pair, label).map((exposure) => ({ exposure, now: table }))
    const saysAll = whole.some(({ exposure }) => exposure.action === 'see')
    return saysAll && inputs.everyDetail !== true
      ? whole
      : [...whole, ...fieldOpenings(pair, label)]
  })
}

/** What an opening opens, as the database stores it. */
const storedKey = ({ exposure }: Opening): string =>
  JSON.stringify([exposure.table, exposure.action, exposure.field?.name])

/** What an opening opens, as the candidate names it. */
const nowKey = ({ exposure, now }: Opening): string =>
  JSON.stringify([now.table, exposure.action, now.field])

/** What is opened since a database took one version, and what of it the change itself makes. */
interface OpenedSince {
  readonly all: readonly Opening[]
  readonly added: readonly Opening[]
}

/**
 * The openings since the database took the app with `tables`, detail by detail on
 * both sides: a detail that left the app before its kind of thing opened is not
 * taken for opened with it.
 */
const openedSince = (
  inputs: ExposureInputs,
  before: App,
  tables: NonNullable<App['tables']>,
  authoredTableIdsBefore: AuthoredTableIds
): OpenedSince => {
  const taken: App = { ...before, tables }
  const namesAsOf = inputs.namesAsOf ?? before
  const all = openingsOf({
    ...inputs,
    before: taken,
    namesAsOf,
    newKinds: false,
    everyDetail: true,
  })
  const alreadyMade = new Set(
    openingsOf({
      before: taken,
      candidate: before,
      authoredTableIds: authoredTableIdsBefore,
      everyDetail: true,
    }).map(storedKey)
  )
  return { all, added: all.filter((opening) => !alreadyMade.has(storedKey(opening))) }
}

/** The openings by what they open in the candidate, the first of each kept. */
const byWhatOpens = (openings: readonly Opening[]): ReadonlyMap<string, Opening> =>
  new Map(
    [
      ...new Map(openings.toReversed().map((opening) => [nowKey(opening), opening] as const)),
    ].toReversed()
  )

/**
 * Every opening to anyone the candidate makes over records that may exist, from
 * the configuration before, then from what the database last took; each once, and
 * named by the table and the column the database holds.
 */
export const findRecordExposures = (inputs: ExposureInputs): readonly RecordExposure[] => {
  const { before, lastTaken } = inputs
  const made = openingsOf(inputs)
  if (before === undefined || lastTaken === undefined) return made.map(({ exposure }) => exposure)
  const since = lastTaken.versions.map((tables) =>
    openedSince(inputs, before, tables, lastTaken.authoredTableIdsBefore)
  )
  const stored = byWhatOpens(since.flatMap(({ all }) => all))
  const added = since.flatMap((opened) => opened.added)
  const listed = new Set(made.map(nowKey))
  const seenWhole = new Set(
    [...made, ...added].flatMap(({ exposure, now }) =>
      exposure.action === 'see' && now.field === undefined ? [now.table] : []
    )
  )
  const more = [...byWhatOpens(added).values()].filter(
    (opening) =>
      !listed.has(nowKey(opening)) &&
      !(opening.now.field !== undefined && seenWhole.has(opening.now.table))
  )
  return [
    ...made.map((opening): RecordExposure => {
      const held = stored.get(nowKey(opening))?.exposure
      if (held === undefined) return opening.exposure
      const { exposure } = opening
      return {
        ...exposure,
        table: held.table,
        ...(exposure.field === undefined || held.field === undefined
          ? {}
          : { field: { name: held.field.name, label: exposure.field.label } }),
      }
    }),
    ...more.map(({ exposure }) => exposure),
  ]
}
