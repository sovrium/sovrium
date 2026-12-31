/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { boardVerdictOf } from './page-import-verdict-service'

const EMPTY = {
  name: 'dashboard',
  matched: [],
  moved: [],
  added: [],
  removed: [],
  changes: [],
  offScale: [],
  refused: [],
  translations: [],
  ignored: [],
}

describe('boardVerdictOf', () => {
  test('names each node by what becomes of its edit', () => {
    const verdict = boardVerdictOf('dashboard/Dashboard.dc.html', {
      ...EMPTY,
      changes: [
        { node: 'dashboard:/components/3', property: 'content', after: 'b' },
        { node: 'dashboard:/components/3', property: 'variant', after: 'c' },
      ],
      offScale: [{ node: 'dashboard:/components/1', property: 'layout.padding', value: '13px' }],
      refused: [{ node: 'dashboard:/components/4', code: 'BINDING_EDIT', reason: 'bound' }],
    })
    expect(verdict).toEqual({
      drawing: 'dashboard/Dashboard.dc.html',
      page: 'dashboard',
      unchanged: false,
      carried: ['dashboard:/components/3'],
      kept: ['dashboard:/components/1'],
      refused: ['dashboard:/components/4'],
    })
  })

  test('calls a board with nothing to report unchanged', () => {
    expect(boardVerdictOf('a.dc.html', EMPTY)).toEqual({
      drawing: 'a.dc.html',
      page: 'dashboard',
      unchanged: true,
      carried: [],
      kept: [],
      refused: [],
    })
  })
})
