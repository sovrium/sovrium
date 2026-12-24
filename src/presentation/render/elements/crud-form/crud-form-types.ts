/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Languages } from '@/domain/models/app/languages'
import type { VisibleWhenCondition } from '@/domain/models/app/pages/components/component-types/data/form'
import type { FieldType } from '@/domain/models/app/tables/fields'
import type {
  ChoiceOption,
  TypedColumnConfig,
} from '@/presentation/design/field-control-attributes'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/**
 * A success-page action button (`reset` or `navigate`). Mirrors the
 * `SuccessPageAction` domain shape.
 */
export type SuccessPageActionConfig = {
  readonly label: string
  readonly action: 'reset' | 'navigate'
  readonly url?: string
}

/** Per-field label/placeholder override declared on a CRUD action. */
export type CrudFieldOverride = {
  readonly name: string
  readonly label?: string
  readonly placeholder?: string
}

/**
 * CRUD action shape for form rendering
 */
export type CrudFormAction = {
  readonly type: string
  readonly operation: string
  readonly table: string
  /** Custom submit-button label (supports `$t:key`). Overrides the built-in. */
  readonly submitLabel?: string
  /** Per-field label/placeholder overrides (each supports `$t:key`). */
  readonly fields?: readonly CrudFieldOverride[]
  readonly onSuccess?: {
    readonly type?: string
    readonly navigate?: string
    readonly preserveFields?: readonly string[]
    readonly title?: string
    readonly message?: string
    readonly actions?: readonly SuccessPageActionConfig[]
    readonly showSummary?: boolean
    readonly redirect?: string
    readonly close?: boolean
    readonly toast?: {
      readonly message: string
      readonly variant?: string
      readonly duration?: number
    }
  }
  /** What a refused save shows: its toast, after the inline error. */
  readonly onError?: {
    readonly toast?: { readonly message: string; readonly variant?: string }
  }
  readonly confirm?: boolean
  readonly confirmMessage?: string
}

/**
 * Resolved field definition combining table schema info with per-field user config.
 *
 * Includes a `displayLabel` (humanized or user-overridden) and per-field flags
 * like `placeholder`, `readOnly`, `defaultValue`, and `hidden` from `fields[]`.
 */
export type ResolvedFieldDef = TypedColumnConfig & {
  readonly name: string
  /**
   * The author's `control` over a text column: drawn masked (`password`) or as
   * a multi-line box (`textarea`), the value still saved as the column's text.
   */
  readonly control?: 'password' | 'textarea' | 'switch'
  /** A write-only field: drawn empty, an empty save keeps it (`crud-form-write-only.ts`). */
  readonly writeOnly?: true
  /** Narrowed to the domain field-type union so every dispatch over it is total. */
  readonly type: FieldType
  readonly required?: boolean
  /** A choice field's options: the stored `value` and the `label` the control offers. */
  readonly options?: readonly ChoiceOption[]
  /**
   * The bound column's declared `format` (`barcode`). Forwarded to the island
   * because it decides whether an untouched empty value may be written at all
   * — a formatted column carries a CHECK that `''` fails.
   */
  readonly format?: string
  readonly displayLabel: string
  /**
   * Author-written guidance rendered as persistent help text under the control
   * and linked to it by `aria-describedby`. Resolved from the form entry's
   * `description`, then the bound field's own; absent when neither declares one,
   * so no empty help-text node is emitted.
   */
  readonly description?: string
  readonly placeholder?: string
  /** The browser autofill hint: the entry's `autocomplete`, else the one the column type implies. */
  readonly autocomplete?: string
  readonly readOnly?: boolean
  readonly disabled?: boolean
  /** Why the field is drawn disabled: the message of the lock rule holding it on the record. */
  readonly lockReason?: string
  readonly defaultValue?: string | number | boolean
  readonly hidden?: boolean
  readonly visibleWhen?: VisibleWhenCondition
  readonly requiredWhen?: VisibleWhenCondition
  readonly disabledWhen?: VisibleWhenCondition
  // ── rich-text / code editor pass-throughs ──────────────────────────────
  /** Maximum character count (rich-text). Forwarded to the editor character-count plugin. */
  readonly maxLength?: number
  /** The form entry's `minLength`: the fewest characters checked before the form sends. */
  readonly minLength?: number
  /** Toolbar action tokens (rich-text). Drives which toolbar buttons render. */
  readonly toolbar?: readonly string[]
  /** Storage bucket name used by the rich-text image button. Resolved from `app.buckets`. */
  readonly imageBucket?: string
  /** Code-editor language (code field). */
  readonly language?: string
  /** Code-editor lineNumbers toggle. */
  readonly lineNumbers?: boolean
  /** Code-editor tab size. */
  readonly tabSize?: number
  /** Code-editor minimum visible lines. */
  readonly minLines?: number
  /** Code-editor maximum visible lines. */
  readonly maxLines?: number
  // ── file upload pass-throughs ──────────────────────────────────────────
  /** Accepted file MIME types / extensions (single-attachment, multiple-attachments). */
  readonly accept?: string
  /** Render drag-and-drop zone for file upload fields. */
  readonly dropZone?: boolean
  /** Maximum number of files (multiple-attachments). */
  readonly maxFiles?: number
  /** Maximum file size in bytes (single-attachment, multiple-attachments). */
  readonly maxFileSize?: number
  /** Allowed MIME types for file upload fields (single-attachment, multiple-attachments). */
  readonly allowedFileTypes?: readonly string[]
  /**
   * Storage bucket DECLARED on the bound attachment column. Uploads and
   * previews target this bucket; omitted when the column declares none, in
   * which case the field falls back to the built-in `system` bucket.
   */
  readonly bucket?: string
  // ── relationship (record picker) pass-throughs ─────────────────────────
  //
  // Resolved off the bound `relationship` column so the form can render the
  // SAME searchable picker the grid's cell editor already renders. Before
  // The relationship-field `allowCreate`/`maxLinked` design none of these reached the client and the control degraded to a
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
  /**
   * `allowCreate` and `canCreateRelated` are deliberately ABSENT from this
   * surface. Inline create is live on the GRID picker, where the session-scoped
   * permission gate that decides whether the affordance may even be drawn is
   * resolved; forwarding the flag here without that gate would draw a create
   * affordance for a role that cannot create, which is the enumeration leak the
   * gate exists to prevent.
   */
}

/**
 * Bundle of the active page language + app translations threaded from the
 * section renderer so the CRUD renderer can resolve `$t:key` submit/field-label
 * references server-side. Mirrors `AuthFormRenderContext`. Bundled into one
 * object so the renderer signature stays under the ESLint `max-params` ceiling.
 */
export interface CrudFormRenderContext {
  readonly lang?: string
  readonly languages?: Languages
  /** The form's `design.components.form` resolution: its `input` part reaches the island. */
  readonly designStyles?: ComponentDesignResolution
}

/** The `action` of a form whose submit runs an automation. */
export type AutomationFormAction = {
  readonly type: string
  readonly name: string
  readonly inputData?: Record<string, unknown>
  readonly await?: boolean
  /** The submit's word while the run is on its way. */
  readonly pendingLabel?: string
  readonly onSuccess?: {
    readonly navigate?: string
    readonly toast?: AutomationFormToast
  }
  /** What a refused press or a run that ends `failed` shows. */
  readonly onError?: { readonly toast?: AutomationFormToast }
}

/** A toast an automation form's outcome shows. */
type AutomationFormToast = {
  readonly message: string
  readonly variant?: string
  readonly duration?: number
}
