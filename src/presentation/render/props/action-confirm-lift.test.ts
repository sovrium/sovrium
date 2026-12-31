/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { liftActionConfirms, liftColumnActionConfirms } from './action-confirm-lift'

const FRENCH = { currentLang: 'fr-FR' }
const deletePost = (extra: Record<string, unknown>) => ({
  type: 'crud',
  operation: 'delete',
  table: 'posts',
  ...extra,
})

describe('liftActionConfirms', () => {
  test("an action's own confirm becomes its item's prompt", () => {
    const [item] = liftActionConfirms(
      [
        {
          label: 'Supprimer',
          action: deletePost({ confirm: true, confirmMessage: 'Supprimer ?' }),
        },
      ],
      FRENCH
    )
    expect((item as { confirm?: unknown } | undefined)?.confirm).toBe('Supprimer ?')
  })

  test('with no message, the prompt is the page-language default', () => {
    const [item] = liftActionConfirms(
      [{ label: 'X', action: deletePost({ confirm: true }) }],
      FRENCH
    )
    expect((item as { confirm?: unknown } | undefined)?.confirm).toBe('Confirmer cette action ?')
  })

  test("the item's own confirm wins, and an action that asks nothing is untouched", () => {
    const items = [
      { label: 'A', confirm: 'Mine', action: deletePost({ confirm: true, confirmMessage: 'Its' }) },
      { label: 'B', action: deletePost({}) },
    ]
    expect(liftActionConfirms(items, FRENCH)).toEqual(items)
  })

  test('an awaited automation carries the page-language words for a run that goes on, a fire-and-forget one does not', () => {
    const [awaited, started] = liftActionConfirms(
      [
        { label: 'Clore', action: { type: 'automation', name: 'close', await: true } },
        { label: 'Lancer', action: { type: 'automation', name: 'close' } },
      ],
      FRENCH
    )
    expect((awaited as { action: { startedMessage?: unknown } }).action.startedMessage).toBe(
      'Lancé. La suite se poursuit en arrière-plan.'
    )
    expect((started as { action: object }).action).toEqual({ type: 'automation', name: 'close' })
  })

  test('a fetch action keeps its own gate and is not lifted', () => {
    const items = [{ label: 'Ban', action: { type: 'fetch', url: '/x', confirm: true } }]
    expect(liftActionConfirms(items, FRENCH)).toEqual(items)
  })
})

describe('liftColumnActionConfirms', () => {
  test('only action columns are touched', () => {
    const columns = [
      { field: 'title' },
      { type: 'actions', actions: [{ label: 'X', action: deletePost({ confirm: true }) }] },
    ]
    const lifted = liftColumnActionConfirms(columns, {})
    expect(lifted[0]).toBe(columns[0])
    expect((lifted[1] as { actions: { confirm?: string }[] }).actions[0]?.confirm).toBe(
      'Confirm this action?'
    )
  })
})
