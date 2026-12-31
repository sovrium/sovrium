/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION } from '@/domain/models/api/signatures/export'
import {
  chainEventsAfter,
  contactCommitmentValue,
  emptyChainHead,
  sha256Hex,
  subjectCommitment,
} from './signature-evidence-chain-service'
import { verifySignatureExport } from './signature-export-verification-service'

const AT = '2026-11-03T10:00:00.000Z'
const SALT = 'c'.repeat(32)
const DOCUMENT = Buffer.from('%PDF-1.7 the frozen contract')
const SIGNED = Buffer.from('%PDF-1.7 the frozen contract, signed')
const MARK = Buffer.from('a mark')
const DOCUMENT_HASH = sha256Hex(DOCUMENT)
const CONTACT = subjectCommitment(
  'contact',
  contactCommitmentValue({ email: 'ada@example.com' }),
  SALT
)

const REQUEST_ID = '0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c'

const file = (path: string, role: string, bytes: Buffer) => ({
  ...{ path, role, sha256: sha256Hex(bytes) },
  contentBase64: bytes.toString('base64'),
})

/** A completed two-step request: sent, signed by the employee, completed. */
const exportOf = (options: { readonly erased?: boolean } = {}) => {
  const events = chainEventsAfter(emptyChainHead(REQUEST_ID), [
    { type: 'sent', at: AT, data: { signers: 1 } },
    {
      ...{ type: 'signed', at: AT, signer: 'employee' },
      data: { documentHash: DOCUMENT_HASH, markSha256: sha256Hex(MARK), commitments: {} },
    },
    { type: 'completed', at: AT, data: { signedDocumentSha256: sha256Hex(SIGNED) } },
    ...(options.erased === true
      ? [{ type: 'erased' as const, at: AT, signer: 'employee', data: {} }]
      : []),
  ]).map(({ event }) => event)
  return {
    ...{ format: EXPORT_FORMAT, version: EXPORT_FORMAT_VERSION },
    evidence: {
      version: 1,
      request: {
        ...{ id: REQUEST_ID, flow: 'employment_contract' },
        ...{ basis: 'legal-obligation', keepUntil: '2032-11-01T10:00:00.000Z' },
      },
      document: { algorithm: 'sha-256', hash: DOCUMENT_HASH, pages: 2 },
      statements: { employee: 'I accept the contract.' },
      signers: [
        {
          ...{ name: 'employee', identity: { kind: 'email-otp' } },
          ...{ contactCommitment: CONTACT, erased: options.erased === true },
        },
      ],
      events,
      head: { hash: events.at(-1)?.hash },
    },
    files: [
      file('frozen.pdf', 'frozen-document', DOCUMENT),
      file('signed.pdf', 'signed-document', SIGNED),
      file('employee.png', 'mark', MARK),
    ],
  }
}

const outcome = (report: ReturnType<typeof verifySignatureExport>, check: string) =>
  report.checks.find((line) => line.check === check)?.outcome

