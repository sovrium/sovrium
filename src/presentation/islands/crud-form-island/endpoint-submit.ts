/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fieldWidgetOf } from '@/presentation/design/field-type-behavior'
import { executeFetchAction } from '../runtime/action-executor'
import { readFieldErrors } from '../runtime/write-refusal'
import { type EndpointTarget, type SubmitContext } from './types'
import type { labelOf } from '../parts/crud-form/field-def'
import type { showSuccessToast } from '../parts/crud-form/toast'
import type { toWireFields } from '../parts/crud-form/wire-values'
import type { formString } from './form-strings'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/**
 * What the form already holds and hands over: this module is a chunk of its
 * own, and importing them here would move them out of the form's.
 */
interface FormTools {
  readonly toWireFields: typeof toWireFields
  readonly showSuccessToast: typeof showSuccessToast
  readonly formString: typeof formString
  readonly labelOf: typeof labelOf
}

/**
 * What the form sends, each value as its field's kind of value: a field named
 * `record.<field>` goes under `record`, any other at the top.
 */
function endpointBody(
  { fields, values, uiStrings }: SubmitContext,
  form: FormTools
): Record<string, unknown> {
  const switches = new Set(
    fields.filter((field) => fieldWidgetOf(field.type) === 'checkbox').map(({ name }) => name)
  )
  const sent = Object.entries(form.toWireFields(fields, values, uiStrings)).map(
    ([name, value]) => [name, switches.has(name) ? value === 'true' : value] as const
  )
  const nested = sent.filter(([name]) => name.startsWith('record.'))
  return {
    ...Object.fromEntries(sent.filter(([name]) => !name.startsWith('record.'))),
    record: Object.fromEntries(nested.map(([name, value]) => [name.slice(7), value])),
  }
}

/**
 * Send the form to its address through the fetch action every endpoint form
 * sends (`runtime/action-executor.ts`): the write is named and announced, so
 * the lists of the page follow it in place, then the toast, the reset and the
 * close run in their one order. A refusal of what the form holds is read by
 * the module that opens an organisation, loaded on such an answer; any other is
 * said in the form, with its `onError` toast.
 */
export async function submitToEndpoint(
  ctx: SubmitContext,
  target: EndpointTarget,
  form: FormTools
): Promise<void> {
  const { onSuccess, onError, ...request } = target
  const result = await executeFetchAction(
    { type: 'fetch', ...request, body: endpointBody(ctx, form), onSuccess } as FetchAction,
    {
      origin: ctx.origin,
      successToast: () => form.showSuccessToast(onSuccess),
      successEffects: () => {
        if (onSuccess?.reset === true) ctx.resetValues()
      },
    }
  )
  if (result?.ok === true) return ctx.setState({ isPending: false })
  if (result?.body !== undefined) {
    const { refusedState } = await import('./open-organization')
    const refused = refusedState(ctx, result.body, {
      nameOf: form.labelOf,
      errors: readFieldErrors(result.body),
    })
    if (refused !== undefined) return ctx.setState(refused)
  }
  const failed = form.formString(ctx.uiStrings, 'form.operationFailed', 'Operation failed')
  ctx.setState({ error: onError?.message ?? failed, isPending: false })
  setTimeout(() => form.showSuccessToast(onError), 0)
}
