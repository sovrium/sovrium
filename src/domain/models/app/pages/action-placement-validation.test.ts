/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

const escalate = (extra: Record<string, unknown>) => ({
  type: 'automation',
  name: 'escalate-ticket',
  ...extra,
})

const page = (component: Record<string, unknown>) => ({
  name: 'desk',
  path: '/desk',
  components: [component],
})

const violationsOf = (component: Record<string, unknown>) =>
  collectPageBindingViolations(page(component))

const button = (action: Record<string, unknown>) => ({ type: 'button', content: 'Go', action })

const rowAction = (action: Record<string, unknown>) => ({
  type: 'table',
  dataSource: { table: 'tickets' },
  columns: [{ type: 'actions', label: 'Actions', actions: [{ label: 'Go', action }] }],
})

const menuItem = (action: Record<string, unknown>) => ({
  type: 'dropdown-menu',
  triggerLabel: 'More',
  menuItems: [{ label: 'Go', action }],
})

describe('collectPageBindingViolations — action placement', () => {
  test('accepts a button that toasts, closes and navigates', () => {
    expect(
      violationsOf(
        button(escalate({ onSuccess: { toast: { message: 'Done' }, close: true, navigate: '/' } }))
      )
    ).toEqual([])
  })

  test('accepts onSuccess.type navigate on a button', () => {
    expect(
      violationsOf(button(escalate({ onSuccess: { type: 'navigate', navigate: '/' } })))
    ).toEqual([])
  })

  test('refuses a button asking for an inline message, naming the type, the place and navigate', () => {
    const [message] = violationsOf(button(escalate({ onSuccess: { type: 'message' } })))
    expect(message).toMatch(/onSuccess\.type 'message'/)
    expect(message).toMatch(/button/)
    expect(message).toMatch(/navigate/)
  })

  test('refuses a form-only key on a row action, naming the row action', () => {
    const [message] = violationsOf(rowAction(escalate({ onSuccess: { preserveFields: ['a'] } })))
    expect(message).toMatch(/onSuccess\.preserveFields/)
    expect(message).toMatch(/row action/)
  })

  test('refuses a success-page redirect on a menu item, pointing at navigate', () => {
    const [message] = violationsOf(menuItem(escalate({ onSuccess: { redirect: '/tickets' } })))
    expect(message).toMatch(/onSuccess\.redirect/)
    expect(message).toMatch(/menu item/)
    expect(message).toMatch(/navigate/)
  })

  test('keeps the form-only keys on a form action', () => {
    expect(
      violationsOf({
        type: 'form',
        action: {
          type: 'crud',
          operation: 'create',
          table: 'tickets',
          onSuccess: { type: 'reset', preserveFields: ['subject'] },
        },
      })
    ).toEqual([])
  })

  test('refuses an onError key other than toast, on any component action', () => {
    const [message] = violationsOf(button(escalate({ onError: { navigate: '/errors' } })))
    expect(message).toMatch(/onError/)
    expect(message).toMatch(/'navigate'/)
    expect(message).toMatch(/onError\.toast/)
    expect(
      violationsOf({
        type: 'form',
        action: { type: 'crud', operation: 'create', table: 't', onError: { type: 'message' } },
      })
    ).toHaveLength(1)
  })

  test('accepts an onError toast', () => {
    expect(violationsOf(button(escalate({ onError: { toast: { message: 'Failed' } } })))).toEqual(
      []
    )
  })

  test('refuses role-landing outside an auth login, and accepts it on one', () => {
    const [message] = violationsOf(
      button({ type: 'auth', method: 'logout', onSuccess: { type: 'role-landing' } })
    )
    expect(message).toMatch(/role-landing/)
    expect(message).toMatch(/auth/)
    expect(message).toMatch(/login/)
    expect(
      violationsOf({
        type: 'form',
        action: { type: 'auth', method: 'login', onSuccess: { type: 'role-landing' } },
      })
    ).toEqual([])
  })

  test('leaves a fetch action, whose slots are toasts, to its own schema', () => {
    expect(
      violationsOf(
        button({ type: 'fetch', url: '/x', onError: { type: 'toast', message: 'Failed' } })
      )
    ).toEqual([])
  })
})

