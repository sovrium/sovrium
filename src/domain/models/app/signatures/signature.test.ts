/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignatureFlowSchema, SignaturesSchema, SignatureVerifySchema } from './signature'

const flow = {
  name: 'employment_contract',
  table: 'contracts',
  document: { field: 'draft_pdf' },
  statement: 'I have read and accept $record.title.',
  surface: { page: 'contract_signing', fields: ['title'] },
  signers: [
    { name: 'employee', email: '$record.employee_email', field: 'employee_signature' },
    {
      name: 'manager',
      email: '$record.manager_email',
      field: 'manager_signature',
      placement: { page: 'last', at: { x: 320, y: 640 }, width: 180 },
    },
  ],
  output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
  evidence: { keep: '6y', basis: 'legal-obligation' },
}

const decode = (value: unknown) => Schema.decodeUnknownSync(SignatureFlowSchema)(value)

describe('SignatureFlowSchema', () => {
  test('accepts a complete flow', () => {
    expect(decode(flow).signers).toHaveLength(2)
  })

  test('accepts every optional key', () => {
    const full = decode({
      ...flow,
      order: 'parallel',
      expires: '14d',
      reminders: { every: '3d', max: 4 },
      verify: { email: true, sms: { connection: 'twilio-main' } },
      signers: flow.signers.map((signer) => ({ ...signer, phone: '$record.phone' })),
    })
    expect(full.order).toBe('parallel')
    expect(full.reminders?.max).toBe(4)
  })

  test('requires evidence, with no default', () => {
    const { evidence: _evidence, ...withoutEvidence } = flow
    expect(() => decode(withoutEvidence)).toThrow()
  })

  test('refuses an evidence basis outside the list', () => {
    expect(() => decode({ ...flow, evidence: { keep: '6y', basis: 'consent' } })).toThrow()
  })

  test('refuses a keep that is not longer than the link lifetime', () => {
    expect(() =>
      decode({ ...flow, expires: '30d', evidence: { ...flow.evidence, keep: '7d' } })
    ).toThrow(/evidence\.keep/)
  })

  test('refuses a link lifetime under one hour or past one year', () => {
    expect(() => decode({ ...flow, expires: '30m' })).toThrow(/between 1h and 1y/)
    expect(() => decode({ ...flow, expires: '2y' })).toThrow(/between 1h and 1y/)
  })

  test('refuses a duration in an unknown unit', () => {
    expect(() => decode({ ...flow, expires: '2w' })).toThrow(/whole number and a unit/)
  })

  test('refuses two signers with the same name or the same field', () => {
    const [first] = flow.signers
    expect(() => decode({ ...flow, signers: [first, { ...first, field: 'other' }] })).toThrow(
      /declared twice/
    )
    expect(() => decode({ ...flow, signers: [first, { ...first, name: 'other' }] })).toThrow(
      /two signers/
    )
  })

  test('refuses text-message verification when a signer has no phone', () => {
    expect(() => decode({ ...flow, verify: { sms: { connection: 'twilio-main' } } })).toThrow(
      /has no phone/
    )
  })

  test('refuses a flow without signers', () => {
    expect(() => decode({ ...flow, signers: [] })).toThrow()
  })
})

describe('SignatureVerifySchema', () => {
  test('refuses a verify block with no channel', () => {
    expect(() => Schema.decodeSync(SignatureVerifySchema)({ email: false })).toThrow(/no channel/)
  })
})

describe('SignaturesSchema', () => {
  test('refuses an empty list', () => {
    expect(() => Schema.decodeSync(SignaturesSchema)([])).toThrow()
  })

  test('refuses two flows with the same name', () => {
    expect(() => Schema.decodeUnknownSync(SignaturesSchema)([flow, flow])).toThrow(/declared twice/)
  })
})
