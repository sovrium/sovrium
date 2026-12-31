/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The second half of an import into the app's own tables: its records, given
 * what the app holds now. It settles the ids, converts every value, ties the
 * names, and says what each table gains and which rules come off; the seed
 * files are then planned from one table per table of the app, whatever number
 * of source lists it receives.
 */

import { listKeyOf, NO_LAST_IMPORT, type LastImport } from './last-import-service'
import { adoptionsOf, withAdoptions, type Adoption } from './match-adoption-service'
import { linkedTableOf, linksToSeveral, type AppTable } from './match-app-service'
import {
  keepingFieldsOf,
  tableChangesOf,
  type KeepingField,
  type TableChange,
} from './match-changes-service'
import { decisionsOf } from './match-decisions-service'
import { identifiedFieldOf } from './match-identity-service'
import {
  choicesWritten,
  compareRecords,
  keepingWritten,
  receivedOf,
  withinApp,
} from './match-later-service'
import { heldIdsOf, withoutLeftLists, type LeftList } from './match-left-lists-service'
import {
  namedTableId,
  tieNames,
  type FilledTable,
  type NamedLink,
  type NamedRecords,
} from './match-linked-names-service'
import { recordIdsOf, type RecordIdOf } from './match-lists-service'
import { fitRecords, relinked } from './match-records-service'
import { liftedRulesOf, type LiftedRule } from './match-rules-service'
import { planSeedFiles, type SeedPlan } from './seed-emission-service'
import type { CanonicalField, CanonicalTable, CanonicalValue } from './canonical-base'
import type { ConfigEntry } from './field-settings-service'
import type { ImportDecision } from './import-match-file'
import type { CellReader } from './match-cell-service'
import type { ComparedTable } from './match-compare-service'
import type { MatchDraft } from './match-draft-service'
import type { MappedField, MappedTable } from './table-mapper-service'

type Rows = ReadonlyMap<string, readonly Readonly<Record<string, unknown>>[]>

/** What the app holds, and how it stores it. */
export interface MatchHeld extends Partial<Omit<CellReader, 'links' | 'zone'>> {
  /** The rows of the tables the draft asked for, by table. */
  readonly rows: Rows
  /** The same of the ones in the bin. */
  readonly binned?: Rows
  /** What the last imports left there. */
  readonly last?: LastImport
  /** The tables no name may be added to: the ones every customer organisation shares. */
  readonly closed: ReadonlySet<string>
  readonly zone: string
  readonly maxLineLength?: number
}

/** An import placed whole: what the config gains, what the seed holds, what the report says. */
export interface MatchLanding {
  readonly draft: MatchDraft
  readonly tables: readonly FilledTable[]
  readonly links: readonly NamedLink[]
  readonly keeping: readonly KeepingField[]
  /** The lists left out whole, since importing them again would undo or double something. */
  readonly left: readonly LeftList[]
  /** The records the app had under another id. */
  readonly adoptions: readonly Adoption[]
  /** Every record that arrives, beside the app's. */
  readonly compared: readonly ComparedTable[]
  readonly lifted: readonly LiftedRule[]
  readonly changes: readonly TableChange[]
  /** The lists of their own the config does not hold yet, as its entries. */
  readonly newTables: readonly ConfigEntry[]
  readonly decisions: readonly ImportDecision[]
  /** The seed of every record the source has: one file per table that receives some. */
  readonly seed: SeedPlan
  readonly mapped: readonly MappedTable[]
  /** The tables of the app that receive records, the ones added by name alone included. */
  readonly receiving: readonly AppTable[]
}

const landedId = (table: string): string => `app\u0000${table}`

/** A field of the app the seed writes, under its own name. */
const landedField = (
  name: string,
  type: string,
  extra: Partial<MappedField> = {}
): MappedField => ({
  source: { sourceId: name, name, sourceType: type } satisfies CanonicalField,
  name,
  type: type as MappedField['type'],
  seeded: true,
  ...extra,
})

/** Every link of a value pointing at the table its record lands in. */
const relanded = (value: CanonicalValue, landing: ReadonlyMap<string, string>): CanonicalValue => {
  const one = (item: unknown): unknown => {
    const link = item as { readonly kind?: unknown; readonly table?: unknown } | null
    if (typeof link !== 'object' || link?.kind !== 'link') return item
    return { ...link, table: landing.get(String(link.table)) ?? link.table }
  }
  return (Array.isArray(value) ? value.map(one) : one(value)) as CanonicalValue
}

