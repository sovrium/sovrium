/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { copiedFieldOf } from '@/domain/models/app/tables/copied-field-service'
import {
  clockRecipeOf,
  fieldDateTimeRecipeOf,
} from '@/domain/models/app/tables/datetime-display-service'
import { presentedFieldType } from '@/domain/models/app/tables/field-type-presentation-service'
import { isMomentFieldType } from '@/domain/models/app/tables/fields/field-types/date-time/moment-field-types-service'
import { selectionMetaOf } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import { rollupResultKind } from '@/domain/models/app/tables/rollup-currency-service'
import type { Tables } from '@/domain/models/app/tables'

/**
 * WHICH DECLARED FIELD PROPERTIES REACH A GRID CELL, AND IN WHICH BAG.
 *
 * Two allowlists, read off `app.tables` by `type-specific-props-builder.ts` and
 * serialised into the data-table island's `data-island-props` attribute. They
 * are the whole vocabulary a cell has: a property that is not named here does
 * not exist as far as the browser is concerned, however carefully its author
 * declared it.
 *
 * Its own module rather than a section of the builder: the builder decides WHICH COMPONENT gets
 * which props; these two lists decide WHICH FIELD PROPERTY crosses a process boundary, which is a
 * different question with a different reason to change.
 *
 * @see ../../islands/hooks/use-inline-editing.ts — `FieldMeta` / `FieldEditMeta`, the reading end
 * @see ./related-create-gates.ts — the one `edit` entry that is NOT a declared field property
 */

/**
 * The declared field properties a read-only grid cell needs in the browser.
 *
 * A rating needs its `max` and its `style`, a progress bar the `color` its author
 * chose, a barcode its symbology, a duration its `displayFormat` and a currency its
 * code. One allowlist carries all of them across.
 *
 * An allowlist rather than a spread: `dataTableFieldMeta` is serialised into
 * the island's `data-island-props` attribute on every page that draws a grid,
 * so forwarding the whole field (descriptions, permissions, validation rules)
 * would put bytes on the wire that no renderer reads.
 */
const DISPLAY_META_KEYS = [
  // rating
  'max',
  'style',
  // progress
  'color',
  // barcode (also the legacy `duration.format`)
  'format',
  // duration
  'displayFormat',
  // currency
  'currency',
  'precision',
  'symbolPosition',
  'negativeFormat',
  'thousandsSeparator',
  // formula — the declared result kind, so a formula its author declared as
  // `text` keeps printing an ISO-shaped string verbatim instead of having it
  // read as a date
  'resultType',
  // date / datetime — the day of the week printed before the date
  'weekday',
] as const

/**
 * The declared field properties an EDITABLE grid cell needs in the browser.
 *
 * A sibling allowlist to {@link DISPLAY_META_KEYS} rather than an extension of
 * it, because none of these change how a cell READS. Folding a bucket name or a
 * Tiptap toolbar into a struct called `display` would make both halves harder
 * to reason about, so they travel in their own `edit` bag.
 *
 * Every key gates an editor that cannot function without it: a record picker
 * with no `relatedTable` has nothing to search, an attachment cell with no
 * `storeMetadata` cannot know whether its column is `VARCHAR(255)` or `JSONB`,
 * and a datetime cell with no `timeZone` shows a different instant from the
 * read-only renderer beside it.
 *
 * `timezone` (lowercase) is deliberately absent: `DateTimeFieldSchema` declares
 * it, nothing reads it, and forwarding it would make the inert twin look wired.
 */
