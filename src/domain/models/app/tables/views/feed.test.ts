/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ViewFeedSchema } from './feed'
import { ViewSchema } from './view'

const feed = (value: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(ViewFeedSchema)({
    readAs: 'feeds@acme.example',
    key: '$env.REGISTRATIONS_FEED_KEY',
    ...value,
  })

describe('ViewFeedSchema', () => {
  test('accepts an account, a key from the environment and its formats', () => {
    expect(feed({})._tag).toBe('Success')
    expect(feed({ formats: ['csv', 'xlsx'] })._tag).toBe('Success')
  })

  test('refuses a literal key and a templated or malformed readAs', () => {
    expect(feed({ key: 'a-literal-key-committed-to-git-0000' })._tag).toBe('Failure')
    expect(feed({ readAs: '{{trigger.data.email}}' })._tag).toBe('Failure')
    expect(feed({ readAs: 'feeds' })._tag).toBe('Failure')
  })

  test('refuses an empty, unknown or repeated format', () => {
    expect(feed({ formats: [] })._tag).toBe('Failure')
    expect(feed({ formats: ['pdf'] })._tag).toBe('Failure')
    expect(feed({ formats: ['csv', 'csv'] })._tag).toBe('Failure')
  })

  test('is accepted on a view', () => {
    expect(
      Schema.decodeResult(ViewSchema)({
        id: 'everyone',
        name: 'Everyone',
        feed: { readAs: 'feeds@acme.example', key: '$env.REGISTRATIONS_FEED_KEY' },
      })._tag
    ).toBe('Success')
  })
})

describe('ViewFeedSchema readAs length', () => {
  test('refuses a readAs longer than an address can be, with the readAs message', () => {
    expect(feed({ readAs: `${'a'.repeat(250)}@example.org` })._tag).toBe('Failure')
    expect(feed({ readAs: 'feeds@{{acme}}.example' })._tag).toBe('Failure')
  })
})
