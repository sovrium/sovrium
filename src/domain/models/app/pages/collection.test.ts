/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageCollectionSchema } from './collection'

const decode = Schema.decodeUnknownSync(PageCollectionSchema)

describe('PageCollectionSchema', () => {
  test('accepts a table and the slug field, the scope and resume left out', () => {
    expect(decode({ table: 'posts', slugField: 'slug' })).toEqual({
      table: 'posts',
      slugField: 'slug',
    })
  })

  test('keeps a scope field and a resume lookup naming the person field', () => {
    const collection = decode({
      table: 'lessons',
      slugField: 'slug',
      scope: 'course',
      resume: { table: 'completions', link: 'lesson', user: 'member' },
    })
    expect(collection.scope).toBe('course')
    expect(collection.resume?.user).toBe('member')
  })

  test('refuses an empty scope and a resume lookup with no person field', () => {
    expect(() => decode({ table: 'lessons', slugField: 'slug', scope: '' })).toThrow()
    expect(() =>
      decode({
        table: 'lessons',
        slugField: 'slug',
        resume: { table: 'completions', link: 'lesson' },
      })
    ).toThrow()
  })

  test('accepts one slug field per language, beside the plain field of every language', () => {
    expect(decode({ table: 'cases', slugField: { fr: 'slug_fr', en: 'slug_en' } })).toEqual({
      table: 'cases',
      slugField: { fr: 'slug_fr', en: 'slug_en' },
    })
    expect(decode({ table: 'posts', slugField: 'slug' }).slugField).toBe('slug')
  })

  test('refuses a slug field map naming no language, or an empty field name', () => {
    expect(() => decode({ table: 'cases', slugField: {} })).toThrow(
      'A slug field per language must name at least one language'
    )
    expect(() => decode({ table: 'cases', slugField: { fr: 'slug_fr', en: '' } })).toThrow()
  })

  test('keeps a language code it does not know, for the app to refuse by name', () => {
    // An Effect `Schema.Record` whose key schema refused a code would drop the
    // entry silently; the app-level check names it instead.
    expect(decode({ table: 'cases', slugField: { de: 'slug_de' } }).slugField).toEqual({
      de: 'slug_de',
    })
  })

  test('refuses a slug field that is neither a name nor a map of names', () => {
    expect(() => decode({ table: 'cases', slugField: 42 })).toThrow()
    expect(() => decode({ table: 'cases', slugField: { fr: 7 } })).toThrow()
  })
})
