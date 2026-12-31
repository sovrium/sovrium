/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The first half of an import into the app's own tables: where every source
 * table and field goes, by names alone. It says what must be read of the
 * records the app holds before the second half (`match-landing-service`) can
 * place the records themselves.
 */

import {
  namesOfAddedFields,
  type AddedInto,
} from '@/domain/models/app/tables/added-identity-service'
import { recordTitleFields } from '@/domain/models/app/tables/record-title-service'
import { fieldNamesOf } from './field-names-service'
import { lookupFieldType, SOURCE_ID_FIELD } from './field-type-mappings'
import { linkKey, pairLinks } from './link-pairing-service'
import {
  appTablesOf,
  isStoredLink,
  linkedTableOf,
  linksToSeveral,
  type AppTable,
} from './match-app-service'
import { placeFields, type PlacedFields } from './match-fields-service'
import { shownFieldOf } from './match-linked-names-service'
import { placeLinks } from './match-links-service'
import { sharedTables } from './match-lists-service'
import { matchKeyOf } from './match-name-service'
import { fillingsOf, type TargetFilling } from './match-records-service'
import { placeTables, type TablePlace } from './match-tables-service'
import { withRowSecurity } from './row-security-mapper-service'
import {
  planTables,
  type MappedTable,
  type PlacedNames,
  type TablePlan,
} from './table-mapper-service'
import type { CanonicalBase, CanonicalField } from './canonical-base'
import type { TableSourceTool } from './field-type-mappings'
import type { ImportMatchFile } from './import-match-file'
import type { LastImport } from './last-import-service'
import type { RecordIdentity } from './tabular-adapter-service'
import type { FieldType } from '@/domain/models/app/tables/fields/field'

/** What placing a source in an app reads. */
export interface MatchInput {
  readonly tool: TableSourceTool
  readonly base: CanonicalBase
  readonly identities: Readonly<Record<string, RecordIdentity>>
  /** The config as authored. */
  readonly parsed: unknown
  /** The app's `import.yaml`. */
  readonly file: ImportMatchFile
  /** What the source is called in a decision: its address, or the file's name. */
  readonly from: string
  /** Names a list of its own may not take: the app's pages. */
  readonly taken: ReadonlySet<string>
  readonly prefix?: string
  /** The app the records go in: what it gains takes a number and a stored name nothing there had. */
  readonly into: AddedInto
  readonly accounts: boolean
  /** What the last imports left in the app: a field it knew and the app lacks was taken out. */
  readonly last?: LastImport
  /** The column each sheet's records are told apart by, by table source id. */
  readonly identifiedBy?: ReadonlyMap<string, string>
}

/** A table of the app that receives a source table, its fields placed. */
export interface PlacedTable extends PlacedFields {
  readonly fillings: readonly TargetFilling[]
  /** The name of each field the table gains, by source field id. */
  readonly gained: ReadonlyMap<string, string>
}

/** Where everything goes, before a record is looked at. */
export interface MatchDraft {
  readonly input: MatchInput
  readonly app: readonly AppTable[]
  readonly places: readonly TablePlace[]
  readonly placed: readonly PlacedTable[]
  /** The mapper's plan of what the app gains: its new tables whole, and the new fields of its own. */
  readonly plan: ReturnType<typeof withRowSecurity>
  /** The columns to read of the rows the app holds, by table. */
  readonly reads: ReadonlyMap<string, readonly string[]>
  /** The tables names are looked up in. */
  readonly lookedUp: readonly string[]
}

const fieldKey = (field: CanonicalField): string => matchKeyOf(field.name)

type Target = TablePlace & { readonly target: AppTable }

const hasTarget = (place: TablePlace): place is Target => place.target !== undefined

/** Name the fields each table gains, one table after the other, so two lists never add the same name. */
const withNames = (input: MatchInput, tables: readonly PlacedFields[]): readonly PlacedTable[] =>
  tables.reduce<readonly PlacedTable[]>((done, one) => {
    const { name, target } = one.place
    const taken = new Set([
      ...target.fields.map((field) => field.name),
      ...done
        .filter((other) => other.place.name === name)
        .flatMap((other) => [...other.gained.values()]),
    ])
    const sources = one.fields
      .filter((place) => place.kind === 'added')
      .map((place) => place.source)
    const names = namesOfAddedFields(
      input.into,
      target.name,
      fieldNamesOf(sources, input, taken),
      taken
    )
    return [
      ...done,
      {
        ...one,
        fillings: fillingsOf(one, fieldKey),
        gained: new Map(
          sources.map((field, index) => [field.sourceId, names[index] ?? 'field'] as const)
        ),
      },
    ]
  }, [])

/** The names already settled, as the table mapper reads them. */
const placedNamesOf = (
  places: readonly TablePlace[],
  placed: readonly PlacedTable[]
): PlacedNames => ({
  tables: new Map(places.map(({ source, name, id }) => [source.sourceId, { name, id }] as const)),
  fields: new Map(
    placed.flatMap(({ place, gained, fillings }) => [
      ...[...gained].map(
        ([field, name]) => [linkKey(place.source.sourceId, field), { name }] as const
      ),
      ...fillings.flatMap(({ target, sources }) => {
        const relatedTable = linkedTableOf(target)
        const held = {
          type: target.type as FieldType,
          ...(target.type === 'relationship' && relatedTable !== undefined ? { relatedTable } : {}),
          ...(linksToSeveral(target) ? { multiple: true } : {}),
        }
        return sources.map(
          (source) =>
            [linkKey(place.source.sourceId, source.sourceId), { name: target.name, held }] as const
        )
      }),
    ])
  ),
})

