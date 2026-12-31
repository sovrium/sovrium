/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withOfferedSteps } from './component-steps-service'

const keep = { label: 'Called them', action: { type: 'toast', message: 'Called' } }
const drop = { label: 'Write it off', action: { type: 'crud' } }
const isOffered = (step: { readonly action?: unknown }): boolean => step.action !== drop.action
const offered = (node: object): unknown => withOfferedSteps(node, isOffered)
const steps = (...actions: readonly object[]) => ({ type: 'actions', actions })
const menu = (...menuItems: readonly object[]) => ({ type: 'dropdown-menu', menuItems })
const under = (...children: readonly object[]) => ({ label: 'More', children })
const bar = (...menus: readonly object[]) => ({ type: 'menubar', menus })

describe('withOfferedSteps', () => {
  test.each(['button', 'alert-dialog'])('a %s leaves with its step', (type) => {
    expect(offered({ type, action: drop.action })).toBeUndefined()
    expect(offered({ type, action: keep.action })).toEqual({ type, action: keep.action })
  })

  test('a grid keeps its other columns, and loses an actions column left with no step', () => {
    const column = { field: 'client' }
    const grid = { type: 'table', columns: [column, steps(keep, drop), steps(drop)] }
    expect(offered(grid)).toEqual({ type: 'table', columns: [column, steps(keep)] })
  })

  test('a grid left with no bulk action keeps its selection bar', () => {
    const grid = { type: 'table', selection: { mode: 'multiple' } }
    expect(offered({ ...grid, bulkActions: [drop] })).toEqual(grid)
    expect(offered({ ...grid, bulkActions: [keep, drop] })).toEqual({
      ...grid,
      bulkActions: [keep],
    })
  })

  test('a sheet loses the step alone', () => {
    expect(offered({ type: 'sheet', actions: [drop] })).toEqual({ type: 'sheet' })
  })

  test('a menu loses a sub-menu left with no row, and leaves with its last one', () => {
    expect(offered(menu(keep, under(drop)))).toEqual(menu(keep))
    expect(offered(menu(under(keep, drop)))).toEqual(menu(under(keep)))
    expect(offered(menu(under(under(drop))))).toBeUndefined()
  })

  test('a heading or a divider goes with the rows it stood for', () => {
    const divider = { separator: true }
    const money = { label: 'Money', heading: true }
    expect(offered(menu(keep, divider, money, drop))).toEqual(menu(keep))
    expect(offered(menu(drop, divider, keep, divider, keep))).toEqual(menu(keep, divider, keep))
    expect(offered(menu(money, divider, drop))).toBeUndefined()
  })

  test('a menu bar loses an empty menu, and leaves with its last one', () => {
    const kept = { label: 'Job', items: [keep] }
    expect(offered(bar(kept, { label: 'Money', items: [drop] }))).toEqual(bar(kept))
    expect(offered(bar({ label: 'Money', items: [drop] }))).toBeUndefined()
  })

  test('a context menu left with no row draws what it wraps', () => {
    const children = [{ type: 'text', content: 'The job' }]
    expect(offered({ type: 'context-menu', children, menuItems: [drop] })).toEqual({
      type: 'container',
      children,
    })
  })

  test('a component with nothing to lose is the same one', () => {
    const nodes = [
      { type: 'table', columns: [{ type: 'actions', actions: [keep] }], bulkActions: [keep] },
      { type: 'dropdown-menu', menuItems: [{ separator: true }, keep] },
      { type: 'context-menu', children: [] },
      { type: 'dropdown-menu' },
      { type: 'form', action: drop.action },
    ]
    for (const node of nodes) expect(offered(node)).toBe(node)
  })
})
