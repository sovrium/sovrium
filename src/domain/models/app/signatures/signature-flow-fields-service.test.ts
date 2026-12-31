/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  flowDocumentFieldsOf,
  flowOutputFieldsOf,
  flowSignerFieldsOf,
} from './signature-flow-fields-service'

const flows = [
  {
    table: 'contracts',
    signers: [{ field: 'employee_signature' }, { field: 'manager_signature' }],
    output: { signedFile: 'signed_pdf', proofFile: 'proof_pdf', status: 'signing_status' },
  },
  {
    table: 'quotes',
    signers: [{ field: 'client_signature' }],
    output: { signedFile: 'signed_quote', proofFile: 'quote_proof' },
  },
]

describe('flowSignerFieldsOf', () => {
  test('names the signer fields of the flows on the table, and no other table', () => {
    expect(flowSignerFieldsOf(flows, 'contracts')).toEqual([
      'employee_signature',
      'manager_signature',
    ])
    expect(flowSignerFieldsOf(flows, 'quotes')).toEqual(['client_signature'])
  })

  test('names nothing for a table no flow signs, or an app without flows', () => {
    expect(flowSignerFieldsOf(flows, 'invoices')).toEqual([])
    expect(flowSignerFieldsOf(undefined, 'contracts')).toEqual([])
  })
})

describe('flowOutputFieldsOf', () => {
  test('names the signed file, the proof file and the status when declared', () => {
    expect(flowOutputFieldsOf(flows, 'contracts')).toEqual([
      'signed_pdf',
      'proof_pdf',
      'signing_status',
    ])
  })

  test('leaves the status out when the flow declares none', () => {
    expect(flowOutputFieldsOf(flows, 'quotes')).toEqual(['signed_quote', 'quote_proof'])
  })
})

describe('flowDocumentFieldsOf', () => {
  const named = [
    { ...flows[0]!, name: 'employment_contract', document: { field: 'draft_pdf' } },
    { ...flows[0]!, name: 'renewal', document: { field: 'draft_pdf' } },
    { ...flows[1]!, name: 'quote', document: { field: 'quote_pdf' } },
  ]

  test('names each document field of the table with the flows freezing it', () => {
    expect([...flowDocumentFieldsOf(named, 'contracts')]).toEqual([
      ['draft_pdf', ['employment_contract', 'renewal']],
    ])
    expect([...flowDocumentFieldsOf(named, 'quotes')]).toEqual([['quote_pdf', ['quote']]])
  })

  test('names nothing for a table no flow signs, or an app without flows', () => {
    expect(flowDocumentFieldsOf(named, 'invoices').size).toBe(0)
    expect(flowDocumentFieldsOf(undefined, 'contracts').size).toBe(0)
  })
})
