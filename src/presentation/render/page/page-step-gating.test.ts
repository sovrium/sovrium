/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gatePageComponents } from './page-component-filters'
import { withholdClosedFieldWrites } from './page-step-gating'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/** Site visits a warden of one site writes up, in a field nobody but the office reads. */
const app = {
  name: 'site-visits',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'warden', level: 20 }] },
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [{ id: 1, name: 'remark', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: { when: { field: 'id', operator: 'in', value: '$currentUser.assignments.visits' } },
      },
      permissions: {
        read: ['admin', 'warden'],
        create: ['admin', 'warden'],
        update: ['admin', 'warden'],
        delete: ['admin', 'warden'],
        fields: [{ field: 'remark', read: ['admin'], write: ['admin', 'member', 'viewer'] }],
      },
    },
  ],
} as unknown as App

const holding = (role: string, ...held: readonly string[]): SessionInfo =>
  ({ userId: 'u1', role, effectiveRoles: [role, ...held] }) as unknown as SessionInfo

const writing = (operation: string) =>
  [
    { type: 'button', action: { type: 'crud', table: 'visits', operation, data: { remark: 'x' } } },
  ] as unknown as Page['components']

const keptFor = (session: SessionInfo, operation: string) =>
  withholdClosedFieldWrites(writing(operation), { app, session })?.length

describe('withholdClosedFieldWrites', () => {
  test.each(['create', 'update'])(
    'offers a %s to someone a role on one record grants it',
    (operation) => {
      expect(keptFor(holding('member', 'warden'), operation)).toBe(1)
      expect(keptFor(holding('member'), operation)).toBe(0)
    }
  )

  test('offers none to a viewer account, whom no role on a record lets write', () => {
    expect(keptFor(holding('viewer', 'warden'), 'update')).toBe(0)
  })

  test('leaves the components of an admin as they are', () => {
    const components = writing('update')
    const session = holding('admin')
    expect(withholdClosedFieldWrites(components, { app, session })).toBe(components)
  })
})

const allotments = (more: object = {}) =>
  ({
    name: 'allotments',
    tables: [
      {
        id: 1,
        name: 'plots',
        fields: ['plot', 'rent_state', 'word_left', 'waiting_since'].map((name, index) => ({
          id: index + 1,
          name,
          type: 'single-line-text',
        })),
        permissions: {
          read: 'all',
          create: 'all',
          update: 'all',
          fields: [
            { field: 'rent_state', read: ['admin'], write: ['admin'] },
            { field: 'word_left', read: 'authenticated', write: 'all' },
            { field: 'waiting_since', read: 'authenticated', write: 'authenticated' },
          ],
        },
      },
    ],
    ...more,
  }) as unknown as App

describe('withholdClosedFieldWrites for a reader with no session', () => {
  const steps = ['plot', 'rent_state', 'word_left', 'waiting_since'].map((field) => ({
    type: 'button',
    content: field,
    action: { type: 'crud', table: 'plots', operation: 'update', data: { [field]: 'x' } },
  })) as unknown as Page['components']
  const offered = (visited: App) =>
    withholdClosedFieldWrites(steps, { app: visited, session: undefined })?.map(
      (node) => (node as { readonly content?: string }).content
    )

  test('a visitor is offered the steps whose field the records API takes from her', () => {
    expect(offered(allotments())).toEqual(['plot', 'word_left'])
  })

  test('with sign-in, a signed-out visitor is offered the steps on the fields open to all', () => {
    const signIn = allotments({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    expect(offered(signIn)).toEqual(['plot', 'word_left'])
  })

  test('a mounted console keeps every step', () => {
    const console = allotments({ mountBasePath: '/_admin' })
    expect(withholdClosedFieldWrites(steps, { app: console, session: undefined })).toBe(steps)
  })
})

const step = (operation: string) => ({
  type: 'button',
  content: operation,
  action: { type: 'crud', table: 'visits', operation },
})

/** Which of the four steps a reader is offered: neither hidden nor drawn read only. */
const offeredIn = (components: readonly object[], session: SessionInfo) => {
  const page = { name: 'p', path: '/', components } as unknown as Page
  const gated = gatePageComponents({ rawPage: page, app, session, parentRecord: undefined })
  const [first] = (gated ?? []) as readonly { type: string; children?: readonly object[] }[]
  const drawn = first?.type === 'sheet' ? (first.children ?? []) : (gated ?? [])
  return drawn.map((node) => !/"display":"none"|"_readOnly":true/.test(JSON.stringify(node)))
}

describe('a step of a drawer and of a page', () => {
  const form = { type: 'form', dataSource: { table: 'visits', mode: 'single' } }
  const steps = [...['create', 'update', 'delete'].map(step), form]
  const drawer = { type: 'sheet', id: 'd', dataSource: { table: 'visits' }, children: steps }
  test.each([
    ['at the top of a page', steps],
    ['in a drawer', [drawer]],
  ])('%s is offered to someone a role on one record grants it', (_where, components) => {
    expect(offeredIn(components, holding('member', 'warden'))).toEqual([true, true, true, true])
    expect(offeredIn(components, holding('member'))).toEqual([false, false, false, false])
    expect(offeredIn(components, holding('viewer', 'warden'))).toEqual([false, false, false, false])
    expect(offeredIn(components, holding('admin'))).toEqual([true, true, true, true])
  })
})
