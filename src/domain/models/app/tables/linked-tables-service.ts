/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The other tables a table's records show values of: the table each of its
 * relationship fields links to. A linked record's label, a lookup and a rollup
 * all read through one of those links, so a write to a linked table can change
 * what a list of this table shows, and a page reads that list again after it.
 *
 * Returned in field order, each table once, never the table itself.
 */

/** The structural shape of the tables this service reads. */
interface LinkingTable {
  readonly name: string
  readonly fields: readonly {
    readonly name?: string
    readonly type?: string
    readonly relatedTable?: unknown
  }[]
}

/**
 * Whether a link may be named: the reader may read the relationship field
 * `field` and the table `relatedTable` it links to. A link she cannot follow
 * shows her nothing of that table, so naming it would only disclose it.
 */
export type ReadableLink = (field: string, relatedTable: string) => boolean

/**
 * The tables `table`'s relationship fields link to, in field order, each once,
 * among the links `readable` admits (every one when it is not given).
 */
export function linkedTablesOf(
  tables: readonly LinkingTable[] | undefined,
  table: string,
  readable: ReadableLink = () => true
): readonly string[] {
  const fields = tables?.find((candidate) => candidate.name === table)?.fields ?? []
  const linked = fields.flatMap((field) =>
    field.type === 'relationship' &&
    typeof field.relatedTable === 'string' &&
    readable(field.name ?? '', field.relatedTable)
      ? [field.relatedTable]
      : []
  )
  return [...new Set(linked)].filter((name) => name !== table)
}
