/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { StructuredDataSchema } from './structured-data'

describe('StructuredDataSchema', () => {
  const decode = Schema.decodeUnknownSync(StructuredDataSchema)

  test('should accept empty structured data', () => {
    const result = decode({})
    expect(result).toBeDefined()
  })

  test('should accept structured data with multiple types', () => {
    const result = decode({
      organization: {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: 'Test Org',
      },
      faqPage: {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Q?',
            acceptedAnswer: { '@type': 'Answer', text: 'A.' },
          },
        ],
      },
    })
    expect(result.organization?.name).toBe('Test Org')
    expect(result.faqPage?.mainEntity).toHaveLength(1)
  })
})
