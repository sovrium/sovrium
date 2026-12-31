/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { processSubmissionBody } from '@/application/use-cases/forms/submit-form-body'
import { withoutFlowSignature, withoutFlowSignatureRequirement } from './flow-signature-submission'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const formWith = (bind: Record<string, string>) =>
  ({
    id: 1,
    name: 'loan-agreement',
    title: 'Loan agreement',
    submitTo: { table: 'loans' },
    fields: [{ kind: 'signature', name: 'borrower', label: 'Sign', bind }],
  }) as unknown as Form

describe('withoutFlowSignature', () => {
  test("takes a flow-bound signature's answer out, so a preview signs nothing", () => {
    expect(
      withoutFlowSignature(formWith({ flow: 'loan', signer: 'borrower' }), {
        amount: '1200',
        borrower: 'drawing',
        'borrower.typedName': 'Amina Diallo',
        'borrower.consent': 'true',
      })
    ).toEqual({ amount: '1200' })
  })

  test('leaves a body whose signature is bound to a column as it is', () => {
    const body = { amount: '1200', borrower: 'drawing', 'borrower.consent': 'true' }
    expect(withoutFlowSignature(formWith({ column: 'mark' }), body)).toEqual(body)
  })
})

describe('a preview of a form whose flow-bound signature is required', () => {
  const required = {
    id: 1,
    name: 'loan-agreement',
    title: 'Loan agreement',
    submitTo: { table: 'loans' },
    fields: [
      { kind: 'table-field', column: 'amount', required: true },
      {
        kind: 'signature',
        name: 'borrower',
        label: 'Sign',
        required: true,
        requiredWhen: { field: 'amount', operator: 'eq', value: '1200' },
        bind: { flow: 'loan', signer: 'borrower' },
      },
    ],
  } as unknown as Form
  const app = {
    name: 'loans',
    tables: [
      {
        id: 1,
        name: 'loans',
        fields: [{ id: 1, name: 'amount', type: 'integer' }],
      },
    ],
    forms: [required],
  } as unknown as App
  const answered = {
    amount: '1200',
    borrower: 'drawing',
    'borrower.typedName': 'Amina Diallo',
    'borrower.consent': 'true',
  }
  const check = (form: Readonly<Form>, body: Readonly<Record<string, unknown>>) =>
    Effect.runPromise(
      Effect.result(processSubmissionBody(app, form, body, { query: {} })).pipe(
        Effect.map((result) => (result._tag === 'Failure' ? result.failure._tag : 'accepted'))
      )
    )

  test('is refused as unanswered when the answer is stripped but the field still asks for one', async () => {
    expect(await check(required, withoutFlowSignature(required, answered))).toBe(
      'FormFieldRequiredError'
    )
  })

  test('is accepted once that one field asks for no answer', async () => {
    const preview = withoutFlowSignatureRequirement(required)
    expect(await check(preview, withoutFlowSignature(required, answered))).toBe('accepted')
  })

  test('still refuses every other required field it leaves unanswered', async () => {
    const preview = withoutFlowSignatureRequirement(required)
    expect(await check(preview, withoutFlowSignature(required, { borrower: 'drawing' }))).toBe(
      'FormFieldRequiredError'
    )
    expect(preview.fields[0]).toBe(required.fields[0])
  })

  test('leaves a form whose signature is bound to a column as it is', () => {
    const column = formWith({ column: 'mark' })
    expect(withoutFlowSignatureRequirement(column)).toBe(column)
  })
})