/** The base without the fields the app reads or computes by itself. */
const withoutLeft = (base: CanonicalBase, placed: readonly PlacedTable[]): CanonicalBase => ({
  ...base,
  tables: base.tables.map((table) => {
    const left = new Set(
      placed
        .filter((one) => one.place.source === table)
        .flatMap((one) => one.fields.filter((place) => place.kind === 'left'))
        .map((place) => place.source)
    )
    return left.size === 0
      ? table
      : { ...table, fields: table.fields.filter((field) => !left.has(field)) }
  }),
})

/** The tables names are looked up in, each with the fields that show a record there. */
const lookupsOf = (app: readonly AppTable[], placed: readonly PlacedTable[]) =>
  placed.flatMap(({ place, fillings }) =>
    fillings
      .filter(
        ({ kind, sources }) =>
          kind === 'name' &&
          place.source.records.some((record) =>
            sources.some((source) => record.values[source.sourceId] !== undefined)
          )
      )
      .flatMap(({ target }) => {
        const to = app.find((table) => table.name === linkedTableOf(target))
        const shown = to === undefined ? undefined : shownFieldOf(target, to)
        return to === undefined ? [] : [{ to, columns: shown === undefined ? [] : [shown.name] }]
      })
  )

/** The tables the app's links lead to from the ones that receive records, with the names they show. */
const linkedOf = (app: readonly AppTable[], receiving: readonly AppTable[]) =>
  receiving.flatMap((table) =>
    table.fields.filter(isStoredLink).flatMap((link) => {
      const to = app.find((one) => one.name === linkedTableOf(link))
      const shown = to === undefined ? undefined : shownFieldOf(link, to)
      const titles = to === undefined ? [] : recordTitleFields(to.fields)
      return to === undefined
        ? []
        : [[to.name, [...titles, ...(shown === undefined ? [] : [shown.name])]] as const]
    })
  )

/**
 * The columns to read of each table: every field of one that receives records,
 * since a later import compares each with what the source gives, and the names
 * and ids of one that is only linked to.
 */
const readsOf = (
  draft: Pick<MatchDraft, 'app' | 'places' | 'placed' | 'input'>
): Pick<MatchDraft, 'reads' | 'lookedUp'> => {
  const { app, places, placed, input } = draft
  const lookups = lookupsOf(app, placed)
  const receiving = [
    ...new Set([...placed.map((one) => one.place.target), ...lookups.map((one) => one.to)]),
  ]
  const asked = [
    ...lookups.map(({ to, columns }) => [to.name, columns] as const),
    ...receiving.map((table) => [table.name, table.fields.map((field) => field.name)] as const),
    ...linkedOf(app, receiving),
    ...sharedTables({ places, decisions: input.file.decisions ?? [], from: input.from }).map(
      (table) => [table, []] as const
    ),
  ]
  return {
    lookedUp: [...new Set(lookups.map((one) => one.to.name))],
    reads: new Map(
      [...Map.groupBy(asked, ([table]) => table)].map(
        ([table, found]) =>
          [
            table,
            [...new Set([SOURCE_ID_FIELD, ...found.flatMap(([, columns]) => columns)])],
          ] as const
      )
    ),
  }
}

/** The source's own access rules, on the lists of its own alone: the app's tables keep the app's. */
const withOwnAccess = (plan: TablePlan, places: readonly TablePlace[]): MatchDraft['plan'] => {
  const beside = new Set(
    places.filter((place) => place.target === undefined).map((place) => place.source.sourceId)
  )
  const isOwn = (table: MappedTable): boolean => beside.has(table.source.sourceId)
  const secured = withRowSecurity({ ...plan, tables: plan.tables.filter(isOwn) })
  const byId = new Map(secured.tables.map((table) => [table.source.sourceId, table] as const))
  return {
    ...secured,
    tables: plan.tables.map((table) => byId.get(table.source.sourceId) ?? table),
  }
}

/** Place every table and field of a source in the app. */
export const draftMatch = (input: MatchInput): MatchDraft => {
  const { base, tool, file, from, taken, prefix } = input
  const app = appTablesOf(input.parsed, file.words)
  const places = placeTables({
    base,
    app,
    decisions: file.decisions ?? [],
    from,
    worded: new Set(Object.keys(file.words ?? {})),
    taken,
    into: input.into,
    ...(prefix === undefined ? {} : { prefix }),
  })
  const shapes = pairLinks(
    base,
    (field) => lookupFieldType(tool, field.sourceType).sovrium === 'relationship'
  )
  const links = placeLinks(places, shapes)
  const placed = withNames(
    input,
    places.filter(hasTarget).map((place) => placeFields(tool, place, links, input.last))
  )
  const plan = planTables(withoutLeft(base, placed), {
    tool,
    accounts: input.accounts,
    into: input.into,
    placed: placedNamesOf(places, placed),
  })
  return {
    input,
    app,
    places,
    placed,
    plan: withOwnAccess(plan, places),
    ...readsOf({ app, places, placed, input }),
  }
}
