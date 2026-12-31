/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeCommentComposerFieldClasses } from './comments-default-classes'
import type { ReactElement } from 'react'

const FIELD_ROW = 'grid gap-1'
const FIELD_LABEL = 'text-sm font-medium'

/** The guest fields' words in the page language, whether email is asked, and the input recipe. */
export interface CommentGuestFieldsWords {
  readonly name: string
  readonly email: string
  readonly comment: string
  readonly emailRequired: boolean
  /**
   * The field recipe (`computeInputDefaultClasses()`), handed in so the island
   * receives it as a string rather than shipping the recipe.
   */
  readonly inputClass: string
}

/**
 * A guest's name, email and comment, label above control: the same three
 * fields in the server-drawn guest form and in the hydrated thread's, so the
 * page does not move when the thread mounts. The inputs take the field recipe,
 * so a tenant's `design.colors` reach this public form as they reach every
 * other; the comment box takes the composer's recipe, the control the thread
 * draws for a signed-in reader.
 */
export function CommentGuestFields({
  form,
  placeholder,
  values,
}: {
  readonly form: CommentGuestFieldsWords
  readonly placeholder: string
  /** What the reader already typed, when the thread mounts over her form. */
  readonly values?: Readonly<Record<string, string>> | undefined
}): ReactElement {
  return (
    <>
      <label className={FIELD_ROW}>
        <span className={FIELD_LABEL}>{form.name}</span>
        <input
          type="text"
          name="guestName"
          defaultValue={values?.['guestName']}
          required
          maxLength={100}
          className={form.inputClass}
        />
      </label>
      <label className={FIELD_ROW}>
        <span className={FIELD_LABEL}>{form.email}</span>
        <input
          type="email"
          name="guestEmail"
          defaultValue={values?.['guestEmail']}
          required={form.emailRequired}
          className={form.inputClass}
        />
      </label>
      <label className={FIELD_ROW}>
        <span className={FIELD_LABEL}>{form.comment}</span>
        <textarea
          name="content"
          defaultValue={values?.['content']}
          required
          maxLength={10_000}
          placeholder={placeholder}
          className={computeCommentComposerFieldClasses()}
        />
      </label>
    </>
  )
}
