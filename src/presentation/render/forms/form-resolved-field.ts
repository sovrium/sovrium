/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The field a form draws once it is resolved from config (its label, input
 * type, choices and upload limits), and how a prefilled value is written into
 * a control.
 */

import type { ResolvedAppointment } from './form-field-appointment'
import type { ResolvedFormMedia } from './form-media'
import type { SharedRowWidth } from './form-question-width'
import type { ControlAttributeField } from '@/presentation/design/field-control-attributes'

/** The answer a recall (`{{name}}`) prints as served. */
export interface RecallAnswer {
  readonly text: string
}

/** The answers one render of a form can recall, keyed by field name. */
export interface RecallContext {
  readonly form: string
  readonly answers: Readonly<Record<string, RecallAnswer>>
}

/** A repeating group as the page draws it: its rows, and the words around them. */
export interface ResolvedRepeat {
  /** A row's name, `{row}` standing for its place (« Attendee {row} »). */
  readonly rowName: string
  readonly addLabel: string
  /** A remove button's name, `{row}` standing for the row's name. */
  readonly removeName: string
  /** What is said after a row is added or removed, `{row}` standing for its name. */
  readonly addedSaid: string
  readonly removedSaid: string
  /** A refusal of one row's answer, `{group}`, `{row}` and `{message}` standing in. */
  readonly rowRefusal: string
  readonly minRows: number
  readonly maxRows: number
  /** One row's questions, each named by its column. */
  readonly fields: ReadonlyArray<ResolvedFormField>
  /** The answers each drawn row starts with, by column. */
  readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>
}

export interface ResolvedFormField {
  /** An appointment question (`kind: appointment`): its picker's words and the slots drawn without script. */
  readonly appointment?: ResolvedAppointment
  /** A repeating group (`kind: repeat`): its rows and their questions. */
  readonly repeat?: ResolvedRepeat
  /** The share of a row the question takes (`width`); absent for the whole row. */
  readonly width?: SharedRowWidth
  readonly name: string
  readonly inputElement: string
  readonly htmlInputType: string
  readonly label: string
  readonly placeholder: string
  readonly helpText: string
  /** `helpText`, `$t:` resolved, as sanitized inline markdown; `''` when there is none. */
  readonly helpTextHtml?: string
  readonly required: boolean
  readonly hidden: boolean
  /**
   * True when this field's prefilled value stays an editable starting value
   * although the host locked its inline prefill: the lock names other keys
   * (`EmbeddedFormPrefillContext.lockedKeys`).
   */
  readonly prefillEditable?: boolean
  /**
   * True when the field's `visibleWhen` is false for the values the page is
   * served with: the wrapper is served `hidden` and its controls `disabled`,
   * so it is neither shown, validated nor sent until the rule turns true.
   */
  readonly conditionHidden?: boolean
  /**
   * The question's number before its label (`display.questionNumbers`): from 1
   * for a question shown; for one a condition hides, minus the number it would
   * take, so its label keeps an empty slot and its step knows where it counts from.
   */
  readonly questionNumber?: number
  readonly options?: ReadonlyArray<{
    readonly value: string
    readonly label: string
    /** Withdrawn by its `visibleWhen` on the values the page is served with. */
    readonly withdrawn?: true
    /** None of its places is left (`limit`): drawn disabled, its note saying so. */
    readonly soldOut?: true
    /** What it has left, or that it is sold out, printed beside its label. */
    readonly stockNote?: string
    /** Its picture, on a picture choice (every option carries one). */
    readonly image?: string
  }>
  /** Every option carries a picture: the question is drawn as picture cards. */
  readonly pictureChoice?: true
  /** The values its option conditions withdraw as served; present only when it has some. */
  readonly optionsWithdrawn?: readonly string[]
  /** File-upload accept attribute (MIME types or extensions). */
  readonly accept?: string
  /** Maximum file size in bytes (per file). */
  readonly maxFileSize?: number
  /** Maximum number of files for `multiple-attachments` columns. */
  readonly maxFiles?: number
  /** Whether to render a drag-and-drop zone alongside the file picker. */
  readonly dropZone?: boolean
  readonly dropZoneLabel?: string // the drop zone's prompt, in the page language
  /** The picker button's text: the field's `pickerLabel` (`$t:` resolved), else the engine's words. */
  readonly pickerLabel?: string
  readonly noFileLabel?: string // the status line before a file is picked, in the page language
  /** The camera hint of the file input (`capture`), present only when declared. */
  readonly capture?: 'user' | 'environment'
  /** Seconds a browser recording may last; present only when `recordAudio` is set. */
  readonly recordAudioMaxSeconds?: number
  /** The Record button's words in the page language; present only when `recordAudio` is set. */
  readonly recordAudioLabel?: string
  /** `user` columns: whether the picker allows several (`data-allow-multiple` on its root). */
  readonly allowMultiple?: boolean
  /**
   * The bound column's type and its typed configuration (`precision`,
   * `currency`, `symbolPosition`, `min`, `max`, `ratingStyle`), for a
   * table-bound field. It decides a number input's `step` / bounds / keypad and
   * the unit beside it, through the same `field-control-attributes` the page
   * `form` component reads — so one column is drawn alike on both.
   */
  readonly column?: ControlAttributeField
  /**
   * A radio or multi-select question's Other choice (`other`): its label and
   * its box's name in the page language, and how many characters it takes.
   */
  readonly other?: {
    readonly label: string
    readonly boxName: string
    readonly maxLength: number
  }
  /**
   * A rating's marks: how many, the icon each is drawn with, and the name each
   * mark is read by in the page language (`{rank} of {max}`).
   */
  readonly ratingMarks?: {
    readonly max: number
    readonly style?: string | undefined
    readonly markOf: string
  }
  /** For a `section` item: its heading level, `3` inside a multi-step form. */
  readonly sectionLevel?: 2 | 3
  readonly readOnly?: boolean // a `calculation`: read, never typed into
  readonly multiChoice?: boolean // a standalone `multi-select`, a link to several: a set, not one choice
  readonly pickDateLabel?: string // a date's calendar button, in the page language
  readonly chooseDateLabel?: string // a date's calendar, in the page language
  /** A date's calendar's month buttons, where the page language says them another way. */
  readonly dateWords?: Readonly<Record<string, string>> | undefined
  readonly autocomplete?: string // the browser autofill hint, declared or derived from the type
  readonly statement?: string // a signature's statement, in the page language
  readonly signatureWords?: Readonly<Record<string, string>> // the signature well's words
  /** A `scale` question: the numbers it offers and the words under its two ends. */
  readonly scale?: {
    readonly min: number
    readonly max: number
    readonly minLabel: string
    readonly maxLabel: string
  }
  /** A `matrix` question: its statements (rows), the answers each offers (columns). */
  readonly matrix?: {
    readonly rows: ReadonlyArray<{ readonly value: string; readonly label: string }>
    readonly columns: ReadonlyArray<{ readonly value: string; readonly label: string }>
    readonly multiple: boolean
  }
  /**
   * A duration or a date range: its two boxes' words (Hours and Minutes, Start
   * and End) and how its answer reads (`{hours} h {minutes} min`, `{start} to {end}`).
   */
  readonly dateParts?: {
    readonly kind: 'duration' | 'range'
    readonly first: string
    readonly second: string
    readonly value: string
  }
  /**
   * An address or a location: each box's part, word and autofill hint, the
   * address search when the operator's geocoder offers one, and the words of
   * the device-location button.
   */
  readonly place?: ResolvedPlaceControl
  /** A fixed format (`mask`) the answer is written in, as the browser types it. */
  readonly mask?: string
  /** A colour question's picker name, « {label}, colour picker »: the picker beside its text box. */
  readonly colourPicker?: string
  /** A rich-text question's editor: its toolbar, the longest answer it takes, its words. */
  readonly richText?: {
    readonly toolbar: readonly string[]
    readonly maxLength: number
    readonly words?: Readonly<Record<string, string>>
  }
  /**
   * True when the field's `enabledWhen` is false for the values the page is
   * served with: its controls are served `disabled`, keeping their value,
   * neither validated nor sent until the rule turns true.
   */
  readonly conditionDisabled?: boolean
  /** A picture, video, sound, PDF or embed drawn under its label (a section's, under its heading). */
  readonly media?: ResolvedFormMedia
  /** The answers its label and help text recall (`{{name}}`); absent when they recall none. */
  readonly recall?: RecallContext
  /**
   * A `ranking` question: its Move up and Move down words (`{label}` naming the
   * option), the words announcing a move (`{label}`, `{position}`, `{count}`),
   * and the words of the box keeping the order shown.
   */
  readonly ranking?: {
    readonly moveUp: string
    readonly moveDown: string
    readonly moved: string
    readonly keepOrder: string
  }
}

