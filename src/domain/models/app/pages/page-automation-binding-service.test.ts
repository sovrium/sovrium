/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  outputPathsNamedFor,
  pagesBindingAutomation,
  pressablePageAutomation,
  reachesControl,
  reachesUnjudgedBinding,
} from './page-automation-binding-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const button = (name: string) => ({
  type: 'button',
  content: 'Go',
  action: { type: 'automation', name, inputData: {} },
})

const makeApp = (overrides: Readonly<Record<string, unknown>>): App =>
  ({
    name: 'bakery',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: [
      { name: 'join', triggers: [{ type: 'manual' }], actions: [] },
      { name: 'payout', triggers: [{ type: 'webhook', method: 'POST' }], actions: [] },
      { name: 'refund', triggers: [{ type: 'manual', requiredRole: 'admin' }], actions: [] },
    ],
    pages: [],
    ...overrides,
  }) as unknown as App

const member: SessionInfo = { userId: 'u1', role: 'member' }

const mayPressPageAutomation = (app: App, name: string, session: SessionInfo | undefined) =>
  pressablePageAutomation(app, name, { session }) !== undefined

describe('pagesBindingAutomation', () => {
  test('finds a top-level button and ignores pages that do not name the automation', () => {
    const app = makeApp({
      pages: [
        { name: 'home', path: '/', components: [button('join')] },
        { name: 'about', path: '/about', components: [button('other')] },
      ],
    })
    expect(pagesBindingAutomation(app, 'join').map((page) => page.path)).toEqual(['/'])
  })

  test('finds an action nested in children, in props, and in a breakpoint', () => {
    const app = makeApp({
      pages: [
        { name: 'a', path: '/a', components: [{ type: 'section', children: [button('join')] }] },
        {
          name: 'b',
          path: '/b',
          components: [
            { type: 'alert-dialog', props: { action: { type: 'automation', name: 'join' } } },
          ],
        },
        {
          name: 'c',
          path: '/c',
          components: [{ type: 'div', responsive: { md: { children: [button('join')] } } }],
        },
      ],
    })
    expect(pagesBindingAutomation(app, 'join').map((page) => page.path)).toEqual(['/a', '/b', '/c'])
  })

  test('follows a placed component template', () => {
    const app = makeApp({
      components: [{ name: 'cta', type: 'section', children: [button('join')] }],
      pages: [{ name: 'home', path: '/', components: [{ $ref: 'cta' }] }],
    })
    expect(pagesBindingAutomation(app, 'join')).toHaveLength(1)
  })

  test('an object of another type with the same name is not a binding', () => {
    const app = makeApp({
      pages: [{ name: 'home', path: '/', components: [{ type: 'link', name: 'join' }] }],
    })
    expect(pagesBindingAutomation(app, 'join')).toHaveLength(0)
  })
})

describe('pressablePageAutomation', () => {
  test('admits a manual automation on a public page for a visitor', () => {
    const app = makeApp({ pages: [{ name: 'home', path: '/', components: [button('join')] }] })
    expect(mayPressPageAutomation(app, 'join', undefined)).toBe(true)
  })

  test('refuses a non-manual automation even when a page names it', () => {
    const app = makeApp({ pages: [{ name: 'home', path: '/', components: [button('payout')] }] })
    expect(mayPressPageAutomation(app, 'payout', member)).toBe(false)
  })

  test('refuses an automation no page binds, and an unknown name', () => {
    const app = makeApp({ pages: [] })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'ghost', member)).toBe(false)
  })

  test('applies the page access rule, and admits when any binding page admits', () => {
    const gated = {
      name: 'support',
      path: '/support',
      access: 'authenticated',
      components: [button('join')],
    }
    const app = makeApp({ pages: [gated] })
    expect(mayPressPageAutomation(app, 'join', undefined)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
    const both = makeApp({
      pages: [gated, { name: 'home', path: '/', components: [button('join')] }],
    })
    expect(mayPressPageAutomation(both, 'join', undefined)).toBe(true)
  })

  test('refuses a caller a role-gated page does not admit', () => {
    const app = makeApp({
      pages: [
        { name: 'office', path: '/office', access: ['admin'], components: [button('refund')] },
      ],
    })
    expect(mayPressPageAutomation(app, 'refund', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'refund', { userId: 'u2', role: 'admin' })).toBe(true)
  })

  test('returns the admitted automation itself', () => {
    const app = makeApp({ pages: [{ name: 'home', path: '/', components: [button('join')] }] })
    expect(pressablePageAutomation(app, 'join', { session: undefined })?.name).toBe('join')
  })

  test('fails closed on a name only a template variable supplies', () => {
    const app = makeApp({
      components: [{ name: 'cta', type: 'section', children: [button('$automation')] }],
      pages: [
        { name: 'home', path: '/', components: [{ $ref: 'cta', vars: { automation: 'join' } }] },
      ],
    })
    expect(pressablePageAutomation(app, 'join', { session: undefined })).toBeUndefined()
  })
})

