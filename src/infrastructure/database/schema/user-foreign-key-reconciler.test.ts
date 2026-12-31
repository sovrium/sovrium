/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectUserForeignKeyCandidates } from './user-foreign-key-reconciler'
import type { App } from '@/domain/models/app'

/**
 * Candidate collection is the half of the reconciler that decides WHICH
 * relation/column pair gets probed, and it is the half the E2E specs cannot
 * reach exhaustively — a view-backed table needs lookup fields, several tables
 * need several boots, and "no user field at all" is an absence rather than an
 * observable. It is a pure function over config, so it is unit-tested here.
 */

const app = (tables: unknown): App => ({ name: 'test-app', tables }) as unknown as App

describe('collectUserForeignKeyCandidates', () => {
  test('returns nothing when the app declares no tables', () => {
    expect(collectUserForeignKeyCandidates(app(undefined))).toEqual([])
  })

  test('returns nothing when no table declares a user field', () => {
    const candidates = collectUserForeignKeyCandidates(
      app([
        {
          id: 1,
          name: 'tickets',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            // `created-by` is an authorship field, NOT `type: 'user'` — its
            // foreign key is disabled upstream, so it is out of scope here.
            { id: 2, name: 'created_by', type: 'created-by' },
          ],
        },
      ])
    )
    expect(candidates).toEqual([])
  })

  test('names one candidate per user field, across every table', () => {
    const candidates = collectUserForeignKeyCandidates(
      app([
        {
          id: 1,
          name: 'tickets',
          fields: [
            { id: 1, name: 'assigned_to', type: 'user' },
            { id: 2, name: 'reviewed_by', type: 'user' },
          ],
        },
        { id: 2, name: 'invoices', fields: [{ id: 1, name: 'owner', type: 'user' }] },
      ])
    )
    expect(candidates.map((c) => `${c.relation}.${c.column}`)).toEqual([
      'tickets.assigned_to',
      'tickets.reviewed_by',
      'invoices.owner',
    ])
  })

  test('targets the physical base table when the table is served through a view', () => {
    // A lookup field makes the table view-backed: `tickets` becomes a VIEW over
    // `tickets_base`. The constraint lives on the base table, and a view cannot
    // carry one — so probing (or altering) `tickets` would find nothing.
    const candidates = collectUserForeignKeyCandidates(
      app([
        {
          id: 1,
          name: 'tickets',
          fields: [
            { id: 1, name: 'assigned_to', type: 'user' },
            {
              id: 2,
              name: 'customer',
              type: 'relationship',
              relatedTable: 'accounts',
              relationship: 'many-to-one',
            },
            {
              id: 3,
              name: 'customer_name',
              type: 'lookup',
              relationshipField: 'customer',
              relatedField: 'name',
            },
          ],
        },
      ])
    )
    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.relation).toBe('tickets_base')
    expect(candidates[0]?.column).toBe('assigned_to')
  })

  test('carries the declaring table, which the SQLite repair regenerates DDL from', () => {
    const candidates = collectUserForeignKeyCandidates(
      app([{ id: 1, name: 'tickets', fields: [{ id: 1, name: 'assigned_to', type: 'user' }] }])
    )
    expect(candidates[0]?.table.name).toBe('tickets')
  })

  test('sanitizes a table name that is not already a legal identifier', () => {
    const candidates = collectUserForeignKeyCandidates(
      app([
        { id: 1, name: 'Support Tickets', fields: [{ id: 1, name: 'assigned_to', type: 'user' }] },
      ])
    )
    expect(candidates[0]?.relation).toBe('support_tickets')
  })
})
