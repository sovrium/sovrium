/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  SIGNING_NOT_FOUND_BODY,
  signatureErrorResponseSchema,
  signingNotFoundResponseSchema,
} from './error'

describe('signing refusals', () => {
  test('the uniform not-found body matches its schema', () => {
    expect(Schema.decodeSync(signingNotFoundResponseSchema)(SIGNING_NOT_FOUND_BODY)).toEqual(
      SIGNING_NOT_FOUND_BODY
    )
  })

  test('a named refusal carries one of the listed codes', () => {
    expect(
      Schema.decodeSync(signatureErrorResponseSchema)({
        success: false,
        code: 'STATEMENT_CHANGED',
        message: 'The statement changed; reload the page.',
      }).code
    ).toBe('STATEMENT_CHANGED')
    expect(
      Schema.decodeSync(signatureErrorResponseSchema)({
        success: false,
        code: 'SMS_UNAVAILABLE',
        message: 'The text message could not be sent: ask again in a minute',
      }).code
    ).toBe('SMS_UNAVAILABLE')
    expect(() =>
      Schema.decodeUnknownSync(signatureErrorResponseSchema)({
        success: false,
        code: 'TOKEN_EXPIRED',
        message: 'x',
      })
    ).toThrow()
  })
})
