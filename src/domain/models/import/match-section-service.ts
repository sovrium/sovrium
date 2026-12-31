/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `match` section of the report: what an import into the app's own tables
 * did, or will do, by the names the config uses and the labels the screen
 * shows. Every part with nothing to say is left out, or empty.
 */

import { isOpenToEveryone, toPermissionValue } from '@/domain/models/app/auth/permission-evaluation'
import { choiceValueOf } from './match-changes-service'
import { laterSectionOf, listTallyOf } from './match-later-section-service'
import type { ImportReport } from './import-report'
import type { AppTable } from './match-app-service'
import type { FieldPlace } from './match-fields-service'
import type { MatchLanding } from './match-landing-service'
import type { TablePlan } from './table-mapper-service'

type Section = NonNullable<ImportReport['match']>
type Json = Readonly<Record<string, unknown>>

/** What the section reads besides the landing. */
export interface MatchReporting {
  /** The page that shows a list of its own, once pages are planned. */
  readonly pathOf: (table: string) => string | undefined
  /** Whether the run brings the records, and not the tables alone. */
  readonly records: boolean
}

const tablesOf = (landing: MatchLanding, reporting: MatchReporting): Section['tables'] => {
  const { places, input } = landing.draft
  return [
    ...places.map((place): Section['tables'][number] => {
      const { source, name, target, outcome, couldBe } = place
      const path = outcome === 'filled' ? undefined : reporting.pathOf(name)
      const landed = source.records.length - listTallyOf(landing, place).deleted
      return {
        source: source.name,
        table: name,
        label: target?.label ?? source.name,
        outcome,
        records: reporting.records ? landed : 0,
        ...(couldBe.length === 0 ? {} : { couldBe }),
        ...(path === undefined ? {} : { path }),
        again: input.identities[source.sourceId] === 'row-position' ? 'unsafe' : 'safe',
      }
    }),
    ...landing.left.map(({ place, reason, records }): Section['tables'][number] => ({
      source: place.source.name,
      table: place.name,
      label: place.target?.label ?? place.source.name,
      outcome: place.outcome,
      records,
      again: reason === 'unidentified' ? 'unsafe' : 'safe',
    })),
  ]
}

const isAdded = (place: FieldPlace): place is Extract<FieldPlace, { readonly kind: 'added' }> =>
  place.kind === 'added'

const addedFieldsOf = ({ draft }: MatchLanding): Section['addedFields'] =>
  draft.placed.flatMap(({ place, fields, gained }) =>
    fields.filter(isAdded).flatMap(({ source, couldBe }) => {
      const field = gained.get(source.sourceId)
      return field === undefined
        ? []
        : [
            {
              table: place.name,
              field,
              label: source.name,
              source: source.name,
              ...(couldBe.length === 0 ? {} : { couldBe: couldBe.map((one) => one.name) }),
            },
          ]
    })
  )

const joinedFieldsOf = ({ draft }: MatchLanding): NonNullable<Section['joinedFields']> =>
  draft.placed.flatMap(({ place, fillings }) =>
    fillings
      .filter((one) => one.sources.length > 1)
      .map(({ target, sources }) => ({
        table: place.name,
        field: target.name,
        sources: sources.map((one) => one.name),
      }))
  )

const addedChoicesOf = ({ changes }: MatchLanding): Section['addedChoices'] =>
  changes.flatMap(({ table, options }) =>
    options.map(({ field, options: added }) => ({
      table,
      field,
      choices: added.map(choiceValueOf),
    }))
  )

const keptValuesOf = ({ keeping, tables }: MatchLanding): Section['keptValues'] =>
  keeping.map(({ table, field, name }) => ({
    table: table.name,
    field: field.name,
    keptIn: name,
    records: tables
      .filter(({ fitted }) => fitted.placed.place.target === table)
      .flatMap(({ fitted }) => fitted.records)
      .filter((record) => record.kept[field.name] !== undefined).length,
  }))

