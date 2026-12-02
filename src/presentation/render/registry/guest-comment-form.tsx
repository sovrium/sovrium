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
import {
  computeCommentComposerFieldClasses,
  computeCommentFormClasses,
} from '@/presentation/design/comments-default-classes'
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

/**
 * A field row in the guest comment form: label ABOVE its control, the shape
 * every other form in the system uses.
 *
 * The three fields here had a hand-rolled chrome of their own — a `rounded`
 * border on `bg-background` at `px-2 py-1` — which is not the field the rest of
 * the product draws: it was 8px shorter, one radius step off, and bordered in
 * `border-input`, a name the token layer registers but no other control spends.
 * They call the field recipe now, so a tenant's own `design.colors` reaches the
 * one form that renders on a PUBLIC page exactly as it reaches every form
 * behind a login.
 *
 * The comment textarea is the one exception, and deliberately: it is the SAME
 * control the hydrated island draws, so it takes
 * `computeCommentComposerFieldClasses()` rather than the generic field recipe.
 * Two independent strings (say `computeInputDefaultClasses() + min-h-[100px]`
 * here and `min-h-[80px]` in the island) would make a 20px jump the moment the
 * page finished loading, from two strings nothing compared.
 */
const COMMENT_FIELD_ROW = 'grid gap-1'

const COMMENT_FIELD_LABEL = 'text-sm font-medium'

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
      <label className={COMMENT_FIELD_ROW}>
        <span className={COMMENT_FIELD_LABEL}>{labels.name}</span>
        <input
          type="text"
          name="guestName"
          required
          maxLength={100}
          className={computeInputDefaultClasses()}
        />
      </label>
      <label className={COMMENT_FIELD_ROW}>
        <span className={COMMENT_FIELD_LABEL}>{labels.email}</span>
        <input
          type="email"
          name="guestEmail"
          required={guestEmailRequired}
          className={computeInputDefaultClasses()}
        />
      </label>
      <label className={COMMENT_FIELD_ROW}>
        <span className={COMMENT_FIELD_LABEL}>{labels.comment}</span>
        <textarea
          name="content"
          required
          maxLength={10_000}
          placeholder={placeholder}
          className={computeCommentComposerFieldClasses()}
        />
      </label>
      {honeypotEnabled && <GuestCommentHoneypot />}
      <GuestCommentSubmit label={labels.submit} />
    </form>
  )
}
