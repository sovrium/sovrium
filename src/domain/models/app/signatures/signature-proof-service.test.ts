/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  completedSignersOf,
  markContents,
  markLines,
  printableText,
  proofLines,
  type ProofInput,
} from './signature-proof-service'

/** Latin-1 and nothing else: a stand-in for the base font's coverage. */
const latin1 = (codePoint: number) => codePoint >= 0x20 && codePoint <= 0xff

const AT = '2026-11-03T10:15:30.123Z'

describe('printableText', () => {
  test('prints a character the font cannot draw as its code point', () => {
    expect(printableText('Ada Lovelace 李', latin1)).toBe('Ada Lovelace U+674E')
  })

  test('spells a code point past the basic plane in full', () => {
    expect(printableText('ok 😀', latin1)).toBe('ok U+1F600')
  })

  test('turns line breaks and tabs into spaces', () => {
    expect(printableText('a\nb\tc', latin1)).toBe('a b c')
  })

  test('keeps markup and PDF syntax as the characters they are', () => {
    const hostile = '<script>alert(1)</script> Offer) Tj /JS (x'
    expect(printableText(hostile, latin1)).toBe(hostile)
  })
})

describe('marks', () => {
  test('the stamp text names the signer and her instant exactly', () => {
    expect(markContents('Ada Lovelace 李', AT)).toBe(`Signed by Ada Lovelace 李 on ${AT}`)
  })

  test('a typed mark draws the name, then the signing day', () => {
    expect(markLines('Ada Lovelace', AT)).toEqual(['Ada Lovelace', 'Signed 2026-11-03'])
  })
})

describe('completedSignersOf', () => {
  test('reads each signer from her signed event, named as she was invited', () => {
    const signers = completedSignersOf({
      events: [
        { type: 'sent', at: AT, data: {} },
        {
          ...{ type: 'signed', at: AT, signer: 'employee' },
          data: { method: 'drawn', identity: 'email-otp', markKey: 'signature-evidence/x.png' },
        },
        { type: 'signed', at: AT, signer: 'manager', data: { method: 'typed' } },
      ],
      displayNames: { employee: 'Ada Lovelace', manager: undefined },
      statements: { employee: 'I accept.', manager: 'I agree.' },
    })
    expect(signers).toEqual([
      {
        ...{ name: 'employee', displayName: 'Ada Lovelace', statement: 'I accept.' },
        ...{ signedAt: AT, method: 'drawn', identityKind: 'email-otp' },
        markKey: 'signature-evidence/x.png',
      },
      {
        ...{ name: 'manager', displayName: 'manager', statement: 'I agree.' },
        ...{ signedAt: AT, method: 'typed', identityKind: 'anonymous', markKey: undefined },
      },
    ])
  })
})

describe('proofLines', () => {
  const input: ProofInput = {
    ...{ appName: 'hr', requestId: 'r-1', flow: 'employment_contract' },
    ...{ documentHash: 'a'.repeat(64), pages: 2, signedDocumentSha256: 'b'.repeat(64) },
    sealed: false,
    signers: [
      {
        ...{ name: 'employee', displayName: 'Ada Lovelace', statement: 'I accept.' },
        ...{ signedAt: AT, method: 'typed', identityKind: 'anonymous' },
      },
    ],
    events: [
      { seq: 1, type: 'sent', at: AT, hash: 'c'.repeat(64) },
      { seq: 2, type: 'signed', at: AT, signer: 'employee', hash: 'd'.repeat(64) },
      { seq: 3, type: 'completed', at: AT, hash: 'e'.repeat(64) },
    ],
    ...{ headHash: 'e'.repeat(64), keepUntil: '2032-11-01T00:00:00.000Z', basis: 'contract' },
  }
  const text = proofLines(input)
    .map((line) => line.text)
    .join('\n')

  test('prints each signer with her statement, instant, method and identification', () => {
    for (const expected of ['Ada Lovelace', 'I accept.', AT, 'typed', 'anonymous']) {
      expect(text).toContain(expected)
    }
  })

  test('prints both fingerprints, every event in order, and the head', () => {
    expect(text).toContain('a'.repeat(64))
    expect(text).toContain('b'.repeat(64))
    const sent = text.indexOf('1. sent')
    const signed = text.indexOf('2. signed')
    const completed = text.indexOf('3. completed')
    expect(sent).toBeGreaterThan(0)
    expect(signed).toBeGreaterThan(sent)
    expect(completed).toBeGreaterThan(signed)
    expect(text.lastIndexOf('e'.repeat(64))).toBeGreaterThan(completed)
  })

  test('says whether the signed document is sealed', () => {
    expect(text).toContain('carries no seal')
    const sealed = proofLines({ ...input, sealed: true })
      .map((line) => line.text)
      .join('\n')
    expect(sealed).toContain('carries the organisation seal')
  })
})
