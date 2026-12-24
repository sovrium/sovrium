/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LIST_FIELDS_MAX_NAMES } from '@/domain/models/api/tables/list-parameter-bounds'
import { scopedTokensIn } from '@/domain/models/app/pages/substitute-record-vars'

/**
 * The fields an element that draws rows draws, as its reads ask them by name
 * (`?fields=`): a list's item template, a grid's columns, a board's cards and
 * the field it groups by. The page's data block then carries each row once,
 * with those fields alone, and the element's every later read asks the same
 * fields, so its answers stay one shape.
 *
 * A field is drawn when the element's config names it: as a `$record.<field>`
 * reference anywhere in it, or as a value equal to one of the table's own
 * field names (a column's `field`, a board's `kanbanGroupBy.field`, a footer
 * item's field). Reading a name too many costs a few bytes; reading one too
 * few would blank a cell, so the walk errs on the side of the former.
 */

/** Every string value of a decoded config, at any depth (keys are not values). */
const stringsIn = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value as Readonly<Record<string, unknown>>).flatMap(stringsIn)
}

/** The fields the `$record.` references of a string name: each reference's first segment. */
const recordFieldsIn = (text: string): readonly string[] =>
  scopedTokensIn(text)
    .filter((token) => token.namespace === 'record')
    .flatMap((token) => {
      const [field] = token.field.split('.')
      return field === undefined || field === '' ? [] : [field]
    })

/**
 * The fields of `tableFields` an element's `config` names, sorted, once each;
 * `undefined` when it names none (its reads then ask every field, as before).
 */
export function drawnFieldsOf(
  config: unknown,
  tableFields: readonly string[]
): readonly string[] | undefined {
  const declared = new Set(tableFields)
  const names = stringsIn(config).flatMap((text) => [
    ...recordFieldsIn(text),
    ...(declared.has(text) ? [text] : []),
  ])
  const drawn = [...new Set(names.filter((name) => declared.has(name)))].toSorted()
  return drawn.length === 0 ? undefined : drawn
}

/**
 * The `fields` parameter of a read asking `fields`, or `undefined` for every
 * field: also when it would name more fields than a list request takes, so the
 * page reads every field instead of sending a selection over the limit.
 */
export const fieldsParamOf = (fields: readonly string[] | undefined): string | undefined =>
  fields === undefined || fields.length === 0 || fields.length > LIST_FIELDS_MAX_NAMES
    ? undefined
    : fields.join(',')

/** The parts of a grid's config whose fields its rows draw. */
export interface GridDrawnConfig {
  readonly columns?: unknown
  readonly summary?: unknown
  readonly rowColorField?: unknown
  readonly onRowClick?: unknown
  readonly groupBy?: unknown
  readonly rowExpand?: unknown
}

/**
 * The fields a grid's reads ask: its columns (hidden ones too, which the reader
 * may show), the fields its summary row, its row colour, its grouping and its
 * row click name. `undefined`, every field, for a grid whose rows open into
 * something that reads more of the record than the grid shows (a row expand, a
 * sheet).
 */
export function gridDrawnFields(
  grid: GridDrawnConfig,
  tableFields: readonly string[]
): string | undefined {
  const opensSheet =
    typeof grid.onRowClick === 'object' &&
    grid.onRowClick !== null &&
    'action' in grid.onRowClick &&
    (grid.onRowClick as { readonly action?: unknown }).action === 'openSheet'
  if (grid.rowExpand !== undefined || opensSheet) return undefined
  const { columns, summary, rowColorField, onRowClick, groupBy } = grid
  return fieldsParamOf(
    drawnFieldsOf({ columns, summary, rowColorField, onRowClick, groupBy }, tableFields)
  )
}

/** The parts of a list's config whose fields its rows draw. */
export interface ListDrawnConfig {
  readonly itemTemplate?: unknown
  readonly listBody?: unknown
  /** The grouping of the view it is bound to: its rows are drawn under its groups. */
  readonly viewGroupBy?: unknown
}

