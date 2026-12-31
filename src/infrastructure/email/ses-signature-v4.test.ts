/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { signSigV4, toAmzDate } from './ses-signature-v4'

/** AWS's Signature Version 4 test suite credentials and instant (`get-vanilla`). */
const CREDENTIALS = {
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  service: 'service',
}
const INSTANT = Date.UTC(2015, 7, 30, 12, 36, 0)

const signBody = (body: string): string | undefined =>
  signSigV4(
    {
      method: 'POST',
      url: new URL('https://email.eu-west-3.amazonaws.com/v2'),
      headers: {},
      body,
    },
    CREDENTIALS,
    INSTANT
  )['authorization']

describe('toAmzDate', () => {
  test('writes the ISO 8601 basic form', () => {
    expect(toAmzDate(INSTANT)).toBe('20150830T123600Z')
  })
})

describe('signSigV4', () => {
  test("matches AWS's published get-vanilla signature", () => {
    const headers = signSigV4(
      { method: 'GET', url: new URL('https://example.amazonaws.com/'), headers: {}, body: '' },
      CREDENTIALS,
      INSTANT
    )
    expect(headers['x-amz-date']).toBe('20150830T123600Z')
    expect(headers['authorization']).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31'
    )
  })

  test('signs the extra headers and keeps them in the result, never the secret', () => {
    const headers = signSigV4(
      {
        method: 'POST',
        url: new URL('http://localhost:4300/ses/v2/email/outbound-emails'),
        headers: { 'content-type': 'application/json' },
        body: '{}',
      },
      { ...CREDENTIALS, service: 'ses' },
      INSTANT
    )
    expect(headers['content-type']).toBe('application/json')
    expect(headers['authorization']).toContain('SignedHeaders=content-type;host;x-amz-date')
    expect(headers['authorization']).not.toContain(CREDENTIALS.secretAccessKey)
  })

  test('changes the signature when a single body byte changes', () => {
    expect(signBody('{"a":1}')).not.toBe(signBody('{"a":2}'))
  })
})
