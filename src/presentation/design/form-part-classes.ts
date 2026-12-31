/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of `design.components.form` a form island draws itself: a page
 * form bound to a record and the record sheet.
 */
export type FormPartName = 'body' | 'label' | 'input' | 'submit' | 'error' | 'summary'

/** The parts drawn on one element each: every part but the controls' `input`. */
export type ElementPartName = Exclude<FormPartName, 'input'>

/** What a finished element class is looked up by: a part, or the record sheet's footer Save. */
export type FinishedPartKey = ElementPartName | 'footerSubmit'

/**
 * A form's parts as the server finished them, sent ONCE per form
 * (`formParts`): each element part's whole class string, the operator's
 * classes already merged over the element's recipe and its floor laid last,
 * so the island applies it as it comes. The controls' classes are listed once
 * each (`inputs`); a field names its own by index (`inputPart`, and a single
 * link's input group by `groupPart`). A part the app does not declare is
 * absent, and the element keeps its recipe. The record sheet draws its Save
 * twice over (in its body, and in its sticky footer), so its `submit` part
 * arrives finished over each (`submit`, `footerSubmit`).
 */
export type FormParts = Readonly<Partial<Record<FinishedPartKey, string>>> & {
  readonly inputs?: readonly string[]
}

/** What a field carries for the controls' classes: indexes into {@link FormParts.inputs}. */
export interface FormPartIndexes {
  readonly inputPart?: number
  readonly groupPart?: number
}

/** The record sheet's recipes for the elements it draws, under the form's parts. */
export const SHEET_PART_RECIPES: Readonly<Record<ElementPartName, string>> = {
  body: 'flex flex-col gap-4',
  label: 'text-muted-foreground',
  submit:
    'bg-primary text-primary-foreground text-sm mt-2 self-start rounded px-4 py-2 disabled:cursor-not-allowed',
  error: 'text-destructive text-sm',
  summary: 'text-error-fg bg-error-bg border-error-border rounded border p-2 text-sm',
}

/** The record sheet's Save in its sticky footer, under the form's `submit` part. */
export const SHEET_FOOTER_SUBMIT_RECIPE =
  'bg-primary text-primary-foreground text-sm rounded px-4 py-2 font-medium disabled:cursor-not-allowed'
