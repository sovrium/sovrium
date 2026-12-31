/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
  resolveTranslationTokensDeep,
} from '@/domain/models/app/languages/translation-resolver'
import {
  signedInReaderOf,
  tracksRecordReading,
} from '@/domain/models/app/tables/read-state-service'
import { boundTableOf } from '../elements/auth-form-fields'
import { keyOf } from '../resolve/component-rewrite'
import { callerTableOf, fieldEntriesForReader } from './caller-table-inputs'
import { creatableTablesOf } from './related-create-gates'
import { resolveRecordDrawerFields, type DerivedRecordField } from './resolve-record-drawer-fields'
import { isViewBoundSource } from './view-binding-inputs'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Languages } from '@/domain/models/app/languages'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataTableRowExpand } from '@/domain/models/app/pages/components/component-types/data/table/schema'
import type { Tables } from '@/domain/models/app/tables'

/**
 * `rowExpand` is a shorthand for a wiring an author can write by hand: a
 * row-click that opens a drawer, plus a sibling `record-drawer` bound to the
 * same table. So it is RESOLVED into exactly that — a synthesized drawer beside
 * the grid, and an `openSheet` row-click pointing at it — rather than given a
 * second panel implementation inside the grid island.
 *
 * Two things follow, and both are the reason for this shape:
 *
 *  - Every behaviour the hand-wired form already has (the fetch, the save, the
 *    Escape close, the `role="dialog"` name, the read-only rendering) arrives
 *    for free and cannot drift from it, because it IS it.
 *  - A row carrying an expand is a row carrying a row action, so it stays
 *    focusable and answers Enter through the route that already exists. Nothing
 *    downstream needs to learn a second reason for a row to be interactive.
 */

/** `rowExpand` in its object form, or `undefined` when the grid does not expand. */
function normalizeRowExpand(rowExpand: DataTableRowExpand | undefined):
  | {
      readonly fields?: readonly string[]
      readonly canEdit?: boolean
      readonly title?: string
      readonly placement?: 'drawer' | 'inline'
      readonly single?: boolean
    }
  | undefined {
  if (rowExpand === undefined || rowExpand === false) return undefined
  // `true` carries no options, so it reads as the empty object — the derived
  // panel is what `true` asks for, and every option below falls back to it.
  return rowExpand === true ? {} : rowExpand
}

/** The grid's declared `rowExpand`, on the component types that carry one. */
function rowExpandOf(component: Component | undefined): DataTableRowExpand | undefined {
  return component !== undefined && 'rowExpand' in component ? component.rowExpand : undefined
}

/**
 * The id the synthesized drawer answers `sovrium:open-drawer` on.
 *
 * Derived from the grid's own `id`, falling back to the bound table, so it is
 * stable across renders and distinct from any drawer an author declares (which
 * would have to spell this suffix deliberately). Two ID-LESS grids bound to the
 * same table on one page would collide; giving either grid an `id` separates
 * them, which is the same answer the hand-wired form needs for the same reason.
 */
function rowExpandDrawerId(component: Component | undefined): string {
  const id = component !== undefined && 'id' in component ? component.id : undefined
  const base = id ?? boundTableOf(component) ?? 'table'
  return `${base}-row-expand`
}

/**
 * Narrow the derived field list to the names `rowExpand.fields` declares, in
 * THAT order.
 *
 * The order is the author's, not the table's: a list is a statement about what
 * to read first. An unknown name is refused at validation, so a name that
 * matches nothing here can only be a field the table lost after decode — it is
 * dropped rather than rendered as a control bound to nothing.
 */
function narrowFields(
  derived: readonly DerivedRecordField[],
  names: readonly string[] | undefined
): readonly DerivedRecordField[] {
  if (!names) return derived
  return names.flatMap((name) => derived.filter((field) => field.name === name))
}

/**
 * A derived entry as the drawer draws it: a `json` field reads as its keys and
 * values (`renderAs: key-value`, one `key: value` line each), read-only — an
 * input would print an object as `[object Object]` and could not edit the
 * structure without losing it. Every other entry is drawn as derived.
 */
/**
 * An entry the grid shows as a column is named as its column header names it:
 * the column's `label` wins over the field's own.
 */
function withColumnLabels(
  fields: readonly DerivedRecordField[],
  columns: unknown
): readonly DerivedRecordField[] {
  if (!Array.isArray(columns)) return fields
  return fields.map((field) => {
    const column = (columns as readonly Record<string, unknown>[]).find(
      (candidate) => candidate['field'] === field.name
    )
    const label = column?.['label']
    return typeof label === 'string' ? { ...field, label } : field
  })
}

const withStructuredRendering = (
  field: DerivedRecordField
): DerivedRecordField | (DerivedRecordField & { readonly renderAs: 'key-value' }) =>
  field.type === 'json' ? { ...field, renderAs: 'key-value' } : field

/** The view the grid reads through, which scopes the page payload filter to it. */
const boundViewProp = (component: Component | undefined): { readonly view?: unknown } => {
  const dataSource = keyOf(component, 'dataSource')
  return isViewBoundSource(dataSource) ? { view: keyOf(dataSource, 'view') } : {}
}

/**
 * The island props for a grid's synthesized expand drawer, or `undefined` when
 * the grid declares no expand.
 *
 * Field resolution goes through the SAME `resolveRecordDrawerFields` the
 * standalone drawer uses, so an expand shows what a hand-wired drawer on that
 * table shows — every declared field, in declared order, carrying each field's
 * `label` and `description`. Deriving from the grid's `columns` was refused:
 * the reason to expand a row is to see what the row cannot show.
 */
