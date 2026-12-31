/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSigningPageOpen,
  listedRecordFields,
  pdfPageCount,
  requiredChannelsOf,
  SIGNING_SESSION_MAX_AGE_SECONDS,
  signingPagesOf,
  signingSessionLifetime,
  signingSessionAddress,
  substituteSigningVars,
} from './signing-page-service'
import type { SigningContext } from '@/domain/models/api/signatures/common'
import type { App } from '@/domain/models/app'

const NOW = Date.parse('2026-11-03T10:00:00.000Z')

const app = {
  name: 'hr',
  pages: [
    { name: 'contract_signing', path: '/sign/:token', components: [] },
    { name: 'home', path: '/', components: [] },
  ],
  signatures: [{ name: 'employment_contract', surface: { page: 'contract_signing' } }],
} as unknown as App

const context: SigningContext = {
  request: {
    id: '0d6f2c1e-4c9a-4f3b-9a51-6e3f2b1c7d8e',
    flow: 'employment_contract',
    status: 'sent',
    expiresAt: '2026-12-03T10:00:00.000Z',
  },
  signer: { name: 'employee', displayName: 'Ada Lovelace', status: 'sent' },
  statement: 'I accept the contract.',
  document: { url: '/api/signatures/document', hash: 'a'.repeat(64), pages: 3 },
  verification: { required: ['email'], verified: [] },
  record: { title: 'Senior engineer' },
}

describe('signing pages', () => {
  test('names the pages a flow opens, with a :token segment', () => {
    expect(signingPagesOf(app)).toEqual([{ name: 'contract_signing', path: '/sign/:token' }])
  })

  test('moves the address to the session word in place of the token', () => {
    expect(signingSessionAddress('/sign/abc', '/sign/:token')).toBe('/sign/session')
    expect(signingSessionAddress('/hr/abc/contract', '/hr/:token/contract')).toBe(
      '/hr/session/contract'
    )
    expect(signingSessionAddress('/fr/sign/abc', '/sign/:token')).toBe('/fr/sign/session')
  })
})

describe('signing sessions', () => {
  test('live thirty minutes at most, never past a deadline', () => {
    expect(signingSessionLifetime(NOW, [undefined])).toBe(SIGNING_SESSION_MAX_AGE_SECONDS)
    expect(signingSessionLifetime(NOW, ['2026-11-03T10:10:00.000Z'])).toBe(600)
    expect(signingSessionLifetime(NOW, ['2026-11-03T09:00:00.000Z'])).toBeLessThanOrEqual(0)
  })

  test('show their page while the request is open and the signer has not declined', () => {
    const open = { requestStatus: 'signing', signerStatus: 'signed' }
    expect(isSigningPageOpen(open, NOW)).toBe(true)
    expect(isSigningPageOpen({ ...open, requestStatus: 'cancelled' }, NOW)).toBe(false)
    expect(isSigningPageOpen({ ...open, signerStatus: 'declined' }, NOW)).toBe(false)
    expect(isSigningPageOpen({ ...open, requestExpiresAt: '2026-11-03T09:00:00.000Z' }, NOW)).toBe(
      false
    )
  })
})

describe('$signing references', () => {
  test('print what they name, and nothing for a path the context does not hold', () => {
    expect(substituteSigningVars('$signing.signer.displayName', context)).toBe('Ada Lovelace')
    expect(substituteSigningVars('Pages: $signing.document.pages', context)).toBe('Pages: 3')
    expect(substituteSigningVars('$signing.record.title', context)).toBe('Senior engineer')
    expect(substituteSigningVars('[$signing.record.employee_email]', context)).toBe('[]')
    expect(substituteSigningVars('$signing.verification.required', context)).toBe('email')
  })

  test('encode the values written into markup', () => {
    const withMarkup = { ...context, record: { title: '<b>x</b>' } }
    expect(
      substituteSigningVars('<p>$signing.record.title</p>', withMarkup, (value) =>
        value.replace(/</g, '&lt;')
      )
    ).toBe('<p>&lt;b>x&lt;/b></p>')
  })
})

describe('what a signing page reads', () => {
  test('keeps only the listed record fields', () => {
    expect(listedRecordFields({ title: 'T', email: 'e@x-io.example' }, ['title'])).toEqual({
      title: 'T',
    })
    expect(listedRecordFields({ title: 'T' }, undefined)).toEqual({})
  })

  test('names the channels a flow verifies', () => {
    expect(requiredChannelsOf(undefined)).toEqual([])
    expect(requiredChannelsOf({ email: true, sms: { connection: 'twilio' } })).toEqual([
      'email',
      'sms',
    ])
  })

  test('counts the pages of a PDF', () => {
    const pdf = new TextEncoder().encode(
      '%PDF-1.7\n1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj\n' +
        '2 0 obj << /Type /Page >> endobj 3 0 obj << /Type /Page >> endobj\n%%EOF'
    )
    expect(pdfPageCount(pdf)).toBe(2)
    expect(pdfPageCount(new TextEncoder().encode('<< /Type /Page >>'))).toBe(1)
  })
})
