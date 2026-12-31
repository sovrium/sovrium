/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { openPressesOf, openPressReason, pageReachOf } from './manual-press-reach-service'

const selfService = new Set(['member'])

describe('pageReachOf', () => {
  test('no access, all, or only a shared password: anyone', () => {
    for (const access of [undefined, 'all', { require: 'all', password: '$env.PAGE_PASSWORD' }]) {
      expect(pageReachOf(access, selfService)).toEqual({ kind: 'anyone' })
    }
  })

  test('authenticated, plain or extended: any signed-in account', () => {
    for (const access of ['authenticated', { require: 'authenticated', redirectTo: '/login' }]) {
      expect(pageReachOf(access, selfService)).toEqual({ kind: 'signed-in' })
    }
  })

  test('a role list holding a self-service role names it; one holding none is closed', () => {
    expect(pageReachOf(['admin', 'member'], selfService)).toEqual({ kind: 'role', role: 'member' })
    expect(pageReachOf(['admin', 'finance'], selfService)).toBeUndefined()
    expect(pageReachOf({ require: ['admin'], redirectTo: '/login' }, selfService)).toBeUndefined()
  })
})

describe('openPressesOf', () => {
  const button = { type: 'button', action: { type: 'automation', name: 'archive' } }

  test('lists the open pages binding the automation, and only those', () => {
    const config = {
      pages: [
        { name: 'desk', path: '/desk', access: ['admin'], components: [button] },
        { name: 'home', path: '/', components: [button] },
        { name: 'about', path: '/about', components: [] },
      ],
    }
    const presses = openPressesOf(config, 'archive', selfService)
    expect(presses).toEqual([{ page: 'home', reach: { kind: 'anyone' } }])
    expect(presses.map(openPressReason)).toEqual([
      "a control on page 'home', which anyone may open",
    ])
  })

  test('words each reach as a refusal does', () => {
    expect(openPressReason({ page: 'p', reach: { kind: 'signed-in' } })).toBe(
      "a control on page 'p', which any signed-in account may open"
    )
    expect(openPressReason({ page: 'p', reach: { kind: 'role', role: 'member' } })).toBe(
      "a control on page 'p', which any 'member' account may open"
    )
  })
})
