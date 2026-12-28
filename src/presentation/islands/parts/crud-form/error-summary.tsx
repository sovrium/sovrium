/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type FieldDef, labelOf } from './field-def'
import { useFormPart } from './form-part-context'
import type { ReactElement } from 'react'

/**
 * The field a submit was refused for, and why. `named` when the sentence names
 * the field itself: it is said once, under it, and no summary repeats it.
 */
export interface FieldError {
  readonly field: string
  readonly message: string
  readonly named?: boolean
}

/** The line above a refused form's fields: which one is at fault, and why. */
export function ErrorSummary(props: {
  readonly fields: readonly FieldDef[]
  readonly fieldError: FieldError
}): ReactElement | undefined {
  const { fields, fieldError } = props
  const className = useFormPart('summary')
  if (fieldError.named) return undefined
  // Fallback for an error naming a field that is not in the rendered set: only
  // `labelOf` reads it, so the type is a placeholder — `'text'` was not a real
  // field type and is now rejected by the narrowed `FieldDef['type']`.
  const matchedField: FieldDef = fields.find((f) => f.name === fieldError.field) ?? {
    name: fieldError.field,
    type: 'single-line-text',
  }
  return (
    <div
      data-error-summary
      role="alert"
      className={className}
    >
      {labelOf(matchedField)}: {fieldError.message}
    </div>
  )
}
