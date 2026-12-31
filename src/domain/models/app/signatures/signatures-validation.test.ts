/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllSignatureFlows, type SignatureValidationApp } from './signatures-validation'

const table = {
  name: 'contracts',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'employee_email', type: 'email' },
    { name: 'employee_phone', type: 'phone-number' },
    { name: 'draft_pdf', type: 'single-attachment' },
    { name: 'employee_signature', type: 'signature' },
    { name: 'witness_signature', type: 'signature' },
    { name: 'signed_pdf', type: 'single-attachment' },
    { name: 'proof_pdf', type: 'single-attachment' },
    { name: 'signing_status', type: 'single-line-text' },
    {
      name: 'stage',
      type: 'single-select',
      options: ['sent', 'in-progress', 'sealing', 'completed', 'declined', 'cancelled'],
    },
  ],
}

const flow = {
  name: 'employment_contract',
  table: 'contracts',
  document: { field: 'draft_pdf' },
  statement: 'I accept $record.title.',
  surface: { page: 'contract_signing', fields: ['title'] },
  signers: [{ name: 'employee', email: '$record.employee_email', field: 'employee_signature' }],
  output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
}

const app = (overrides: Partial<SignatureValidationApp> = {}): SignatureValidationApp => ({
  tables: [table],
  pages: [{ name: 'contract_signing', path: '/sign/:token' }],
  connections: [{ name: 'twilio-main' }],
  signatures: [flow],
  ...overrides,
})

const withFlow = (patch: Record<string, unknown>): SignatureValidationApp =>
  app({ signatures: [{ ...flow, ...patch } as typeof flow] })

/** The app with one form whose signature field carries `bind`. */
const form = (bind: Record<string, string>) =>
  app({
    forms: [
      {
        name: 'onboarding',
        submitTo: { table: 'contracts' },
        fields: [{ kind: 'signature', name: 'sig', bind }],
      },
    ],
  })

describe('validateAllSignatureFlows', () => {
  test('accepts a flow whose every name resolves', () => {
    expect(validateAllSignatureFlows(app())).toBe(true)
  })

  test('accepts an app with no signing flow', () => {
    expect(validateAllSignatureFlows({})).toBe(true)
  })

  test('refuses an undeclared table', () => {
    expect(validateAllSignatureFlows(withFlow({ table: 'deals' }))).toContain(
      'table "deals" is not declared'
    )
  })

  test('refuses a document field that is not a single attachment', () => {
    expect(validateAllSignatureFlows(withFlow({ document: { field: 'title' } }))).toContain(
      'must be a single-attachment field'
    )
  })

  test('refuses a signer field that is not a signature field', () => {
    const signers = [{ ...flow.signers[0], field: 'title' }]
    expect(validateAllSignatureFlows(withFlow({ signers }))).toContain('must be a signature field')
  })

  test('refuses a select status missing a status option', () => {
    const output = { ...flow.output, status: 'stage' }
    expect(validateAllSignatureFlows(withFlow({ output }))).toContain('lacks the option(s) expired')
  })

  test('refuses one field used for two purposes', () => {
    const output = { ...flow.output, proofFile: 'signed_pdf' }
    expect(validateAllSignatureFlows(withFlow({ output }))).toContain('used for two purposes')
  })

  test('refuses a $record reference to an unknown field', () => {
    expect(validateAllSignatureFlows(withFlow({ statement: 'I accept $record.total.' }))).toContain(
      '$record.total is not a field'
    )
  })

  test('refuses a surface field that is not on the table', () => {
    const surface = { ...flow.surface, fields: ['salary'] }
    expect(validateAllSignatureFlows(withFlow({ surface }))).toContain('surface.fields names')
  })

  test('refuses an undeclared signing page, and a page whose path has no :token', () => {
    const surface = { page: 'nowhere' }
    expect(validateAllSignatureFlows(withFlow({ surface }))).toContain('is not a declared page')
    const tokenless = app({ pages: [{ name: 'contract_signing', path: '/sign' }] })
    expect(validateAllSignatureFlows(tokenless)).toContain('must have a :token segment')
  })

  test('checks every language of a translated signing page path', () => {
    const pages = [{ name: 'contract_signing', path: { en: '/sign/:token', fr: '/signer' } }]
    expect(validateAllSignatureFlows(app({ pages }))).toContain('must have a :token segment')
  })

  test('refuses an undeclared text-message connection', () => {
    const verify = { sms: { connection: 'nexmo' } }
    expect(validateAllSignatureFlows(withFlow({ verify }))).toContain(
      'is not a declared connection'
    )
  })

  test('refuses a signature field claimed by two flows', () => {
    const twin = { ...flow, name: 'renewal' }
    expect(validateAllSignatureFlows(app({ signatures: [flow, twin] }))).toContain(
      'already a signer field of another flow'
    )
  })

  test('refuses a step or a trigger naming an undeclared flow, nested steps included', () => {
    const step = { name: 'send', type: 'signature', operator: 'send', props: { flow: 'nda' } }
    const nested = app({
      automations: [
        {
          name: 'send-contract',
          trigger: { type: 'manual' },
          actions: [{ type: 'path', props: { paths: [{ name: 'yes', actions: [step] }] } }],
        },
      ],
    })
    expect(validateAllSignatureFlows(nested)).toContain('signing flow "nda"')
    const trigger = app({
      automations: [{ name: 'on-signed', trigger: { type: 'signature', flow: 'nda' } }],
    })
    expect(validateAllSignatureFlows(trigger)).toContain('signature trigger')
  })

  test('refuses a form signature field bound to a missing flow, signer or column', () => {
    expect(validateAllSignatureFlows(form({ flow: 'nda' }))).toContain('bind.flow "nda"')
    expect(
      validateAllSignatureFlows(form({ flow: 'employment_contract', signer: 'ceo' }))
    ).toContain('bind.signer "ceo"')
    expect(validateAllSignatureFlows(form({ column: 'title' }))).toContain('bind.column "title"')
    expect(validateAllSignatureFlows(form({ column: 'employee_signature' }))).toContain(
      'is signed through flow "employment_contract"'
    )
    expect(validateAllSignatureFlows(form({ column: 'witness_signature' }))).toBe(true)
  })

  test('names the form, the field and the column of a refused column binding', () => {
    expect(validateAllSignatureFlows(form({ column: 'title' }))).toContain(
      `form "onboarding" signature field "sig": bind.column "title" must be a signature field of the form's submitTo.table`
    )
    expect(validateAllSignatureFlows(form({ column: 'employee_signature' }))).toContain(
      'form "onboarding" signature field "sig": bind.column "employee_signature" is signed through flow "employment_contract"; bind the flow instead'
    )
  })
})
