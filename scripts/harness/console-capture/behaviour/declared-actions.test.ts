/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readConsolePages } from './console-sources'
import { coverageOf, declaredOf, resolveLabel } from './declared-actions'
import type { CensusItem } from './census'

describe('declaredOf, over the real console', () => {
  test('floors the walk: pages, hrefs and actions', async () => {
    const census = declaredOf(await readConsolePages())
    expect(census.pages).toBeGreaterThanOrEqual(30)
    expect(census.hrefs).toBeGreaterThanOrEqual(100)
    expect(census.actions).toBeGreaterThanOrEqual(50)
  })
})

const item = (over: Partial<CensusItem>): CensusItem => ({
  role: 'link',
  name: 'Users',
  tag: 'a',
  chrome: false,
  selector: 'a',
  key: 'link:users',
  ...over,
})

describe('coverageOf', () => {
  const strings = { 'admin.crumb.users': 'Users', 'admin.users.invite': 'Invite' }

  test('joins on href pathname under the mount, then on the resolved label', () => {
    const declared = declaredOf([
      {
        path: '/',
        sections: [
          { type: 'link', href: '/users', label: '$t:admin.crumb.users' },
          {
            type: 'button',
            label: '$t:admin.users.invite',
            action: { type: 'fetch', url: '/api/x', method: 'POST' },
          },
          { type: 'link', href: '/forms' },
        ],
      },
    ]).byPage.get('/')
    const census = [
      item({ href: '/_admin/users' }),
      item({ role: 'button', name: 'Invite', tag: 'button', key: 'button:invite' }),
      item({ role: 'button', name: 'Theme', key: 'button:theme' }),
    ]
    expect(coverageOf(declared ?? [], census, strings, '/_admin')).toEqual({
      declaredNotInDom: ['href /forms'],
      inDomNotDeclared: ['button:theme'],
    })
  })

  test('labels resolve through the string table', () => {
    expect(resolveLabel('$t:admin.crumb.users', strings)).toBe('Users')
    expect(resolveLabel('Plain', strings)).toBe('Plain')
    expect(resolveLabel(undefined, strings)).toBeUndefined()
  })
})
