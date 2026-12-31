/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerClipboardActionSchema } from './clipboard'

const decode = Schema.decodeUnknownSync(ComputerClipboardActionSchema)

describe('ComputerClipboardActionSchema', () => {
  test('should decode a clipboard step with a templated text', () => {
    const action = decode({
      name: 'copyTracking',
      type: 'computer',
      operator: 'clipboard',
      props: { text: '{{steps.bookParcel.result.trackingNumber}}' },
    })
    expect(action.props.text).toBe('{{steps.bookParcel.result.trackingNumber}}')
  })

  test('should refuse a step with no text, and an empty one', () => {
    expect(() =>
      decode({ name: 'copyTracking', type: 'computer', operator: 'clipboard', props: {} })
    ).toThrow()
    expect(() =>
      decode({ name: 'copyTracking', type: 'computer', operator: 'clipboard', props: { text: '' } })
    ).toThrow()
  })

  test('should load a long written text: its size is measured in bytes when it is sent', () => {
    const text = 'x'.repeat(200_000)
    expect(
      decode({ name: 'copyTracking', type: 'computer', operator: 'clipboard', props: { text } })
        .props.text
    ).toBe(text)
  })
})
