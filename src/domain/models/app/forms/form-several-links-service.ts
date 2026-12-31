/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form question over a link to several records: a choice of several, whose
 * answer is the whole set of records it links to.
 */

/** A column as these rules read it. */
interface LinkColumn {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
  readonly allowMultiple?: unknown
}

/** Whether a column keeps its links as a set, rather than as one key on its row. */
export const holdsLinkSet = (column: Readonly<Omit<LinkColumn, 'name'>>): boolean =>
  column.type === 'relationship' && column.relationType === 'many-to-many'

/**
 * Whether a form asks for several records of a column: a many-to-many link,
 * unless the column says it takes one (`allowMultiple: false`) — as the page
 * `form` component reads it.
 */
export const takesSeveralLinks = (
  column: Readonly<Omit<LinkColumn, 'name'>> | undefined
): boolean => column !== undefined && holdsLinkSet(column) && column.allowMultiple !== false

interface FormShape {
  readonly submitTo: { readonly table?: string }
  readonly fields: ReadonlyArray<{
    readonly kind: string
    readonly column?: string
    readonly hidden?: boolean
  }>
}

interface TableShape {
  readonly name: string
  readonly fields: ReadonlyArray<LinkColumn>
}

/**
 * The questions of `form` taking several links that `posted` says nothing of,
 * each answered with none. A set with nothing left in it posts nothing at all,
 * so on an answer being CHANGED its absence is the reader's choice of none; a
 * question a condition hides is dropped later, with every other hidden answer.
 */
export const emptiedLinkAnswers = (
  form: Readonly<FormShape>,
  tables: ReadonlyArray<TableShape> | undefined,
  posted: Readonly<Record<string, unknown>>
): Readonly<Record<string, readonly never[]>> => {
  const columns = tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  return Object.fromEntries(
    form.fields.flatMap(({ kind, column, hidden }) =>
      kind === 'table-field' &&
      column !== undefined &&
      hidden !== true &&
      !Object.hasOwn(posted, column) &&
      takesSeveralLinks(columns.find((candidate) => candidate.name === column))
        ? [[column, []] as const]
        : []
    )
  )
}
