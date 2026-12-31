/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drawnForReader } from './drawn-page-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

type Page = NonNullable<App['pages']>[number]

const pageOf = (components: readonly unknown[], rest: object = {}): Page =>
  ({ name: 'home', path: '/', components, ...rest }) as unknown as Page

/** An app with sign-in: `orders` is the admins' to read, and anyone signed in may add one. */
const shop = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'framer' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  forms: [
    { id: 1, name: 'order', submitTo: { table: 'orders' } },
    { id: 2, name: 'staff', submitTo: { table: 'notes' }, access: { require: ['admin'] } },
  ],
} as unknown as App

const button = (content: string) => ({ type: 'button', content })

const drawn = (
  components: readonly unknown[],
  session: SessionInfo | undefined,
  templates: readonly unknown[] = []
): string =>
  JSON.stringify(
    drawnForReader(pageOf(components), { ...shop, components: templates } as unknown as App, {
      session,
    })
  )

const adminOnly = (content: string) => ({ type: 'text', content, visibility: { roles: ['admin'] } })

describe('drawnForReader', () => {
  test('leaves out what a reader is not shown, in a placed template too', () => {
    const templates = [{ name: 'panel', type: 'card', footer: [adminOnly('Refund')] }]
    expect(drawn([{ $ref: 'panel' }], member, templates)).not.toContain('Refund')
    expect(drawn([{ $ref: 'panel' }], undefined, templates)).not.toContain('Refund')
    expect(drawn([{ $ref: 'panel' }], admin, templates)).toContain('Refund')
  })

  test('leaves out a column and a command item kept from her', () => {
    const page = [
      {
        type: 'table',
        columns: [{ field: 'title' }, { label: 'Erase', capability: 'admin-console' }],
      },
      {
        type: 'command',
        groups: [{ items: [{ label: 'Go' }, { ...adminOnly(''), label: 'Audit' }] }],
      },
    ]
    expect(drawn(page, member)).toContain('title')
    expect(drawn(page, member)).toContain('Go')
    expect(drawn(page, member)).not.toMatch(/Erase|Audit/)
    expect(drawn(page, admin)).toMatch(/Erase.*Audit/)
  })

  test('leaves out a dialog whose only opener she is not shown', () => {
    const opener = { ...adminOnly('Open'), interactions: { click: { modal: 'end' } } }
    const page = [opener, { type: 'dialog', id: 'end', children: ['Close the year'] }]
    expect(drawn(page, member)).toBe('[]')
    expect(drawn(page, admin)).toContain('Close the year')
  })

  test('a gate that does not read the reader keeps nothing off', () => {
    const query = { ...adminOnly('Tab'), visibility: { query: { name: 'tab', eq: 'x' } } }
    expect(drawn([query], undefined)).toContain('Tab')
    const bare = { name: 'home', path: '/' } as unknown as Page
    expect(drawnForReader(bare, shop, { session: undefined })).toEqual([])
  })

  test('leaves out a New button and its sheet for a reader the table lets create nothing', () => {
    const page = [
      { ...button('New order'), action: { action: 'openSheet', component: 'order' } },
      { type: 'sheet', id: 'order', dataSource: { table: 'orders' }, children: [button('Rush')] },
    ]
    expect(drawn(page, member)).toBe('[]')
    expect(drawn(page, admin)).toMatch(/New order.*Rush/)
  })

  test('leaves out a dialog whose form she is not offered, with its footer', () => {
    const page = [{ type: 'dialog', id: 'add', formRef: 'order', footer: [button('Notify')] }]
    expect(drawn(page, member)).toBe('[]')
    expect(drawn(page, admin)).toContain('Notify')
  })

  test('leaves out what a table she may not read withholds', () => {
    const page = [
      { type: 'list', dataSource: { table: 'orders' }, children: [button('Ship')] },
      { type: 'list', dataSource: { table: 'notes' }, children: [button('Pin')] },
    ]
    expect(drawn(page, member)).toContain('Pin')
    expect(drawn(page, member)).not.toContain('Ship')
    expect(drawn(page, admin)).toMatch(/Ship.*Pin/)
  })
})

const served = (page: Page, reader: Parameters<typeof drawnForReader>[2]): boolean =>
  drawnForReader(page, shop, reader).length > 0

describe('drawnForReader — a signing page', () => {
  const page = pageOf([button('Call me')])
  const signing = {
    ...shop,
    signatures: [{ name: 'contract', surface: { page: 'home' } }],
  } as unknown as App

  test('is served in a signing session shown on it, whoever else asks', () => {
    expect(drawnForReader(page, signing, { session: undefined, signsOn: () => true })).toHaveLength(
      1
    )
    expect(drawnForReader(page, signing, { session: undefined, signsOn: () => false })).toEqual([])
    expect(drawnForReader(page, signing, { session: admin })).toEqual([])
  })

  test('asks no other page for a session', () => {
    expect(drawnForReader(pageOf([button('Call me')]), shop, { session: undefined })).toHaveLength(
      1
    )
  })
})

describe('drawnForReader — a page that is not served', () => {
  test('its access rule, read with the roles her grants give her', () => {
    const page = pageOf([button('Go')], { access: ['framer'] })
    expect(served(page, { session: member })).toBe(false)
    expect(served(page, { session: { ...member, effectiveRoles: ['member', 'framer'] } })).toBe(
      true
    )
  })

  test('its shared password, until she typed it', () => {
    const page = pageOf([button('Go')], { access: { require: 'all', password: '$env.DOOR' } })
    expect(served(page, { session: undefined })).toBe(false)
    expect(served(page, { session: undefined, hasUnlocked: () => false })).toBe(false)
    expect(served(page, { session: undefined, hasUnlocked: ({ path }) => path === '/' })).toBe(true)
  })

  test('a form it embeds that does not let her in, wherever it is placed', () => {
    const page = pageOf([
      button('Go'),
      { type: 'card', footer: [{ type: 'form', formRef: 'staff' }] },
    ])
    expect(served(page, { session: member })).toBe(false)
    expect(served(page, { session: admin })).toBe(true)
  })

  test('the record it is about, on a table she may not read', () => {
    const page = pageOf([button('Go')], { dataSource: { table: 'orders', mode: 'single' } })
    expect(served(page, { session: member })).toBe(false)
    expect(served(page, { session: admin })).toBe(true)
  })
})