const gated = (visibility: Readonly<Record<string, unknown>>, atRoot = true) =>
  atRoot ? { ...button('join'), visibility } : { ...button('join'), props: { visibility } }

const onHome = (components: readonly unknown[]) =>
  makeApp({ pages: [{ name: 'home', path: '/', components }] })

/** A page passing the `join` button into the `trail` slot of `shell`, one of `components`. */
const slottedJoin = (...components: readonly unknown[]) =>
  makeApp({
    components,
    pages: [
      {
        name: 'home',
        path: '/',
        components: [{ component: 'shell', slots: { trail: [button('join')] } }],
      },
    ],
  })

describe('pressablePageAutomation — a button the page does not show the caller', () => {
  const admin: SessionInfo = { userId: 'u2', role: 'admin' }
  const viewer: SessionInfo = { userId: 'u3', role: 'viewer' }

  test('a roles gate at the root or under props hides the button from other roles', () => {
    for (const atRoot of [true, false]) {
      const app = onHome([gated({ roles: ['admin'] }, atRoot)])
      expect(mayPressPageAutomation(app, 'join', undefined)).toBe(false)
      expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
      expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
    }
  })

  test('a when gate is judged on whether there is a session', () => {
    const signedIn = onHome([gated({ when: 'authenticated' })])
    expect(mayPressPageAutomation(signedIn, 'join', undefined)).toBe(false)
    expect(mayPressPageAutomation(signedIn, 'join', member)).toBe(true)
    const signedOut = onHome([gated({ when: 'unauthenticated' })])
    expect(mayPressPageAutomation(signedOut, 'join', undefined)).toBe(true)
    expect(mayPressPageAutomation(signedOut, 'join', member)).toBe(false)
  })

  test('a $user condition and a caller capability are judged too', () => {
    const condition = onHome([
      gated({ condition: { field: '$user.role', operator: 'eq', value: 'member' } }),
    ])
    expect(mayPressPageAutomation(condition, 'join', member)).toBe(true)
    expect(mayPressPageAutomation(condition, 'join', viewer)).toBe(false)
    const capability = onHome([gated({ capability: 'admin-console' })])
    expect(mayPressPageAutomation(capability, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(capability, 'join', admin)).toBe(true)
  })

  test('a hidden ancestor hides the button, in children and in a breakpoint', () => {
    const inChildren = onHome([
      { type: 'section', visibility: { roles: ['admin'] }, children: [button('join')] },
    ])
    expect(mayPressPageAutomation(inChildren, 'join', member)).toBe(false)
    const inBreakpoint = onHome([
      {
        type: 'section',
        responsive: { md: { children: [gated({ roles: ['admin'] })] } },
      },
    ])
    expect(mayPressPageAutomation(inBreakpoint, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(inBreakpoint, 'join', admin)).toBe(true)
  })

  test('a hidden node inside a placed template hides the button', () => {
    const app = makeApp({
      components: [{ name: 'cta', type: 'section', children: [gated({ roles: ['admin'] })] }],
      pages: [{ name: 'home', path: '/', components: [{ $ref: 'cta' }] }],
    })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
  })

  test('a button in a named slot is pressed by whoever the page shows it to', () => {
    const app = makeApp({
      components: [
        { name: 'shell', type: 'flex', children: [{ type: 'header', children: '$slots.trail' }] },
      ],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            {
              component: 'shell',
              slots: {
                trail: [
                  button('join'),
                  {
                    type: 'container',
                    visibility: { roles: ['admin'] },
                    children: [button('refund')],
                  },
                ],
              },
            },
          ],
        },
      ],
    })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
    expect(mayPressPageAutomation(app, 'refund', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'refund', admin)).toBe(true)
  })

  test('a named slot whose place in the template is hidden hides what the page passes for it', () => {
    const adminOnly = { type: 'header', visibility: { roles: ['admin'] } }
    const marked = slottedJoin({
      name: 'shell',
      type: 'flex',
      children: [{ ...adminOnly, children: '$slots.trail' }],
    })
    // The slot is marked inside another template's default slot, itself drawn for admins only.
    const nested = slottedJoin(
      {
        name: 'shell',
        type: 'flex',
        children: [
          { component: 'frame', children: [{ type: 'container', children: '$slots.trail' }] },
        ],
      },
      { name: 'frame', type: 'flex', children: [{ ...adminOnly, children: '$children' }] }
    )
    for (const app of [marked, nested]) {
      expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
      expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
      expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
    }
  })

  test('a named slot of a template that places itself, or is not declared, holds nothing', () => {
    const loop = { name: 'shell', type: 'flex', children: [{ component: 'shell', children: [] }] }
    expect(mayPressPageAutomation(slottedJoin(loop), 'join', admin)).toBe(false)
    expect(mayPressPageAutomation(slottedJoin(), 'join', admin)).toBe(false)
  })

  test('a shown copy elsewhere still binds', () => {
    const app = onHome([gated({ roles: ['admin'] }), button('join')])
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
  })

  test('the URL-state and host gates are not judged at press time', () => {
    const app = onHome([gated({ query: { name: 'tab', eq: 'x' }, declares: 'ai' })])
    expect(mayPressPageAutomation(app, 'join', undefined)).toBe(true)
  })

  test('the binding list itself stays the config as authored', () => {
    const app = onHome([gated({ roles: ['admin'] })])
    expect(pagesBindingAutomation(app, 'join')).toHaveLength(1)
  })
})

