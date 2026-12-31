/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { fileKeysOfRow, fileNamingSelection } from './file-naming-cells'

const CONTRACT = { attachments: ['document', 'extras'], texts: ['terms'] }

describe('fileNamingSelection', () => {
  test('asks for the attachments held and the texts showing a file, its values bound', () => {
    const selection = fileNamingSelection(CONTRACT)!
    const dialect = new PgDialect()
    expect(dialect.sqlToQuery(selection.columns).sql).toBe('"document", "extras", "terms"')
    const { sql: text, params } = dialect.sqlToQuery(selection.holdsOne)
    expect(text).toBe('("document" IS NOT NULL OR "extras" IS NOT NULL OR "terms" LIKE $1)')
    expect(params).toEqual(['%/api/buckets/%'])
  })

  test('asks for nothing of a table no column of which names a file', () => {
    expect(fileNamingSelection({ attachments: [], texts: [] })).toBeUndefined()
  })
})

describe('fileKeysOfRow', () => {
  test('reads a bare key, a stored address, a list, and the images of a text', () => {
    expect(
      fileKeysOfRow(CONTRACT, {
        document: 'signed.pdf',
        extras: '[{"url":"/api/buckets/documents/files/scan%20one.png"},{"key":"scan-two.png"}]',
        terms: '<p>Folded</p><img src="/api/buckets/documents/files/plan.png" alt="Plan">',
      })
    ).toEqual(['signed.pdf', 'scan one.png', 'scan-two.png', 'plan.png'])
    expect(
      fileKeysOfRow(CONTRACT, { document: '/api/buckets/documents/files/a.pdf', terms: null })
    ).toEqual(['a.pdf'])
  })
})
