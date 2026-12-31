/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ArticleSchema, BreadcrumbSchema, FaqPageSchema } from './structured-data-content'

describe('ArticleSchema', () => {
  const decode = Schema.decodeUnknownSync(ArticleSchema)

  test('should accept valid article', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'Test Article',
    })
    expect(result.headline).toBe('Test Article')
  })

  test('should accept article with optional fields', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'My Blog Post',
      author: 'John Doe',
      datePublished: '2025-01-15T10:00:00Z',
    })
    expect(result['@type']).toBe('BlogPosting')
    expect(result.author).toBe('John Doe')
  })

  test('should reject invalid article type', () => {
    expect(() =>
      decode({
        '@context': 'https://schema.org',
        '@type': 'Recipe',
        headline: 'Test',
      })
    ).toThrow()
  })
})

describe('BreadcrumbSchema', () => {
  const decode = Schema.decodeUnknownSync(BreadcrumbSchema)

  test('should accept valid breadcrumb list', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com' },
        { '@type': 'ListItem', position: 2, name: 'Products' },
      ],
    })
    expect(result.itemListElement).toHaveLength(2)
  })
})

describe('FaqPageSchema', () => {
  const decode = Schema.decodeUnknownSync(FaqPageSchema)

  test('should accept valid FAQ page', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'What is Sovrium?',
          acceptedAnswer: { '@type': 'Answer', text: 'A platform.' },
        },
      ],
    })
    expect(result.mainEntity).toHaveLength(1)
  })
})