type Values = Readonly<Record<string, CanonicalValue>>

const mapValues = (values: Values, change: (value: CanonicalValue) => CanonicalValue): Values =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, change(value)] as const))

/** One table of the app with every record it receives, whatever list they come from. */
const landedTable = (
  table: AppTable,
  parts: {
    readonly draft: MatchDraft
    readonly tables: readonly FilledTable[]
    readonly named: readonly NamedRecords[]
    readonly keeping: readonly KeepingField[]
    readonly landing: ReadonlyMap<string, string>
  }
): MappedTable => {
  const mine = parts.tables.filter(({ fitted }) => fitted.placed.place.target === table)
  const kept = parts.keeping.filter((one) => one.table === table)
  const keptIn = new Map(kept.map((one) => [one.field.name, one.name] as const))
  const gained = mine.map(({ fitted }) => {
    const { sourceId } = fitted.placed.place.source
    const names = parts.draft.placed.find((one) => one.place.source.sourceId === sourceId)?.gained
    const planned = parts.draft.plan.tables.find((one) => one.source.sourceId === sourceId)?.fields
    return {
      names: names ?? new Map<string, string>(),
      fields: (planned ?? []).filter((field) => names?.has(field.source.sourceId) === true),
    }
  })
  const written = new Set(mine.flatMap(({ fillings }) => fillings.map((one) => one.target.name)))
  const named = parts.named.filter((one) => one.table === table)
  const shown = new Set(named.map((one) => one.field.name))
  const own = table.fields
    .filter((field) => written.has(field.name) || shown.has(field.name))
    .map((field) => {
      const relatedTable = linkedTableOf(field)
      return landedField(field.name, field.type, {
        ...(field.type === 'relationship' && relatedTable !== undefined ? { relatedTable } : {}),
        ...(linksToSeveral(field) ? { multiple: true } : {}),
      })
    })
  const records = [
    ...mine.flatMap(({ fitted }, index) =>
      fitted.records.map((record) => ({
        sourceId: record.id,
        ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
        values: mapValues(
          {
            ...record.values,
            ...Object.fromEntries(
              Object.entries(record.kept).map(
                ([field, text]) => [keptIn.get(field) ?? field, text] as const
              )
            ),
            ...Object.fromEntries(
              Object.entries(record.gained).map(
                ([field, value]) => [gained[index]?.names.get(field) ?? field, value] as const
              )
            ),
          },
          (value) => relanded(value, parts.landing)
        ),
      }))
    ),
    ...named.flatMap(({ field, records: added }) =>
      added.map((record) => ({ sourceId: record.id, values: { [field.name]: record.name } }))
    ),
  ]
  const fields = [
    ...own,
    ...gained.flatMap((one) =>
      one.fields.map((field) => ({
        ...field,
        source: { ...field.source, sourceId: field.name },
      }))
    ),
    ...kept.map((one) => landedField(one.name, 'long-text')),
  ]
  const source: CanonicalTable = {
    sourceId: landedId(table.name),
    name: table.name,
    fields: fields.map((field) => field.source),
    views: [],
    records,
  }
  return { source, name: table.name, entry: table.entry, fields }
}

/** A list of its own, its links following the records they point to. */
const ownTable = (
  table: MappedTable,
  idOf: RecordIdOf,
  landing: ReadonlyMap<string, string>
): MappedTable => ({
  ...table,
  source: {
    ...table.source,
    records: table.source.records.map((record) => ({
      ...record,
      values: mapValues(record.values, (value) => relanded(relinked(value, idOf), landing)),
    })),
  },
})

/** A list of its own shows the name the source gave it, not the name made of it. */
const labelled = ({ name, ...entry }: ConfigEntry, label: string): ConfigEntry => {
  const { id, ...rest } = entry
  return { ...(id === undefined ? {} : { id }), name, label, ...rest }
}

