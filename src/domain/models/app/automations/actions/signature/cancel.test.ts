/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SignatureCancelActionSchema } from './cancel'

describe('SignatureCancelActionSchema', () => {
  test('takes the flow, an optional record id and an optional reason', () => {
    const step = Schema.decodeSync(SignatureCancelActionSchema)({
      name: 'withdraw',
      type: 'signature',
      operator: 'cancel',
      props: { flow: 'employment_contract', reason: 'The offer was withdrawn.' },
    })
    expect(step.props.reason).toBe('The offer was withdrawn.')
  })

  test('refuses a step that names no flow', () => {
    expect(() =>
      Schema.decodeUnknownSync(SignatureCancelActionSchema)({
        name: 'withdraw',
        type: 'signature',
        operator: 'cancel',
        props: { reason: 'The offer was withdrawn.' },
      })
    ).toThrow()
  })

  test('refuses another signature operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(SignatureCancelActionSchema)({
        name: 'withdraw',
        type: 'signature',
        operator: 'send',
        props: { flow: 'employment_contract' },
      })
    ).toThrow()
  })
})
