/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampedRecordFields } from '@/presentation/render/elements/crud-form/endpoint-form-with-record'
import { stampOpeningForms } from './opening-form-stamp'
import type { App } from '@/domain/models/app'

const app = {
  name: 'office',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: { table: 'customers' } },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'notes', type: 'long-text' },
        { id: 2, name: 'legal_name', type: 'single-line-text', required: true },
        { id: 3, name: 'credit', type: 'single-line-text', required: true },
        { id: 4, name: 'plan', type: 'single-line-text', required: true, default: 'basic' },
      ],
      permissions: { fields: [{ field: 'credit', read: ['admin'], write: ['admin'] }] },
    },
  ],
} as unknown as App

const form = (url: string) => ({ type: 'form', endpoint: { url, method: 'POST' }, fields: [] })
const page = { components: [{ type: 'dialog', children: [form('/api/organizations')] }] }

const askedIn = (stamped: typeof page): readonly string[] =>
  stampedRecordFields(stamped.components[0]?.children[0]).map(({ name }) => name)

describe('stampOpeningForms', () => {
  test('hands an opening form the required fields its opener may set, in the table order', () => {
    const admin = { role: 'admin', groups: [] }
    expect(askedIn(stampOpeningForms(page, app, admin, 'en'))).toEqual(['legal_name', 'credit'])
    const member = { role: 'member', groups: [] }
    expect(askedIn(stampOpeningForms(page, app, member, 'en'))).toEqual(['legal_name'])
  })

  test('leaves every other form, and every app keeping no such record, as they are', () => {
    const admin = { role: 'admin', groups: [] }
    const other = { components: [form('/api/other')] }
    expect(stampOpeningForms(other, app, admin, 'en')).toEqual(other)
    const bare = { ...app, auth: { ...app.auth, organizations: {} } } as unknown as App
    expect(stampOpeningForms(page, bare, admin, 'en')).toBe(page)
    expect(stampOpeningForms(page, app, undefined, 'en')).toBe(page)
  })
})
