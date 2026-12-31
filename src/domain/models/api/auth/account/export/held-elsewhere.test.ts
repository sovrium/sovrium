/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { accountExportHeldElsewhereSchema } from './held-elsewhere'

describe('accountExportHeldElsewhereSchema', () => {
  test('names a table held elsewhere without its rows', () => {
    const entry: unknown = { tableSlug: 'suppliers', connection: 'ops-db' }
    expect(Schema.decodeUnknownSync(accountExportHeldElsewhereSchema)(entry)).toEqual(
      entry as never
    )
  })

  test('carries her rows when the source says how to find them', () => {
    const entry: unknown = {
      tableSlug: 'customers',
      connection: 'ops-db',
      records: [
        { recordId: '3', fields: { company: 'Atelier Lefort', email: 'paul@atelier.example' } },
      ],
    }
    expect(Schema.decodeUnknownSync(accountExportHeldElsewhereSchema)(entry)).toEqual(
      entry as never
    )
  })

  test('says why her rows are withheld when her address is not verified', () => {
    const entry: unknown = {
      tableSlug: 'customers',
      connection: 'ops-db',
      recordsWithheld: 'address-not-verified',
    }
    expect(Schema.decodeUnknownSync(accountExportHeldElsewhereSchema)(entry)).toEqual(
      entry as never
    )
    expect(() =>
      Schema.decodeUnknownSync(accountExportHeldElsewhereSchema)({
        tableSlug: 'customers',
        connection: 'ops-db',
        recordsWithheld: 'no-reason',
      })
    ).toThrow()
  })

  test('refuses an entry without its connection', () => {
    expect(() =>
      Schema.decodeUnknownSync(accountExportHeldElsewhereSchema)({ tableSlug: 'customers' })
    ).toThrow()
  })
})
