/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState, type FormEvent, type ReactElement } from 'react'
import { CommentGuestFields } from '@/presentation/design/comment-guest-fields'
import { computeCommentFormClasses } from '@/presentation/design/comments-default-classes'
import { computeFormFieldErrorClasses } from '@/presentation/design/form-layout-classes'
import { PRIMARY_BUTTON } from './comment-button-classes'
import { loadFormatting } from './comment-formatting-loader'
import type {
  CommentCreateResponse,
  CommentThreadIslandProps,
  GuestIdentity,
} from './comment-thread-types'

/** What the guest form is drawn with, and what it posts through. */
interface CommentGuestFormProps {
  readonly form: NonNullable<CommentThreadIslandProps['guestForm']>
  readonly placeholder: string
  /** What she typed before the thread mounted. */
  readonly values: CommentThreadIslandProps['initialValues']
  readonly isSubmitting: boolean
  readonly onSubmit: (content: string, guest: GuestIdentity) => Promise<CommentCreateResponse>
}

/**
 * The guest form a signed-out reader keeps once the thread has hydrated, on a
 * table that takes guest comments: the same three fields the server drew
 * (name, email, comment), posted with her name and email through the thread's
 * own write, so her comment lands in the thread it was written in. The
 * browser's own constraint check refuses an empty field before anything is
 * sent.
 */
export function CommentGuestForm({
  form,
  placeholder,
  values,
  isSubmitting,
  onSubmit,
}: CommentGuestFormProps): ReactElement {
  // What the guest is told after a post: it failed, or it waits for review.
  const [note, setNote] = useState('')
  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const element = event.currentTarget
    const data = new FormData(element)
    // The text of one named field, trimmed.
    const fieldOf = (name: string): string => {
      const value = data.get(name)
      return typeof value === 'string' ? value.trim() : ''
    }
    const guest = { guestName: fieldOf('guestName'), guestEmail: fieldOf('guestEmail') }
    setNote('')
    void onSubmit(fieldOf('content'), guest).then(
      (created) => {
        element.reset()
        if (created.status === 'pending') setNote(form.pending)
      },
      () => setNote(form.failed)
    )
  }
  return (
    <form
      onSubmit={handleSubmit}
      onFocus={loadFormatting}
      data-comments-form="guest"
      className={`comments-form ${computeCommentFormClasses()}`}
    >
      <CommentGuestFields
        form={form}
        placeholder={placeholder}
        values={values}
      />
      <button
        type="submit"
        data-slot="button"
        disabled={isSubmitting}
        className={`${PRIMARY_BUTTON} justify-self-start`}
      >
        {form.submit}
      </button>
      <p
        aria-live="polite"
        className={note === form.failed ? computeFormFieldErrorClasses() : 'text-sm'}
      >
        {note}
      </p>
    </form>
  )
}
