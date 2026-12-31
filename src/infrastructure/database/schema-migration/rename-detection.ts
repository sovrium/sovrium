/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { detectCycles } from '@/domain/kernel/matching/cycle-detection'
import { isPhysicalColumnField } from '@/infrastructure/database/sql/sql-field-predicates'
import type { Table } from '@/domain/models/app/tables'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * A named thing whose identity is carried by an `id` that config may omit.
 *
 * Both tables and fields are this shape, and both get their missing ids filled
 * in by position — `autoGenerateTableIds` and `autoGenerateFieldIds` each assign
 * `maxId + 1, +2, …` in ARRAY ORDER. So for a config that declares no ids the id
 * IS the array index, and an id-keyed diff silently degrades into a POSITIONAL
 * one: inserting an entry anywhere but the end shifts every id after it and
 * manufactures a cascade of renames between entries nobody renamed.
 *
 * The stored snapshot holds the DECODED config, so those generated ids are
 * exactly what the next boot diffs against — the loop closes with the author
 * never having written an id by hand.
 */
type IdentifiedEntry = {
  readonly id: number | string
  readonly name: string
}

/**
 * One entry's claim that it used to be called something else: the snapshot
 * recorded `oldName` under this entry's id, and the config now declares
 * `newName` under the same id. Only ever a *hypothesis* — see
 * {@link IdentifiedEntry}.
 */
type RenameCandidate = {
  readonly oldName: string
  readonly newName: string
}

/** Keep only the entries that carry both an id and a name, in a uniform shape. */
const toIdentifiedEntries = (values: readonly unknown[]): readonly IdentifiedEntry[] =>
  values.filter((v): v is IdentifiedEntry => {
    if (typeof v !== 'object' || v === null) return false
    const entry = v as { readonly id?: unknown; readonly name?: unknown }
    return (
      (typeof entry.id === 'number' || typeof entry.id === 'string') &&
      typeof entry.name === 'string'
    )
  })

/**
 * The entries of one side allowed to take part in an identity by id, and every
 * entry of that side. They differ for tables, where only an id the author wrote
 * is a claim (see {@link detectTableRenames}), and for fields, where only a
 * field stored as a column has one to move (see {@link fieldClaimants}); the
 * name checks always read every entry.
 */
type CurrentEntries = {
  readonly claimants: readonly IdentifiedEntry[]
  readonly all: readonly IdentifiedEntry[]
}

/** Every id-matched (oldName → newName) hypothesis, before any safety filtering. */
const buildRenameCandidates = (
  current: CurrentEntries,
  previous: CurrentEntries
): readonly RenameCandidate[] => {
  const previousNameById = new Map(previous.claimants.map((e) => [e.id, e.name] as const))

  return current.claimants
    .map((e) => ({ oldName: previousNameById.get(e.id), newName: e.name }))
    .filter((c): c is RenameCandidate => c.oldName !== undefined && c.oldName !== c.newName)
}

/**
 * The renames that BOTH names agree really happened.
 *
 * An id match alone is not evidence (see {@link IdentifiedEntry}), so a
 * candidate survives only when:
 *
 *  - the old name has genuinely LEFT the config. A name still declared has an
 *    owner, and renaming something else onto it would either abort the migration
 *    on a shape mismatch or — when the shapes happen to be compatible — silently
 *    rehome data with no error at all.
 *  - the new name is genuinely NEW. A name already present in the snapshot still
 *    has a physical table or column behind it, so renaming onto it collides.
 *
 * Callers must consult {@link findAmbiguousRenames} first: this function quietly
 * drops the candidates of a name swap, which is the right DDL to emit (none) but
 * the wrong thing to do silently.
 */
const findSafeRenames = (
  current: CurrentEntries,
  previous: CurrentEntries
): ReadonlyMap<string, string> => {
  const candidates = buildRenameCandidates(current, previous)
  if (candidates.length === 0) return new Map()

  const currentNames = new Set(current.all.map((e) => e.name))
  const previousNames = new Set(previous.all.map((e) => e.name))

  return new Map<string, string>(
    candidates
      .filter((c) => !currentNames.has(c.oldName) && !previousNames.has(c.newName))
      .map((c) => [c.oldName, c.newName] as const)
  )
}

/**
 * Names caught in a rename CYCLE — the one shape no name-based test can resolve,
 * because every name involved both survives and moves.
 *
 * Two entries exchanging names in a single edit (`alpha` ⇄ `beta`) is
 * indistinguishable from an id renumbering by inspection alone: each old name is
 * still live in the config, and each new name still existed in the snapshot.
 * Guessing either way rehomes data, so the caller must refuse instead. An id
 * SHIFT, by contrast, produces an open CHAIN (`views → body → summary`) whose
 * head name is genuinely new, and so resolves safely as "nothing was renamed".
 *
 * @returns the names in the cycle, or an empty array when the candidates form no cycle
 */
const findAmbiguousRenames = (
  current: CurrentEntries,
  previous: CurrentEntries
): readonly string[] => {
  const candidates = buildRenameCandidates(current, previous)
  if (candidates.length === 0) return []

  const renameGraph: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
    candidates.map((c) => [c.oldName, [c.newName]] as const)
  )

  return detectCycles(renameGraph)
}

// ---------------------------------------------------------------------------
// Fields. Scoped to ONE table, located in the snapshot by NAME — so a field
// rename is only ever compared against the fields of the same table.
// ---------------------------------------------------------------------------

/** The snapshot's fields for `tableName`, or `[]` when the table is new. */
const previousFieldsOf = (
  tableName: string,
  previousSchema?: { readonly tables: readonly object[] }
): readonly Fields[number][] => {
  if (!previousSchema) return []

  const previousTable = previousSchema.tables.find(
    (t: object) => 'name' in t && t.name === tableName
  ) as { readonly fields?: readonly Fields[number][] } | undefined

  return previousTable?.fields ?? []
}

