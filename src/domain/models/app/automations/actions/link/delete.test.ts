/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LinkDeleteActionSchema } from './delete'

describe('LinkDeleteActionSchema', () => {
  test('should accept a delete naming a slug', () => {
    const input = { name: 'kill', type: 'link', operator: 'delete', props: { slug: 'temp' } }
    const result = Schema.decodeUnknownSync(LinkDeleteActionSchema)(input)
    expect(result.operator).toBe('delete')
    expect(result.props.slug).toBe('temp')
  })

  test('should accept a templated slug', () => {
    const input = {
      name: 'kill',
      type: 'link',
      operator: 'delete',
      props: { slug: 'product-{{trigger.record.handle}}' },
    }
    expect(Schema.decodeUnknownSync(LinkDeleteActionSchema)(input).props.slug).toBe(
      'product-{{trigger.record.handle}}'
    )
  })

  test('should reject a delete with no slug', () => {
    const input = { name: 'kill', type: 'link', operator: 'delete', props: {} }
    expect(() => Schema.decodeUnknownSync(LinkDeleteActionSchema)(input)).toThrow()
  })

  test('should drop a destination rather than silently honouring it', () => {
    // Retiring a link has nothing to configure, so a `destination` here would
    // read as a re-point that never happens. A bare decode STRIPS it (Effect's
    // default is to ignore excess properties, not to fail) — what refuses it is
    // the config boundary, which decodes with `onExcessProperty: 'error'`, so
    // `sovrium validate` names the stray key rather than swallowing it.
    // Asserted here as a strip, because that is what this schema alone does.
    const input = {
      name: 'kill',
      type: 'link',
      operator: 'delete',
      props: { slug: 'temp', destination: 'https://example.com/elsewhere' },
    }
    const result = Schema.decodeUnknownSync(LinkDeleteActionSchema)(input)
    expect(result.props).toEqual({ slug: 'temp' })
  })
})
