/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeFlash, declaredUpdateFlash, withFlashToast } from './form-flash'
import type { App } from '@/domain/models/app'

const editForm = (onSuccess: Record<string, unknown>) => ({
  type: 'form',
  action: { type: 'crud', operation: 'update', table: 'contacts', onSuccess },
})

const appWith = (components: readonly unknown[]) =>
  ({
    name: 'crm',
    pages: [{ name: 'contact', path: '/contacts/:id', components }],
  }) as unknown as App

describe('declaredUpdateFlash', () => {
  test('finds the toast of the edit form on the page the POST came from, at any depth', () => {
    const app = appWith([
      { type: 'dialog', children: [editForm({ toast: { message: 'Contact saved' } })] },
    ])
    expect(declaredUpdateFlash(app, '/contacts/1', 'contacts')).toEqual({
      message: 'Contact saved',
    })
  })

  test('nothing for a form that navigates, another table, or another page', () => {
    const app = appWith([editForm({ toast: { message: 'Saved' }, navigate: '/contacts' })])
    expect(declaredUpdateFlash(app, '/contacts/1', 'contacts')).toBeUndefined()
    const other = appWith([editForm({ toast: { message: 'Saved' } })])
    expect(declaredUpdateFlash(other, '/contacts/1', 'deals')).toBeUndefined()
    expect(declaredUpdateFlash(other, '/deals/1', 'contacts')).toBeUndefined()
  })
})

describe('decodeFlash', () => {
  test('reads a carried toast and refuses anything else', () => {
    expect(decodeFlash('{"message":"Saved","variant":"info"}')).toEqual({
      message: 'Saved',
      variant: 'info',
    })
    expect(decodeFlash('not json')).toBeUndefined()
    expect(decodeFlash('{"variant":"info"}')).toBeUndefined()
  })
})

describe('withFlashToast', () => {
  test('draws the toast as escaped text before the end of the body', () => {
    const html = withFlashToast('<html><body><p>x</p></body></html>', {
      message: '<b>Saved</b>',
    })
    expect(html).toContain('&lt;b&gt;Saved&lt;/b&gt;')
    expect(html.indexOf('data-form-flash')).toBeLessThan(html.indexOf('</body>'))
  })

  test('uses the page’s own toast container when it declares one', () => {
    const html = withFlashToast('<body><div data-sonner-toaster="" role="status"></div></body>', {
      message: 'Saved',
    })
    expect(html.match(/data-sonner-toaster/g)).toHaveLength(1)
  })
})
