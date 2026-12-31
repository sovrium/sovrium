/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectEmptyBulkConfirmRefusals } from './bulk-confirm-validation'

const grid = (bulkActions: readonly unknown[]) => ({
  pages: [{ name: 'invoices', path: '/invoices', components: [{ type: 'table', bulkActions }] }],
})

const paid = { label: 'Mark as paid', action: { type: 'crud', operation: 'update', table: 'i' } }

describe('collectEmptyBulkConfirmRefusals', () => {
  const sentence =
    'pages[0].components[0].bulkActions[0].confirm is empty: a confirmation needs a question. Write the question to ask instead, or remove the key.'

  test('refuses an empty confirm, naming its place and the two ways out', () => {
    expect(collectEmptyBulkConfirmRefusals(grid([{ ...paid, confirm: '' }]))).toEqual([sentence])
  })

  test('refuses an object confirm whose message is empty', () => {
    expect(collectEmptyBulkConfirmRefusals(grid([{ ...paid, confirm: { message: ' ' } }]))).toEqual(
      [sentence]
    )
  })

  test('says nothing of a written question, a missing confirm, or no config', () => {
    expect(
      collectEmptyBulkConfirmRefusals(grid([{ ...paid, confirm: 'Mark them paid?' }]))
    ).toEqual([])
    expect(collectEmptyBulkConfirmRefusals(grid([paid]))).toEqual([])
    expect(collectEmptyBulkConfirmRefusals(undefined)).toEqual([])
  })
})
