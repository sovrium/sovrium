/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutUnopenedOverlays } from '@/domain/models/app/pages/overlay-trigger-service'
import { expandMatchedPageReferences } from './component-reference-expansion'
import { applyVisibilityToComponents } from './visibility-filter'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

const SHELL = {
  name: 'shell',
  type: 'flex',
  children: [
    { type: 'text', element: 'p', content: '$section' },
    { type: 'container', element: 'main', children: '$children' },
  ],
}

const STAT = { name: 'stat', type: 'card', content: '$label' }

const templates = [SHELL, STAT] as unknown as Components

const expandOne = (placement: Record<string, unknown>): Record<string, unknown> => {
  const page = { name: 'p', path: '/p', components: [placement] } as unknown as Page
  const match = expandMatchedPageReferences({ page }, templates)
  return (match?.page.components as unknown as readonly Record<string, unknown>[])[0]!
}

const mainOf = (root: Record<string, unknown>): Record<string, unknown> =>
  (root.children as readonly Record<string, unknown>[])[1]!

describe('expandMatchedPageReferences — the $children slot', () => {
  test('fills the slot with the placement children', () => {
    const root = expandOne({
      component: 'shell',
      vars: { section: 'Billing' },
      children: [{ type: 'text', element: 'h1', content: 'Invoices' }],
    })
    expect((root.children as readonly Record<string, unknown>[])[0]!.content).toBe('Billing')
    expect(mainOf(root).children).toEqual([{ type: 'text', element: 'h1', content: 'Invoices' }])
  })

  test('draws the slot empty when the placement passes no children', () => {
    const root = expandOne({ component: 'shell', vars: { section: 'Billing' } })
    expect(mainOf(root).children).toEqual([])
  })

  test('expands a reference written among the slotted children', () => {
    const root = expandOne({
      $ref: 'shell',
      children: [{ component: 'stat', vars: { label: 'Outstanding' } }],
    })
    const slotted = mainOf(root).children as readonly Record<string, unknown>[]
    expect(slotted[0]!.type).toBe('card')
    expect(slotted[0]!.content).toBe('Outstanding')
  })

  test('never substitutes the template vars into the slotted children', () => {
    const root = expandOne({
      component: 'shell',
      vars: { section: 'Billing' },
      children: [{ type: 'text', content: '$section of $record.numero' }],
    })
    const slotted = mainOf(root).children as readonly Record<string, unknown>[]
    expect(slotted[0]!.content).toBe('$section of $record.numero')
  })

  test('leaves no marker behind when the slot sits on the template root', () => {
    const rootSlot = [{ name: 'frame', type: 'container', children: '$children' }]
    const page = {
      name: 'p',
      path: '/p',
      components: [{ component: 'frame', vars: { x: '1' }, children: ['hello'] }],
    } as unknown as Page
    const match = expandMatchedPageReferences({ page }, rootSlot as unknown as Components)
    const root = (match?.page.components as unknown as readonly Record<string, unknown>[])[0]!
    expect(root.children).toEqual(['hello'])
  })
})

describe('expandMatchedPageReferences — slotted components meet the session gates', () => {
  const app = {
    name: 'test',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
  } as unknown as App
  const member: SessionInfo = { userId: 'u1', role: 'member' }
  const admin: SessionInfo = { userId: 'u2', role: 'admin' }

  // The gates run on the EXPANDED page, so a slotted component must reach them
  // as an ordinary node — never shielded by the reference that placed it.
  const gatedFor = (session: SessionInfo, slotted: readonly unknown[]): string => {
    const page = {
      name: 'p',
      path: '/p',
      components: [{ component: 'shell', children: slotted }],
    } as unknown as Page
    const expanded = expandMatchedPageReferences({ page }, templates)!.page.components
    const gated = applyVisibilityToComponents(expanded, session, app)
    return JSON.stringify(withoutUnopenedOverlays(expanded, gated))
  }

  test('a slotted component gated by role is absent for a reader without it', () => {
    const slotted = [{ type: 'text', content: 'salary', visibility: { roles: ['admin'] } }]
    expect(gatedFor(member, slotted)).not.toContain('salary')
    expect(gatedFor(admin, slotted)).toContain('salary')
  })

  test('a slotted overlay whose only trigger is gated away goes with it', () => {
    const slotted = [
      {
        type: 'button',
        content: 'Add',
        visibility: { roles: ['admin'] },
        interactions: { click: { modal: 'add' } },
      },
      { type: 'dialog', props: { id: 'add' }, children: [{ type: 'text', content: 'add-body' }] },
    ]
    expect(gatedFor(member, slotted)).not.toContain('add-body')
    expect(gatedFor(admin, slotted)).toContain('add-body')
  })
})
