/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeFieldErrorClasses } from '@/presentation/design/field-default-classes'
import { useFormPart } from './form-part-context'
import type { ReactElement } from 'react'

/** The line under a refused field, with the form's `error` part over its recipe. */
export function FieldErrorLine({
  id,
  field,
  message,
}: {
  readonly id: string
  readonly field: string
  readonly message: string | undefined
}): ReactElement {
  return (
    <span
      id={id}
      role="alert"
      data-slot="field-error"
      className={useFormPart('error', computeFieldErrorClasses())}
      data-error={field}
    >
      {message}
    </span>
  )
}
