/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gatePrintActions, isOpenPrintAdmitted, printLanguageCode } from './open-print-gate'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const orders = {
  id: 1,
  name: 'orders',
  fields: [],
  permissions: { read: ['manager', 'driver', 'admin'], export: ['manager', 'admin'] },
  views: [
    { id: 'open', name: 'Open', permissions: { read: 'authenticated' } },
    { id: 'review', name: 'Review', permissions: { read: ['admin'] } },
    { id: 'plain', name: 'Plain' },
  ],
}

const signedInApp = {
  name: 'bakery',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [orders],
} as unknown as App

const shop = (permissions: Readonly<Record<string, unknown>>) =>
  ({
    name: 'shop',
    tables: [{ ...orders, permissions, views: [{ id: 'all', name: 'All' }] }],
  }) as unknown as App

const as = (role: string): SessionInfo => ({ userId: `u-${role}`, role })
const button = (view?: string) => ({
  type: 'button',
  action: { action: 'openPrint', table: 'orders', ...(view === undefined ? {} : { view }) },
})

describe('isOpenPrintAdmitted', () => {
  test('keeps every node holding no print action', () => {
    expect(isOpenPrintAdmitted({ type: 'text' }, { app: signedInApp, session: undefined })).toBe(
      true
    )
  })

  const cases: readonly (readonly [string, string | undefined, string | undefined, boolean])[] = [
    // role, view, expected verdict
    ['manager', undefined, undefined, true],
    ['manager', 'open', undefined, true],
    ['manager', 'plain', undefined, true],
    ['manager', 'review', undefined, false],
    ['admin', 'review', undefined, true],
    ['driver', 'open', undefined, false],
    ['courier', undefined, undefined, false],
    ['manager', 'nope', undefined, false],
  ]
  for (const [role, view, , admitted] of cases) {
    test(`a ${role} printing ${view ?? 'the table'} is ${admitted ? 'drawn' : 'left out'}`, () => {
      expect(isOpenPrintAdmitted(button(view), { app: signedInApp, session: as(role) })).toBe(
        admitted
      )
    })
  }

  test('a signed-out visitor of an app with sign-in is never drawn the button', () => {
    expect(isOpenPrintAdmitted(button('open'), { app: signedInApp, session: undefined })).toBe(
      false
    )
  })

  test('a visitor of an app without sign-in is drawn it exactly when read and export are open', () => {
    const open = shop({ read: 'all', export: 'all' })
    expect(isOpenPrintAdmitted(button('all'), { app: open, session: undefined })).toBe(true)
    // An unset `export` admits everyone who may read, the visitor included.
    expect(
      isOpenPrintAdmitted(button('all'), { app: shop({ read: 'all' }), session: undefined })
    ).toBe(true)
    expect(
      isOpenPrintAdmitted(button('all'), {
        app: shop({ read: 'all', export: ['manager'] }),
        session: undefined,
      })
    ).toBe(false)
    expect(
      isOpenPrintAdmitted(button('all'), {
        app: shop({ read: ['manager'], export: 'all' }),
        session: undefined,
      })
    ).toBe(false)
  })

  test('a mounted console page, whose caller powers are stated, draws none', () => {
    expect(
      isOpenPrintAdmitted(button(), {
        app: signedInApp,
        session: as('admin'),
        granted: new Set(),
      })
    ).toBe(false)
  })
})

describe('gatePrintActions', () => {
  const bilingual = {
    ...signedInApp,
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
    },
  } as unknown as App

  test("names a button's view by its id", () => {
    expect(gatePrintActions(button('Open'), { app: signedInApp, session: as('manager') })).toEqual(
      button('open')
    )
  })

  test('draws a menu row as a new-tab link to the document, in the page language code', () => {
    const menu = {
      type: 'dropdown-menu',
      menuItems: [
        { label: 'Print', action: { action: 'openPrint', table: 'orders', view: 'Open' } },
        { label: 'Review', action: { action: 'openPrint', table: 'orders', view: 'review' } },
      ],
    }
    expect(
      gatePrintActions(menu, { app: bilingual, session: as('manager'), lang: 'fr-FR' })
    ).toEqual({
      type: 'dropdown-menu',
      menuItems: [
        {
          label: 'Print',
          action: {
            type: 'navigate',
            path: '/api/tables/orders/print?view=open&lang=fr',
            openInNewTab: true,
          },
        },
      ],
    })
  })
})

describe('printLanguageCode', () => {
  test('carries a declared code, never a locale, and the default for an undeclared one', () => {
    const languages = {
      default: 'en',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
    } as never
    expect(printLanguageCode('fr-FR', languages)).toBe('fr')
    expect(printLanguageCode('de', languages)).toBe('en')
    expect(printLanguageCode('en-US', undefined)).toBe('en-US')
  })
})
