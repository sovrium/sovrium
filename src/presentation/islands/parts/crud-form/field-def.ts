/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { humanizeFieldName } from '@/presentation/design/string-utils'
import type { RecordButtonConfig } from '../../runtime/record-button'
import type { FieldType } from '@/domain/models/app/tables/fields'
import type { LinkSelectionMeta } from '@/domain/models/app/tables/fields/field-types/relational/relationship-selection-service'
import type {
  ChoiceOption,
  TypedColumnConfig,
} from '@/presentation/design/field-control-attributes'

/**
 * Field definition consumed by the CRUD form island.
 *
 * Combines the table-schema info (name, type, required, options) with
 * per-field user overrides (displayLabel, placeholder, readOnly, defaultValue,
 * hidden) and editor-specific options (language, toolbar, etc.).
 */
export interface FieldDef extends TypedColumnConfig {
  readonly name: string
  /**
   * The author's `control` over a text column: drawn masked (`password`) or as
   * a multi-line box (`textarea`), the value still saved as the column's text;
   * over a checkbox column, drawn as a `switch`.
   */
  readonly control?: 'password' | 'textarea' | 'switch'
  /** A write-only field: drawn empty, and an empty value is never sent (`wire-values.ts`). */
  readonly writeOnly?: true
  /**
   * The input's classes with the form's `input` part, finished by the server
   * (`island-form-parts.ts`) and read from the form's `inputs` by the island
   * (`withInputClasses`, `form-part-context.ts`).
   */
  readonly inputClass?: string
  /**
   * The field's type discriminator, narrowed to the domain field-type union
   * so every dispatch over it can be made total (see
   * `@/presentation/utils/field-type-behavior`). The value is rehydrated from
   * a JSON blob at runtime, so consumers still route through the defensive
   * `fieldTypeBehavior()` accessor rather than indexing a record directly.
   */
  readonly type: FieldType
  readonly required?: boolean
  /**
   * Draw a visible `*` after the label. Decoration only: it is hidden from
   * assistive technology, which reads `required` off the control instead.
   */
  readonly requiredMark?: boolean
  /** A choice field's options: the stored `value` and the `label` the control offers. */
  readonly options?: readonly ChoiceOption[]
  /**
   * The bound column's declared `format` (`barcode`). Carried into the island
   * because it decides whether an untouched empty value may be written at all
   * — a formatted column has a CHECK that `''` fails. See `omitsEmptyValue`.
   */
  readonly format?: string
  readonly language?: string
  readonly lineNumbers?: boolean
  readonly readOnly?: boolean
  readonly disabled?: boolean
  /** Why the field is drawn disabled: the message of the lock rule holding it on the record. */
  readonly lockReason?: string
  readonly tabSize?: number
  readonly minLines?: number
  readonly maxLines?: number
  readonly toolbar?: readonly string[]
  readonly placeholder?: string
  /** The browser autofill hint, resolved on the server (declared, or derived from the type). */
  readonly autocomplete?: string
  readonly maxLength?: number
  /** The fewest characters the form sends: checked before the submit, an empty value excepted. */
  readonly minLength?: number
  readonly displayLabel?: string
  /**
   * Author-written guidance rendered as persistent help text under the control
   * and linked to it by `aria-describedby` — unlike `placeholder`, which the
   * control loses on the first keystroke. Resolved server-side from the form
   * entry's `description` then the bound field's own; absent when neither
   * declares one, so no empty help-text node is emitted.
   */
  readonly description?: string
  readonly defaultValue?: string | number | boolean
  readonly hidden?: boolean
  /** Storage bucket name used by the rich-text image button. */
  readonly imageBucket?: string
  /** Maximum file size in bytes (single-attachment, multiple-attachments). */
  readonly maxFileSize?: number
  /** Allowed MIME types for file upload fields (single-attachment, multiple-attachments). */
  readonly allowedFileTypes?: readonly string[]
  /**
   * Storage bucket DECLARED on the bound attachment column (single-attachment,
   * multiple-attachments). Uploads and previews target this bucket; when
   * omitted the field falls back to the built-in `system` bucket.
   */
  readonly bucket?: string
  /**
   * Button-field config, present only on `type: 'button'` fields.
   *
   * Its `visibleWhen` is the TABLE's condition grammar (`{ field, eq, in, … }`),
   * evaluated against a record.
   */
  readonly button?: RecordButtonConfig
  // ── relationship (record picker) pass-throughs ─────────────────────────
  //
  // Resolved off the bound `relationship` column so the form can render the
  // SAME searchable picker the grid's cell editor already renders. Before
  // [internal ref] none of these reached the client and the control degraded to a
  // free-text box asking for a raw foreign key.
  /** The name of the person such a field holds, read for this reader. */
  readonly heldLabel?: string
  /** A `user` column with `candidates`: the table its picker names to the directory. */
  readonly directoryTable?: string
  /** The table the picker searches. */
  readonly relatedTable?: string
  /** The column the picker searches on and labels candidates by. */
  readonly displayField?: string
  /** `many-to-one` / `one-to-many` / `many-to-many`. */
  readonly relationType?: string
  /** Whether the field holds a LIST of links rather than one. */
  readonly allowMultiple?: boolean
  /** Ceiling on how many records the field may link to. */
  readonly maxLinked?: number
  /** That the link has a selection: the server lists the records it offers. */
  readonly selection?: LinkSelectionMeta
  //
  // `allowCreate` and `canCreateRelated` are deliberately ABSENT from this
  // surface — a plain comment rather than a JSDoc block, because a JSDoc
  // documents the member that FOLLOWS it and there is no member here.
  //
  // Inline create is live on the GRID picker, where the session-scoped
  // permission gate that decides whether the affordance may even be drawn is
  // resolved; forwarding the flag here without that gate would draw a create
  // affordance for a role that cannot create, which is the enumeration leak the
  // gate exists to prevent.
}

/**
 * The record a form edits, when it edits one: its table and id, which a
 * `button` field's press names, and the record as the server read it, whose
 * `_disabled` verdict and values the button is drawn on (its `disabledWhen`
 * and `visibleWhen`). A create form has none.
 */
export interface FormRecordBinding {
  readonly table?: string
  readonly recordId?: string
  readonly record?: Readonly<Record<string, unknown>>
}

/** Resolve a field's display label: explicit override or humanized field name. */
export function labelOf(field: FieldDef): string {
  return field.displayLabel ?? humanizeFieldName(field.name)
}

/**
 * The operator zone the page was served with (`<html data-timezone>`). Read
 * here rather than through `runtime/page-timezone`, whose shared chunk would
 * be one more request in every form island's import waterfall.
 */
export function operatorZone(): string | undefined {
  const zone = typeof document === 'undefined' ? '' : document.documentElement.dataset['timezone']
  return zone === undefined || zone === '' ? undefined : zone
}
