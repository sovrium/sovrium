/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { newPageEntryOf } from './new-page-service'

const DECLARED = [
  { name: 'dashboard', path: '/dashboard', components: [] },
  { name: 'settings', path: '/settings', access: { require: ['admin'] }, components: [] },
]

const drawn = (declares?: { readonly path?: string; readonly like?: string }) => ({
  page: 'usage',
  drawing: 'usage/Usage.dc.html',
  nodes: [],
  stamp: [],
  ...(declares === undefined ? {} : { declares }),
})

describe('newPageEntryOf', () => {
  test('names the page from its board, at /<name>, with no access of its own', () => {
    expect(newPageEntryOf(drawn(), DECLARED)).toEqual({
      entry: { name: 'usage', path: '/usage', components: [] },
      created: { path: '/usage' },
    })
  })

  test("takes the board's path and the access of the page it is like", () => {
    expect(newPageEntryOf(drawn({ path: '/settings/usage', like: 'settings' }), DECLARED)).toEqual({
      entry: {
        name: 'usage',
        path: '/settings/usage',
        access: { require: ['admin'] },
        components: [],
      },
      created: { path: '/settings/usage', like: 'settings' },
    })
  })

  test('refuses a path a declared page takes, and a model the config does not declare', () => {
    const taken = newPageEntryOf(drawn({ path: '/dashboard' }), DECLARED)
    expect('refusal' in taken && taken.refusal).toContain('usage/Usage.dc.html')
    expect('refusal' in taken && taken.refusal).toContain('dashboard already takes')
    const unknown = newPageEntryOf(drawn({ like: 'billing' }), DECLARED)
    expect('refusal' in unknown && unknown.refusal).toContain('billing')
  })

  test('refuses a path the router answers as a declared one: a trailing slash is the same address', () => {
    const slashed = newPageEntryOf(drawn({ path: '/dashboard/' }), DECLARED)
    expect('refusal' in slashed && slashed.refusal).toContain('dashboard already takes')
    const created = [...DECLARED, { name: 'usage', path: '/usage', components: [] }]
    const twice = newPageEntryOf({ ...drawn(), page: 'usage-copy' }, created)
    expect(twice).toMatchObject({ entry: { path: '/usage-copy' } })
    const again = newPageEntryOf(drawn({ path: '/usage' }), created)
    expect('refusal' in again && again.refusal).toContain('usage already takes')
  })

  test('refuses a path that is no page path, naming the board and the path it draws', () => {
    const spaced = newPageEntryOf(drawn({ path: 'Seat Usage' }), DECLARED)
    expect('refusal' in spaced && spaced.refusal).toContain('usage/Usage.dc.html')
    expect('refusal' in spaced && spaced.refusal).toContain('Seat Usage')
    expect('refusal' in spaced && spaced.refusal).toContain('no page path')
    const upper = newPageEntryOf(drawn({ path: '/Usage' }), DECLARED)
    expect('refusal' in upper && upper.refusal).toContain('no page path')
    expect(newPageEntryOf(drawn({ path: '/reports/:id' }), DECLARED)).toMatchObject({
      entry: { path: '/reports/:id' },
    })
  })

  test('copies the access of the page it is like, never more: a public model gives no access', () => {
    const fresh = newPageEntryOf(drawn({ like: 'dashboard' }), DECLARED)
    expect('entry' in fresh && fresh.entry).toEqual({
      name: 'usage',
      path: '/usage',
      components: [],
    })
  })
})