const editForm = (onSuccess: Record<string, unknown>) => ({
  type: 'form',
  action: { type: 'crud', operation: 'update', table: 'tickets', onSuccess },
})

describe('collectPageBindingViolations — an answered action stays on this site', () => {
  const partner = 'https://partner-ceramics.example/thanks'
  const offSite = (violations: readonly string[]) =>
    violations.filter((violation) => violation.includes(`"${partner}"`))

  test('refuses another site on a button, naming the page, the address and what to write', () => {
    const [refusal, ...rest] = offSite(
      violationsOf(button(escalate({ onSuccess: { navigate: partner } })))
    )
    expect(rest).toEqual([])
    expect(refusal).toContain('page "desk"')
    expect(refusal).toContain('another site')
    expect(refusal).toContain('a path on this site')
    expect(refusal).toContain('use a link')
  })

  test('refuses it on a row action and a menu item', () => {
    expect(
      offSite(violationsOf(rowAction(escalate({ onSuccess: { navigate: partner } }))))
    ).toHaveLength(1)
    expect(
      offSite(violationsOf(menuItem(escalate({ onSuccess: { navigate: partner } }))))
    ).toHaveLength(1)
  })

  test('refuses it on a fetch slot, an endpoint form and a file upload', () => {
    const fetchSlot = { type: 'toast', message: 'Sent', navigate: partner }
    expect(
      offSite(violationsOf(button({ type: 'fetch', url: '/x', onSuccess: fetchSlot })))
    ).toHaveLength(1)
    expect(
      offSite(
        violationsOf({
          type: 'form',
          endpoint: { url: '/x', method: 'POST', onSuccess: fetchSlot },
        })
      )
    ).toHaveLength(1)
    expect(
      offSite(violationsOf({ type: 'file-upload', uploadAction: '/x', onSuccess: fetchSlot }))
    ).toHaveLength(1)
  })

  test("refuses it on an edit form's navigate and on its success page's redirect", () => {
    expect(offSite(violationsOf(editForm({ navigate: partner })))).toHaveLength(1)
    expect(
      offSite(violationsOf(editForm({ type: 'successPage', title: 'Saved', redirect: partner })))
    ).toHaveLength(1)
  })

  test('refuses the address whatever the case of its scheme, and an http one', () => {
    expect(
      violationsOf(button(escalate({ onSuccess: { navigate: 'HTTP://partner.example/' } })))
    ).toHaveLength(1)
  })

  test('refuses a protocol-relative address, slashes or backslashes', () => {
    for (const navigate of [
      '//partner.example/',
      '\\\\partner.example',
      'https:\\\\partner.example',
    ]) {
      expect(violationsOf(button(escalate({ onSuccess: { navigate } }))), navigate).toHaveLength(1)
    }
  })

  test('accepts a path on this site, a relative address and an address filled from the answer', () => {
    for (const navigate of ['/bookings/receipt', 'receipt', '?saved=1', '#done', '$response.url']) {
      expect(violationsOf(button(escalate({ onSuccess: { navigate } })))).toEqual([])
    }
  })
})

const sheet = (operation: string) => ({
  type: 'sheet',
  id: 'fiche-article',
  dataSource: { table: 'posts' },
  actions: [{ label: 'Dupliquer', action: { type: 'crud', operation, table: 'posts' } }],
})

describe('collectPageBindingViolations — a record sheet footer crud action', () => {
  test('refuses operation: create, naming the footer action, its sheet and what to write', () => {
    const [message] = violationsOf(sheet('create'))
    expect(message).toMatch(/operation: create/)
    expect(message).toMatch(/footer action 'Dupliquer' of sheet 'fiche-article'/)
    expect(message).toMatch(/form/)
  })

  test.each(['delete', 'update'])('accepts operation: %s', (operation) => {
    expect(violationsOf(sheet(operation))).toEqual([])
  })

  test('leaves a sheet with no dataSource alone', () => {
    const { dataSource: _bound, ...unbound } = sheet('create')
    expect(violationsOf(unbound)).toEqual([])
  })
})
