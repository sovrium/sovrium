/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LinkUpdateActionSchema } from './update'

describe('LinkUpdateActionSchema', () => {
  test('should accept an update naming only the slug and one field', () => {
    // The sparse shape is the contract: every prop left out is left alone, so
    // re-pointing a link must not require restating its title.
    const input = {
      name: 'move',
      type: 'link',
      operator: 'update',
      props: { slug: 'fixed', destination: 'https://example.com/after' },
    }
    const result = Schema.decodeUnknownSync(LinkUpdateActionSchema)(input)
    expect(result.props.slug).toBe('fixed')
    expect(result.props.destination).toBe('https://example.com/after')
    expect(result.props.title).toBeUndefined()
  })

  test('should accept null on title as an instruction to clear it', () => {
    const input = {
      name: 'move',
      type: 'link',
      operator: 'update',
      props: { slug: 'fixed', title: null },
    }
    const result = Schema.decodeUnknownSync(LinkUpdateActionSchema)(input)
    expect(result.props.title).toBe(null)
  })

  test('should accept a sparse utm patch', () => {
    const input = {
      name: 'move',
      type: 'link',
      operator: 'update',
      props: { slug: 'fixed', utm: { campaign: 'relaunch' } },
    }
    const result = Schema.decodeUnknownSync(LinkUpdateActionSchema)(input)
    expect(result.props.utm?.campaign).toBe('relaunch')
    expect(result.props.utm?.source).toBeUndefined()
  })

  test('should accept an update naming only the slug', () => {
    // A no-op edit is not an error: the shared write path merges nothing and
    // returns the row unchanged.
    const input = { name: 'move', type: 'link', operator: 'update', props: { slug: 'fixed' } }
    expect(Schema.decodeUnknownSync(LinkUpdateActionSchema)(input).props.slug).toBe('fixed')
  })

  test('should reject an update with no slug', () => {
    const input = {
      name: 'move',
      type: 'link',
      operator: 'update',
      props: { destination: 'https://example.com/after' },
    }
    expect(() => Schema.decodeUnknownSync(LinkUpdateActionSchema)(input)).toThrow()
  })

  test('should reject an empty utm patch', () => {
    const input = {
      name: 'move',
      type: 'link',
      operator: 'update',
      props: { slug: 'fixed', utm: {} },
    }
    expect(() => Schema.decodeUnknownSync(LinkUpdateActionSchema)(input)).toThrow()
  })
})
