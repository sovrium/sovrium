/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseRecordsGridRoute } from './dashboard-surface-routes'

describe('parseRecordsGridRoute', () => {
  test('names the table of a records-grid path', () => {
    expect(parseRecordsGridRoute('/records/contacts')).toBe('contacts')
  })

  test('names the table of a record-page path, whose id the renderer resolves', () => {
    expect(parseRecordsGridRoute('/records/contacts/7')).toBe('contacts')
  })

  test('answers undefined for the directory and for anything deeper than a record', () => {
    expect(parseRecordsGridRoute('/records')).toBeUndefined()
    expect(parseRecordsGridRoute('/records/a/b/c')).toBeUndefined()
  })

  test('answers undefined for the retired `/tables` segment, which redirects first', () => {
    expect(parseRecordsGridRoute('/tables/contacts')).toBeUndefined()
  })

  test('answers undefined for another section', () => {
    expect(parseRecordsGridRoute('/submissions/contact')).toBeUndefined()
  })
})
