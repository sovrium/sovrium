/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The starter page `sovrium import --pages` writes for an imported table: a
 * page at `/<table>` holding a grid of its records, a row opening the record
 * in a sheet whose fields the sheet derives from the table.
 *
 * The page names no field in the sheet on purpose: a table-bound sheet that
 * declares no `recordFields` lists every field the table declares, so the
 * page keeps showing every field as the table grows. The grid's columns are
 * the imported fields in the order the source showed them.
 *
 * The page always asks for a signed-in visitor and its sheet saves edits: an
 * import never opens a table to anonymous visitors, so `sovrium import --pages`
 * is refused in an app with no `auth` block before this is ever reached.
 *
 * Pure: the table and an optional grid view in, a page entry out.
 */

import type { ConfigEntry, MappedTable } from './table-mapper-service'

/** A container a shell partial is nested in: its place among its siblings, and how it is drawn. */
export interface ShellFrame {
  readonly at: number
  readonly type: unknown
  readonly element?: unknown
  readonly props?: unknown
}

/**
 * A shell partial a starter page includes: the `$ref` it writes, where among its
 * siblings, and the containers it sits in, outermost first (none at the top level).
 */
export interface StarterShellRef {
  readonly ref: string
  readonly at: number
  readonly frame?: readonly ShellFrame[]
}

/** The shell, with what its `$ref` resolves to, as the loaded config holds it. */
export interface StarterShell extends StarterShellRef {
  readonly content: unknown
}

/** What the page depends on besides its table. */
export interface StarterPageOptions {
  /** A grid view of the table the grid reads, when one should. */
  readonly gridView?: string
  /** The shell partial the app's table pages share, when they share one. */
  readonly shell?: StarterShellRef
}

/** One existing page, as far as its shell goes: does it show a table, and which `$ref`s it includes. */
export interface PageShellRefs {
  readonly showsTable: boolean
  readonly refs: readonly StarterShellRef[]
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** Whether a page tree reads one of the given tables through a `dataSource`. */
export const showsOwnTable = (node: unknown, tables: ReadonlySet<string>): boolean => {
  if (Array.isArray(node)) return node.some((child) => showsOwnTable(child, tables))
  if (!isObject(node)) return false
  const source = node['dataSource']
  if (isObject(source) && typeof source['table'] === 'string' && tables.has(source['table'])) {
    return true
  }
  return Object.values(node).some((child) => showsOwnTable(child, tables))
}

/**
 * Whether a page is one the shell is judged on: it shows a table and includes
 * at least one partial. A page drawn bare (a public list, a portal for outside
 * accounts) frames nothing, so it neither shares the shell nor refuses it.
 */
export const isShellPage = (page: PageShellRefs): boolean => page.showsTable && page.refs.length > 0

/**
 * The shell partial every table page that includes a partial includes, at the
 * same place: the first such `$ref` they all share. None when no such page
 * exists, or when they share none — a sign-in page, or a public page drawn
 * without any partial, does not count.
 */
export const sharedShellOf = (pages: readonly PageShellRefs[]): StarterShellRef | undefined => {
  const tablePages = pages.filter(isShellPage)
  const [first, ...rest] = tablePages
  if (first === undefined) return undefined
  return first.refs
    .filter((ref) => rest.every((page) => page.refs.some((r) => sameShellPlace(r, ref))))
    .toSorted((a, b) => (a.frame?.length ?? 0) - (b.frame?.length ?? 0) || a.at - b.at)[0]
}

/** Two `$ref`s name the same partial at the same place, under the same containers. */
const sameShellPlace = (a: StarterShellRef, b: StarterShellRef): boolean =>
  a.ref === b.ref &&
  a.at === b.at &&
  JSON.stringify(a.frame ?? []) === JSON.stringify(b.frame ?? [])

/** A frame container holding the given children, drawn as the table pages draw it. */
const frameContainer = (frame: ShellFrame, children: readonly unknown[]): ConfigEntry => ({
  type: frame.type,
  ...(frame.element === undefined ? {} : { element: frame.element }),
  ...(frame.props === undefined ? {} : { props: frame.props }),
  children,
})

/**
 * The starter components with the shell in place: at its index among them, inside
 * the same containers the table pages nest it in, so the page opens with that frame.
 */
const withShell = (
  components: readonly unknown[],
  shell: StarterShellRef | undefined
): readonly unknown[] => {
  if (shell === undefined) return components
  const inner = [
    ...components.slice(0, shell.at),
    { $ref: shell.ref },
    ...components.slice(shell.at),
  ]
  return (shell.frame ?? []).reduceRight<readonly unknown[]>(
    (children, frame) => [frameContainer(frame, children)],
    inner
  )
}

/** The node a shell's place names in a page's components: down its frame, then at its index. */
export const nodeAtShellPlace = (
  components: readonly unknown[],
  shell: StarterShellRef
): unknown => {
  const siblings = (shell.frame ?? []).reduce<readonly unknown[] | undefined>((level, frame) => {
    const container = level?.[frame.at]
    return isObject(container) && Array.isArray(container['children'])
      ? container['children']
      : undefined
  }, components)
  return siblings?.[shell.at]
}

/** A component tree with the shell's content in place of its `$ref`, at any depth. */
const resolveShell = (node: unknown, shell: StarterShell): unknown => {
  if (!isObject(node)) return node
  if (node['$ref'] === shell.ref) return shell.content
  const { children } = node
  return Array.isArray(children)
    ? { ...node, children: children.map((child: unknown) => resolveShell(child, shell)) }
    : node
}

/** A starter page with its shell's content in place of the `$ref`, as a loaded config holds it. */
export const resolvedStarterPage = (
  page: ConfigEntry,
  shell: StarterShell | undefined
): ConfigEntry =>
  shell === undefined || !Array.isArray(page['components'])
    ? page
    : {
        ...page,
        components: page['components'].map((component: unknown) => resolveShell(component, shell)),
      }

/** The path a table's starter page answers. */
export const starterPagePath = (table: Pick<MappedTable, 'name'>): string => `/${table.name}`

/** The id of the sheet a starter page's rows open. */
export const starterSheetId = (table: Pick<MappedTable, 'name'>): string => `${table.name}-record`

/** The grid's columns: every imported field, in source order, labelled as the source named it. */
const columnsOf = (table: MappedTable): readonly ConfigEntry[] =>
  table.fields.map((field) => ({ field: field.name, label: field.source.name }))

/** The page for one imported table. */
export const starterPageFor = (
  table: MappedTable,
  options: StarterPageOptions = {}
): ConfigEntry => {
  const sheetId = starterSheetId(table)
  return {
    name: table.name,
    path: starterPagePath(table),
    access: 'authenticated',
    meta: { title: table.source.name },
    components: withShell(
      [
        { type: 'text', element: 'h1', content: table.source.name },
        {
          type: 'table',
          dataSource: {
            table: table.name,
            ...(options.gridView === undefined ? {} : { view: options.gridView }),
          },
          columns: columnsOf(table),
          onRowClick: { action: 'openSheet', component: sheetId },
        },
        { type: 'sheet', id: sheetId, dataSource: { table: table.name }, canEdit: true },
      ],
      options.shell
    ),
  }
}