/** A support page holding a plain button that starts `join`, under `access`. */
const support = (access: unknown) => ({
  name: 'support',
  path: '/support',
  access,
  components: [button('join')],
})

describe('reachesUnjudgedBinding', () => {
  const judgedGrid = {
    type: 'table',
    dataSource: { table: 'projects' },
    columns: [
      {
        type: 'actions',
        actions: [
          {
            label: 'Call',
            disabledWhen: { field: 'credit_balance', lt: 1 },
            action: { type: 'automation', name: 'join' },
          },
        ],
      },
    ],
  }
  const projects = { name: 'projects', path: '/projects', components: [judgedGrid] }

  test('a press naming no record reaches nothing when every binding is judged', () => {
    const app = makeApp({ pages: [projects] })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
  })

  test('a plain button on a page the caller may open is an unjudged binding', () => {
    const app = makeApp({ pages: [projects, support('authenticated')] })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
  })

  test('a plain button on a page the caller may not open does not count', () => {
    const app = makeApp({ pages: [projects, support(['admin'])] })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
    expect(reachesUnjudgedBinding(app, 'join', { session: { userId: 'u2', role: 'admin' } })).toBe(
      true
    )
  })

  test('an unconditioned row action beside the judged one is unjudged', () => {
    const plain = { label: 'Log', action: { type: 'automation', name: 'join' } }
    const grid = {
      ...judgedGrid,
      columns: [{ type: 'actions', actions: [...judgedGrid.columns[0]!.actions, plain] }],
    }
    const app = makeApp({ pages: [{ ...projects, components: [grid] }] })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
  })

  test('a binding inside a placed template is never judged', () => {
    const app = makeApp({
      components: [{ name: 'cta', type: 'section', children: [button('join')] }],
      pages: [projects, { name: 'home', path: '/', components: [{ $ref: 'cta' }] }],
    })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
  })
})

describe('reachesUnjudgedBinding — a record sheet footer action', () => {
  const sheet = {
    type: 'sheet',
    id: 'order',
    dataSource: { table: 'orders' },
    actions: [
      {
        label: 'Resend to warehouse',
        action: { type: 'automation', name: 'join', inputData: { ref: '$record.ref' } },
      },
    ],
  }
  const orders = { name: 'orders', path: '/orders', components: [sheet] }

  test('an automation bound only from a sheet footer is not reachable without a record', () => {
    const app = makeApp({ pages: [orders] })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
  })

  test('a plain button binding the same automation is still reachable without one', () => {
    const app = makeApp({
      pages: [orders, { name: 'home', path: '/', components: [button('join')] }],
    })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
  })
})

