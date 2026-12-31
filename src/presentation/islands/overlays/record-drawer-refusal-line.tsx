/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SHEET_PART_RECIPES } from '@/presentation/design/form-part-classes'
import { useFieldLineIds } from '../parts/crud-form/field-id-scope'
import { useFormPart } from '../parts/crud-form/form-part-context'

/** The line saying why the value was refused. */
export function RefusalLine({ name, error }: { readonly name: string; readonly error?: string }) {
  const { refusal } = useFieldLineIds(name)
  const className = useFormPart('error', SHEET_PART_RECIPES.error)
  if (error === undefined) return undefined
  return (
    <span
      id={refusal}
      className={className}
    >
      {error}
    </span>
  )
}
