/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withoutUnopenedOverlays } from '@/domain/models/app/pages/overlay-trigger-service'
import { applyCallerCapabilityGate } from './caller-capability-gate'
import { applyVisibilityToComponents, isComponentHiddenForSession } from './visibility-filter'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

const app = { name: 'test', auth: { strategies: [{ type: 'emailAndPassword' }] } } as unknown as App
const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

const text = (content: string, visibility?: object): unknown => ({
  type: 'text',
  content,
  ...(visibility !== undefined ? { visibility } : {}),
})
const tree = (...components: readonly unknown[]): Page['components'] =>
  components as unknown as Page['components']
const serialise = (components: Page['components']): string => JSON.stringify(components)

describe('applyVisibilityToComponents', () => {
  test('drops a gated node at any depth, with its subtree', () => {
    const page = tree({
      type: 'container',
      children: [{ type: 'container', children: [text('salary', { roles: ['admin'] })] }],
    })
    expect(serialise(applyVisibilityToComponents(page, member, app))).not.toContain('salary')
    expect(serialise(applyVisibilityToComponents(page, admin, app))).toContain('salary')
  })

  test('drops a gated node inside a responsive breakpoint', () => {
    const page = tree({
      type: 'container',
      responsive: { md: { children: [text('salary', { roles: ['admin'] }), text('public')] } },
    })
    const out = serialise(applyVisibilityToComponents(page, member, app))
    expect(out).not.toContain('salary')
    expect(out).toContain('public')
  })

  test('drops the tab of a withheld tab body, keeping the others aligned', () => {
    const page = tree({
      type: 'tabs',
      panels: [{ id: 'a' }, { id: 'secret' }, { id: 'c' }],
      children: [text('A'), text('S', { roles: ['admin'] }), text('C')],
    })
    const [tabs] = applyVisibilityToComponents(page, member, app) as unknown as readonly {
      readonly panels: readonly { readonly id: string }[]
      readonly children: readonly { readonly content: string }[]
    }[]
    expect(tabs?.panels.map((panel) => panel.id)).toEqual(['a', 'c'])
    expect(tabs?.children.map((child) => child.content)).toEqual(['A', 'C'])
  })

  test('returns an ungated tree by reference', () => {
    const page = tree({ type: 'container', children: [text('a')], responsive: { md: {} } })
    expect(applyVisibilityToComponents(page, member, app)).toEqual(page)
    expect(applyVisibilityToComponents(page, member, app)?.[0]).toBe(page?.[0] as never)
  })
})

describe('isComponentHiddenForSession', () => {
  test('agrees with the pruning pass on condition, when and roles', () => {
    const nodes = [
      text('x', { condition: { field: '$user.role', operator: 'eq', value: 'admin' } }),
      text('x', { when: 'unauthenticated' }),
      text('x', { roles: ['admin'] }),
      text('x', { roles: ['member'] }),
      text('x'),
    ]
    nodes.forEach((node) => {
      const pruned = applyVisibilityToComponents(tree(node), member, app) ?? []
      expect(isComponentHiddenForSession(node, member, app)).toBe(pruned.length === 0)
    })
  })
})

const scopedApp = {
  ...app,
  auth: { strategies: [{ type: 'emailAndPassword' }], scopeTables: ['projects'] },
} as unknown as App
const bound = (table: string, extra: object = {}): unknown => ({
  type: 'table',
  props: { id: `${table}-grid` },
  dataSource: { table },
  ...extra,
})

