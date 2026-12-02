/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a write-only field cannot be combined with.
 *
 * A write-only value is read back by no one, so anything that would answer a
 * question about it is refused when the config is read:
 *
 * - `unique` on the field, or a table `unique` entry or unique index naming
 *   it: a write whose guess matches a stored value answers 409;
 * - `fullTextSearch`: a word search returns the rows whose value holds the word;
 * - a view grouping or sorting on it: a group is named by the stored value,
 *   and an order discloses the values row against row;
 * - a formula reading it in any spelling, directly or through another
 *   formula, an AI field taking it as a source, a lookup or a
 *   rollup reading it, a relationship showing it as its `displayField`: each
 *   copies the value somewhere people read it.
 */

import { formulaInputsOf } from './formula-read-set-service'
import { declaredEncryption, declaresWriteOnly } from './write-only-field-service'

/** The slice of a field these checks read. */
interface FieldLike {
  readonly name: string
  readonly type: string
  readonly [option: string]: unknown
}

/** The slice of a table these checks read. */
interface TableLike {
  readonly name: string
  readonly fields: readonly FieldLike[]
  readonly unique?:
    | ReadonlyArray<{ readonly fields: ReadonlyArray<string>; readonly name?: string | undefined }>
    | undefined
  readonly views?: ReadonlyArray<ViewLike> | undefined
  readonly rowLevelPermissions?: unknown
}

/** The slice of a view these checks read: the fields it groups and sorts on. */
interface ViewLike {
  readonly id: string | number
  readonly groupBy?:
    | {
        readonly field: string
        readonly thenBy?: ReadonlyArray<{ readonly field: string }> | undefined
      }
    | undefined
  readonly sorts?: ReadonlyArray<{ readonly field: string }> | undefined
}

type ValidationError = { readonly message: string; readonly path: ReadonlyArray<string> }

/** The value of an option a field declares, read without assuming its type has it. */
const optionOf = (field: FieldLike, option: string): unknown => field[option]

/** The options a write-only field refuses on itself. */
const REFUSED_OPTIONS = ['unique', 'fullTextSearch'] as const

/**
 * The first problem a write-only field of `table` has with its own table:
 * `unique` or `fullTextSearch` on it, a table `unique` entry naming it, or a
 * formula reading it. `undefined` when there is none.
 */
export const validateWriteOnlyFields = (table: TableLike): ValidationError | undefined => {
  const writeOnly = table.fields.filter(declaresWriteOnly).map((field) => field.name)
  if (writeOnly.length === 0) return undefined
  const ownOption = table.fields
    .flatMap((field, index) =>
      REFUSED_OPTIONS.filter(
        (option) => declaresWriteOnly(field) && optionOf(field, option) === true
      ).map((option) => ({ field: field.name, index, option }))
    )
    .at(0)
  if (ownOption !== undefined) {
    return {
      message: `Field "${ownOption.field}": writeOnly cannot be combined with ${ownOption.option} — it would answer questions about a value no one may read`,
      path: ['fields', String(ownOption.index), ownOption.option],
    }
  }
  const uniqueEntry = (table.unique ?? [])
    .map((entry, position) => ({
      fields: entry.fields,
      path: ['unique', String(position)],
    }))
    .map((entry) => ({ ...entry, field: entry.fields.find((name) => writeOnly.includes(name)) }))
    .find((entry) => entry.field !== undefined)
  if (uniqueEntry?.field !== undefined) {
    return {
      message: `Field "${uniqueEntry.field}": writeOnly cannot be combined with unique — ${uniqueEntry.path.join('.')} names it, and a 409 would confirm a guess`,
      path: uniqueEntry.path,
    }
  }
  const viewError = viewOrderingError(table.views ?? [], writeOnly)
  if (viewError !== undefined) return viewError
  const reader = table.fields
    .map((field, index) => ({ field, index }))
    .flatMap(({ field, index }) => {
      const read = sameTableReads(table, field).find((name) => writeOnly.includes(name))
      return read === undefined
        ? []
        : [{ field: field.name, index, read, option: readingOption(field) }]
    })
    .at(0)
  return reader === undefined
    ? undefined
    : {
        message: `Field "${reader.field}" cannot read writeOnly field "${reader.read}" — it would copy a value no one may read`,
        path: ['fields', String(reader.index), reader.option],
      }
}

