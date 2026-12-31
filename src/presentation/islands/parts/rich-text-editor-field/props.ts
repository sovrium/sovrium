/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rich-text editor's prop shape, kept in a module that imports nothing.
 *
 * `rich-text-field-boundary.tsx` needs this type but must NOT pull Tiptap into
 * the eager bundle, and that is the whole reason this file exists separately
 * from `index.tsx`. Importing the type from `index.tsx` would work only for as
 * long as the import kept its `type` keyword — dropping it is a one-character
 * edit that silently re-adds ~848 KB to every page that mounts any island.
 * A module with no runtime content cannot carry that weight no matter how it
 * is imported, so the mistake is unavailable rather than merely discouraged.
 */
export interface RichTextEditorFieldProps {
  readonly name: string
  readonly value: string
  readonly onChange: (name: string, value: string) => void
  readonly toolbar?: readonly string[]
  readonly placeholder?: string
  readonly maxLength?: number
  /** Optional human-readable label override; falls back to `name` if not provided. */
  readonly displayLabel?: string
  /** Storage bucket name used by the image button + paste handler. */
  readonly imageBucket?: string
  /** The field's own words in the page language (`richText.*`), where they differ from English. */
  readonly words?: Readonly<Record<string, string>>
  /**
   * A hosted form's question: the page draws the label, so the editor draws
   * none, and the text box itself carries the field's id (the label's `for`,
   * by which the form's script finds it to mark an error), its accessible
   * name and its help text. A form offers no image upload.
   */
  readonly formControl?: RichTextFormControl
  /** Off while its form field's condition holds it off: not editable, and its value not sent. */
  readonly disabled?: boolean
}

/** What a hosted form's question gives the editor's text box. */
export interface RichTextFormControl {
  readonly id: string
  readonly describedBy?: string
  readonly required?: boolean
}
