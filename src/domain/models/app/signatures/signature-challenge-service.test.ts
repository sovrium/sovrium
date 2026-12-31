/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  challengeOpenToTry,
  codeIssueRefusal,
  isSignatureCodeShaped,
  maskedEmailAddress,
  maskedPhoneNumber,
  MAX_SIGNATURE_CODE_ATTEMPTS,
  SIGNATURE_CODE_SPACE,
  signatureCodeHmac,
  signatureCodeMail,
  signatureCodeMatches,
  signatureCodeOf,
  signatureCodeText,
  tryOutcome,
} from './signature-challenge-service'

const SECRET = 'a-signing-code-secret-of-forty-characters'
const BINDING = { requestId: 'r-1', signerId: 's-1', challengeId: 'c-1', code: '042917' }

describe('signatureCodeHmac', () => {
  test('binds the request, the signer, the challenge and the code', () => {
    const stored = signatureCodeHmac(SECRET, BINDING)
    expect(stored).toMatch(/^[0-9a-f]{64}$/)
    expect(stored).not.toContain(BINDING.code)
    expect(signatureCodeMatches(SECRET, BINDING, stored)).toBe(true)
    expect(signatureCodeMatches(SECRET, { ...BINDING, code: '042918' }, stored)).toBe(false)
    expect(signatureCodeMatches(SECRET, { ...BINDING, requestId: 'r-2' }, stored)).toBe(false)
    expect(signatureCodeMatches(SECRET, { ...BINDING, signerId: 's-2' }, stored)).toBe(false)
    expect(signatureCodeMatches(SECRET, { ...BINDING, challengeId: 'c-2' }, stored)).toBe(false)
    expect(signatureCodeMatches(`${SECRET}x`, BINDING, stored)).toBe(false)
  })

  test('a stored value of another length never matches', () => {
    expect(signatureCodeMatches(SECRET, BINDING, 'short')).toBe(false)
  })
})

describe('signatureCodeOf', () => {
  test('six digits, zero-padded', () => {
    expect(signatureCodeOf(0)).toBe('000000')
    expect(signatureCodeOf(7)).toBe('000007')
    expect(signatureCodeOf(SIGNATURE_CODE_SPACE - 1)).toBe('999999')
    expect(isSignatureCodeShaped(signatureCodeOf(123) ?? '')).toBe(true)
  })

  test('refuses a value outside the code space instead of folding it in', () => {
    expect(signatureCodeOf(SIGNATURE_CODE_SPACE)).toBeUndefined()
    expect(signatureCodeOf(4_294_967_295)).toBeUndefined()
    expect(signatureCodeOf(-1)).toBeUndefined()
    expect(signatureCodeOf(1.5)).toBeUndefined()
    expect(signatureCodeOf(Number.NaN)).toBeUndefined()
  })

  test('the shape of a code is six digits', () => {
    expect(isSignatureCodeShaped('12345')).toBe(false)
    expect(isSignatureCodeShaped('12345a')).toBe(false)
    expect(isSignatureCodeShaped('123456')).toBe(true)
  })
})

describe('maskedEmailAddress', () => {
  test('keeps the first character and the domain', () => {
    expect(maskedEmailAddress('ada@example.com')).toBe('a•••@example.com')
    expect(maskedEmailAddress('not-an-address')).toBe('•••')
  })
})

describe('codeIssueRefusal', () => {
  const now = 1_000_000_000
  const fresh = { issued: 0, attempts: 0 }

  test('a first code is sent', () => {
    expect(codeIssueRefusal({ standing: fresh, sentFromAddress: 0, nowMs: now })).toBeUndefined()
  })

  test('a locked signer is refused before any other rule', () => {
    const standing = { issued: 3, lastIssuedAtMs: now, attempts: MAX_SIGNATURE_CODE_ATTEMPTS }
    expect(codeIssueRefusal({ standing, sentFromAddress: 10, nowMs: now })).toBe(
      'TOO_MANY_CODE_ATTEMPTS'
    )
  })

  test('a new code waits a minute', () => {
    const standing = { issued: 1, lastIssuedAtMs: now - 59_999, attempts: 0 }
    expect(codeIssueRefusal({ standing, sentFromAddress: 1, nowMs: now })).toBe('RESEND_TOO_SOON')
    expect(codeIssueRefusal({ standing, sentFromAddress: 1, nowMs: now + 1 })).toBeUndefined()
  })

  test('three codes per signer, ten per address', () => {
    const third = { issued: 3, lastIssuedAtMs: now - 120_000, attempts: 0 }
    expect(codeIssueRefusal({ standing: third, sentFromAddress: 3, nowMs: now })).toBe(
      'TOO_MANY_CODES_SENT'
    )
    expect(codeIssueRefusal({ standing: fresh, sentFromAddress: 10, nowMs: now })).toBe(
      'TOO_MANY_CODES_SENT'
    )
    expect(codeIssueRefusal({ standing: fresh, sentFromAddress: 9, nowMs: now })).toBeUndefined()
  })
})

describe('challengeOpenToTry', () => {
  const challenge = { signerId: 's-1', expiresAtMs: 2000, consumed: false, documentHash: 'h0' }
  const base = { challenge, signerId: 's-1', documentHash: 'h0', nowMs: 1000 }

  test('an open challenge of this signer and document', () => {
    expect(challengeOpenToTry(base)).toBe('open')
  })

  test('unknown, another signer, used or another document are invalid', () => {
    expect(challengeOpenToTry({ ...base, challenge: undefined })).toBe('CODE_INVALID')
    expect(challengeOpenToTry({ ...base, signerId: 's-2' })).toBe('CODE_INVALID')
    expect(challengeOpenToTry({ ...base, challenge: { ...challenge, consumed: true } })).toBe(
      'CODE_INVALID'
    )
    expect(challengeOpenToTry({ ...base, documentHash: 'h1' })).toBe('CODE_INVALID')
  })

  test('expired at its deadline', () => {
    expect(challengeOpenToTry({ ...base, nowMs: 2000 })).toBe('CODE_EXPIRED')
  })
})

describe('tryOutcome', () => {
  test('the fifth wrong code locks, a right code before it verifies', () => {
    expect(tryOutcome({ attemptsWithThisOne: 4, matches: false })).toBe('CODE_INVALID')
    expect(tryOutcome({ attemptsWithThisOne: 5, matches: false })).toBe('TOO_MANY_CODE_ATTEMPTS')
    expect(tryOutcome({ attemptsWithThisOne: 5, matches: true })).toBe('verified')
    expect(tryOutcome({ attemptsWithThisOne: 6, matches: true })).toBe('TOO_MANY_CODE_ATTEMPTS')
  })
})

describe('signatureCodeMail', () => {
  test('carries the code in the body only', () => {
    const mail = signatureCodeMail({ appName: 'HR', displayName: '', code: '042917' })
    expect(mail.subject).not.toContain('042917')
    expect(mail.text).toContain('042917')
    expect(mail.html).toContain('042917')
  })
})

describe('maskedPhoneNumber', () => {
  test('shows the country prefix and the last two digits only', () => {
    expect(maskedPhoneNumber('+33639985678')).toBe('+33 •• •• •• •• 78')
  })

  test('hides a number too short to mask', () => {
    expect(maskedPhoneNumber('+3312')).toBe('•••')
  })
})

describe('signatureCodeText', () => {
  test('carries the app, the code and its validity, nothing about the document', () => {
    const text = signatureCodeText({ appName: 'HR', code: '042917' })
    expect(text).toBe('HR: your signing code is 042917. It is valid 10 minutes. Never share it.')
  })
})
