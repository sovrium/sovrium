/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Record versions: the pure half of `POST …/history/{entryId}/restore` and
 * `PUT …/history/{entryId}/label`.
 *
 * A version is the record as it stood just after one of its history entries. No
 * version is stored: it is rebuilt from the record as it stands and the entries
 * the history keeps, undoing each later change ({@link versionValuesBefore}).
 */

import { isEngineDateField } from './engine-date-name-service'
import { unmaskedFieldReader } from './field-read-filter-service'
import { isReadonlyComputedFieldType } from './fields/field'
import { isAiComputeFieldType } from './fields/field-types/ai/ai-field-types'
import { SYSTEM_STAMPED_FIELD_TYPES } from './fields/field-types/catalog'
import { cleanStoredRichTextRow } from './record-transformer-service'
import { findTableByName } from './table-lookup-service'
import { isWriteOnlyField, WRITE_ONLY_MASK } from './write-only-field-service'
import type { AuditContext } from './activity-entry-names-service'
import type { App } from '@/domain/models/app'
import type { PermissionCaller } from '@/domain/models/app/auth/permission-evaluation'

/** The longest name a version may carry, counted after trimming. */
export const MAX_VERSION_LABEL_LENGTH = 100

/** The refusal of a restore to an entry a deletion left. */
export const DELETED_VERSION_RESTORE_REFUSAL =
  'A record can be restored only to a version a create, an update or a restore left; a deleted record comes back from the trash'

/** The refusal of a name for an entry a deletion left. */
export const DELETED_VERSION_LABEL_REFUSAL =
  'Only a version a create, an update or a restore left can be named'

/** The refusal of a name over {@link MAX_VERSION_LABEL_LENGTH} characters. */
export const VERSION_LABEL_TOO_LONG_REFUSAL = `A version's name is at most ${MAX_VERSION_LABEL_LENGTH} characters`

/** The refusal of a `label` that is neither text nor `null`. */
export const VERSION_LABEL_TYPE_REFUSAL = 'label must be text, or null to remove the name'

/** The key a restore's history entry records the restored entry's id under. */
export const RESTORED_FROM_KEY = 'restoredFrom' satisfies keyof AuditContext

/** The actions whose entry leaves a version of the record. */
const VERSION_ACTIONS: ReadonlySet<string> = new Set(['create', 'update', 'restore'])

/** Whether an entry of this action left a version (a deletion leaves none). */
export const isVersionAction = (action: string): boolean => VERSION_ACTIONS.has(action)

/** Field kinds a restore never writes, beyond the computed, stamped and AI ones. */
const NEVER_RESTORED_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
  'button',
  // A sheet is written by batches of operations only; its history holds batches, not documents.
  'sheet',
])

interface FieldShape {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
  readonly review?: unknown
}

/**
 * Whether a field of this kind is ever written back by a restore. An AI field
 * recomputes, so it is not; one declared `review: true` holds only values
 * people wrote or accepted, so it is restored like any written value (an
 * ordinary write, which ends a waiting proposal and never accepts it).
 */
const isRestorableKind = (field: FieldShape): boolean =>
  // The record's own dates are the engine's: a restore leaves them to it.
  !isEngineDateField(field) &&
  !isReadonlyComputedFieldType(field.type) &&
  !SYSTEM_STAMPED_FIELD_TYPES.has(field.type) &&
  !(isAiComputeFieldType(field.type) && field.review !== true) &&
  !NEVER_RESTORED_TYPES.has(field.type) &&
  // Links kept in a link table are no column of the row.
  !(
    field.type === 'relationship' &&
    (field.relationType === 'many-to-many' || field.relationType === 'one-to-many')
  )

const isValueMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One history entry, as the version rebuild reads it. */
export interface VersionEntry {
  readonly id: string
  readonly action: string
  readonly changes: unknown
}

/**
 * `values` with one side of a change laid over them: each field the side
 * names takes its value, and a value kept masked (`***`) is no value.
 */
const laidOver = (
  values: Readonly<Record<string, unknown>>,
  side: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries({ ...values, ...side }).filter(
      ([name]) => !Object.hasOwn(side, name) || side[name] !== WRITE_ONLY_MASK
    )
  )

/** One side (`before` or `after`) of an entry's change, when it holds values. */
const sideOf = (entry: VersionEntry, key: 'before' | 'after') => {
  if (!isValueMap(entry.changes)) return undefined
  const side = entry.changes[key]
  return isValueMap(side) ? side : undefined
}

/**
 * The values the version entry `entryId` left, rebuilt BACKWARDS from the
 * record as it stands (`current`): the `before` of every update written after
 * that entry applied newest first, so each field ends holding the value the
 * earliest later change found, then the entry's own `after` (the values it
 * wrote, which a version holds whatever was written since without an entry).
 * A restore of a version is an update and is undone like one. A value kept
 * masked (`***`, a field write-only when the entry was written) means the
 * version holds no value for that field, and a text that really was `***` is
 * read the same way. An entry written before entries held changed fields only
 * carries the whole row on each side, which undoes every field it names: the
 * same result. Entries of other actions hold no values and undo nothing, so
 * the walk never goes past the version asked for (a creation the sweep removed
 * included). Entries are given oldest first, as they were written; every one
 * is read whatever the caller may see: what she may write is decided
 * afterwards, field by field.
 */
export const versionValuesBefore = (
  current: Readonly<Record<string, unknown>>,
  entries: readonly VersionEntry[],
  entryId: string
): Readonly<Record<string, unknown>> => {
  const index = entries.findIndex((entry) => entry.id === entryId)
  const version = entries[index]
  if (version === undefined) return {}
  const undone = entries
    .slice(index + 1)
    .toReversed()
    .reduce<Readonly<Record<string, unknown>>>((values, entry) => {
      const before = entry.action === 'update' ? sideOf(entry, 'before') : undefined
      return before === undefined ? values : laidOver(values, before)
    }, current)
  const written = sideOf(version, 'after')
  return written === undefined ? undone : laidOver(undone, written)
}

