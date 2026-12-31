/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpActionSchema } from './http-action'
import { HttpReadPageActionSchema } from './read-page'

const decode = Schema.decodeUnknownSync(HttpReadPageActionSchema)

const readPost = (props: Record<string, unknown>) => ({
  name: 'readPost',
  type: 'http',
  operator: 'readPage',
  props: { url: '{{trigger.data.body.link}}', ...props },
})

describe('HttpReadPageActionSchema', () => {
  test('should accept a templated URL with a size bound and a timeout', () => {
    const action = decode(readPost({ maxBytes: 524_288, timeout: 5000 }))
    expect(action.props.maxBytes).toBe(524_288)
    expect(action.props.timeout).toBe(5000)
  })

  test('should refuse a size bound outside 1 KiB to 5 MiB', () => {
    for (const maxBytes of [1023, 5 * 1024 * 1024 + 1]) {
      expect(() => decode(readPost({ maxBytes }))).toThrow()
    }
  })

  test('should refuse a timeout outside 1 to 60 seconds', () => {
    for (const timeout of [999, 60_001]) {
      expect(() => decode(readPost({ timeout }))).toThrow()
    }
  })

  test('should be one operator of the http family', () => {
    expect(Schema.decodeUnknownSync(HttpActionSchema)(readPost({})).operator).toBe('readPage')
  })
})
