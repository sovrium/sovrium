/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields of a ruled table that hold SEVERAL values, as a row rule compares
 * them: `eq` and `in` match when the field holds one of the values, `neq` when
 * it holds something and none of them (`held-values.ts`).
 *
 * A rule names its field, not the field's type, so a context carries the types
 * beside it: a door builds its reader's context with the table the rule is
 * declared on ({@link withHeldFields}), and the evaluator then compares the
 * field by the values it holds, in the list's SQL and against one record alike.
 * A context is not one until the table was named: what a reader is known by
 * alone (`ReaderFacts`) is no context a rule can be read with.
 *
 * The context also carries the kind of every other field, worked out (formula,
 * rollup, lookup) or plain, so a rule on one is compared the same way in both
 * places (`worked-out-comparison-service.ts`, `plain-comparison-service.ts`). A
 * rollup, a lookup and a link read other tables, so the app's are given with the
 * ruled one.
 */

import { keyKindOf, plainKindOf, type PlainKind, type RuledApp } from './plain-comparison-service'
import { linkEndsOf, type LinkEnds } from './stored-links-filter-service'
import { isListColumnField } from './user-list-field-service'
import { workedOutKindOf, type WorkedOutKind } from './worked-out-kind-service'

/**
 * A field holding several values: in its own column (a `user` field with
 * `allowMultiple`), or in a link table (a many-to-many relationship).
 */
export type HeldField =
  { readonly kind: 'list' } | { readonly kind: 'links'; readonly ends: LinkEnds }

/** A worked out field, compared by the kind of value it keeps. */
interface WorkedOutHeldField {
  readonly kind: 'worked-out'
  readonly stored: WorkedOutKind
}

/** A plain field, or the record's own `id`, compared by the kind of value its column keeps. */
interface PlainHeldField {
  readonly kind: 'plain'
  readonly stored: PlainKind
}

type Held = HeldField | WorkedOutHeldField | PlainHeldField

/** The fields of a table a rule compares by what they hold, by name. */
export type HeldFields = ReadonlyMap<string, Held>

/**
 * What a context says of a table it was not given: nothing tells what its
 * fields hold, so a rule comparing a field admits no row.
 */
export const UNKNOWN_HELD_FIELDS = 'unknown'

/** What a context knows of the ruled table's fields. */
export type KnownHeldFields = HeldFields | typeof UNKNOWN_HELD_FIELDS

/** The fields of a table, as far as this module reads them. */
export interface HeldFieldsTable {
  readonly name?: string | undefined
  readonly primaryKey?: { readonly type?: string | undefined } | undefined
  /** Where the rows of a table kept in an outside database are read. */
  readonly source?: unknown
  readonly fields?:
    | ReadonlyArray<{
        readonly name: string
        readonly type?: string | undefined
        readonly allowMultiple?: unknown
        readonly relatedTable?: unknown
        readonly relationType?: unknown
        readonly formula?: unknown
        readonly resultType?: unknown
        readonly aggregation?: unknown
        readonly relationshipField?: unknown
        readonly relatedField?: unknown
        readonly storeMetadata?: unknown
      }>
    | undefined
}

/**
 * The link changes a write proposes. The links a record will hold are known
 * only when the write states them whole: a create does, and an update that
 * `replaces` them; any other update adds the ones it names.
 */
export interface WrittenLinks {
  readonly sent: Readonly<Record<string, unknown>>
  readonly replaces: boolean
}

/** The field `name` of `table` when it holds several values, else `undefined`. */
export const heldFieldOf = (
  table: HeldFieldsTable | undefined,
  name: string
): HeldField | undefined => {
  const field = table?.fields?.find((candidate) => candidate.name === name)
  if (field === undefined) return undefined
  if (isListColumnField(field)) return { kind: 'list' }
  const ends =
    table?.name === undefined
      ? undefined
      : linkEndsOf(table as Parameters<typeof linkEndsOf>[0], name)
  return ends === undefined ? undefined : { kind: 'links', ends }
}

/** Every field of `table` that holds several values. */
export const severalValuedFieldsOf = (table: HeldFieldsTable | undefined): HeldFields =>
  new Map(
    (table?.fields ?? []).flatMap((field) => {
      const held = heldFieldOf(table, field.name)
      return held === undefined ? [] : [[field.name, held] as const]
    })
  )

/**
 * Every plain field of `table`, and its records' own `id`, whose kind the
 * config tells. A table kept in an outside database is left out: its columns are
 * that database's, and its rules are compared there as they are written.
 */
const plainFieldsOf = (
  table: HeldFieldsTable,
  app: RuledApp | undefined
): readonly (readonly [string, PlainHeldField])[] => {
  if (table.source !== undefined) return []
  const own = ['id', keyKindOf(table, app?.auth?.scopeTables)] as const
  return [own, ...(table.fields ?? []).map((one) => [one.name, plainKindOf(one, app)] as const)]
    .filter((entry): entry is readonly [string, PlainKind] => entry[1] !== undefined)
    .map(([name, stored]) => [name, { kind: 'plain', stored }] as const)
}

/** What {@link heldFieldsOf} found, with the parts of the app it was read through. */
const heldFieldsByTable = new WeakMap<
  HeldFieldsTable,
  {
    readonly tables: RuledApp['tables']
    readonly scopeTables: readonly string[] | undefined
    readonly held: HeldFields
  }
>()

/**
 * What every field of `table` holds, found once: a config never changes in
 * place, and a rule is read for every record.
 * A rollup or a lookup is followed through the tables of `app`, and a rule on
 * one they do not lead to admits no row.
 */
export const heldFieldsOf = (table: HeldFieldsTable, app: RuledApp | undefined): HeldFields => {
  const known = heldFieldsByTable.get(table)
  const tables = app?.tables
  const scopeTables = app?.auth?.scopeTables
  if (known !== undefined && known.tables === tables && known.scopeTables === scopeTables) {
    return known.held
  }
  const held = new Map<string, Held>([
    ...plainFieldsOf(table, app),
    ...(table.fields ?? []).flatMap((field) => {
      const stored = workedOutKindOf(field, table, tables)
      return stored === undefined
        ? []
        : [[field.name, { kind: 'worked-out', stored } as const] as const]
    }),
    ...severalValuedFieldsOf(table),
  ])
  // eslint-disable-next-line functional/no-expression-statements -- the answer kept beside its table, so a rule read for every record works it out once
  heldFieldsByTable.set(table, { tables, scopeTables, held })
  return held
}

/**
 * `ctx` knowing which fields of the ruled `table` hold several values, and the
 * kind of each other one, read through the `app`. Without a table
 * that is not known, and a rule comparing a field admits no row.
 */
export const withHeldFields = <C extends object>(
  ctx: C,
  table: HeldFieldsTable | undefined,
  app: RuledApp | undefined
): C & { readonly heldFields: KnownHeldFields } => ({
  ...ctx,
  heldFields: table === undefined ? UNKNOWN_HELD_FIELDS : heldFieldsOf(table, app),
})
