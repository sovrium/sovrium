/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { severalKinds } from './edit-operation-several-kinds-service'

const PARTS = readAppParts({
  tables: [
    { name: 'shop_notes', labelPlural: 'Notes', fields: [] },
    { name: 'site_notes', labelPlural: 'Notes', fields: [] },
    { name: 'clients', labelPlural: 'Clients', fields: [] },
  ],
})

describe('severalKinds', () => {
  test('refuses a name two kinds of thing share, naming each', () => {
    expect(severalKinds(PARTS, 'notes')).toEqual({
      kind: 'answer',
      result: {
        status: 'refused',
        reason: 'ambiguous-name',
        summary:
          '"notes" names Shop notes and Site notes. Call again with the one meant. Nothing was changed.',
        suggestions: ['Shop notes', 'Site notes'],
      },
    })
  })

  test('lets a name of one kind of thing, or of none, through', () => {
    expect(severalKinds(PARTS, 'Clients')).toBeUndefined()
    expect(severalKinds(PARTS, 'Shop notes')).toBeUndefined()
    expect(severalKinds(PARTS, 'Suppliers')).toBeUndefined()
  })
})