/**
 * Whether a field of `tableName` is read whole (readable, and unmasked) by at
 * least one of `callers`: the caller, then the caller holding each role a
 * record grant gives her on that record, her groups kept. The ONE read verdict
 * a record's history and a restore of it share, asked with the same callers.
 */
export const readsWholeByAny = (
  app: App,
  tableName: string,
  callers: readonly PermissionCaller[]
): ((fieldName: string) => boolean) => {
  const readers = callers.map((caller) => unmaskedFieldReader(app, tableName, caller))
  return (fieldName) => readers.some((reads) => reads(fieldName))
}

/** A stored value as two reads of it compare: a date by its instant. */
const comparable = (value: unknown): string => {
  if (value === undefined) return 'null'
  return JSON.stringify(value instanceof Date ? value.toISOString() : value)
}

/**
 * Whether two stored values hold the same thing. A primitive kept in the history
 * as JSON may come back from its column as text (a decimal), so two primitives
 * are also equal when they read alike.
 */
export const sameStoredValue = (left: unknown, right: unknown): boolean =>
  comparable(left) === comparable(right) ||
  (left !== null &&
    right !== null &&
    typeof left !== 'object' &&
    typeof right !== 'object' &&
    String(left) === String(right))

/** What a restore of one version would change, before the caller's write rules judge it. */
export interface VersionChange {
  /** The version's value of each field it would write, in the table's field order. */
  readonly candidates: Readonly<Record<string, unknown>>
  /** Fields she reads whole whose version value differs but whose kind is never written. */
  readonly neverWritten: readonly string[]
}

/**
 * The change restoring `version` makes to `current`: every field the table
 * declares, that the version holds a value for, that its caller reads whole
 * (`readsWhole`), and whose value differs from today's. A field she may not
 * read whole is left out of both lists, so its presence in the version changes
 * nothing she can observe. A write-only field is never written: the history
 * holds its mask, never its value. A rich-text value is compared as it would be
 * written: cleaned.
 */
export const versionChangeOf = (input: {
  readonly app: App
  readonly tableName: string
  readonly readsWhole: (fieldName: string) => boolean
  readonly version: Readonly<Record<string, unknown>>
  readonly current: Readonly<Record<string, unknown>>
}): VersionChange => {
  const { app, tableName, readsWhole, current } = input
  const version = cleanStoredRichTextRow(input.version, { app, tableName })
  const fields = (findTableByName(app.tables, tableName)?.fields ?? []) as readonly FieldShape[]
  const differing = fields.filter(
    (field) =>
      Object.hasOwn(version, field.name) &&
      !isWriteOnlyField(app, tableName, field.name) &&
      readsWhole(field.name) &&
      !sameStoredValue(version[field.name], current[field.name])
  )
  return {
    candidates: Object.fromEntries(
      differing.filter(isRestorableKind).map((field) => [field.name, version[field.name]])
    ),
    neverWritten: differing.filter((field) => !isRestorableKind(field)).map((field) => field.name),
  }
}

/** The fields of `tableName` in the table's order, of the names given. */
export const inFieldOrder = (
  app: App,
  tableName: string,
  names: readonly string[]
): readonly string[] => {
  const wanted = new Set(names)
  return (findTableByName(app.tables, tableName)?.fields ?? [])
    .map((field) => field.name)
    .filter((name) => wanted.has(name))
}

/**
 * A history entry's change set as it is served: the restored entry's id lifted
 * out (a restore records it beside the values), and every rich-text value on a
 * side of the change cleaned with the record profile, whatever it was stored as.
 */
export const servedEntryChanges = (
  changes: unknown,
  scope: { readonly app: App; readonly tableName: string }
): { readonly changes: unknown; readonly restoredFrom?: string } => {
  if (!isValueMap(changes)) return { changes }
  const { [RESTORED_FROM_KEY]: restoredFrom, ...rest } = changes
  const lifted = typeof restoredFrom === 'string'
  const cleaned = Object.fromEntries(
    Object.entries(lifted ? rest : changes).map(([key, value]) => [
      key,
      isValueMap(value) ? cleanStoredRichTextRow(value, scope) : value,
    ])
  )
  return lifted ? { changes: cleaned, restoredFrom } : { changes: cleaned }
}

/** A version's name as a request sent it: the name to keep, `undefined` to remove, or the refusal. */
export type VersionLabelVerdict =
  | { readonly _tag: 'label'; readonly label: string | undefined }
  | { readonly _tag: 'refused'; readonly message: string }

/**
 * Judge a `label` sent to name a version: text of at most
 * {@link MAX_VERSION_LABEL_LENGTH} characters after trimming, kept as given;
 * `null` or an empty text removes the name (`undefined`); anything else is refused.
 */
export const judgeVersionLabel = (label: unknown): VersionLabelVerdict => {
  // The wire's `null` removes the name, as an empty text does.
  if (label === null) return { _tag: 'label', label: undefined }
  if (typeof label !== 'string') return { _tag: 'refused', message: VERSION_LABEL_TYPE_REFUSAL }
  const trimmed = label.trim()
  if (trimmed.length === 0) return { _tag: 'label', label: undefined }
  return [...trimmed].length > MAX_VERSION_LABEL_LENGTH
    ? { _tag: 'refused', message: VERSION_LABEL_TOO_LONG_REFUSAL }
    : { _tag: 'label', label }
}