/** The first view grouping or sorting on one of `writeOnly`, as a problem. */
const viewOrderingError = (
  views: ReadonlyArray<ViewLike>,
  writeOnly: readonly string[]
): ValidationError | undefined => {
  const found = views
    .map((view, index) => ({
      view,
      index,
      grouped: [view.groupBy?.field, ...(view.groupBy?.thenBy ?? []).map((level) => level.field)],
      sorted: (view.sorts ?? []).map((sort) => sort.field),
    }))
    .flatMap(({ view, index, grouped, sorted }) => [
      ...grouped
        .filter((name): name is string => name !== undefined && writeOnly.includes(name))
        .map((field) => ({ view, index, field, option: 'groupBy' })),
      ...sorted
        .filter((name) => writeOnly.includes(name))
        .map((field) => ({ view, index, field, option: 'sorts' })),
    ])
    .at(0)
  return found === undefined
    ? undefined
    : {
        message: `View "${String(found.view.id)}" cannot ${found.option === 'groupBy' ? 'group' : 'sort'} on writeOnly field "${found.field}" — it would disclose a value no one may read`,
        path: ['views', String(found.index), found.option],
      }
}

/** The option through which a field reads its own table's fields: a formula, or an AI field's sources. */
const readingOption = (field: FieldLike): string =>
  field.type === 'formula' ? 'formula' : 'sourceFields'

/**
 * The fields of its own table one field reads: a formula's read set, every
 * name it holds in any spelling, directly or through another formula
 * ({@link formulaInputsOf}); an AI field's sources.
 */
const sameTableReads = (table: TableLike, field: FieldLike): readonly string[] => {
  if (field.type === 'formula') {
    return table.fields
      .map((candidate) => candidate.name)
      .filter((name) => formulaInputsOf(table, field.name).has(name))
  }
  const sources = optionOf(field, 'sourceFields')
  return Array.isArray(sources)
    ? sources.filter((name): name is string => typeof name === 'string')
    : []
}

/** The table a lookup or rollup of `table` reads through `relationshipField`. */
const relatedTableOf = (
  table: TableLike,
  relationshipField: unknown,
  tables: readonly TableLike[]
): TableLike | undefined => {
  const own = table.fields.find(
    (field) => field.name === relationshipField && field.type === 'relationship'
  )
  const ownTarget = own === undefined ? undefined : optionOf(own, 'relatedTable')
  if (typeof ownTarget === 'string') return tables.find((other) => other.name === ownTarget)
  return tables.find(
    (other) =>
      other.name !== table.name &&
      other.fields.some(
        (field) =>
          field.name === relationshipField &&
          field.type === 'relationship' &&
          optionOf(field, 'relatedTable') === table.name
      )
  )
}

/** Whether `fieldName` on `table` is write-only. */
const isWriteOnlyIn = (table: TableLike | undefined, fieldName: unknown): boolean =>
  table?.fields.some((field) => field.name === fieldName && declaresWriteOnly(field)) === true

/** The write-only field one field of `table` reads from another table, if any. */
const crossTableRead = (
  table: TableLike,
  field: FieldLike,
  tables: readonly TableLike[]
): string | undefined => {
  if (field.type === 'lookup' || field.type === 'rollup') {
    const related = relatedTableOf(table, optionOf(field, 'relationshipField'), tables)
    const read = optionOf(field, 'relatedField')
    return isWriteOnlyIn(related, read) ? `${related?.name}.${String(read)}` : undefined
  }
  if (field.type === 'relationship') {
    const related = tables.find((other) => other.name === optionOf(field, 'relatedTable'))
    const shown = optionOf(field, 'displayField')
    return isWriteOnlyIn(related, shown) ? `${related?.name}.${String(shown)}` : undefined
  }
  return undefined
}

/**
 * The first lookup, rollup or relationship `displayField` across `tables` that
 * reads a write-only field of another table, as a message — or `undefined`.
 */
