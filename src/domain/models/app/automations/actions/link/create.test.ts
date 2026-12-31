/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LinkCreateActionSchema } from './create'

describe('LinkCreateActionSchema', () => {
  test('should accept a minimal create action', () => {
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'create',
      props: { slug: 'temp', destination: 'https://example.com/temp' },
    }
    const result = Schema.decodeUnknownSync(LinkCreateActionSchema)(input)
    expect(result.type).toBe('link')
    expect(result.operator).toBe('create')
    expect(result.props.slug).toBe('temp')
    expect(result.props.destination).toBe('https://example.com/temp')
  })

  test('should accept templates in every string prop', () => {
    // Templating is the reason the action exists — a static destination could
    // have been a config-declared link and would have needed no action at all.
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'create',
      props: {
        slug: 'product-{{trigger.record.handle}}',
        destination: 'https://example.com/products/{{trigger.record.handle}}',
        title: '{{trigger.record.name}} — launch',
        tags: ['{{trigger.record.category}}'],
        notes: 'Minted by {{trigger.record.owner}}',
        utm: { source: 'newsletter', medium: 'email', campaign: '{{trigger.record.campaign}}' },
      },
    }
    const result = Schema.decodeUnknownSync(LinkCreateActionSchema)(input)
    expect(result.props.title).toBe('{{trigger.record.name}} — launch')
    expect(result.props.utm?.campaign).toBe('{{trigger.record.campaign}}')
    expect(result.props.tags).toEqual(['{{trigger.record.category}}'])
  })

  test('should carry continueOnError from the shared base fields', () => {
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'create',
      continueOnError: true,
      props: { slug: 'temp', destination: 'https://example.com/temp' },
    }
    expect(Schema.decodeUnknownSync(LinkCreateActionSchema)(input).continueOnError).toBe(true)
  })

  test('should reject a create with no slug', () => {
    // Deliberately required: `POST /api/admin/links` requires one too, so an
    // "omit to generate" surface would be a promise only this path keeps.
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'create',
      props: { destination: 'https://example.com/temp' },
    }
    expect(() => Schema.decodeUnknownSync(LinkCreateActionSchema)(input)).toThrow()
  })

  test('should reject a create with no destination', () => {
    const input = { name: 'mint', type: 'link', operator: 'create', props: { slug: 'temp' } }
    expect(() => Schema.decodeUnknownSync(LinkCreateActionSchema)(input)).toThrow()
  })

  test('should reject an empty utm block', () => {
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'create',
      props: { slug: 'temp', destination: 'https://example.com/temp', utm: {} },
    }
    expect(() => Schema.decodeUnknownSync(LinkCreateActionSchema)(input)).toThrow()
  })

  test('should reject the update operator', () => {
    const input = {
      name: 'mint',
      type: 'link',
      operator: 'update',
      props: { slug: 'temp', destination: 'https://example.com/temp' },
    }
    expect(() => Schema.decodeUnknownSync(LinkCreateActionSchema)(input)).toThrow()
  })
})
