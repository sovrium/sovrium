/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_IMPORT_DOCUMENT_MAX_BYTES,
  DEFAULT_IMPORT_DOCUMENT_MAX_PAGES,
  DEFAULT_IMPORT_DOCUMENT_TIMEOUT_MS,
  parseImportDocumentCeilings,
} from './import-document'

describe('parseImportDocumentCeilings', () => {
  test('defaults to 20 MiB, 50 pages and two minutes', () => {
    expect(parseImportDocumentCeilings({})).toEqual({
      ok: true,
      ceilings: {
        maxBytes: DEFAULT_IMPORT_DOCUMENT_MAX_BYTES,
        maxPages: DEFAULT_IMPORT_DOCUMENT_MAX_PAGES,
        timeoutMs: DEFAULT_IMPORT_DOCUMENT_TIMEOUT_MS,
      },
    })
    expect(DEFAULT_IMPORT_DOCUMENT_MAX_BYTES).toBe(20_971_520)
  })

  test('reads each ceiling the environment sets', () => {
    expect(
      parseImportDocumentCeilings({
        SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES: '100',
        SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES: ' 2 ',
        SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS: '5000',
      })
    ).toEqual({ ok: true, ceilings: { maxBytes: 100, maxPages: 2, timeoutMs: 5000 } })
  })

  test('refuses a value that is not a whole number above 0, naming the variable and its unit', () => {
    expect(parseImportDocumentCeilings({ SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS: 'soon' })).toEqual({
      ok: false,
      error:
        'SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS must be a whole number of milliseconds greater than 0.',
    })
    for (const raw of ['0', '-3', '2.5', '1e3'])
      expect(parseImportDocumentCeilings({ SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES: raw })).toEqual({
        ok: false,
        error: 'SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES must be a whole number of pages greater than 0.',
      })
  })
})
