/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { omitsEmptyValue } from '@/presentation/design/field-type-behavior'
import { type FieldDef, labelOf } from '../parts/crud-form/field-def'
import { showSuccessToast } from '../parts/crud-form/toast'
import { isMarkedCleared, toWireFields } from '../parts/crud-form/wire-values'
import { sendPress } from '../runtime/automation-press-headers'
import { deleteThrough, refusalOf, writeThrough } from '../runtime/write-through'
import { emptiedLinkLists, withoutUntouchedLinkLists } from './dropped-links'
import { formString } from './form-strings'
import { handleMutationSuccess, type MutationResult } from './submit-success'
import { type FormState, type SubmitContext } from './types'

function findMissingRequiredFields(
  fields: readonly FieldDef[],
  values: Record<string, string>
): readonly string[] {
  return fields.filter((f) => !!f.required && !values[f.name]?.trim()).map((f) => f.name)
}

/**
 * The first rich-text field whose current value exceeds the configured
 * `maxLength`, or `undefined` when all fields are within their limit.
 *
 * The length is the HTML the value is posted and stored as, which is what the
 * server and the column's database check count, and what the editor's
 * over-limit line counts: the form refuses exactly what the server would.
 */
function findOverLimitField(
  fields: readonly FieldDef[],
  values: Record<string, string>
): FieldDef | undefined {
  return fields.find((f) => {
    if (f.type !== 'rich-text' || f.maxLength === undefined) return false
    const value = values[f.name] ?? ''
    return value.length > f.maxLength
  })
}

/**
 * The first field holding fewer characters than its `minLength`, judged as an
 * endpoint form judges it: an empty value is `required`'s to refuse, not this rule's.
 */
function findTooShortField(
  fields: readonly FieldDef[],
  values: Record<string, string>
): FieldDef | undefined {
  return fields.find((f) => {
    const value = values[f.name] ?? ''
    return f.minLength !== undefined && value !== '' && value.length < f.minLength
  })
}

function resolveFormInputData(
  inputData: Record<string, unknown>,
  values: Record<string, string>
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(inputData).map(([k, v]) => {
      if (typeof v === 'string' && v.startsWith('$form.')) {
        return [k, values[v.slice(6)] ?? '']
      }
      return [k, v]
    })
  )
}

async function submitAutomationForm(ctx: SubmitContext): Promise<MutationResult> {
  const name = ctx.automationName
  if (!name) throw new Error('Automation name is required')
  // A form naming no `inputData` sends what its fields hold, each typed as its
  // field is: the form's data is the run's input.
  const resolvedInput =
    ctx.inputData === undefined
      ? toWireFields(ctx.fields, ctx.values, ctx.uiStrings)
      : resolveFormInputData(ctx.inputData, ctx.values)
  const response = await sendPress(name, JSON.stringify({ inputData: resolvedInput }))
  // A run still going (202) is no answer yet; any other is read. A run that
  // ended `failed` is a refusal like a refused press: its own status decides,
  // not the HTTP one, which says only that the run was answered.
  if (response.ok && response.status === 202) return {}
  const body = (await response.json().catch(() => ({}))) as {
    readonly message?: string
    readonly status?: unknown
  }
  if (!response.ok || body.status === 'failed') {
    throw new Error(
      response.ok
        ? formString(ctx.uiStrings, 'form.operationFailed', 'Operation failed')
        : (body.message ?? 'Automation failed')
    )
  }
  return {}
}

/**
 * Save the form through the page's write entry point (`runtime/apply-write.ts`):
 * the record changes at once in every list holding it, and every element of
 * the page reading it is refreshed on the answer, the page's own record
 * included. A refusal is thrown with the server's words, for the form to show
 * where the reader typed.
 */