/** The records of a draft placed: the ids settled, the names tied, one table per table of the app. */
const placeRecords = (draft: MatchDraft, given: MatchHeld) => {
  const { input, places, placed, plan, app } = draft
  const { base, identities, tool, from, file } = input
  const values = {
    zone: given.zone,
    ...(given.maxLineLength === undefined ? {} : { maxLineLength: given.maxLineLength }),
  }
  const before = heldRecordsOf(given)
  const idOf = recordIdsOf({
    ...{ places, from, identities, heldIds: heldIdsOf(before) },
    decisions: file.decisions ?? [],
  })
  const filled = placed.map((one) => ({
    fitted: fitRecords(one, one.fillings, { tool, base, idOf, values }),
    fillings: one.fillings,
  }))
  const adoptions = adoptionsOf(
    filled.map((one) => {
      const identifiedIn = identifiedFieldOf(draft, one.fitted.placed.place.source)
      return { ...one, ...(identifiedIn === undefined ? {} : { identifiedIn }) }
    }),
    app,
    before
  )
  const held = withAdoptions(before, adoptions)
  const { binned, last } = held
  const tied = tieNames({
    ...{ tables: filled, app, held: held.rows, binned, last, closed: given.closed },
    ...values,
  })
  const receiving = app.filter(
    (table) =>
      placed.some((one) => one.place.target === table) ||
      tied.added.some((one) => one.table === table)
  )
  const landing = new Map([
    ...placed.map((one) => [one.place.source.sourceId, landedId(one.place.name)] as const),
    ...tied.added.map((one) => [namedTableId(one.table.name), landedId(one.table.name)] as const),
  ])
  const keeping = keepingFieldsOf(tied.tables, placed, input.into)
  const parts = { draft, tables: tied.tables, named: tied.added, keeping, landing }
  const landed = receiving.map((table) => landedTable(table, parts))
  const beside = new Set(
    places.filter((place) => place.target === undefined).map((place) => place.source.sourceId)
  )
  const own = plan.tables
    .filter((table) => beside.has(table.source.sourceId))
    .map((table) => ownTable(table, idOf, landing))
  const rowKeyed = (table: AppTable): boolean =>
    placed.some(
      (one) =>
        one.place.target === table && identities[one.place.source.sourceId] === 'row-position'
    )
  const mapped = [...landed, ...own]
  const seed = planSeedFiles(
    { ...base, tables: mapped.map((table) => table.source) },
    { tables: mapped },
    {
      ...identities,
      ...Object.fromEntries(
        receiving.map(
          (table) => [landedId(table.name), rowKeyed(table) ? 'row-position' : 'source-id'] as const
        )
      ),
    }
  )
  return { held, adoptions, tied, receiving, keeping, own, mapped, seed }
}

const heldRecordsOf = ({ rows, binned = new Map(), last = NO_LAST_IMPORT }: MatchHeld) => ({
  rows,
  binned,
  last,
})

/** Place the records of a draft, given what the app holds. */
export const landMatch = (asked: MatchDraft, given: MatchHeld): MatchLanding => {
  const { draft, left } = withoutLeftLists(asked, heldRecordsOf(given))
  const { placed, plan } = draft
  const { held, adoptions, tied, receiving, keeping, own, mapped, seed } = placeRecords(
    draft,
    given
  )
  const { into } = draft.input
  const changing = { tables: tied.tables, placed, plan, named: tied.added, into }
  const asWhole = tableChangesOf({ ...changing, keeping, lifted: [], needs: () => true })
  const compared = compareRecords(
    {
      ...{ draft, tables: tied.tables, named: tied.added, keeping, own },
      ...{ gaining: asWhole, files: seed.files },
      leftOut: new Set(left.map(({ place }) => listKeyOf(draft.input.from, place.source.sourceId))),
    },
    held,
    {
      zone: given.zone,
      accounts: given.accounts ?? new Map(),
      fileKeyOf: given.fileKeyOf ?? ((_, path) => path),
      ...(given.language === undefined ? {} : { language: given.language }),
    }
  )
  const used = keepingWritten(keeping, compared)
  const lifted = liftedRulesOf(receivedOf(receiving, compared), held.rows)
  const needs = choicesWritten(compared)
  const changes = tableChangesOf({ ...changing, keeping: used, lifted, needs })
  return {
    ...{ draft, left, adoptions, compared, lifted, changes, mapped, receiving },
    tables: tied.tables,
    links: tied.links,
    keeping: used,
    newTables: own.map((table) => labelled(table.entry, table.source.name)),
    decisions: decisionsOf(draft, tied.tables),
    seed: { ...seed, files: withinApp(seed.files, { keeping, used, options: asWhole, changes }) },
  }
}