describe('applyCallerCapabilityGate', () => {
  test('drops an unmet capability inside a responsive breakpoint', () => {
    const page = tree({
      type: 'container',
      responsive: { lg: { children: [text('invite', { capability: 'admin-console' })] } },
    })
    const out = serialise(applyCallerCapabilityGate(page, { session: member, app }))
    expect(out).not.toContain('invite')
  })

  test('asks a declaration about the table the component is bound to', () => {
    const page = tree(
      bound('projects', { visibility: { declares: 'auth.scopeTables' } }),
      bound('suppliers', { visibility: { declares: 'auth.scopeTables' } }),
      text('note', { declares: 'auth.scopeTables' })
    )
    const out = serialise(applyCallerCapabilityGate(page, { session: admin, app: scopedApp }))
    expect(out).toContain('projects-grid')
    expect(out).not.toContain('suppliers-grid')
    expect(out).toContain('note')
  })

  test('drops a footer action whose declaration fails for its table and strips the clause', () => {
    const action = { label: 'Who has access', declares: 'auth.scopeTables' }
    const page = tree(
      bound('projects', { actions: [action, { label: 'Open' }] }),
      bound('suppliers', { actions: [action, { label: 'Open' }] })
    )
    const [projects, suppliers] = applyCallerCapabilityGate(page, {
      session: admin,
      app: scopedApp,
    }) as unknown as readonly { readonly actions: readonly object[] }[]
    expect(projects?.actions).toEqual([{ label: 'Who has access' }, { label: 'Open' }])
    expect(suppliers?.actions).toEqual([{ label: 'Open' }])
  })

  test('returns a node whose actions carry no declaration by reference', () => {
    const node = bound('projects', { actions: [{ label: 'Open' }] })
    const [out] = applyCallerCapabilityGate(tree(node), {
      session: admin,
      app: scopedApp,
    }) as unknown as readonly unknown[]
    expect(out).toBe(node)
  })
})

const adminButton = (target: string): unknown => ({
  type: 'button',
  content: 'Add',
  visibility: { roles: ['admin'] },
  interactions: { click: { modal: target } },
})
const dialog = (id: string, extra: object = {}): unknown => ({
  type: 'dialog',
  props: { id },
  children: [text(`${id}-body`)],
  ...extra,
})
const gate = (page: Page['components'], session: SessionInfo): string =>
  serialise(withoutUnopenedOverlays(page, applyVisibilityToComponents(page, session, app)))

describe('withoutUnopenedOverlays', () => {
  test('removes an overlay whose only trigger is gated away — absent, not hidden', () => {
    const page = tree(adminButton('add-person'), dialog('add-person'))
    expect(gate(page, member)).not.toContain('add-person')
    expect(gate(page, admin)).toContain('add-person-body')
  })

  test('keeps an overlay while one of its triggers survives', () => {
    const open = { type: 'button', interactions: { click: { modal: 'notes' } } }
    const page = tree(adminButton('notes'), open, dialog('notes'))
    expect(gate(page, member)).toContain('notes-body')
  })

  test("ANDs the overlay's own visibility: a visible trigger does not reveal a gated overlay", () => {
    const open = { type: 'button', interactions: { click: { modal: 'pay' } } }
    const page = tree(open, dialog('pay', { visibility: { roles: ['admin'] } }))
    expect(gate(page, member)).not.toContain('pay-body')
  })

  test('counts a gated trigger inside a responsive breakpoint', () => {
    const page = tree(
      { type: 'container', responsive: { md: { children: [adminButton('edit')] } } },
      dialog('edit')
    )
    expect(gate(page, member)).not.toContain('edit-body')
    expect(gate(page, admin)).toContain('edit-body')
  })

  test('counts a gated trigger nested inside ANOTHER overlay', () => {
    const outer = { type: 'dialog', props: { id: 'outer' }, children: [adminButton('inner')] }
    const page = tree(
      { type: 'button', interactions: { click: { modal: 'outer' } } },
      outer,
      dialog('inner')
    )
    expect(gate(page, member)).not.toContain('inner-body')
    expect(gate(page, admin)).toContain('inner-body')
  })

  test('does not let a trigger inside the overlay keep the overlay on the page', () => {
    const selfOpening = dialog('loop', {
      children: [{ type: 'button', interactions: { click: { modal: 'loop' } } }, text('loop-body')],
    })
    expect(gate(tree(adminButton('loop'), selfOpening), member)).not.toContain('loop-body')
  })

  test('removes a drawer whose only openSheet row click sits on a gated table', () => {
    const table = {
      type: 'table',
      visibility: { roles: ['admin'] },
      onRowClick: { action: 'openSheet', component: 'deal' },
    }
    const drawer = { type: 'record-drawer', props: { id: 'deal' }, children: [text('deal-body')] }
    expect(gate(tree(table, drawer), member)).not.toContain('deal-body')
    expect(gate(tree(table, drawer), admin)).toContain('deal-body')
  })

  test('leaves an overlay no trigger addresses untouched', () => {
    expect(gate(tree(dialog('always')), member)).toContain('always-body')
  })
})