const permissionsOf = (entry: Json): Json => {
  const { permissions } = entry
  return typeof permissions === 'object' && permissions !== null ? (permissions as Json) : {}
}

/** The views of a table a person who is not signed in may open; the whole table when it is public. */
const shownOf = (table: AppTable): NonNullable<Section['shownToEveryone']> => {
  if (isOpenToEveryone(toPermissionValue(permissionsOf(table.entry)['read'])))
    return [{ table: table.name }]
  const { views } = table.entry
  return (Array.isArray(views) ? (views as readonly Json[]) : [])
    .filter((view) => {
      const permissions = permissionsOf(view)
      return (
        permissions['public'] === true || isOpenToEveryone(toPermissionValue(permissions['read']))
      )
    })
    .map((view) => ({ table: table.name, view: String(view['name']) }))
}

const orNothing = <K extends string, A>(key: K, entries: readonly A[]) =>
  (entries.length === 0 ? {} : { [key]: entries }) as { readonly [key in K]?: readonly A[] }

/** The section of one import. */
export const matchSectionOf = (landing: MatchLanding, reporting: MatchReporting): Section => ({
  tables: tablesOf(landing, reporting),
  addedFields: addedFieldsOf(landing),
  ...orNothing('joinedFields', joinedFieldsOf(landing)),
  ...orNothing(
    'linkedByName',
    (reporting.records ? landing.links : [])
      .filter((link) => link.tied + Object.keys(link.untied).length > 0)
      .map(({ table, target, source, to, tied, added }) => ({
        table,
        field: target.name,
        source: source.name,
        to,
        tied,
        added,
      }))
  ),
  addedChoices: addedChoicesOf(landing),
  keptValues: reporting.records ? keptValuesOf(landing) : [],
  liftedRules: landing.lifted,
  ...orNothing('shownToEveryone', landing.receiving.flatMap(shownOf)),
  ...laterSectionOf(landing, reporting.records),
})

/**
 * The mapper's own report, on what the app gains alone: the lists of its own
 * and the fields its tables lacked. What fills a field the app has is told by
 * the `match` section.
 */
export const gainedSectionOf = ({ draft }: MatchLanding): TablePlan['section'] => {
  const { places, placed, plan } = draft
  const own = new Set(places.filter((one) => one.target === undefined).map((one) => one.name))
  const gained = new Set(
    placed.flatMap(({ place, gained: names }) =>
      [...names.values()].map((field) => `${place.name}\u0000${field}`)
    )
  )
  const { section } = plan
  return {
    ...section,
    created: section.created.filter((one) => own.has(one.name)),
    fields: section.fields.filter(
      (one) => own.has(one.table) || gained.has(`${one.table}\u0000${one.field}`)
    ),
    views: section.views.filter((one) => own.has(one.table)),
  }
}

/** The label the app shows for a name of its config, for the report's sentences. */
export interface MatchLabels {
  readonly table: (name: string) => string
  readonly field: (table: string, name: string) => string
}

/** The labels of the app as it is once the import is written. */
export const labelsOf = ({ draft, keeping }: MatchLanding): MatchLabels => {
  const tables = new Map([
    ...draft.places.map((place) => [place.name, place.target?.label ?? place.source.name] as const),
    ...draft.app.map((table) => [table.name, table.label] as const),
  ])
  const fields = new Map([
    ...draft.app.flatMap((table) =>
      table.fields.map((field) => [`${table.name}\u0000${field.name}`, field.label] as const)
    ),
    ...draft.placed.flatMap(({ place, gained }) =>
      place.source.fields.flatMap((field) => {
        const name = gained.get(field.sourceId)
        return name === undefined ? [] : [[`${place.name}\u0000${name}`, field.name] as const]
      })
    ),
    ...keeping.map((one) => [`${one.table.name}\u0000${one.name}`, one.label] as const),
  ])
  return {
    table: (name) => tables.get(name) ?? name,
    field: (table, name) => fields.get(`${table}\u0000${name}`) ?? name,
  }
}
