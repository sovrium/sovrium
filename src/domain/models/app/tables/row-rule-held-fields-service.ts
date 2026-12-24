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
 */

import { linkEndsOf, type LinkEnds } from './stored-links-filter-service'
import { isListColumnField } from './user-list-field-service'

/**
 * A field holding several values: in its own column (a `user` field with
 * `allowMultiple`), or in a link table (a many-to-many relationship).
 */
export type HeldField =
  { readonly kind: 'list' } | { readonly kind: 'links'; readonly ends: LinkEnds }

/** The several-valued fields of a table, by name. */
export type HeldFields = ReadonlyMap<string, HeldField>

/**
 * What a context says of a table it was not given: nothing tells which of its
 * fields hold several values, so a rule comparing a field admits no row.
 */
export const UNKNOWN_HELD_FIELDS = 'unknown'

/** What a context knows of the ruled table's fields holding several values. */
export type KnownHeldFields = HeldFields | typeof UNKNOWN_HELD_FIELDS

/** The fields of a table, as far as this module reads them. */
export interface HeldFieldsTable {
  readonly name?: string | undefined
  readonly fields?:
    | ReadonlyArray<{
        readonly name: string
        readonly type?: string | undefined
        readonly allowMultiple?: unknown
        readonly relatedTable?: unknown
        readonly relationType?: unknown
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
export const heldFieldsOf = (table: HeldFieldsTable | undefined): HeldFields =>
  new Map(
    (table?.fields ?? []).flatMap(({ name }) => {
      const held = heldFieldOf(table, name)
      return held === undefined ? [] : [[name, held] as const]
    })
  )

/**
 * `ctx` knowing which fields of the ruled `table` hold several values. Without
 * a table that is not known, and a rule comparing a field admits no row.
 */
export const withHeldFields = <C extends object>(
  ctx: C,
  table: HeldFieldsTable | undefined
): C & { readonly heldFields: KnownHeldFields } => ({
  ...ctx,
  heldFields: table === undefined ? UNKNOWN_HELD_FIELDS : heldFieldsOf(table),
})
