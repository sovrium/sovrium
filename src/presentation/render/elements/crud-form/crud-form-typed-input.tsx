/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LOCAL_ZONE, toLocalInputValue } from '@/domain/kernel/time/zoned-datetime'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import {
  nativeInputTypeOf,
  numericAdornmentOf,
  numericInputAttributes,
  toDateInputValue,
  type ControlAttributeField,
} from '@/presentation/design/field-control-attributes'
import { fieldDescribedBy } from '@/presentation/design/field-display'
import { fieldWidgetOf } from '@/presentation/design/field-type-behavior'
import { renderEnv } from '@/presentation/render/page/render-env'
import type { ReactElement } from 'react'

/**
 * The typed half of the skeleton's plain input — its native `type`, a number's
 * `step`/`min`/`max`, the value a `date` or `datetime-local` input holds, and the
 * unit drawn beside it. Every decision is read from `field-control-attributes`,
 * which the hydrated island reads too, so the two agree on each column.
 */
type TypedInputField = ControlAttributeField

export function inputTypeOf(field: TypedInputField & { readonly control?: string }): string {
  // A `password` control masks a text column, before the scripts run too.
  return field.control === 'password' ? 'password' : nativeInputTypeOf(field.type)
}

/**
 * The typed half of a plain input: a number's `step`/`min`/`max`. Shared with
 * the island through `field-control-attributes`, so the skeleton and the
 * hydrated control carry the same attributes.
 */
export function typedInputAttributes(field: TypedInputField): Record<string, unknown> {
  return fieldWidgetOf(field.type) === 'number' ? numericInputAttributes(field) : {}
}

/**
 * The zone a `datetime` reading is drawn in: the column's `timeZone`, else the
 * operator zone (`SOVRIUM_TIMEZONE`, UTC when unset) the page stamps on
 * `<html data-timezone>`, never the server process's own. A `local` zone has no
 * reader yet, so it is the operator zone too: the one the route reads a
 * scriptless post back in.
 */
function readingZoneOf(field: TypedInputField): string {
  const declared = field.timeZone
  if (declared !== undefined && declared !== LOCAL_ZONE) return declared
  return parseSovriumTimezone(renderEnv()).zoneId
}

/** The state a skeleton control carries whatever its widget: what {@link controlStateAttributes} reads. */
interface ControlStateField {
  readonly name: string
  readonly description?: string
  readonly required?: boolean
  readonly placeholder?: string
  readonly autocomplete?: string
  readonly readOnly?: boolean
  readonly disabled?: boolean
}

/**
 * The untyped half of a skeleton control, shared by the plain input and the
 * multi-line box: required, placeholder, autocomplete, read-only, disabled and
 * the `aria-describedby` naming the field's guidance. An empty placeholder or
 * autocomplete draws no attribute.
 */
export function controlStateAttributes(field: ControlStateField): Record<string, unknown> {
  return {
    ...(field.required === true ? { required: true, 'data-required': 'true' } : {}),
    ...(field.placeholder ? { placeholder: field.placeholder } : {}),
    ...(field.autocomplete ? { autoComplete: field.autocomplete } : {}),
    ...(field.readOnly === true ? { readOnly: true } : {}),
    ...(field.disabled === true ? { disabled: true } : {}),
    ...fieldDescribedBy(field),
  }
}

/**
 * A stored value as the typed input holds it: a `date` input takes the
 * `YYYY-MM-DD` head, a `datetime-local` input the wall-clock reading in the
 * column's zone.
 */
export function inputValueOf(field: TypedInputField, value: string): string {
  const widget = fieldWidgetOf(field.type)
  if (widget === 'date') return toDateInputValue(value)
  if (widget === 'datetime') return toLocalInputValue(value, readingZoneOf(field))
  return value
}

/** The unit shown beside a number input (`€`, `%`), drawn as the island draws it. */
export function withAdornment(field: TypedInputField, input: ReactElement): ReactElement {
  const adornment = numericAdornmentOf(field)
  if (adornment === undefined) return input
  // `aria-hidden`: the control sits inside its `<label>`, and a visible unit
  // there would be read into the control's name ("Budget €").
  const unit = (
    <span
      className="text-muted-foreground text-sm"
      aria-hidden="true"
    >
      {adornment.text}
    </span>
  )
  return (
    <div className="flex items-center gap-2">
      {adornment.position === 'before' && unit}
      {input}
      {adornment.position === 'after' && unit}
    </div>
  )
}
