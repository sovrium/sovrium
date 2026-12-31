/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSovriumSearchUrl } from './search-service'

describe('parseSovriumSearchUrl', () => {
  test('answers no service when unset or blank', () => {
    expect(parseSovriumSearchUrl({})).toBeUndefined()
    expect(parseSovriumSearchUrl({ SOVRIUM_SEARCH_URL: ' ' })).toBeUndefined()
  })

  test('reads a base URL and drops its trailing slashes', () => {
    expect(parseSovriumSearchUrl({ SOVRIUM_SEARCH_URL: 'https://search.acme.example/' })).toBe(
      'https://search.acme.example'
    )
    expect(parseSovriumSearchUrl({ SOVRIUM_SEARCH_URL: 'http://127.0.0.1:8888/searx' })).toBe(
      'http://127.0.0.1:8888/searx'
    )
  })

  test('refuses another scheme, a query and a value that is not a URL, naming the variable', () => {
    for (const raw of ['ftp://search.acme.example', 'https://s.example/?q=x', 'search']) {
      expect(() => parseSovriumSearchUrl({ SOVRIUM_SEARCH_URL: raw })).toThrow(
        `SOVRIUM_SEARCH_URL must be an http or https URL without a query; "${raw}"`
      )
    }
  })
})
