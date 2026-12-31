/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accountSignatureEntryOf,
  accountSignatureSection,
  type AccountSignatureInput,
} from './signature-account-export-service'

const flowSignature: AccountSignatureInput = {
  ...{ requestId: 'r-1', flowName: 'employment_contract', signerName: 'employee' },
  ...{ tableName: 'contracts', recordId: '7', fieldName: 'employee_signature' },
  signedAt: '2026-11-02T10:00:00.000Z',
  identityKind: 'email-otp',
  statements: { employee: 'I accept the contract.', manager: 'I countersign.' },
  method: 'typed',
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: undefined },
}

describe('accountSignatureEntryOf', () => {
  test('a flow signature names its flow, her role, her statement and her contact in clear', () => {
    expect(accountSignatureEntryOf(flowSignature)).toEqual({
      ...{ requestId: 'r-1', flow: 'employment_contract', signer: 'employee' },
      ...{ table: 'contracts', recordId: '7', field: 'employee_signature' },
      ...{ signedAt: '2026-11-02T10:00:00.000Z', method: 'typed' },
      statement: 'I accept the contract.',
      identity: { kind: 'email-otp' },
      contact: { name: 'Ada Lovelace', email: 'ada@example.com' },
    })
  })

  test('a signature captured on a record names no flow and no role', () => {
    const entry = accountSignatureEntryOf({
      ...flowSignature,
      ...{ flowName: 'field:client_signature', signerName: 'signer' },
      statements: { signer: 'I approve the quote.' },
      identityKind: 'account',
    })
    expect(entry).not.toHaveProperty('flow')
    expect(entry).not.toHaveProperty('signer')
    expect(entry?.statement).toBe('I approve the quote.')
  })

  test('an erased signer carries no contact, and a signature never given is left out', () => {
    expect(accountSignatureEntryOf({ ...flowSignature, contact: {} })?.contact).toEqual({})
    expect(accountSignatureEntryOf({ ...flowSignature, signedAt: undefined })).toBeUndefined()
  })
})

describe('accountSignatureSection', () => {
  test('lists the signatures given, oldest first', () => {
    const later = { ...flowSignature, requestId: 'r-2', signedAt: '2026-11-03T10:00:00.000Z' }
    const never = { ...flowSignature, requestId: 'r-3', signedAt: undefined }
    expect(
      accountSignatureSection([later, never, flowSignature]).map((entry) => entry.requestId)
    ).toEqual(['r-1', 'r-2'])
  })
})