const EDIT_META_KEYS = [
  // relationship — which table to search, and the column to search it on
  'relatedTable',
  'displayField',
  'relationType',
  // relationship + user — whether the column holds one key or a list of them
  'allowMultiple',
  // relationship — inline create, and the ceiling on how many links are allowed
  // (DEC-130). `canCreateRelated` is deliberately NOT here: it is a per-session
  // permission answer rather than a declared field property, so it is merged in
  // by `withRelatedCreateGates` (its own module) from what the data-source resolver
  // stamped, where the session role was known.
  'allowCreate',
  'maxLinked',
  // attachments — the upload target and the shape its column accepts
  'bucket',
  'storeMetadata',
  'allowedFileTypes',
  'maxFileSize',
  'maxFiles',
  // rich-text — the declared editor surface
  'toolbar',
  'placeholder',
  'maxLength',
  // code — the five properties `CodeEditorField` reads, so the CodeMirror
  // surface a double-click opens in a grid cell is configured exactly as the
  // one the CRUD form gives the same field. `language` is the grammar, without
  // which the editor is a monospace text box wearing a code editor's frame;
  // the other four are the shape of the box it draws, and each has a default
  // the cell would otherwise silently keep.
  //
  // `readOnly` is NOT among them, and that is not an omission: a cell opens an
  // editor only once the grid has decided the field is editable, so the answer
  // is already known by the time this bag is read.
  'language',
  'lineNumbers',
  'tabSize',
  'minLines',
  'maxLines',
  // datetime — the zone the instant is resolved into (capital Z; see above)
  'timeZone',
] as const

function pickDeclaredKeys(
  field: Readonly<Record<string, unknown>>,
  keys: readonly string[]
): Record<string, unknown> | undefined {
  const entries = keys
    .filter((key) => field[key] !== undefined)
    .map((key) => [key, field[key]] as const)
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

/**
 * Pick the declared display properties a field carries, or `undefined` when it
 * carries none — plus, decided here on the server, how a `datetime` reads by its
 * own `format`, `dateFormat` and `timeFormat` (`recipe`) and the clock a `time`
 * reading takes (`clock`): the browser follows both without the date tokenizer.
 */
export function resolveFieldDisplayMeta(
  field: Readonly<Record<string, unknown>>
): Record<string, unknown> | undefined {
  const picked = pickDeclaredKeys(field, DISPLAY_META_KEYS)
  const recipe = fieldDateTimeRecipeOf(field)
  const clock = clockRecipeOf(field)
  if (recipe === undefined && clock === undefined) return picked
  return {
    ...picked,
    ...(recipe === undefined ? {} : { recipe }),
    ...(clock === undefined ? {} : { clock }),
  }
}

/** Pick the declared editor properties a field carries, or `undefined` when it carries none. */
export function resolveFieldEditMeta(
  field: Readonly<Record<string, unknown>>,
  /** The field's table: a link's selection travels as its meta only (`selectionMetaOf`). */
  tableName?: string
): Record<string, unknown> | undefined {
  const picked = pickDeclaredKeys(field, EDIT_META_KEYS)
  const selection = tableName === undefined ? undefined : selectionMetaOf(tableName, field)
  return selection === undefined ? picked : { ...picked, selection }
}

/** The field types whose value is one or several declared options. */
const CHOICE_FIELD_TYPES: ReadonlySet<string> = new Set(['single-select', 'status', 'multi-select'])

/**
 * The field a grid draws `field` as: the date and time, or the choice, a lookup
 * copies ({@link copiedFieldOf}), with that field's own display options and
 * zone, so a value read through a link shows the very words its own cell shows.
 * Any other field, a lookup of anything else included, is drawn as itself.
 */
export function drawnFieldOf(
  field: Tables[number]['fields'][number],
  table: Tables[number],
  tables: Tables
): Tables[number]['fields'][number] {
  const copied = copiedFieldOf(field, table.fields, tables)
  return isMomentFieldType(copied.type) || CHOICE_FIELD_TYPES.has(copied.type) ? copied : field
}

/**
 * The type a field is drawn as when it is not its own, carried beside its meta:
 * a `rollup` as what it computes (`rollupResultKind`: money, a number, a list or
 * text), a lookup of a date and time or of a choice as one
 * ({@link drawnFieldOf}). Only the source field can say, and the browser never
 * sees the table. A copied choice brings its options under a key of its own, so
 * the column is drawn with them while it is grouped and filtered as a lookup.
 */
export function drawnAsMeta(
  field: Tables[number]['fields'][number],
  table: Tables[number],
  tables: Tables
): { readonly drawnAs?: string; readonly drawnOptions?: unknown } {
  const drawn = drawnFieldOf(field, table, tables)
  const drawnAs = presentedFieldType(drawn.type, rollupResultKind(field, table, tables))
  if (drawnAs === undefined || drawnAs === field.type) return {}
  return 'options' in drawn && drawn !== field
    ? { drawnAs, drawnOptions: drawn.options }
    : { drawnAs }
}
