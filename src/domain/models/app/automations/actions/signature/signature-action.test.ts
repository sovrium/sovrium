/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignatureActionSchema } from './signature-action'

const decode = (value: unknown) => Schema.decodeUnknownSync(SignatureActionSchema)(value)

describe('SignatureActionSchema', () => {
  test('accepts a send and a cancel step', () => {
    expect(
      decode({ name: 'send', type: 'signature', operator: 'send', props: { flow: 'nda' } }).operator
    ).toBe('send')
    expect(
      decode({
        name: 'stop',
        type: 'signature',
        operator: 'cancel',
        props: { flow: 'nda', reason: 'Terms changed' },
      }).operator
    ).toBe('cancel')
  })

  test('refuses an operator the family does not have', () => {
    expect(() =>
      decode({ name: 'sign', type: 'signature', operator: 'sign', props: { flow: 'nda' } })
    ).toThrow()
  })
})
