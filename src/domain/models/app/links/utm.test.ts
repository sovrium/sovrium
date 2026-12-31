/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LinkUtmSchema } from './utm'

const decode = Schema.decodeUnknownSync(LinkUtmSchema)

describe('LinkUtmSchema', () => {
  describe('Valid campaign blocks', () => {
    test('should accept the full five-parameter set', () => {
      const utm = {
        source: 'linkedin',
        medium: 'social',
        campaign: 'spring-launch',
        content: 'variant-a',
        term: 'crm',
      }
      expect(decode(utm)).toEqual(utm)
    })

    test('should accept a single parameter', () => {
      // GIVEN: most links declare only a source. Requiring the full set would
      // make the common case verbose for no benefit.
      expect(decode({ source: 'newsletter' })).toEqual({ source: 'newsletter' })
    })
  })

  describe('Invalid campaign blocks', () => {
    test('should reject an empty block rather than silently doing nothing', () => {
      // GIVEN: `utm: {}` reads as "this link is tagged" but appends nothing.
      // Rejecting it means the author learns at `sovrium validate` instead of
      // discovering an untagged link in the campaign report weeks later.
      expect(() => decode({})).toThrow(/declares no parameters/)
    })

    test('should reject a block whose only parameter is explicitly undefined', () => {
      // GIVEN: the same failure written the other way round
      expect(() => decode({ source: undefined })).toThrow(/declares no parameters/)
    })

    test('should reject an empty-string parameter', () => {
      expect(() => decode({ source: '' })).toThrow()
    })

    test('should reject a parameter over 200 characters', () => {
      expect(() => decode({ campaign: 'x'.repeat(201) })).toThrow()
    })
  })
})
