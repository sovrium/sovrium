/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SLUG_FORMAT_REGEX,
  deriveSlugFromBody,
  hasSlugConventionField,
  hasTitleConventionField,
  isValidSlugFormat,
  slugifyTitle,
} from './slug'

describe('slugifyTitle', () => {
  test('converts a plain title to kebab-case', () => {
    expect(slugifyTitle('My First Blog Post')).toBe('my-first-blog-post')
  })

  test('lowercases mixed-case input', () => {
    expect(slugifyTitle('HelloWorld')).toBe('helloworld')
  })

  test('strips punctuation but keeps hyphens', () => {
    expect(slugifyTitle('Hello, World!')).toBe('hello-world')
  })

  test('collapses whitespace runs into a single hyphen', () => {
    expect(slugifyTitle('A   B    C')).toBe('a-b-c')
  })

  test('collapses multiple hyphens into one', () => {
    expect(slugifyTitle('a---b')).toBe('a-b')
  })

  test('trims leading and trailing hyphens', () => {
    expect(slugifyTitle('---hello---')).toBe('hello')
  })

  test('returns empty string when input has no slug-friendly characters', () => {
    expect(slugifyTitle('!!!')).toBe('')
    expect(slugifyTitle('   ')).toBe('')
  })

  test('preserves digits', () => {
    expect(slugifyTitle('Post 2026')).toBe('post-2026')
  })
})

describe('SLUG_FORMAT_REGEX / isValidSlugFormat', () => {
  test('accepts well-formed slugs', () => {
    expect(SLUG_FORMAT_REGEX.test('my-post')).toBe(true)
    expect(SLUG_FORMAT_REGEX.test('post-2026')).toBe(true)
    expect(SLUG_FORMAT_REGEX.test('a')).toBe(true)
    expect(SLUG_FORMAT_REGEX.test('a-b-c')).toBe(true)
    expect(isValidSlugFormat('my-custom-slug')).toBe(true)
  })

  test('rejects uppercase letters', () => {
    expect(isValidSlugFormat('My-Post')).toBe(false)
    expect(isValidSlugFormat('MY-POST')).toBe(false)
  })

  test('rejects whitespace and special characters', () => {
    expect(isValidSlugFormat('my post')).toBe(false)
    expect(isValidSlugFormat('My Post!@#')).toBe(false)
    expect(isValidSlugFormat('my_post')).toBe(false)
    expect(isValidSlugFormat('my.post')).toBe(false)
  })

  test('rejects leading or trailing hyphens', () => {
    expect(isValidSlugFormat('-my-post')).toBe(false)
    expect(isValidSlugFormat('my-post-')).toBe(false)
  })

  test('rejects consecutive hyphens', () => {
    expect(isValidSlugFormat('my--post')).toBe(false)
  })

  test('rejects an empty string', () => {
    expect(isValidSlugFormat('')).toBe(false)
  })
})

const slugFields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'slug', type: 'single-line-text' },
] as const

describe('hasSlugConventionField / hasTitleConventionField', () => {
  test('returns true when slug:single-line-text exists', () => {
    expect(hasSlugConventionField(slugFields)).toBe(true)
    expect(hasTitleConventionField(slugFields)).toBe(true)
  })

  test('returns false when the field is the wrong type', () => {
    const fields = [
      { name: 'title', type: 'long-text' },
      { name: 'slug', type: 'rich-text' },
    ]
    expect(hasSlugConventionField(fields)).toBe(false)
    expect(hasTitleConventionField(fields)).toBe(false)
  })

  test('returns false when the field is absent', () => {
    expect(hasSlugConventionField([{ name: 'description', type: 'single-line-text' }])).toBe(false)
    expect(hasTitleConventionField([{ name: 'description', type: 'single-line-text' }])).toBe(false)
  })
})

describe('deriveSlugFromBody', () => {
  test('derives a slug from title when slug is absent', () => {
    expect(deriveSlugFromBody(slugFields, { title: 'My First Blog Post' })).toBe(
      'my-first-blog-post'
    )
  })

  test('returns undefined when slug is already present (caller-provided wins)', () => {
    expect(
      deriveSlugFromBody(slugFields, { title: 'My First Blog Post', slug: 'custom-slug' })
    ).toBeUndefined()
  })

  test('returns undefined when title is missing', () => {
    expect(deriveSlugFromBody(slugFields, { body: 'no title here' })).toBeUndefined()
  })

  test('returns undefined when title is empty / whitespace', () => {
    expect(deriveSlugFromBody(slugFields, { title: '' })).toBeUndefined()
    expect(deriveSlugFromBody(slugFields, { title: '   ' })).toBeUndefined()
  })

  test('returns undefined when title contains no slug-friendly characters', () => {
    expect(deriveSlugFromBody(slugFields, { title: '!!!' })).toBeUndefined()
  })

  test('returns undefined for tables that lack the convention fields', () => {
    const noSlug = [{ name: 'title', type: 'single-line-text' }] as const
    expect(deriveSlugFromBody(noSlug, { title: 'Hello' })).toBeUndefined()
    const noTitle = [{ name: 'slug', type: 'single-line-text' }] as const
    expect(deriveSlugFromBody(noTitle, { slug: 'foo' })).toBeUndefined()
  })

  test('returns undefined when title is non-string (caller-provided typed values)', () => {
    expect(deriveSlugFromBody(slugFields, { title: 42 })).toBeUndefined()
    expect(deriveSlugFromBody(slugFields, { title: null })).toBeUndefined()
  })
})
