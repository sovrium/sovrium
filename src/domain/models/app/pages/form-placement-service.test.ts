/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isFormRefOffered, placesUnservedForm } from './form-placement-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'orders', fields: [], permissions: { create: ['editor'] } }],
  forms: [
    { id: 1, name: 'order', submitTo: { table: 'orders' } },
    { id: 2, name: 'intake', submitTo: { table: 'orders' }, access: { require: 'all' } },
    { id: 3, name: 'poll', submitTo: {} },
    { id: 4, name: 'draft', submitTo: {}, availability: { draft: true } },
    { id: 5, name: 'partners', submitTo: {}, access: { emailDomains: ['frames.example'] } },
  ],
} as unknown as App

const member: SessionInfo = { userId: 'u1', role: 'member' }

describe('isFormRefOffered', () => {
  test('a signed-in reader is offered a form when its table lets her create', () => {
    expect(isFormRefOffered('order', app, member)).toBe(false)
    expect(isFormRefOffered('order', app, { ...member, role: 'editor' })).toBe(true)
  })

  test('a visitor, a form with its own access and one writing to no table are not narrowed', () => {
    expect(isFormRefOffered('order', app, undefined)).toBe(true)
    expect(isFormRefOffered('intake', app, member)).toBe(true)
    expect(isFormRefOffered('poll', app, member)).toBe(true)
    expect(isFormRefOffered('gone', app, member)).toBe(true)
  })
})

const places = (formRef: string, session: SessionInfo | undefined) =>
  placesUnservedForm({ type: 'form', formRef }, app, { session, now: 0 })

describe('placesUnservedForm', () => {
  test('a draft is served to nobody', () => {
    expect(places('draft', member)).toBe(true)
    expect(places('poll', member)).toBe(false)
  })

  test('a form for some email domains is served to a confirmed address inside them', () => {
    const inside = { ...member, email: 'nora@frames.example' }
    expect(places('partners', { ...inside, emailVerified: true })).toBe(false)
    expect(places('partners', inside)).toBe(true)
    expect(places('partners', undefined)).toBe(true)
  })

  test('a node placing no form is left alone', () => {
    expect(placesUnservedForm({ type: 'text' }, app, { session: member, now: 0 })).toBe(false)
  })
})
