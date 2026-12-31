/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lockedOnRecord } from '@/presentation/design/locks-verdict'
import type { PickerWords } from '../runtime/picker-contract'
import type { RecordButtonConfig } from '../runtime/record-button'
import type { DrawerChoice } from './record-drawer-choices'
import type { CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import type { FieldCondition } from '@/domain/models/app/tables/condition-operators'
import type { LinkSelectionMeta } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import type { OptionChipPaint } from '@/presentation/design/option-chip-paint'

/** What an attachment's drop zone says: `Drop files or {browse}`, and what its bucket takes. */
export interface DrawerDropZoneWords {
  readonly prompt: string
  readonly browse: string
  /** The name of a held file's remove button: `Remove {name}`. */
  readonly remove: string
  readonly hint?: string
}

/** A schema-derived field the drawer renders a control (or structured block) for. */
export interface RecordDrawerField {
  readonly name: string
  readonly type: string
  /**
   * The entry's display name, already resolved server-side (the per-entry
   * override, then the bound field's `label`). Absent means the drawer keeps its
   * raw-`name` fallback — deliberately RAW, never humanized.
   */
  readonly label?: string
  /** Guidance rendered beside the entry's value, already resolved server-side. */
  readonly description?: string
  /**
   * The bound column's declared currency display, when it has one — a
   * read-only entry prints its amount the way the grid cell does.
   */
  readonly currency?: CurrencyDisplayOptions
  /** The page language's decimal mark, for a read-only number, where it is not a point. */
  readonly decimalMark?: string
  /** Structured-display selector (CAP-3). Non-`text` renders a read-only block. */
  readonly renderAs?: 'text' | 'json' | 'list' | 'key-value' | 'code'
  /**
   * Button-field config, present only on `type: 'button'` fields. The drawer
   * holds the loaded record, so a button here gets the full behaviour: its
   * `visibleWhen` predicate and, for an automation button, a row to run on.
   */
  readonly button?: RecordButtonConfig
  /**
   * A `single-select` / `status` field's declared options, resolved by the SSR
   * host, so an editable drawer offers them as a choice the way the form does.
   */
  readonly options?: ReadonlyArray<DrawerChoice>
  /** A date / datetime column's `weekday`, printed before the date it reads. */
  readonly weekday?: 'short' | 'long'
  /** A datetime column's own `timeZone`, read before the operator zone. */
  readonly timeZone?: string
  /**
   * The grid column format a date-time over a SYSTEM source reads in, stamped
   * by the SSR host: such a row has no field schema, so its grid can only print
   * the instant through the `datetime` column format, and the drawer follows it.
   */
  readonly format?: 'datetime'
  /**
   * A `single-select` / `status` field's `value → paint` map, resolved by the
   * SSR host as the grid's pill paints it, so a read-only entry draws the
   * grid's badge. Only options declaring a colour are listed.
   */
  readonly paints?: Readonly<Record<string, OptionChipPaint>>
  /**
   * The words a read-only entry prints for a stored value, keyed by its text —
   * the entry's `valueLabels` over an option field's option labels, folded by
   * the SSR host. An editable control keeps the stored value.
   */
  readonly valueLabels?: Readonly<Record<string, string>>
  /**
   * A `renderAs: key-value` entry's words for the keys of its value, resolved
   * by the SSR host; a key left out reads in sentence case.
   */
  readonly keyLabels?: Readonly<Record<string, string>>
  /** An attachment column's upload bucket and constraints, for the editable file picker. */
  readonly bucket?: string
  readonly allowedFileTypes?: readonly string[]
  readonly maxFileSize?: number
  /** An attachment's drop zone words, in the page language, resolved by the SSR host. */
  readonly dropZone?: DrawerDropZoneWords
  /**
   * A single-valued `relationship`'s related table and `displayField`, resolved
   * by the SSR host, so an editable drawer offers the link as a picker of named
   * records the way the form does.
   */
  readonly relatedTable?: string
  readonly displayField?: string
  /** That the link has a selection: the server lists the records it offers. */
  readonly selection?: LinkSelectionMeta
  /** The picker offers to create the record a search did not find (`related-create-gates.ts`). */
  readonly createsRelated?: true
  /** The pickers' words in the page language (`picker.*`), where they differ from English. */
  readonly pickerWords?: PickerWords
  /** A people entry's name while it names nobody, in the page language, where it differs from English. */
  readonly nobodyName?: string
  /**
   * The bound column must hold a value: Save refuses it blank, and an optional
   * link offers a Clear control.
   */
  readonly required?: boolean
  /** Its label carries a visible `*` (create mode), hidden from assistive technology. */
  readonly requiredMark?: boolean
  /** The words a blank required entry is refused with, in the page language. */
  readonly requiredMessage?: string
  /** The server fills it when a create leaves it out, so a blank one is not refused on create. */
  readonly serverFills?: true
  /**
   * The reader's role may not write this field: drawn as its value without an
   * editable control, and never sent by Save.
   */
  readonly readOnly?: boolean
  /**
   * A write-only field: drawn as whether a value is set — the record's
   * `_writeOnly` block, in these words — never as a value, and never sent.
   */
  readonly presence?: { readonly set: string; readonly unset: string }
  /** An optional link's Clear control, caption and accessible name, in the page language. */
  readonly clearLabel?: string
  readonly clearName?: string
  /** A rating's scale and glyph. */
  readonly max?: number
  readonly ratingStyle?: string
  /** A code value's language. */
  readonly language?: string
  /** A multi-valued link: chips of the linked records and a picker. */
  readonly allowMultiple?: boolean
  /** A duration's declared display format. */
  readonly displayFormat?: string
  /** The value a new record starts with, as text. */
  readonly defaultValue?: string
  /** Drawn only on a record meeting it (`record-drawer-visibility.ts`). */
  readonly visibleWhen?: FieldCondition
  /** A translatable field's languages, the default first: one tab each (`record-drawer-translatable-input.tsx`). */
  readonly languages?: ReadonlyArray<DrawerLanguage>
}

/** One language a translatable field is edited in. */
export interface DrawerLanguage {
  readonly code: string
  readonly label: string
}

export type Values = Record<string, string>
export type RawRecord = Record<string, unknown>

/** Whether a field renders as a read-only structured block (CAP-3) vs an editable input. */
export function isStructured(field: RecordDrawerField): boolean {
  return field.renderAs !== undefined && field.renderAs !== 'text'
}

/**
 * Whether an editable drawer draws a field as its VALUE: one the reader may not
 * write — by role, or because it is computed, AI or stamped — never an input
 * Save would send. An action and a structured block keep their own rendering.
 */
export function readsAsValue(field: RecordDrawerField): boolean {
  return field.readOnly === true && !field.button && !isStructured(field)
}

/**
 * {@link readsAsValue}, or a field a lock rule holds on `record` (its `_locks`):
 * drawn as its value, the drawer's lock notice saying why.
 */
export function readsAsValueOn(field: RecordDrawerField, record: RawRecord): boolean {
  if (readsAsValue(field)) return true
  return !field.button && lockedOnRecord(record, field.name) !== undefined
}