function resolveRowExpandDrawerProps(params: {
  readonly component: Component | undefined
  readonly tables: Tables | undefined
  readonly languages: Languages | undefined
  readonly currentLang: string | undefined
  readonly session?: SessionInfo
}): Record<string, unknown> | undefined {
  const { component, tables, languages, currentLang } = params
  const expand = normalizeRowExpand(rowExpandOf(component))
  if (!expand) return undefined
  const boundTable = boundTableOf(component)
  const table = tables?.find((candidate) => candidate.name === boundTable)
  const creatableTables = creatableTablesOf(component?.props)
  const synthesized = resolveRecordDrawerFields(component, tables, { creatableTables })
  if (!synthesized || !table) return undefined
  // The grid's reader is the drawer's: an entry she may not read is not named,
  // one she may not write is drawn as its value (`caller-table-inputs.ts`).
  const derived = fieldEntriesForReader(synthesized, table, callerTableOf(component ?? {}))
  // A `$t:` label — the field's own, for an entry the grid has no column for —
  // is printed in the page language, as the standalone drawer prints it.
  const translate = (value: unknown) =>
    resolveTranslationTokensDeep(value, currentLang ?? languages?.default, languages)
  return {
    id: rowExpandDrawerId(component),
    title: translate(
      expand.title ?? resolveInterpreterString('recordDrawer.title', currentLang, languages)
    ),
    role: 'dialog',
    table: boundTable,
    ...boundViewProp(component),
    recordFields: translate(
      withColumnLabels(
        narrowFields(derived, expand.fields),
        component !== undefined && 'columns' in component ? component.columns : undefined
      ).map(withStructuredRendering)
    ),
    canEdit: expand.canEdit !== false,
    saveLabel: resolveInterpreterString('recordDrawer.save', currentLang, languages),
    savingLabel: resolveInterpreterString('form.saving', currentLang, languages),
    actionStrings: resolveInterpreterStringOverrides(['action.'], currentLang, languages),
    closeLabel: resolveInterpreterString('recordDrawer.close', currentLang, languages),
    ...panelMarksRead(tables, table.name, params.session),
  }
}

/**
 * The flag telling a record panel to mark the record it opens read: on a table
 * declaring `readTracking`, for a signed-in reader only, so a panel never
 * sends a mark the server would refuse.
 */
export const panelMarksRead = (
  tables: Tables | undefined,
  tableName: string | undefined,
  session: SessionInfo | undefined
): { readonly marksRead?: true } =>
  tableName !== undefined &&
  tracksRecordReading({ tables }, tableName) &&
  signedInReaderOf(session?.userId) !== undefined
    ? { marksRead: true }
    : {}

/** Whether the grid draws its expanded record under the row rather than in a drawer. */
function expandsInline(component: Component | undefined): boolean {
  return normalizeRowExpand(rowExpandOf(component))?.placement === 'inline'
}

/**
 * The drawer a grid expanding into a panel is given, or `undefined` — for a
 * grid that does not expand, and for one that draws its record inline.
 */
export function resolveRowExpandDrawerHostProps(params: {
  readonly component: Component | undefined
  readonly tables: Tables | undefined
  readonly languages: Languages | undefined
  readonly currentLang: string | undefined
  readonly session?: SessionInfo
}): Record<string, unknown> | undefined {
  return expandsInline(params.component) ? undefined : resolveRowExpandDrawerProps(params)
}

/**
 * What a grid declaring `rowExpand.placement: inline` hands its island: the
 * record the panel would show — the same fields for the same reader, the same
 * `canEdit`, `title` and words — drawn under the row from the row the grid
 * already holds, and whether one row open closes the others (`single`, true
 * unless declared false). `undefined` for every other grid.
 */
export function resolveRowExpandInlineProps(params: {
  readonly component: Component | undefined
  readonly tables: Tables | undefined
  readonly languages: Languages | undefined
  readonly currentLang: string | undefined
}): Record<string, unknown> | undefined {
  if (!expandsInline(params.component)) return undefined
  const panel = resolveRowExpandDrawerProps(params)
  if (panel === undefined) return undefined
  const expand = normalizeRowExpand(rowExpandOf(params.component))
  return {
    title: panel['title'],
    recordFields: panel['recordFields'],
    canEdit: panel['canEdit'],
    saveLabel: panel['saveLabel'],
    savingLabel: panel['savingLabel'],
    actionStrings: panel['actionStrings'],
    toggleLabel: resolveInterpreterString(
      'datatable.expandRow',
      params.currentLang,
      params.languages
    ),
    single: expand?.single !== false,
  }
}

/**
 * The row-click the grid island runs when the grid expands: open the drawer
 * synthesized above.
 *
 * Written in the `{ action: 'openSheet', component }` spelling the island
 * already narrows, so `rowExpand` reaches the row through the SAME prop a
 * hand-wired `onRowClick` does. Declaring both keys is refused at validation, so
 * this never overwrites an author's own row-click.
 */
export function resolveRowExpandRowClick(
  component: Component | undefined
): { readonly action: 'openSheet'; readonly component: string } | undefined {
  if (!normalizeRowExpand(rowExpandOf(component))) return undefined
  // An inline expand opens from its row's own toggle: the row keeps no click.
  if (expandsInline(component)) return undefined
  return { action: 'openSheet', component: rowExpandDrawerId(component) }
}