describe('reachesUnjudgedBinding — sheets the stamping walk cannot judge', () => {
  const footer = {
    label: 'Resend',
    action: { type: 'automation', name: 'join', inputData: { ref: '$record.ref' } },
  }

  test('a sheet bound to a system read: its action is never pressable without a record', () => {
    const systemSheet = {
      type: 'sheet',
      id: 'submission',
      dataSource: { system: 'form-submissions' },
      actions: [footer],
    }
    const app = makeApp({ pages: [{ name: 'inbox', path: '/inbox', components: [systemSheet] }] })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
  })

  test('a sheet placed through a component template reference is never pressable without a record', () => {
    const app = makeApp({
      components: [
        { name: 'order-sheet', type: 'sheet', dataSource: { table: 'orders' }, actions: [footer] },
      ],
      pages: [{ name: 'orders', path: '/orders', components: [{ $ref: 'order-sheet' }] }],
    })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(true)
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
  })

  test('a sheet nested inside a placed template is never pressable without a record either', () => {
    const app = makeApp({
      components: [
        {
          name: 'panel',
          type: 'section',
          children: [{ type: 'sheet', dataSource: { table: 'orders' }, actions: [footer] }],
        },
      ],
      pages: [{ name: 'orders', path: '/orders', components: [{ $ref: 'panel' }] }],
    })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
  })

  test('a plain button binding the same automation on such a page keeps it pressable', () => {
    const app = makeApp({
      components: [
        { name: 'order-sheet', type: 'sheet', dataSource: { table: 'orders' }, actions: [footer] },
      ],
      pages: [
        { name: 'orders', path: '/orders', components: [{ $ref: 'order-sheet' }, button('join')] },
      ],
    })
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(true)
  })
})

const container = (entry: unknown) => ({ type: 'container', children: [entry] })

describe('pressablePageAutomation — wherever a component keeps a button', () => {
  const admin: SessionInfo = { userId: 'u2', role: 'admin' }

  /** One host per place, holding `entry` there. */
  const PLACES: readonly (readonly [string, (entry: unknown) => unknown])[] = [
    ['a card action', (entry) => ({ type: 'card', action: entry })],
    ['a card footer', (entry) => ({ type: 'card', footer: [entry] })],
    ['a container in a card footer', (entry) => ({ type: 'card', footer: [container(entry)] })],
    ['an item media', (entry) => ({ type: 'item', media: container(entry) })],
    ['an item header', (entry) => ({ type: 'item', header: [entry] })],
    ['item actions', (entry) => ({ type: 'item', actions: [entry] })],
    ['an item footer', (entry) => ({ type: 'item', footer: [entry] })],
    ['a sheet footer', (entry) => ({ type: 'sheet', footer: [entry] })],
    ['a dialog footer', (entry) => ({ type: 'dialog', footer: [entry] })],
    ['a gallery card', (entry) => ({ type: 'gallery', galleryCard: { children: [entry] } })],
    [
      'a gallery card overlay',
      (entry) => ({ type: 'gallery', galleryCard: { hoverOverlay: { children: [entry] } } }),
    ],
    ['a carousel card', (entry) => ({ type: 'carousel', galleryCard: { children: [entry] } })],
    ['a board card', (entry) => ({ type: 'kanban', card: { children: [entry] } })],
  ]

  test.each(PLACES)('%s: pressed by whoever is shown it, and by nobody else', (_, host) => {
    const shown = onHome([host(button('join'))])
    expect(mayPressPageAutomation(shown, 'join', undefined)).toBe(true)
    const kept = onHome([host(gated({ roles: ['admin'] }))])
    expect(mayPressPageAutomation(kept, 'join', undefined)).toBe(false)
    expect(mayPressPageAutomation(kept, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(kept, 'join', admin)).toBe(true)
  })

  test('the default slot placed in a region the template keeps from her', () => {
    const app = makeApp({
      components: [
        {
          name: 'shell',
          type: 'flex',
          children: [
            { type: 'container', visibility: { roles: ['admin'] }, children: '$children' },
          ],
        },
      ],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ component: 'shell', children: [button('join')] }],
        },
      ],
    })
    expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
  })

  test('the footer of a card passed to a named slot', () => {
    const trail = [{ type: 'card', footer: [button('refund'), gated({ roles: ['admin'] })] }]
    const app = makeApp({
      components: [{ name: 'shell', type: 'flex', children: '$slots.trail' }],
      pages: [{ name: 'home', path: '/', components: [{ component: 'shell', slots: { trail } }] }],
    })
    expect(mayPressPageAutomation(app, 'refund', member)).toBe(true)
    expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
  })

  test('a row action in a column whose capability she lacks', () => {
    const actions = [{ label: 'Erase', action: { type: 'automation', name: 'join' } }]
    const grid = (column: Readonly<Record<string, unknown>>) =>
      onHome([{ type: 'table', columns: [{ type: 'actions', actions, ...column }] }])
    expect(mayPressPageAutomation(grid({}), 'join', member)).toBe(true)
    const kept = grid({ capability: 'administer-accounts' })
    expect(mayPressPageAutomation(kept, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(kept, 'join', admin)).toBe(true)
  })

  test('a command item, an item of a submenu and the action of an empty state', () => {
    const action = { type: 'automation', name: 'join' }
    const command = (visibility: object) =>
      onHome([{ type: 'command', groups: [{ items: [{ label: 'Go', action, ...visibility }] }] }])
    expect(mayPressPageAutomation(command({}), 'join', member)).toBe(true)
    const kept = command({ visibility: { roles: ['admin'] } })
    expect(mayPressPageAutomation(kept, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(kept, 'join', admin)).toBe(true)
    const submenu = { label: 'More', children: [{ label: 'Go', action }] }
    for (const node of [
      { type: 'dropdown-menu', menuItems: [submenu] },
      { type: 'table', emptyState: { action } },
    ]) {
      expect(mayPressPageAutomation(onHome([node]), 'join', member)).toBe(true)
    }
  })
})

