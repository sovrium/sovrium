/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { evidenceFileSchema } from '@/domain/models/api/signatures/evidence'
import { chainEventsAfter, emptyChainHead, sha256Hex } from './signature-evidence-chain-service'
import { evidenceFileOf, exportManifestOf } from './signature-evidence-file-service'
import { verifySignatureExport } from './signature-export-verification-service'

const AT = '2026-11-03T10:00:00.000Z'
const DOCUMENT = new TextEncoder().encode('%PDF-1.7 contract')

const events = chainEventsAfter(emptyChainHead('0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c'), [
  {
    ...{ type: 'sent', at: AT, signer: 'employee' },
    data: { contactCommitment: 'e'.repeat(64), documentHash: sha256Hex(DOCUMENT) },
  },
  { type: 'signed', at: AT, signer: 'employee', data: { documentHash: sha256Hex(DOCUMENT) } },
  { type: 'completed', at: AT, data: {} },
  { type: 'erased', at: AT, signer: 'employee', data: {} },
]).map(({ event }) => event)

const input = {
  request: {
    ...{ id: '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c', flow: 'employment_contract' },
    ...{ basis: 'legal-obligation', keepUntil: '2032-11-01T10:00:00.000Z' },
    ...{ documentHash: sha256Hex(DOCUMENT), pages: 1 },
    statements: { employee: 'I accept.' },
  },
  signers: [{ name: 'employee', identityKind: 'email-otp' as const }],
  events,
}

describe('evidenceFileOf', () => {
  test('assembles an evidence file the contract decodes', () => {
    const file = evidenceFileOf(input)
    expect(() => Schema.decodeSync(evidenceFileSchema)(file)).not.toThrow()
    expect(file.head.hash).toBe(events.at(-1)?.hash ?? '')
    expect(file.events.map((event) => event.type)).toEqual([
      'sent',
      'signed',
      'completed',
      'erased',
    ])
  })

  test('carries the contact commitment the chain recorded and the erasure', () => {
    const [signer] = evidenceFileOf(input).signers
    expect(signer?.contactCommitment).toBe('e'.repeat(64))
    expect(signer?.erased).toBe(true)
  })

  test('fingerprints the statements of a request that froze no document', () => {
    const file = evidenceFileOf({
      ...input,
      request: { ...input.request, documentHash: undefined },
    })
    expect(file.document.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(file.document.hash).not.toBe(sha256Hex(DOCUMENT))
  })
})

describe('exportManifestOf', () => {
  test('bundles the evidence with each file hashed, and the bundle verifies', () => {
    const manifest = exportManifestOf(evidenceFileOf(input), [
      { path: 'frozen.pdf', role: 'frozen-document', bytes: DOCUMENT },
    ])
    expect(manifest.files[0]?.sha256).toBe(sha256Hex(DOCUMENT))
    expect(verifySignatureExport(JSON.parse(JSON.stringify(manifest))).valid).toBe(true)
  })
})
