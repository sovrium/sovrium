/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSenderVerified } from './email-sender-verification-service'

const OURS = 'mx.atelier.example'

const withResults = (...results: readonly string[]) => ({
  headers: results.map((value) => ({ key: 'authentication-results', value })),
  from: { address: 'camille@client.example', name: '' },
})

describe('isSenderVerified', () => {
  test("verifies a DMARC pass for the sender's domain under the operator's name", () => {
    expect(
      isSenderVerified(
        withResults(`${OURS}; spf=pass; dkim=pass; dmarc=pass header.from=client.example`),
        OURS
      )
    ).toBe(true)
    expect(
      isSenderVerified(
        withResults(`MX.Atelier.example 1; dmarc=pass (p=reject) header.from=Client.example`),
        OURS
      )
    ).toBe(true)
  })

  test('never without an authserv-id', () => {
    expect(
      isSenderVerified(withResults(`${OURS}; dmarc=pass header.from=client.example`), undefined)
    ).toBe(false)
  })

  test('never for a result written under another name', () => {
    expect(
      isSenderVerified(
        withResults('mx.attacker.example; dmarc=pass header.from=client.example'),
        OURS
      )
    ).toBe(false)
  })

  test('reads only the topmost header under the name', () => {
    expect(
      isSenderVerified(
        withResults(
          `${OURS}; dmarc=fail header.from=client.example`,
          `${OURS}; dmarc=pass header.from=client.example`
        ),
        OURS
      )
    ).toBe(false)
  })

  test('never for a pass for another domain, nor any other result', () => {
    expect(
      isSenderVerified(withResults(`${OURS}; dmarc=pass header.from=attacker.example`), OURS)
    ).toBe(false)
    expect(
      isSenderVerified(withResults(`${OURS}; dmarc=none header.from=client.example`), OURS)
    ).toBe(false)
    expect(isSenderVerified(withResults(), OURS)).toBe(false)
  })
})
