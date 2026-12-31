/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import {
  fromLocalInputValue,
  LOCAL_ZONE,
  toLocalInputValue,
} from '@/domain/kernel/time/zoned-datetime'
import { fieldWidgetOf, recordValueText } from '@/presentation/design/field-type-behavior'
import { readResponseToken } from '../hooks/use-save-tokens'
import { useUpdateRecord } from '../hooks/use-table-mutations'
import { operatorZone } from '../parts/crud-form/field-def'
import { type FieldDef } from '../parts/crud-form/fields'
import { clearMarkOf } from '../parts/crud-form/wire-values'
import { type CrudFormIslandProps, type FormState, type SubmitContext } from './types'

/**
 * What the reader left in the server's skeleton, read the way the island holds
 * it. A checkbox's captured `value` is the constant it posts, never its state,
 * so the record decides. A date-and-time reading is a wall clock in the
 * field's zone: the one the skeleton drew means the stored instant, a typed
 * one is turned into the instant it names.
 */
function capturedValue(
  field: FieldDef,
  captured: string | undefined,
  recordValue: string
): string | undefined {
  const widget = fieldWidgetOf(field.type)
  if (captured === undefined || widget === 'checkbox') return undefined
  if (widget !== 'datetime') return captured
  // The zone the skeleton drew it in: a `local` column's too is the operator's.
  const declared = field.timeZone === LOCAL_ZONE ? undefined : field.timeZone
  const zone = declared ?? operatorZone() ?? LOCAL_ZONE
  if (captured === toLocalInputValue(recordValue, zone)) return recordValue
  return fromLocalInputValue(captured, zone) ?? captured
}

function buildInitialValues(
  fields: readonly FieldDef[],
  record?: Record<string, unknown>,
  initialValues?: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(
    fields.map((f) => {
      const fromRecord = record?.[f.name]
      const fallbackDefault = f.defaultValue !== undefined ? String(f.defaultValue) : ''
      // Object/array record values (e.g. JSONB attachment metadata
      // `{ name, url, size }`) must be JSON-serialised, not coerced via
      // `String()` (which would yield "[object Object]") so the file-field
      // island can re-parse the existing attachment in edit mode (FORM-037).
      const recordValue = recordValueText(fromRecord)
      const fromInitial = capturedValue(f, initialValues?.[f.name], recordValue)
      // Initial values (from URL/external) > the edited record > the field's default
      const value = fromInitial ?? (recordValue !== '' ? recordValue : fallbackDefault)
      return [f.name, value]
    })
  )
}

/**
 * Builds the post-reset field values for a `type: reset` onSuccess response.
 *
 * Every field is cleared to its default value, except those listed in
 * `preserveFields`, which retain their current value for rapid repeat entry.
 */
function buildResetValues(
  fields: readonly FieldDef[],
  current: Record<string, string>,
  preserveFields: readonly string[]
): Record<string, string> {
  const preserved = new Set(preserveFields)
  const cleared = buildInitialValues(fields)
  return Object.fromEntries(
    Object.entries(cleared).map(([name, value]) => [
      name,
      preserved.has(name) ? (current[name] ?? value) : value,
    ])
  )
}

/**
 * The held values with one field set. A value entered after a Clear takes the
 * field back, so its clear mark goes with it. The last file taken off a field
 * clears it: an empty value alone reads as untouched.
 */
function withFieldValue(
  fields: readonly FieldDef[],
  prev: Record<string, string>,
  name: string,
  value: string
): Record<string, string> {
  const mark = clearMarkOf(name)
  const { [mark]: held = '', ...rest } = { ...prev, [name]: value }
  if (value !== '') return rest
  const clears = fields.some((f) => f.name === name && f.type.includes('attachment'))
  return { ...rest, [mark]: clears ? '1' : held }
}

/** How a save is answered: `onSuccess.toast`, `onError.toast` on a refusal, and `close`. */
const answerToasts = ({ successToast, errorToast, close }: CrudFormIslandProps) => ({
  successToast,
  errorToast,
  close,
})

/**
 * What the record holds as this form last saw it: the version it was filled
 * from, then the one each save produced — a second save from the same form
 * must not conflict with the first one — and the values, so a save can tell
 * which links it takes off.
 */
function useHeldRecord(
  record: CrudFormIslandProps['record'],
  filled: Readonly<Record<string, string>>
) {
  const [updatedAt, setUpdatedAt] = useState(() => readResponseToken(record))
  const rememberUpdatedAt = (response: unknown) => {
    const token = readResponseToken(response)
    if (token !== undefined) setUpdatedAt(token)
  }
  const [heldValues, rememberHeld] = useState(filled)
  return { updatedAt, rememberUpdatedAt, heldValues, rememberHeld }
}

export function useCrudFormState(props: CrudFormIslandProps) {
  const {
    operation,
    table,
    fields,
    record,
    recordId,
    redirectUrl,
    resetOnSuccess,
    preserveFields,
    successPage,
    initialValues,
  } = props
  // The values the form was filled with: what a save bar counts changes
  // against, and what Discard restores.
  const [filled] = useState(() => buildInitialValues(fields, record, initialValues))
  const [values, setValues] = useState(filled)
  const [state, setState] = useState<FormState>({ isPending: false })
  const { updatedAt, rememberUpdatedAt, heldValues, rememberHeld } = useHeldRecord(record, filled)
  const resetValues = () =>
    setValues((prev) => buildResetValues(fields, prev, preserveFields ?? []))
  const ctx: SubmitContext = {
    operation,
    tableName: table,
    fields,
    recordId,
    ...(updatedAt !== undefined && { updatedAt }),
    rememberUpdatedAt,
    heldValues,
    rememberHeld,
    redirectUrl,
    ...answerToasts(props),
    resetOnSuccess,
    preserveFields,
    successPage,
    values,
    setState,
    resetValues,
    updateRecord: useUpdateRecord(table),
    automationName: props.automationName,
    inputData: props.inputData,
    endpoint: props.endpoint,
    uiStrings: props.uiStrings,
  }
  const handleFieldChange = (name: string, value: string) =>
    setValues((prev) => withFieldValue(fields, prev, name, value))
  const discardChanges = () => setValues(filled)
  return { values, filled, state, ctx, handleFieldChange, discardChanges }
}
