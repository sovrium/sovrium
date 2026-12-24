/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { CommentGuestFields } from '@/presentation/design/comment-guest-fields'
import { computeCommentFormClasses } from '@/presentation/design/comments-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { guestFormRefusalAttributes, type GuestFormLabels } from './guest-comment-labels'
import type { ReactElement } from 'react'

/**
 * The guest comment form the server draws for a `comments` component whose
 * table accepts guest comments: three fields, the honeypot and the submit,
 * which the inline runtime (`guest-comment-runtime.ts`) wires. Rendered by
 * `social-components.tsx`.
 */

/**
 * Stable react-perf-friendly off-screen style for the PG-02 honeypot input.
 * Hoisted to module scope so SSR re-renders don't allocate a fresh object on
 * every paint (the react-perf `jsx-no-new-object-as-prop` rule fires otherwise).
 */
const HONEYPOT_STYLE = {
  position: 'absolute' as const,
  left: '-9999px',
  height: 0,
  width: 0,
}

function GuestCommentHoneypot(): ReactElement {
  return (
    <input
      // The honeypot input is always rendered but is invisible to humans
      // (`hidden` attribute + offscreen positioning). Bots that auto-fill
      // every input give themselves away via this field; the create-pipeline
      // silently 200s any submission that fills it.
      type="text"
      name="honeypot"
      data-testid="honeypot-field"
      tabIndex={-1}
      autoComplete="off"
      aria-hidden="true"
      hidden
      style={HONEYPOT_STYLE}
    />
  )
}

/** The submit, disabled until the inline runtime wires the form. */
function GuestCommentSubmit({ label }: { readonly label: string }): ReactElement {
  return (
    <button
      type="submit"
      disabled
      {...buttonSlotAttributes()}
      className={`${computeButtonDefaultClasses()} justify-self-start`}
    >
      {label}
    </button>
  )
}

/**
 * Render the guest comment form skeleton (PG-02 guest-comments). Shown in SSR
 * when the table's `comments.guestComments === true`. The form posts to the
 * existing comments API; the comment-thread hydration island layers on top
 * for the authenticated variant.
 *
 * The honeypot input is always emitted (zero-config safety) when guest
 * comments are enabled — matches the [internal ref] anti-spam floor and the PG-02
 * locked decision.
 *
 * The comment is sent as JSON by the inline runtime, never by the form
 * itself: the form is drawn `method="post"` with its submit disabled (which
 * blocks Enter too), and the runtime enables the submit when it wires the
 * form. Otherwise a press before that script ran would fall back to the
 * browser default — a GET to the page carrying the guest's name, email and
 * comment.
 */
export function GuestCommentFormSkeleton({
  placeholder,
  labels,
  guestEmailRequired,
  honeypotEnabled,
}: {
  readonly placeholder: string
  readonly labels: GuestFormLabels
  readonly guestEmailRequired: boolean
  readonly honeypotEnabled: boolean
}): ReactElement {
  return (
    <form
      data-comments-form="guest"
      data-comments-guest-email-required={String(guestEmailRequired)}
      {...guestFormRefusalAttributes(labels)}
      className={`comments-form ${computeCommentFormClasses()}`}
      method="post"
      noValidate
    >
      <CommentGuestFields
        form={{
          name: labels.name,
          email: labels.email,
          comment: labels.comment,
          emailRequired: guestEmailRequired,
          inputClass: computeInputDefaultClasses(),
        }}
        placeholder={placeholder}
      />
      {honeypotEnabled && <GuestCommentHoneypot />}
      <GuestCommentSubmit label={labels.submit} />
    </form>
  )
}