/**
 * One side's fields as rename claimants: only a field STORED as a column
 * ({@link isPhysicalColumnField}) has a column a rename could move. A rollup,
 * a lookup, a count or a formula the view computes has none, so renaming one
 * is nothing to the table — the view that computes it is rebuilt under its new
 * name — and a `RENAME COLUMN` for it would name a column that does not exist.
 * Both sides are read so: a field the snapshot computed and the config now
 * stores under a new name has no old column either, and is added, not renamed.
 * Every field still counts for the name checks.
 */
const fieldClaimants = (fields: readonly Fields[number][]): CurrentEntries => ({
  claimants: toIdentifiedEntries(fields.filter((field) => isPhysicalColumnField(field, fields))),
  all: toIdentifiedEntries(fields),
})

/**
 * Detect field renames by comparing field IDs between previous and current schema
 * Returns a map of old field name to new field name for renamed fields
 *
 * A false positive here is worse than its table-level twin: the emitted
 * `RENAME COLUMN` also removes its target from the columns the migration would
 * ADD, so the field the author is still declaring silently loses its column
 * entirely while its data survives under the wrong name.
 *
 * It says which id took another name, whatever the field became: a definition
 * that names the field follows it ({@link detectFieldRenames} says whose column
 * is renamed).
 */
export const detectFieldNameChanges = (
  tableName: string,
  currentFields: readonly Fields[number][],
  previousSchema?: { readonly tables: readonly object[] }
): ReadonlyMap<string, string> =>
  findSafeRenames(
    fieldClaimants(currentFields),
    fieldClaimants(previousFieldsOf(tableName, previousSchema))
  )

/**
 * The fields whose column takes another name, old to new.
 *
 * A stored field that becomes a formula under a new name is not a rename, nor
 * is a formula that becomes a stored field: one holds what a person wrote, the
 * other what the app works out. The old field is removed, and the new one added.
 */
export const detectFieldRenames = (
  tableName: string,
  currentFields: readonly Fields[number][],
  previousSchema?: { readonly tables: readonly object[] }
): ReadonlyMap<string, string> => {
  const previousFields = previousFieldsOf(tableName, previousSchema)
  const isFormula = (fields: readonly Fields[number][], name: string): boolean =>
    fields.some((field) => field.name === name && field.type === 'formula')
  return new Map(
    [...detectFieldNameChanges(tableName, currentFields, previousSchema)].filter(
      ([from, to]) => isFormula(currentFields, to) === isFormula(previousFields, from)
    )
  )
}

/**
 * Field names of `tableName` caught in a rename cycle — two fields exchanging
 * names in one edit. The caller must refuse the migration rather than guess an
 * order, since either guess mislabels a populated column.
 */
export const detectAmbiguousFieldRenames = (
  tableName: string,
  currentFields: readonly Fields[number][],
  previousSchema?: { readonly tables: readonly object[] }
): readonly string[] =>
  findAmbiguousRenames(
    fieldClaimants(currentFields),
    fieldClaimants(previousFieldsOf(tableName, previousSchema))
  )

// ---------------------------------------------------------------------------
// Tables. Compared across the whole snapshot.
// ---------------------------------------------------------------------------

/** Every stored table claims its identity: the snapshot holds only tables that exist. */
const everyEntryClaims = (entries: readonly IdentifiedEntry[]): CurrentEntries => ({
  claimants: entries,
  all: entries,
})

/**
 * The config's tables as rename claimants: only a table whose `id` its author
 * WROTE may claim to be a stored table under another name.
 *
 * An id the decoder assigned by position says where a table sits in the array,
 * not which stored table it is. Deleting `orders` and declaring
 * `report_requests` in its place gives both the positional id 1; read as
 * identity, that moved every `orders` row into `report_requests`. Without an
 * author-written id a name change is therefore a drop and a create, and the
 * boot's refusal to drop a populated table is what protects the rows.
 *
 * The stored snapshot is not consulted for this: it holds the decoded config,
 * where every id is filled in. The current side is the author's claim, and it
 * is the one side that can be known — `authoredIds`, which the decode returns
 * beside the config and every caller hands on.
 */
const tableClaimants = (
  currentTables: readonly Table[],
  authoredIds: AuthoredTableIds
): CurrentEntries => ({
  claimants: toIdentifiedEntries(
    currentTables.filter((table) => table.id !== undefined && authoredIds.has(table.id))
  ),
  all: toIdentifiedEntries(currentTables),
})

/**
 * Detect table renames: a table whose author-written id the snapshot recorded
 * under another name. Returns a map of old config name to new config name.
 */
export const detectTableRenames = (
  currentTables: readonly Table[],
  previousSchema: { readonly tables: readonly object[] } | undefined,
  authoredIds: AuthoredTableIds
): ReadonlyMap<string, string> =>
  findSafeRenames(
    tableClaimants(currentTables, authoredIds),
    everyEntryClaims(toIdentifiedEntries(previousSchema?.tables ?? []))
  )

/**
 * Table names caught in a rename cycle — two tables exchanging names in one
 * edit under ids their author wrote. The caller must refuse the boot rather
 * than guess an order, since either guess moves rows into the wrong table.
 */
export const detectAmbiguousTableRenames = (
  currentTables: readonly Table[],
  previousSchema: { readonly tables: readonly object[] } | undefined,
  authoredIds: AuthoredTableIds
): readonly string[] =>
  findAmbiguousRenames(
    tableClaimants(currentTables, authoredIds),
    everyEntryClaims(toIdentifiedEntries(previousSchema?.tables ?? []))
  )
