/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  MUTATION_ID_HEADER,
  announceWrite,
  randomToken,
  sendMutationId,
} from '../runtime/automation-press-headers'
import type { labelOf } from '../parts/crud-form/field-def'
import type { MutationResult } from './submit-success'
import type { FormState, SubmitContext } from './types'

/** How the form names a field, handed over by it: importing it here would move it out of the form's chunk. */
type LabelOf = typeof labelOf

/** What a refusal's body names: the field at the top, or the part of the request in `errors`. */
interface OpeningRefusal {
  readonly error?: string
  readonly message?: string
  readonly code?: string
  readonly field?: string
  readonly errors?: ReadonlyArray<{ readonly field?: string; readonly message?: string }>
}

/**
 * The server's words for a value already taken: `CONSTRAINT_MESSAGES.unique`,
 * written here so that the browser downloads this one alone. The co-located
 * test holds the two together.
 */
const TAKEN = 'Resource already exists'

/**
 * What is said of values already taken, in the language of the page: of the
 * field `name`, that it is in use; of values taken only together, which no
 * field of the form is at fault for, that their combination is.
 */
function takenWords(
  { fields, uiStrings }: SubmitContext,
  name: string | undefined,
  nameOf: LabelOf
): { readonly field?: string; readonly message?: string } {
  const field = fields.find((one) => one.name === name)
  if (field === undefined) return { message: uiStrings?.['organizations.open.taken'] }
  const said = uiStrings?.['form.takenNamed'] ?? '{label} is already in use'
  return { field: field.name, message: said.replace('{label}', () => nameOf(field)) }
}

/**
 * The refusal as the form shows it: a value already taken in the words of the
 * page, anything else in the server's, on the field it names. A conflict
 * without a title is the number of organisations she may belong to.
 */
const refusalFrom = async (
  response: Response,
  ctx: SubmitContext,
  nameOf: LabelOf
): Promise<Error> => {
  const body = (await response.json().catch(() => ({}))) as OpeningRefusal
  if (body.message === TAKEN) {
    const { field, message } = takenWords(ctx, body.field, nameOf)
    return Object.assign(new Error(message), { code: 'VALIDATION_ERROR', field, named: true })
  }
  if (response.status === 409 && body.error === undefined) {
    return new Error(ctx.uiStrings?.['organizations.open.limit'])
  }
  const first = body.field === undefined ? body.errors?.[0] : undefined
  const refusal =
    first?.field === 'name' ? { ...body, field: ctx.fields[0]?.name, message: first.message } : body
  return Object.assign(new Error(refusal.message), { code: refusal.code, field: refusal.field })
}

/** What that form reads a refusal with: how it names a field, and what the answer says of each. */
interface RefusalReading {
  readonly nameOf: LabelOf
  readonly errors?: Readonly<Record<string, string>> | undefined
}

/**
 * What the form staff open one with shows of a refusal naming its fields, or
 * of values already taken; nothing of any other. A refusal of the record is the
 * one an ordinary create of its table gets: its field is named as the table
 * names it, at the top as well, and the form names it `record.<field>`. Every
 * field named is marked, and the first of them the form holds says why.
 */
export function refusedState(
  ctx: SubmitContext,
  body: unknown,
  { nameOf, errors }: RefusalReading
): FormState | undefined {
  const { field, message = '' } = (body ?? {}) as OpeningRefusal
  if (message === TAKEN) {
    const { field: name, message: said = '' } = takenWords(ctx, `record.${field}`, nameOf)
    return name === undefined
      ? { error: said, isPending: false }
      : {
          fieldError: { field: name, message: said, named: true },
          invalidFields: [name],
          isPending: false,
        }
  }
  const said = Object.entries(errors ?? (field ? { [field]: message } : {}))
  const refused = field ? said.map(([name, why]) => [`record.${name}`, why] as const) : said
  const first = refused.find(([name]) => ctx.fields.some((one) => one.name === name))
  return (
    first && {
      fieldError: { field: first[0], message: first[1] },
      invalidFields: refused.map(([name]) => name),
      isPending: false,
    }
  )
}

/**
 * Open the organisation the form describes: its name, which is the form's
 * first field, and its record, each of the `values` as its column takes it. The
 * press carries its own key, so the same press sent twice opens one. A refusal
 * is thrown with the server's words and the field it names, for the form to
 * show where she typed.
 */
export async function openOrganization(
  ctx: SubmitContext,
  values: Readonly<Record<string, unknown>>,
  nameOf: LabelOf
): Promise<MutationResult> {
  const nameField = ctx.fields[0]?.name ?? ''
  const { [nameField]: name, ...record } = values
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': randomToken(),
    [MUTATION_ID_HEADER]: sendMutationId(),
  }
  const response = await fetch('/api/organizations', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      name: String(name).trim(),
      ...(Object.keys(record).length === 0 ? {} : { record }),
    }),
  })
  announceWrite(headers, response.ok && response)
  if (response.ok) return {}
  throw await refusalFrom(response, ctx, nameOf)
}