describe('verifySignatureExport', () => {
  test('passes an untouched export, seal and timestamp absent', () => {
    const report = verifySignatureExport(exportOf())
    expect(report.valid).toBe(true)
    expect(report.events).toBe(3)
    expect(report.checks.map((line) => [line.check, line.outcome])).toEqual([
      ['manifest', 'pass'],
      ['files', 'pass'],
      ['chain', 'pass'],
      ['document', 'pass'],
      ['signatures', 'pass'],
      ['seal', 'absent'],
      ['timestamp', 'absent'],
    ])
  })

  test('fails the files check when one byte of the signed document changes', () => {
    const bundle = exportOf()
    const bytes = Buffer.from(bundle.files[1]!.contentBase64, 'base64')
    bytes[bytes.length - 2] = (bytes[bytes.length - 2] ?? 0) ^ 0xff
    const altered = {
      ...bundle,
      files: bundle.files.map((entry, index) =>
        index === 1 ? { ...entry, contentBase64: bytes.toString('base64') } : entry
      ),
    }
    const report = verifySignatureExport(altered)
    expect(report.valid).toBe(false)
    expect(outcome(report, 'files')).toBe('fail')
  })

  test('fails the files check when the signed document is swapped, digest and all', () => {
    const bundle = exportOf()
    const altered = {
      ...bundle,
      files: bundle.files.map((entry, index) =>
        index === 1 ? file('signed.pdf', 'signed-document', Buffer.from('%PDF another')) : entry
      ),
    }
    const report = verifySignatureExport(altered)
    expect(outcome(report, 'files')).toBe('fail')
    expect(report.checks.find((line) => line.check === 'files')?.detail).toMatch(/not the file/)
  })

  test('fails the chain check when an event is backdated in the copy', () => {
    const bundle = exportOf()
    const events = bundle.evidence.events.map((event) =>
      event.type === 'signed' ? { ...event, at: '2026-01-01T09:00:00.000Z' } : event
    )
    const report = verifySignatureExport({ ...bundle, evidence: { ...bundle.evidence, events } })
    expect(report.valid).toBe(false)
    expect(outcome(report, 'chain')).toBe('fail')
  })

  test('fails the document check when the frozen document is swapped, digest and all', () => {
    const bundle = exportOf()
    const other = file('frozen.pdf', 'frozen-document', Buffer.from('%PDF-1.7 another contract'))
    const report = verifySignatureExport({
      ...bundle,
      files: [other, ...bundle.files.slice(1)],
    })
    // The chain recorded the frozen document's digest, so the swap fails the files check too.
    expect(outcome(report, 'files')).toBe('fail')
    expect(outcome(report, 'document')).toBe('fail')
  })

  test('fails the document check when the frozen document is dropped from a document request', () => {
    const bundle = exportOf()
    const report = verifySignatureExport({ ...bundle, files: bundle.files.slice(1) })
    expect(outcome(report, 'document')).toBe('fail')
  })

  test('reports the document absent for a signature given on a statement only', () => {
    const bundle = exportOf()
    const events = chainEventsAfter(emptyChainHead(REQUEST_ID), [
      { type: 'signed', at: AT, signer: 'employee', data: { method: 'typed' } },
    ]).map(({ event }) => event)
    const report = verifySignatureExport({
      ...bundle,
      evidence: { ...bundle.evidence, events, head: { hash: events.at(-1)?.hash } },
      files: [],
    })
    expect(outcome(report, 'document')).toBe('absent')
    expect(report.valid).toBe(true)
  })

  test('fails the signatures check when a mark is dropped', () => {
    const bundle = exportOf()
    const report = verifySignatureExport({ ...bundle, files: bundle.files.slice(0, 2) })
    expect(outcome(report, 'signatures')).toBe('fail')
  })

  test('counts erasures, and an erased export still verifies', () => {
    const report = verifySignatureExport(exportOf({ erased: true }))
    expect(report.valid).toBe(true)
    expect(report.erasures).toBe(1)
  })

  test('opens a commitment with the value and salt a reader holds, and fails a wrong one', () => {
    const right = {
      ...{ signer: 'employee', field: 'contact', salt: SALT },
      value: contactCommitmentValue({ email: 'ada@example.com' }),
    }
    expect(verifySignatureExport(exportOf(), [right]).valid).toBe(true)
    const wrong = { ...right, value: contactCommitmentValue({ email: 'eve@example.com' }) }
    expect(outcome(verifySignatureExport(exportOf(), [wrong]), 'signatures')).toBe('fail')
  })

  test('fails a seal it cannot check instead of passing it', () => {
    const bundle = exportOf()
    const sealed = {
      ...bundle,
      evidence: { ...bundle.evidence, seal: { level: 'B-B', certificateSha256: 'd'.repeat(64) } },
    }
    expect(outcome(verifySignatureExport(sealed), 'seal')).toBe('fail')
  })

  test('refuses, without throwing, an export whose event details nest without end', () => {
    const hostile = exportOf()
    const deep = Array.from({ length: 50_000 }).reduce<unknown>((inner) => [inner], [])
    const events = hostile.evidence.events.map((event, index) =>
      index === 0 ? { ...event, data: { deep } } : event
    )
    const report = verifySignatureExport({ ...hostile, evidence: { ...hostile.evidence, events } })
    expect(report.valid).toBe(false)
    expect(outcome(report, 'manifest')).toBe('fail')
  })

  test('fails the manifest check for a document that is not an export', () => {
    const report = verifySignatureExport({ format: 'something-else' })
    expect(report.valid).toBe(false)
    expect(outcome(report, 'manifest')).toBe('fail')
    expect(report.checks).toHaveLength(7)
  })
})