/** The fields a list's reads ask: the ones its item template names, its body and its view's grouping. */
export const listDrawnFields = (
  list: ListDrawnConfig,
  tableFields: readonly string[]
): string | undefined => fieldsParamOf(drawnFieldsOf(list, tableFields))

/** The parts of a board's config whose fields its cards draw. */
export interface BoardDrawnConfig {
  readonly card?: unknown
  readonly kanbanGroupBy?: unknown
  readonly swimlanes?: unknown
  readonly colorField?: unknown
  readonly drag?: unknown
}

/**
 * The fields a board's reads ask: the ones its cards name, and the fields it
 * groups and colours by. A board with no card template draws its default card
 * from the record's own fields, so it asks every field.
 */
export const boardDrawnFields = (
  board: BoardDrawnConfig,
  tableFields: readonly string[]
): string | undefined =>
  board.card === undefined ? undefined : fieldsParamOf(drawnFieldsOf(board, tableFields))

/** A table as an element's reads see it: its fields and its views. */
export interface DrawnTable {
  readonly fields: readonly { readonly name: string }[]
  readonly views?: readonly {
    readonly id: string | number
    readonly fields?: readonly string[]
    readonly groupBy?: unknown
    readonly permissions?: unknown
    readonly query?: unknown
  }[]
}

type DrawnView = NonNullable<DrawnTable['views']>[number]

/** What an element's reader may read and open, as the records API judges her. */
export interface ReaderJudge {
  /** Whether the table's own records route admits her (a view may still open it to her). */
  readonly readsTable: boolean
  readonly readable: (field: string) => boolean
  readonly opens: (view: DrawnView) => boolean
}

/** The value of `key` on an object, nothing for anything else. */
const valueAt = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined

/**
 * The views an element may read through that its reader may open: the one it
 * is bound to, and, for a grid offering a switcher (unless it says no), every
 * other view of its table. A view she may not open is never among them, so no
 * field it shows is named in her page because of it.
 */
export const openedViews = <V extends DrawnView>(
  node: Readonly<Record<string, unknown>>,
  table: { readonly views?: readonly V[] },
  opens: (view: V) => boolean
): readonly V[] => {
  const bound = valueAt(node['dataSource'], 'view')
  const switches = node['type'] === 'table' && node['viewSwitcher'] !== false
  return (table.views ?? []).filter(
    (view) => (switches || String(view.id) === String(bound)) && opens(view)
  )
}

/**
 * The fields an element may name at all: those its reader may read and, for
 * an element bound to a view, those a view she may open shows (a view listing
 * no `fields` shows every field). An element bound to a view she may not open,
 * or reading a table whose records route refuses her, names none.
 */
export const nameableFields = (
  node: Readonly<Record<string, unknown>>,
  table: DrawnTable,
  judge: ReaderJudge
): readonly string[] => {
  const names = table.fields.map((field) => field.name).filter(judge.readable)
  const bound = valueAt(node['dataSource'], 'view')
  if (typeof bound !== 'string') return judge.readsTable ? [...names, ...ENVELOPE_FIELDS] : []
  const views = openedViews(node, table, judge.opens)
  if (!views.some((view) => String(view.id) === bound)) return []
  const shown = new Set(views.flatMap((view) => view.fields ?? names))
  return [...names.filter((name) => shown.has(name)), ...ENVELOPE_FIELDS]
}

/**
 * The envelope keys a read may name in `fields` (every record has them, and
 * every reader of the record reads them): an element drawing one asks for it,
 * so a compact answer (`envelope=lean`) still carries it.
 */
export const ENVELOPE_FIELDS: readonly string[] = ['createdAt', 'updatedAt']

/**
 * The fields an element that can save its rows for its reader asks: the ones
 * it draws and `updatedAt`, which its save sends back so a row changed
 * meanwhile is refused rather than overwritten. Unchanged for an element that
 * asks every field (`undefined`) or cannot save.
 */
export const withSaveVersion = (
  fields: string | undefined,
  canSave: boolean
): string | undefined =>
  fields === undefined || !canSave
    ? fields
    : [...new Set([...fields.split(','), 'updatedAt'])].toSorted().join(',')