async function saveThrough(
  ctx: SubmitContext,
  recordId: string,
  fields: Record<string, unknown>
): Promise<unknown> {
  const table = ctx.tableName ?? ''
  // A plain text fills the language the page was shown in, not the browser's:
  // named in the header the write reads after `?lang=`, so the record's own
  // address is the one written to.
  const { lang } = document.documentElement
  const language: Record<string, string> = lang === '' ? {} : { 'Accept-Language': lang }
  const { ok, answer } = await writeThrough(
    { table, kind: 'update', ids: [recordId], values: fields, quiet: true, strings: ctx.uiStrings },
    (headers) =>
      fetch(`/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...language, ...headers },
        body: JSON.stringify({
          fields,
          linkLists: 'replace',
          ...(ctx.updatedAt !== undefined && { updatedAt: ctx.updatedAt }),
        }),
      })
  )
  if (!ok) throw refusalOf(answer, 'Failed to update record')
  return answer.body
}

async function executeMutation(ctx: SubmitContext): Promise<MutationResult> {
  // Hidden-input fields (field.hidden) are submitted like any other — except an
  // EMPTY one whose column cannot hold '' (below): a hidden link nothing filled
  // is no link, stored as NULL, not a reference to a record that does not exist.
  const heldValues = Object.fromEntries(
    Object.entries(ctx.values).filter(([key, value]) => {
      const field = ctx.fields.find((f) => f.name === key)
      // Omit untouched fields whose column cannot hold an empty string: '' is
      // the browser's "nothing entered" sentinel, never a legal value for a
      // choice / numeric / temporal / relational / attachment column. Omitting
      // lets the column stay NULL or take its DB default, instead of failing
      // the whole write on a CHECK / type / foreign-key violation.
      //
      // The decision is TOTAL over the field-type union (see
      // `@/presentation/design/field-type-behavior`), so a newly added field
      // type has to declare its answer rather than defaulting into the bug.
      //
      // The whole FIELD is passed, not just its type: `barcode`'s CHECK is
      // opt-in via its own `format`, so two fields of one type legitimately
      // answer differently.
      return !(
        field &&
        omitsEmptyValue(field) &&
        value.trim() === '' &&
        !isMarkedCleared(ctx.values, key)
      )
    })
  )
  // The form HOLDS strings; the API takes each column's own kind of value — a
  // number, a list, an ISO instant. Converted once, on the way out.
  const visibleValues = toWireFields(ctx.fields, heldValues, ctx.uiStrings)
  switch (ctx.operation) {
    case 'update':
      if (ctx.recordId) {
        // One write: each link list sent is the whole set kept, so a link taken
        // off is removed with the rest of the save, or not at all. A list left
        // as it was loaded is not sent, so a link made meanwhile survives.
        const updated = await saveThrough(
          ctx,
          ctx.recordId,
          withoutUntouchedLinkLists(ctx, { ...emptiedLinkLists(ctx), ...visibleValues })
        )
        ctx.rememberUpdatedAt?.(updated)
        ctx.rememberHeld?.(ctx.values)
        return { record: updated as Record<string, unknown> }
      }
      return {}
    case 'delete':
      if (ctx.recordId) {
        // The page's write: the record leaves every list at once, and « Deleted. » offers Undo.
        const { ok, answer } = await deleteThrough(ctx.tableName ?? '', ctx.recordId, {
          quiet: true,
          strings: ctx.uiStrings,
        })
        if (!ok) throw refusalOf(answer, 'Failed to delete record')
      }
      return {}
    case 'open':
      return (await import('./open-organization')).openOrganization(ctx, visibleValues, labelOf)
    // `automation`: a form naming none is refused there.
    default:
      await submitAutomationForm(ctx)
      return {}
  }
}

/**
 * A refused save: the inline error and the submit given back (the focus stays
 * on it), then — once React has drawn that error — the `onError` toast. A
 * refusal never closes the dialog and never navigates.
 */
function handleMutationError(ctx: SubmitContext, err: unknown): void {
  showErrorToastAfterRender(ctx)
  const error = err as { message?: string; code?: string; field?: string; named?: boolean }
  if (error.code === 'VALIDATION_ERROR' && error.field) {
    const { field, message = 'Validation error', named } = error
    ctx.setState({
      fieldError: { field, message, named },
      isPending: false,
    })
  } else {
    ctx.setState({
      error: error.message ?? formString(ctx.uiStrings, 'form.operationFailed', 'Operation failed'),
      isPending: false,
    })
  }
}

/** The `onError` toast, shown on the next task so it follows the inline error. */
function showErrorToastAfterRender(ctx: SubmitContext): void {
  const toast = ctx.errorToast
  if (toast?.message) setTimeout(() => showSuccessToast(toast), 0)
}

/** The form state naming the field that stops a submit, and why. */
const stoppedAt = (
  field: string,
  message: string,
  invalidFields: readonly string[] = [field]
): FormState => ({ fieldError: { field, message }, invalidFields, isPending: false })

/**
 * The form state that stops a submit before it leaves the browser — a required
 * field left empty, or a rich-text body over its `maxLength` — or `undefined`
 * when every field may be sent.
 */
function blockingFieldState(
  fields: readonly FieldDef[],
  values: Record<string, string>,
  uiStrings: SubmitContext['uiStrings']
): FormState | undefined {
  const missing = findMissingRequiredFields(fields, values)
  const [first] = missing
  if (first !== undefined) {
    return stoppedAt(
      first,
      formString(uiStrings, 'form.required', 'This field is required'),
      missing
    )
  }
  const tooShort = findTooShortField(fields, values)
  if (tooShort !== undefined) {
    return stoppedAt(
      tooShort.name,
      formString(uiStrings, 'form.tooShortNamed', '{label} must be at least {min} characters')
        .replace('{min}', String(tooShort.minLength))
        .replace('{label}', labelOf(tooShort))
    )
  }
  const overLimit = findOverLimitField(fields, values)
  if (overLimit === undefined) return undefined
  return stoppedAt(
    overLimit.name,
    formString(
      uiStrings,
      'richText.overLimit',
      'Content exceeds maximum of {max} characters'
    ).replace('{max}', String(overLimit.maxLength))
  )
}

function validateCrudInputs(ctx: SubmitContext): boolean {
  if (ctx.operation === 'delete') return true
  const blocking = blockingFieldState(ctx.fields, ctx.values, ctx.uiStrings)
  if (blocking) ctx.setState(blocking)
  return !blocking
}

export async function submitCrudForm(ctx: SubmitContext): Promise<void> {
  ctx.setState({ isPending: true })
  if (!validateCrudInputs(ctx)) return
  if (ctx.endpoint !== undefined) {
    const { submitToEndpoint } = await import('./endpoint-submit')
    return submitToEndpoint(ctx, ctx.endpoint, {
      toWireFields,
      showSuccessToast,
      formString,
      labelOf,
    })
  }
  try {
    handleMutationSuccess(ctx, await executeMutation(ctx))
  } catch (err) {
    handleMutationError(ctx, err)
  }
}
