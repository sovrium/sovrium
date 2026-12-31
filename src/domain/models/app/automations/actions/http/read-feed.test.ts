/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { HttpReadFeedActionSchema } from './read-feed'

const feedStep = (props: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(HttpReadFeedActionSchema)({
    name: 'readNews',
    type: 'http',
    operator: 'readFeed',
    props: { url: 'https://www.example.org/feed.xml', ...props },
  })

describe('HttpReadFeedActionSchema', () => {
  test('accepts a feed address alone, and with every bound', () => {
    expect(feedStep({})._tag).toBe('Success')
    expect(feedStep({ maxItems: 1000, maxBytes: 5_242_880, timeout: 60_000 })._tag).toBe('Success')
  })

  test.each([
    { maxItems: 0 },
    { maxItems: 1001 },
    { maxItems: 2.5 },
    { maxBytes: 1023 },
    { maxBytes: 5_242_881 },
    { timeout: 999 },
    { timeout: 60_001 },
  ])('refuses a bound out of range: %j', (props) => {
    expect(feedStep(props)._tag).toBe('Failure')
  })

  test('refuses a step without a url', () => {
    expect(
      Schema.decodeUnknownResult(HttpReadFeedActionSchema)(
        JSON.parse('{"name":"readNews","type":"http","operator":"readFeed","props":{}}')
      )._tag
    ).toBe('Failure')
  })
})
