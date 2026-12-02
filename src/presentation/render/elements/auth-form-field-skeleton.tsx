/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One auth-form field as the SSR skeleton draws it, the island's own markup:
 * its label and control, then the help under the control (the password rule
 * of a field that sets one, then the description a form's own `fields` entry
 * gives it), both named, in that order, by the control's accessible
 * description, then its empty inline-error slot.
 */

import { type ReactElement } from 'react'
import { authFieldErrorId, type AuthFormField } from '@/presentation/design/auth-form-types'
import { computeFormHelpTextClasses } from '@/presentation/design/form-layout-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { AuthFieldLabel } from './auth-field-label'
import { authFieldControlId } from './auth-form-recovery-link'
import { renderAuthFieldRule } from './password-rule'

/** What describes a field's control: its rule, its description, then its error region. */
const authFieldDescribedBy = (field: AuthFormField): string => {
  const errorId = authFieldErrorId(field)
  return [field.rule && `${errorId}-rule`, field.description && `${errorId}-description`, errorId]
    .filter(Boolean)
    .join(' ')
}

/** A field's rule and description, as the skeleton draws them under its control. */
function renderAuthFieldHelp(field: AuthFormField): ReactElement {
  return (
    <>
      {renderAuthFieldRule(field)}
      {field.description !== undefined && (
        <small
          id={`${authFieldErrorId(field)}-description`}
          className={computeFormHelpTextClasses()}
        >
          {field.description}
        </small>
      )}
    </>
  )
}

/**
 * Renders a single auth-form field (SSR skeleton): a `<div data-field>` wrapper
 * containing a `<label>`-associated input and an empty inline-error slot.
 *
 * The wrapper carries `data-field="<name>"` so specs can scope a field's error
 * region; the inline-error `<div id={field.errorId}>` (unique per form) is hidden until the island
 * populates it with a validation message.
 *
 * Inline errors deliberately do NOT carry `role="alert"` — only the form-level
 * summary banner does. This keeps a `[role="alert"]` selector resolving to
 * exactly one element (the summary) under Playwright strict mode.
 */
export function renderAuthFormField(field: AuthFormField): ReactElement {
  const errorId = authFieldErrorId(field)
  return (
    <div
      data-field={field.name}
      key={field.name}
    >
      <AuthFieldLabel field={field}>
        <input
          id={authFieldControlId(field)}
          type={field.inputType}
          data-component-type="input"
          name={field.name}
          autoComplete={field.autoComplete}
          inputMode={field.inputMode}
          aria-invalid="false"
          aria-required={field.required || undefined}
          aria-describedby={authFieldDescribedBy(field)}
          // The 'default' state; the island re-applies the recipe with 'error' on a
          // failed field, so the SSR paint and the hydrated control stay identical.
          className={computeInputDefaultClasses({ state: 'default' })}
          {...(field.placeholder && { placeholder: field.placeholder })}
        />
      </AuthFieldLabel>
      {renderAuthFieldHelp(field)}
      <div
        id={errorId}
        hidden
      />
    </div>
  )
}
