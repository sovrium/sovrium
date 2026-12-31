/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { LanguageCodeSchema, MetaSchema } from './meta'

const decodeLanguage = Schema.decodeUnknownSync(LanguageCodeSchema)
const decodeMeta = Schema.decodeUnknownSync(MetaSchema)

describe('LanguageCodeSchema', () => {
  test('should accept ISO 639-1 with an optional country', () => {
    // GIVEN: the two shapes the pattern admits
    // WHEN / THEN: both decode unchanged
    expect(decodeLanguage('en')).toBe('en')
    expect(decodeLanguage('fr-FR')).toBe('fr-FR')
  })

  test('should refuse a lower-case country and say what the format is', () => {
    // GIVEN: the country half is upper-case by the ISO convention, and the
    // check carries its own message so the refusal is actionable
    // WHEN / THEN: the message names the expected format
    expect(() => decodeLanguage('en-us')).toThrow(/ISO 639-1/)
  })
})

describe('MetaSchema', () => {
  test('should require a title and accept a page with nothing else', () => {
    // GIVEN: the title is the only field a page must declare
    // WHEN: a minimal meta block is decoded
    const decoded = decodeMeta({ title: 'Pricing' })

    // THEN: it survives, with no other key invented
    expect(decoded.title).toBe('Pricing')
  })

  test('should refuse a title past the 60-character display budget', () => {
    // GIVEN: the cap exists because a longer title is truncated in the tab
    // and in search results rather than rejected by the browser
    // WHEN / THEN: the schema refuses it up front
    expect(() => decodeMeta({ title: 'x'.repeat(61) })).toThrow()
  })

  test('should refuse a description past the 160-character snippet budget', () => {
    // GIVEN: the same reasoning for the social/search snippet
    // WHEN / THEN: the schema refuses it
    expect(() => decodeMeta({ title: 'Pricing', description: 'x'.repeat(161) })).toThrow()
  })

  test('should refuse noindex beside a robots string that asks for indexing, naming both keys', () => {
    // GIVEN: a page that says `noindex: true` and `robots: index, follow` — the
    // two disagree, and nothing told the author which one the page would follow
    // WHEN / THEN: the schema refuses it, naming both keys and the robots value
    expect(() => decodeMeta({ title: 'Pricing', noindex: true, robots: 'index, follow' })).toThrow(
      /`noindex: true` and `robots: index, follow` disagree/
    )
  })

  test('should read the directives case-insensitively and treat `all` as indexing', () => {
    // GIVEN: `INDEX` and `all` (index and follow) both ask for indexing
    // WHEN / THEN: each is refused beside `noindex: true`
    expect(() => decodeMeta({ title: 'Pricing', noindex: true, robots: 'INDEX,follow' })).toThrow(
      /disagree/
    )
    expect(() => decodeMeta({ title: 'Pricing', noindex: true, robots: 'all' })).toThrow(/disagree/)
  })

  test('should accept noindex beside a robots string that does not ask for indexing', () => {
    // GIVEN: `robots` strings that leave indexing to `noindex`, or already say it
    // WHEN: each is decoded beside `noindex: true`
    // THEN: it is accepted — the renderer adds `noindex` to the directives
    expect(decodeMeta({ title: 'Pricing', noindex: true, robots: 'follow' }).robots).toBe('follow')
    expect(
      decodeMeta({ title: 'Pricing', noindex: true, robots: 'noindex, nofollow' }).noindex
    ).toBe(true)
  })

  test('should accept an indexing robots string when noindex is absent or false', () => {
    // GIVEN: the refusal is about the pair, not about either key alone
    // WHEN / THEN: `robots: index, follow` alone, and beside `noindex: false`, decode
    expect(decodeMeta({ title: 'Pricing', robots: 'index, follow' }).robots).toBe('index, follow')
    expect(decodeMeta({ title: 'Pricing', noindex: false, robots: 'index, follow' }).noindex).toBe(
      false
    )
  })
})

describe('MetaSchema schema (structured data)', () => {
  const itemList = {
    dataSource: { table: 'apps', sort: [{ field: 'name', direction: 'asc' }] },
    item: { name: '$record.name', url: '/apps/$record.slug' },
  } as const

  test('should decode an itemList beside authored shorthand keys', () => {
    // GIVEN: an itemList next to an organization document
    // WHEN: decoded
    const meta = decodeMeta({
      title: 'Apps',
      schema: { itemList, organization: { '@type': 'Organization', name: 'Acme' } },
    })
    // THEN: both survive, the authored document untouched
    expect(meta.schema).toEqual({
      itemList,
      organization: { '@type': 'Organization', name: 'Acme' },
    })
  })

  test('should refuse an itemList whose item has no url', () => {
    // GIVEN / WHEN / THEN: the recognised key is validated, not passed through
    expect(() =>
      decodeMeta({
        title: 'Apps',
        schema: { itemList: { dataSource: { table: 'apps' }, item: { name: '$record.name' } } },
      })
    ).toThrow()
  })

  test('should keep passing a full Schema.org document and a tagged array through', () => {
    // GIVEN: the two authored forms that carry no itemList
    const document = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Acme' }
    const tagged = [{ type: 'Article', properties: { headline: 'Hello' } }]
    // WHEN / THEN: each decodes unchanged
    expect(decodeMeta({ title: 'Home', schema: document }).schema).toEqual(document)
    expect(decodeMeta({ title: 'Home', schema: tagged }).schema).toEqual(tagged)
  })
})
