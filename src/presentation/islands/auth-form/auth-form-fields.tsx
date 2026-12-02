/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeFormFieldClasses,
  computeFormFieldErrorClasses,
  computeFormFieldLabelClasses,
  computeFormHelpTextClasses,
} from '@/presentation/design/form-layout-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { type AuthFormField, type FieldErrors } from './auth-form-validation'

/**
 * Renders a single auth-form field row: a `<div data-field>` wrapper containing
 * a `<label>`-associated input and an inline-error region.
 *
 * The input is **uncontrolled** (`defaultValue` + native DOM value): the
 * `aria-invalid` flag and the inline-error `<div id={field.errorId}>` are the
 * only React-driven parts. Keeping the input uncontrolled avoids a
 * controlled-input reconciliation race where a blur-triggered re-render could
 * reset the DOM value before the matching `onChange` state update flushes —
 * which would silently drop user input during a fast fill→submit sequence.
 *
 * The inline-error region is always rendered with a reserved `min-height` so
 * an error message appearing or clearing never changes the row height — this
 * keeps the submit button from shifting under the pointer mid-click. The
 * `data-error-empty` attribute marks the no-error state for styling/testing.
 *
 * It carries {@link computeFormFieldErrorClasses} — the SAME recipe the
 * server-rendered `field-renderer.tsx` has always used. It went without one
 * for as long as this island existed, which is not a colour that drifted but
 * the ABSENCE of one: with no className the message inherited the body's
 * default foreground at the body size, so an error painted at 16px in the
 * plain text colour under a 12px label — larger and quieter than the label it
 * corrected. The recipe's `text-error-fg text-sm` sets it at the label's size on
 * the error tone, pairing the message with the
 * `error`-state border the control beside it already carries.
 *
 * Inline errors deliberately omit `role="alert"` so a `[role="alert"]`
 * selector resolves only to the form-level summary banner.
 *
 * A field that sets a password carries its `rule`, worded by the server, drawn
 * under the control and listed first in its accessible description.
 */
/**
 * A field's label around its control. A sign-in password field carrying a way
 * back in draws shadcn/ui's login-03 row instead: the label, then "Forgot your
 * password?" at the end of the same row, above the control — the label naming
 * the control by `htmlFor`, since a link inside a `<label>` would join its name.
 */
function FieldLabel({
  field,
  children,
}: {
  readonly field: AuthFormField
  readonly children: React.ReactNode
}) {
  if (!field.recovery)
    return (
      <label className={computeFormFieldClasses()}>
        <span className={computeFormFieldLabelClasses()}>{field.label}</span>
        {children}
      </label>
    )
  return (
    <div className={computeFormFieldClasses()}>
      <div className="flex items-center">
        <label
          htmlFor={`${field.errorId ?? `${field.name}-error`}-control`}
          className={computeFormFieldLabelClasses()}
        >
          {field.label}
        </label>
        <a
          href={field.recovery.href}
          className="ml-auto inline-block text-sm underline-offset-4 hover:underline"
        >
          {field.recovery.text}
        </a>
      </div>
      {children}
    </div>
  )
}