/** The boxes and words of an address or a location question. */
export interface ResolvedPlaceControl {
  readonly kind: 'address' | 'location'
  readonly boxes: ReadonlyArray<{
    readonly part: string
    readonly word: string
    readonly hint?: string
    /** A required part's refusal when left empty, `{label}` naming the question. */
    readonly missing?: string
  }>
  /** The address search, drawn by its island: its box's name and its unavailable status. */
  readonly search?: { readonly label: string; readonly unavailable: string }
  /** The device-location button a location draws once the page's script runs, and its status. */
  readonly device?: { readonly label: string; readonly unreadable: string }
}

/**
 * Prefill value supported by inline-create form-ref expansion.
 *
 * Scalars and homogeneous arrays cover every case the foundation tier
 * needs (multi-select inherits as `string[]`, scalar columns as
 * `string`/`number`/`boolean`). Arrays of mixed types fall back to
 * scalars per element via `String(...)` at render time.
 */
export type PrefillValue = ScalarPrefillValue | MatrixPrefill | RepeatRowsPrefill

/** A repeating group's rows: each row's answers, by column. */
export type RepeatRowsPrefill = ReadonlyArray<Readonly<Record<string, unknown>>>

/** A starting value the config can write: a literal, a list, a `$`-reference resolved. */
export type ScalarPrefillValue = string | number | boolean | readonly string[] | readonly number[]

/** A matrix's answer: each statement's chosen column, or columns with `multiple`. */
export type MatrixPrefill = Readonly<Record<string, string | readonly string[]>>

/**
 * Coerce a prefill value into the string representation an HTML
 * `<input value=...>` expects. Arrays are joined with commas because a
 * multi-select renders as a single `<input>`.
 */
export function prefillValueToString(value: PrefillValue): string {
  if (Array.isArray(value)) return value.join(',')
  // A matrix's answer has no one text: only the matrix draws it.
  if (typeof value === 'object') return ''
  return String(value)
}
