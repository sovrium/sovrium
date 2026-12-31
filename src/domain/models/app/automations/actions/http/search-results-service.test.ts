/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { searchQueryRefusal, searchResultsOf } from './search-results-service'

describe('searchQueryRefusal', () => {
  test('accepts a query of 1 to 400 characters', () => {
    expect(searchQueryRefusal('a')).toBeUndefined()
    expect(searchQueryRefusal('é'.repeat(400))).toBeUndefined()
  })

  test('refuses an empty or over-long query by its bound, never quoting it', () => {
    expect(searchQueryRefusal('')).toContain('1 to 400')
    const long = searchQueryRefusal(`secret ${'x'.repeat(400)}`)
    expect(long).toContain('400')
    expect(long).not.toContain('secret')
  })

  test('refuses a control character by its code point and position', () => {
    expect(searchQueryRefusal('ab\u001b[2J')).toBe(
      'the query holds the control character U+001B at character 3'
    )
    expect(searchQueryRefusal('a\nb')).toContain('U+000A')
  })
})

describe('searchResultsOf', () => {
  test('keeps the first `limit` results as title, url and snippet', () => {
    const answer = {
      results: [
        { title: 'A', url: 'https://a.example/', content: 'aa', engine: 'x' },
        { title: 'B', url: 'http://b.example/x', content: 'bb' },
        { title: 'C', url: 'https://c.example/', content: 'cc' },
      ],
    }
    expect(searchResultsOf(answer, 2)).toEqual({
      ok: true,
      value: [
        { title: 'A', url: 'https://a.example/', snippet: 'aa' },
        { title: 'B', url: 'http://b.example/x', snippet: 'bb' },
      ],
    })
  })

  test('drops a result whose url is not http or https, or missing', () => {
    const answer = {
      results: [
        { title: 'x', url: 'javascript:alert(1)' },
        { title: 'y', url: 'data:text/html,<p>' },
        { title: 'z' },
        'not an object',
        { title: 'k', url: 'https://k.example/' },
      ],
    }
    const read = searchResultsOf(answer, 5)
    expect(read.ok ? read.value.map((result) => result.title) : []).toEqual(['k'])
  })

  test('cuts the title and the snippet, drops control characters and every other key', () => {
    const answer = JSON.parse(
      `{"results":[{"title":"${'T'.repeat(450)}","url":"https://l.example/","content":"a\\u0007${'S'.repeat(1500)}","__proto__":{"polluted":true}}]}`
    ) as unknown
    const read = searchResultsOf(answer, 5)
    const [first] = read.ok ? read.value : []
    expect(first?.title).toBe('T'.repeat(300))
    expect(first?.snippet).toBe(`a${'S'.repeat(999)}`)
    expect(Object.keys(first ?? {}).sort()).toEqual(['snippet', 'title', 'url'])
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  test('refuses an answer without a results list', () => {
    expect(searchResultsOf({ answers: [] }, 5).ok).toBe(false)
    expect(searchResultsOf([], 5).ok).toBe(false)
    expect(searchResultsOf(null, 5).ok).toBe(false)
  })
})