export const validateWriteOnlyReads = (tables: readonly TableLike[]): string | undefined => {
  const found = tables
    .flatMap((table) =>
      table.fields.flatMap((field) => {
        const read = crossTableRead(table, field, tables)
        return read === undefined ? [] : [{ at: `${table.name}.${field.name}`, read }]
      })
    )
    .at(0)
  return found === undefined
    ? undefined
    : `Field "${found.at}" cannot read writeOnly field "${found.read}": a lookup, a rollup or a relationship label would show a value no one may read`
}

/**
 * Every string a config node names under a `field` key, at any depth: a view's
 * filters, sorts, groups and aggregations, a row rule's predicates. Only the
 * column a dotted path starts from is kept (`owner.team` names `owner`).
 */
export const fieldsNamedIn = (node: unknown, depth = 0): readonly string[] => {
  if (depth > 16 || node === null || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((item) => fieldsNamedIn(item, depth + 1))
  return Object.entries(node).flatMap(([key, value]) =>
    key === 'field' && typeof value === 'string'
      ? [value.split('.')[0] ?? value]
      : fieldsNamedIn(value, depth + 1)
  )
}

/** The refusal of `encrypted` on `field` of `table` because of `cause`, naming the field. */
export const encryptedRefusal = (table: string, field: string, cause: string): string =>
  `Field "${table}.${field}": encrypted ${cause}`

/** Why `field`, declaring `encrypted`, cannot be stored encrypted, judged on the field alone. */
const ownEncryptionProblem = (field: FieldLike): string | undefined => {
  if (!declaresWriteOnly(field)) return 'requires writeOnly: true'
  if (field.type !== 'long-text') return 'is accepted only on a long-text field'
  if (optionOf(field, 'default') !== undefined) {
    return 'cannot be combined with default: a stored envelope is never the default'
  }
  if (optionOf(field, 'unique') === true) return 'cannot be combined with unique'
  return undefined
}

/**
 * Why `name`, an encrypted field of `table`, cannot be stored encrypted because
 * of what the rest of the table says about it: a unique entry naming it, a view
 * filtering, sorting or grouping on it, a row-level rule reading it. Each would
 * compare ciphertext, which is random per write.
 */
const tableEncryptionProblem = (table: TableLike, name: string): string | undefined => {
  const unique = (table.unique ?? []).some((entry) => entry.fields.includes(name))
  if (unique) return 'cannot be combined with a unique entry naming the field'
  const view = (table.views ?? []).find((candidate) => fieldsNamedIn(candidate).includes(name))
  if (view !== undefined) {
    return `cannot be filtered, sorted or grouped by view "${String(view.id)}": it would compare ciphertext`
  }
  if (fieldsNamedIn(table.rowLevelPermissions).includes(name)) {
    return 'cannot be read by a row-level rule: it would compare ciphertext'
  }
  return undefined
}

/**
 * Every refusal of `encrypted` ([internal ref] D1) a table can judge on its own: on a
 * field that is not write-only `long-text`, with a `default`, `unique` or
 * `indexed`, or named by an index, a view filter, sort or group, or a row-level
 * rule. Each message names the table, the field and `encrypted`.
 */
export const encryptedFieldTableRefusals = (table: TableLike): readonly string[] =>
  table.fields
    .filter((field) => declaredEncryption(field) !== undefined)
    .flatMap((field) => {
      const problem = ownEncryptionProblem(field) ?? tableEncryptionProblem(table, field.name)
      return problem === undefined ? [] : [encryptedRefusal(table.name, field.name, problem)]
    })

/**
 * The hint for `encrypted` written on a field type that does not take it: the
 * decoder refuses the key by name, and this names the field and where the key
 * belongs ([internal ref] D1, long-text only: a single-line text column holds 255
 * characters, too few for an envelope).
 */
export const encryptedKeyHint = (
  path: string,
  discriminant: string | undefined,
  key: string,
  node?: { readonly name?: string | undefined }
): string | undefined =>
  key === 'encrypted' && discriminant !== undefined && /\.fields\[\d+\]$/.test(path)
    ? `Field "${node?.name ?? path}": encrypted is accepted only on a write-only long-text field, not on ${discriminant}`
    : undefined