const opener = (visibility?: object) => ({
  type: 'button',
  action: { action: 'openDialog', component: 'year-end' },
  ...(visibility === undefined ? {} : { visibility }),
})

describe('pressablePageAutomation — a button in a dialog', () => {
  const admin: SessionInfo = { userId: 'u2', role: 'admin' }
  const dialog = { type: 'dialog', id: 'year-end', footer: [button('join')] }

  test('runs for whoever is shown a button that opens it', () => {
    const app = onHome([opener({ roles: ['admin'] }), dialog])
    expect(mayPressPageAutomation(app, 'join', undefined)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', member)).toBe(false)
    expect(mayPressPageAutomation(app, 'join', admin)).toBe(true)
    const twice = onHome([
      opener({ roles: ['admin'] }),
      { type: 'card', footer: [opener()] },
      dialog,
    ])
    expect(mayPressPageAutomation(twice, 'join', member)).toBe(true)
  })

  test('counts an opener inside a placed template, and one gated by the address', () => {
    const placed = makeApp({
      components: [{ name: 'toolbar', type: 'container', children: [opener()] }],
      pages: [{ name: 'home', path: '/', components: [{ $ref: 'toolbar' }, dialog] }],
    })
    expect(mayPressPageAutomation(placed, 'join', member)).toBe(true)
    const byAddress = onHome([opener({ query: { name: 'tab', eq: 'x' } }), dialog])
    expect(mayPressPageAutomation(byAddress, 'join', member)).toBe(true)
  })

  test('runs in a dialog no button of the page names', () => {
    expect(mayPressPageAutomation(onHome([dialog]), 'join', member)).toBe(true)
  })
})

describe('reachesUnjudgedBinding — controls in a footer and in a gallery card', () => {
  const orders = { table: 'orders' }
  const judged = { ...button('join'), disabledWhen: { field: 'stock', lt: 1 } }
  const footerOf = (entry: unknown) => [
    { type: 'container', dataSource: orders, children: [{ type: 'card', footer: [entry] }] },
  ]
  const galleryOf = (entry: unknown) => [
    { type: 'gallery', dataSource: orders, galleryCard: { children: [entry] } },
  ]

  test.each([
    ['a footer', footerOf],
    ['a gallery card', galleryOf],
  ])('in %s, a judged control needs its record and a plain one does not', (_, host) => {
    expect(mayPressPageAutomation(onHome(host(judged)), 'join', member)).toBe(true)
    expect(reachesUnjudgedBinding(onHome(host(judged)), 'join', { session: member })).toBe(false)
    expect(reachesUnjudgedBinding(onHome(host(button('join'))), 'join', { session: member })).toBe(
      true
    )
  })

  test('a plain copy she is not shown does not count', () => {
    const app = onHome([
      ...footerOf(judged),
      { type: 'card', footer: [gated({ roles: ['admin'] })] },
    ])
    expect(reachesUnjudgedBinding(app, 'join', { session: member })).toBe(false)
    expect(reachesUnjudgedBinding(app, 'join', { session: { userId: 'u2', role: 'admin' } })).toBe(
      true
    )
  })
})

describe('reachesControl', () => {
  const rowAction = {
    label: 'Close',
    disabledWhen: { field: 'state', operator: 'equals', value: 'closed' },
    action: { type: 'automation', name: 'join' },
  }
  const grid = {
    type: 'table',
    dataSource: { table: 'projects' },
    columns: [{ type: 'actions', actions: [rowAction] }],
  }
  const app = makeApp({
    tables: [{ id: 1, name: 'projects', fields: [], permissions: { read: 'authenticated' } }],
    pages: [
      { name: 'staff', path: '/staff', access: ['admin'], components: [grid] },
      { name: 'home', path: '/', components: [grid, button('join')] },
    ],
  })
  const press = (control: string, session: SessionInfo | undefined, on: App = app) =>
    reachesControl(on, { name: 'join', control }, { session })

  test('admits the control of a page served to her, and of no other page', () => {
    const admin: SessionInfo = { userId: 'u2', role: 'admin' }
    expect(press('projects:1:0', member)).toBe(true)
    expect(press('projects:0:0', member)).toBe(false)
    expect(press('projects:0:0', admin)).toBe(true)
    expect(press('projects:7:0', admin)).toBe(false)
  })

  test('refuses a control over a table she may not read', () => {
    expect(press('projects:1:0', undefined)).toBe(false)
  })

  test('leaves a button field to its record', () => {
    expect(press('field:close', member, makeApp({}))).toBe(true)
  })
})

/** A button starting `name`, then going to `navigate`. */
const going = (name: string, navigate: string, more: object = {}) => ({
  type: 'button',
  content: 'Go',
  action: { type: 'automation', name, onSuccess: { navigate } },
  ...more,
})

describe('outputPathsNamedFor', () => {
  const admin: SessionInfo = { userId: 'u2', role: 'admin' }
  const named = (app: App, session: SessionInfo | undefined) =>
    outputPathsNamedFor(app, 'join', { session }).map((path) => path.join('.'))

  test('gathers what the controls starting the automation name, on every page of hers', () => {
    const app = makeApp({
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            going('join', '/welcome/$response.output.member.id'),
            going('refund', '/refunds/$response.output.refund'),
          ],
        },
        {
          name: 'clubs',
          path: '/clubs',
          components: [
            {
              type: 'sheet',
              id: 'club',
              actions: [
                {
                  label: 'Join',
                  action: {
                    type: 'automation',
                    name: 'join',
                    onSuccess: { toast: { message: 'Seat $response.output.seat' } },
                    onError: { toast: { message: 'Full since $response.output.since' } },
                  },
                },
              ],
            },
          ],
        },
      ],
    })
    expect(named(app, undefined)).toEqual(['member.id', 'seat', 'since'])
  })

  test('a control she is not shown, and one of a page not served to her, name nothing for her', () => {
    const app = makeApp({
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            going('join', '/a/$response.output.margin', { visibility: { roles: ['admin'] } }),
            going('join', '/thanks'),
          ],
        },
        {
          name: 'staff',
          path: '/staff',
          access: ['admin'],
          components: [going('join', '/b/$response.output.cost')],
        },
      ],
    })
    expect(named(app, undefined)).toEqual([])
    expect(named(app, member)).toEqual([])
    expect(named(app, admin)).toEqual(['margin', 'cost'])
  })

  test('a value a placement gives its template is named like one written on the page', () => {
    const app = makeApp({
      components: [{ name: 'joiner', ...going('join', '$next') }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ $ref: 'joiner', vars: { next: '$response.output.url' } }],
        },
      ],
    })
    expect(named(app, undefined)).toEqual(['url'])
  })
})
