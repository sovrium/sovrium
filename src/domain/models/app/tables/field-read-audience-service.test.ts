/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldReadNoWider } from './field-read-audience-service'
import type { App } from '@/domain/models/app'

const clients = (fields: readonly Readonly<Record<string, unknown>>[] | undefined) =>
  ({
    name: 'clients',
    tables: [
      {
        id: 1,
        name: 'clients',
        fields: [
          { id: 1, name: 'signed_contract', type: 'single-attachment' },
          { id: 2, name: 'client_file', type: 'single-attachment' },
          { id: 3, name: 'summary', type: 'single-attachment' },
          { id: 4, name: 'sales_pack', type: 'single-attachment' },
        ],
        permissions: { read: ['admin', 'member'], ...(fields === undefined ? {} : { fields }) },
      },
    ],
  }) as unknown as App

const restricted = clients([
  { field: 'signed_contract', read: ['admin'] },
  { field: 'client_file', read: ['admin'] },
  { field: 'sales_pack', read: ['admin', 'member'] },
])

describe('fieldReadNoWider', () => {
  test('into a field read by the same people', () => {
    expect(
      fieldReadNoWider(restricted, 'clients', { source: 'signed_contract', target: 'client_file' })
    ).toBe(true)
  })

  test('into a field more people read: one with no rule of its own, or a wider list', () => {
    expect(
      fieldReadNoWider(restricted, 'clients', { source: 'signed_contract', target: 'summary' })
    ).toBe(false)
    expect(
      fieldReadNoWider(restricted, 'clients', { source: 'signed_contract', target: 'sales_pack' })
    ).toBe(false)
  })

  test('into a field fewer people read', () => {
    expect(
      fieldReadNoWider(restricted, 'clients', { source: 'sales_pack', target: 'client_file' })
    ).toBe(true)
  })

  test('between two fields neither restricts', () => {
    const open = clients(undefined)
    expect(fieldReadNoWider(open, 'clients', { source: 'summary', target: 'client_file' })).toBe(
      true
    )
  })
})

describe('fieldReadNoWider — readers holding a role and a group', () => {
  test('a target a group reads is wider than a source a role reads, for a member in that group', () => {
    const app = {
      name: 'desk',
      auth: { groups: [{ name: 'sales' }] },
      tables: [
        {
          id: 1,
          name: 'deals',
          fields: [
            { id: 1, name: 'source_file', type: 'single-attachment' },
            { id: 2, name: 'target_file', type: 'single-attachment' },
          ],
          permissions: {
            read: 'authenticated',
            fields: [
              { field: 'source_file', read: ['viewer'] },
              { field: 'target_file', read: ['group:sales'] },
            ],
          },
        },
      ],
    } as unknown as App
    expect(fieldReadNoWider(app, 'deals', { source: 'source_file', target: 'target_file' })).toBe(
      false
    )
  })
})

/** A table of client references whose case study only the signed-in read. */
const references = (read: 'all' | 'authenticated') =>
  ({
    name: 'references',
    tables: [
      {
        id: 1,
        name: 'client_references',
        fields: [
          { id: 1, name: 'case_study', type: 'single-attachment' },
          { id: 2, name: 'public_sheet', type: 'single-attachment' },
        ],
        permissions: { read, fields: [{ field: 'case_study', read: 'authenticated' }] },
      },
    ],
  }) as unknown as App

describe('fieldReadNoWider — a signed-out visitor', () => {
  const fields = { source: 'case_study', target: 'public_sheet' }

  test('on a table anyone reads, a field she reads is wider than one only the signed-in read', () => {
    expect(fieldReadNoWider(references('all'), 'client_references', fields)).toBe(false)
  })

  test('on a table only the signed-in read, she reads neither', () => {
    expect(fieldReadNoWider(references('authenticated'), 'client_references', fields)).toBe(true)
  })
})
