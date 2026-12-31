/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { appPrintsPages, asPagePrintAction } from './page-print-action-service'

const pageOf = (components: readonly unknown[]) => ({
  pages: [{ name: 'summary', path: '/summary', components }],
})

describe('asPagePrintAction', () => {
  test('a print action is one, with its paper', () => {
    expect(asPagePrintAction({ type: 'print', paper: 'a5' })).toEqual({
      type: 'print',
      paper: 'a5',
    })
  })

  test('a view print, another action or a non-object is not', () => {
    expect(asPagePrintAction({ action: 'openPrint', table: 'orders' })).toBeUndefined()
    expect(asPagePrintAction({ type: 'toast', message: 'Hi' })).toBeUndefined()
    expect(asPagePrintAction('print')).toBeUndefined()
    expect(asPagePrintAction(undefined)).toBeUndefined()
  })
})

describe('appPrintsPages', () => {
  test('an app that declares no page print and no medium prints no page', () => {
    expect(appPrintsPages(undefined)).toBe(false)
    expect(appPrintsPages({})).toBe(false)
    expect(
      appPrintsPages(
        pageOf([
          { type: 'text', content: 'Hello', visibility: { roles: ['manager'] } },
          { type: 'button', content: 'Print', action: { action: 'openPrint', table: 'orders' } },
        ])
      )
    ).toBe(false)
  })

  test('a print button prints, at any depth', () => {
    expect(
      appPrintsPages(
        pageOf([{ type: 'container', children: [{ type: 'button', action: { type: 'print' } }] }])
      )
    ).toBe(true)
  })

  test('a print menu row prints', () => {
    expect(
      appPrintsPages(
        pageOf([
          { type: 'dropdown-menu', menuItems: [{ label: 'Print', action: { type: 'print' } }] },
        ])
      )
    ).toBe(true)
  })

  test('a component shown on one medium only prints', () => {
    expect(
      appPrintsPages(pageOf([{ type: 'text', content: 'Hint', visibility: { media: 'screen' } }]))
    ).toBe(true)
  })

  test('a shared component declaring a print counts too', () => {
    expect(
      appPrintsPages({
        pages: [],
        components: [{ name: 'report-bar', type: 'button', action: { type: 'print' } }],
      })
    ).toBe(true)
  })
})
