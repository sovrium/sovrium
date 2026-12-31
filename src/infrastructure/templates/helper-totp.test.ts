/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { totpAt, totpHelper } from './helper-totp'

/** RFC 6238, appendix B: the SHA-1 secret "12345678901234567890" in base32. */
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'

describe('totpAt', () => {
  test('matches the RFC 6238 SHA-1 test vectors (last six digits)', () => {
    expect(totpAt(RFC_SECRET, 59)).toBe('287082')
    expect(totpAt(RFC_SECRET, 1_111_111_109)).toBe('081804')
    expect(totpAt(RFC_SECRET, 1_234_567_890)).toBe('005924')
    expect(totpAt(RFC_SECRET, 2_000_000_000)).toBe('279037')
  })

  test('reads the secret in any case, with spaces', () => {
    expect(totpAt('gezd gnbv gy3t qojq gezd gnbv gy3t qojq', 59)).toBe('287082')
  })

  test('renders nothing for a malformed secret', () => {
    expect(totpAt('not base32!', 59)).toBe('')
    expect(totpAt('', 59)).toBe('')
  })
})

describe('totpHelper', () => {
  test('answers six digits now', () => {
    expect(totpHelper(RFC_SECRET)).toMatch(/^\d{6}$/)
  })
})