const INLINE_ERROR_STYLE: React.CSSProperties = { minHeight: '1.25rem' }
export function AuthFieldRow({
  field,
  defaultValue,
  error,
  onBlur,
  autoFocus = false,
  announce,
}: {
  readonly field: AuthFormField
  readonly defaultValue: string
  readonly error: string | undefined
  readonly onBlur: (name: string, value: string) => void
  /** Take focus as the form mounts — the code field of a page of its own. */
  readonly autoFocus?: boolean
  /** A refusal the server answered is said as an alert, on the field it is about. */
  readonly announce?: boolean
}) {
  // The server scopes it per form; a payload without one keeps the bare id.
  const errorId = field.errorId ?? `${field.name}-error`
  return (
    <div data-field={field.name}>
      <FieldLabel field={field}>
        <input
          id={`${errorId}-control`}
          type={field.inputType}
          data-component-type="input"
          name={field.name}
          autoComplete={field.autoComplete}
          inputMode={field.inputMode}
          defaultValue={defaultValue}
          autoFocus={autoFocus}
          aria-invalid={error ? 'true' : 'false'}
          aria-required={field.required || undefined}
          aria-describedby={describedBy(field, errorId)}
          // Wire the auth island into the canonical, theme-aware input recipe
          // so it renders full-width + bordered + focus ring, matching
          // the design-system auth-layout scene. `error` maps to the 'error'
          // state (error-token border + ring-1), keeping the invalid-field look
          // identical to CRUD forms.
          className={computeInputDefaultClasses({ state: error ? 'error' : 'default' })}
          {...(field.placeholder && { placeholder: field.placeholder })}
          onBlur={(e) => onBlur(field.name, e.target.value)}
        />
      </FieldLabel>
      <FieldHelp
        id={`${errorId}-rule`}
        text={field.rule}
      />
      <FieldHelp
        id={`${errorId}-description`}
        text={field.description}
      />
      <FieldError
        id={errorId}
        error={error}
        announce={announce}
      />
    </div>
  )
}

/** What describes a field's control: its rule, its description, then its error (as the skeleton). */
const describedBy = (field: AuthFormField, errorId: string): string =>
  [field.rule && `${errorId}-rule`, field.description && `${errorId}-description`, errorId]
    .filter(Boolean)
    .join(' ')

/** A line of help under the control (the password rule, the author's description), when set. */
function FieldHelp({ id, text }: { readonly id: string; readonly text: string | undefined }) {
  if (!text) return undefined
  return (
    <small
      id={id}
      className={computeFormHelpTextClasses()}
    >
      {text}
    </small>
  )
}

/** The field's error slot, held open at rest; an alert when it says a server's refusal. */
function FieldError({
  id,
  error,
  announce,
}: {
  readonly id: string
  readonly error: string | undefined
  readonly announce: boolean | undefined
}) {
  return (
    <div
      id={id}
      role={announce && error ? 'alert' : undefined}
      className={computeFormFieldErrorClasses()}
      style={INLINE_ERROR_STYLE}
      {...(error ? {} : { 'data-error-empty': '' })}
    >
      {error}
    </div>
  )
}

/**
 * Renders the form-level summary error banner listing every invalid field.
 *
 * With no error it is an empty, role-less slot: an alert present at rest is
 * announced by some readers, and it would hold a sentence nobody needs. A
 * refused submit INSERTS a fresh alert, keyed apart from the slot (the result
 * banner's pattern), so the insertion is what is announced. The alert carries
 * `data-testid="error-summary"` + `role="alert"` and is the only `role="alert"`
 * element in the form; each invalid field produces a `<li data-error-item>`
 * entry, in field-declaration order.
 */
export function AuthErrorSummary({
  fields,
  errors,
  sentence,
  className,
}: {
  readonly fields: readonly AuthFormField[]
  readonly errors: FieldErrors
  /** `auth.fixErrors` in the page language; English when absent. */
  readonly sentence?: string
  /** The `summary` part's classes (`design.components.form.parts.summary`). */
  readonly className?: string
}) {
  const items = fields
    .filter((field) => errors[field.name])
    .map((field) => ({ name: field.name, message: errors[field.name]! }))
  if (items.length === 0) {
    return (
      <div
        key="summary-slot"
        data-error-summary=""
        hidden
      />
    )
  }
  return (
    <div
      key="summary"
      data-error-summary=""
      data-testid="error-summary"
      role="alert"
      className={className}
    >
      <p>{sentence ?? 'Please fix the following errors:'}</p>
      <ul>
        {items.map((item) => (
          <li
            key={item.name}
            data-error-item
          >
            {item.message}
          </li>
        ))}
      </ul>
    </div>
  )
}
