/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isMenu, withMenuLine, withoutMenuLines } from './edit-operation-menu-service'

const CALLS = { label: 'Calls', href: '/calls' }
const HOME = { label: 'Home', href: '/home' }
const toCalls = (address: unknown): boolean => address === '/calls'

const palette = (...items: readonly unknown[]) => ({
  type: 'command-palette',
  groups: [{ label: 'Go to', items }],
})
const bar = (...items: readonly unknown[]) => ({
  type: 'menubar',
  menus: [{ label: 'File', items }],
})
/** A line that opens a page through its action, as those of a menu bar do. */
const opening = (label: string, path: string) => ({ label, action: { type: 'navigate', path } })

describe('withoutMenuLines', () => {
  test('takes the line out of a menu, with the group it leaves empty', () => {
    const menu = {
      type: 'sidebar',
      groups: [
        { label: 'Work', items: [HOME, CALLS] },
        { label: 'Log', items: [CALLS] },
      ],
    }
    expect(withoutMenuLines([{ children: [menu] }], toCalls)).toEqual({
      node: [{ children: [{ type: 'sidebar', groups: [{ label: 'Work', items: [HOME] }] }] }],
      removed: [CALLS, { label: 'Log', items: [CALLS] }],
    })
  })

  test('keeps a group that also lists records, and a line that opens others of its own', () => {
    const menu = {
      type: 'sidebar',
      groups: [
        { label: 'Log', items: [CALLS], source: { table: 'calls' } },
        { label: 'Work', items: [{ ...CALLS, children: [HOME] }] },
      ],
    }
    expect(withoutMenuLines(menu, toCalls).node).toEqual({
      type: 'sidebar',
      groups: [
        { label: 'Log', source: { table: 'calls' } },
        { label: 'Work', items: [{ label: 'Calls', children: [HOME] }] },
      ],
    })
  })

  test('reads a navigation bar too, and nothing outside a menu', () => {
    const nav = { type: 'navigation-menu', navItems: [{ label: 'More', children: [CALLS] }, HOME] }
    expect(withoutMenuLines(nav, toCalls).node).toEqual({
      type: 'navigation-menu',
      navItems: [HOME],
    })
    const page = { type: 'breadcrumb', breadcrumbItems: [CALLS] }
    expect(withoutMenuLines(page, toCalls)).toEqual({ node: page, removed: [] })
  })

  test('takes out a command with a shortcut: its keys are no lines of its own', () => {
    const command = { ...CALLS, shortcut: ['G', 'C'] }
    const home = { ...HOME, shortcut: ['G', 'H'] }
    expect(withoutMenuLines(palette(command, home), toCalls)).toEqual({
      node: palette(home),
      removed: [command],
    })
  })

  test('takes out a line that opens the page through an action', () => {
    const calls = opening('Calls', '/calls')
    const home = opening('Home', '/home')
    const print = { label: 'Print', action: { type: 'print' } }
    expect(withoutMenuLines(bar(calls, home, print), toCalls)).toEqual({
      node: bar(home, print),
      removed: [calls],
    })
    // One that opens lines of its own keeps them, and leads nowhere itself.
    expect(withoutMenuLines(bar({ ...calls, children: [home] }), toCalls).node).toEqual(
      bar({ label: 'Calls', children: [home] })
    )
    // The address written on a line is the one it opens, whatever its action.
    const elsewhere = { ...calls, href: '/home' }
    expect(withoutMenuLines(bar(elsewhere), toCalls).removed).toEqual([])
  })
})

describe('isMenu', () => {
  test('a sidebar is a menu, a list of links in a page is not', () => {
    expect(isMenu({ type: 'sidebar' })).toBe(true)
    expect(isMenu({ type: 'container' })).toBe(false)
    expect(isMenu(undefined)).toBe(false)
  })
})

const side = (...groups: readonly unknown[]) => ({ type: 'sidebar', groups })
const at = (...addresses: readonly string[]) => new Set(addresses)

describe('withMenuLine', () => {
  const LATE = { label: 'Late', href: '/late', icon: 'list' }
  const line = { label: 'Late', href: '/late' }
  const TASKS = { label: 'Tasks', href: '/tasks' }

  test('goes after the last line of the same kind of thing, the closest pages first', () => {
    const menu = side({ items: [HOME] }, { label: 'Work', items: [TASKS, CALLS] })
    expect(withMenuLine([menu], LATE, [at('/tasks'), at('/home')])).toEqual({
      node: [side({ items: [HOME] }, { label: 'Work', items: [TASKS, line, CALLS] })],
      isPlaced: true,
    })
    expect(withMenuLine(menu, LATE, [at('/boards'), at('/home')]).node).toEqual(
      side({ items: [HOME, line] }, { label: 'Work', items: [TASKS, CALLS] })
    )
  })

  test('ends the longest group when no line is of that kind, with an icon when the others have one', () => {
    const iconed = [HOME, TASKS].map((each) => ({ ...each, icon: 'sun' }))
    expect(withMenuLine(side({ items: [CALLS] }, { items: iconed }), LATE, []).node).toEqual(
      side({ items: [CALLS] }, { items: [...iconed, LATE] })
    )
  })

  test('goes in the menu the pages show most, never in one for visitors nor in a phone tab bar', () => {
    const own = side({ items: [{ label: 'Rules', href: '/rules' }] })
    const bar = { type: 'navigation-menu', layout: 'bottom-bar', navItems: [TASKS] }
    const visitors = { ...side({ items: [TASKS] }), visibility: { roles: ['unauthenticated'] } }
    const menu = side({ items: [HOME] })
    expect(withMenuLine([menu, own, menu, bar, visitors], LATE, [at('/tasks')]).node).toEqual([
      side({ items: [HOME, line] }),
      own,
      side({ items: [HOME, line] }),
      bar,
      visitors,
    ])
    expect(withMenuLine([bar, visitors], LATE, [])).toEqual({
      node: [bar, visitors],
      isPlaced: false,
    })
  })

  test('reads the lines under a line, never a list of words written on it', () => {
    const keyed = { ...HOME, shortcut: ['G', 'H'], children: [TASKS] }
    expect(withMenuLine(side({ items: [keyed, CALLS] }), LATE, [at('/tasks')]).node).toEqual(
      side({ items: [keyed, line, CALLS] })
    )
  })

  test('goes in the bar at the top of the pages of an app without a sidebar', () => {
    const bar = { type: 'navigation-menu', navItems: [HOME, CALLS] }
    expect(withMenuLine(bar, LATE, [at('/home')]).node).toEqual({
      type: 'navigation-menu',
      navItems: [HOME, line, CALLS],
    })
  })
})
