/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { embeddedFormsServe } from './embedded-forms-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = {
  name: 'gated-forms',
  forms: [
    { id: 1, name: 'admin-contact', access: { require: ['admin'] } },
    { id: 2, name: 'newsletter' },
  ],
} as unknown as App

const serves = (components: readonly unknown[], session: SessionInfo | undefined) =>
  embeddedFormsServe(components, app, session)

const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

const gatedDialog = { type: 'dialog', props: { id: 'd' }, formRef: 'admin-contact' }

describe('embeddedFormsServe', () => {
  test('denies a member a page embedding an admin-only form', () => {
    const page = [{ type: 'form', formRef: 'admin-contact' }]
    expect(serves(page, member)).toBe(false)
    expect(serves(page, admin)).toBe(true)
  })

  test('denies a member a page whose top-level dialog embeds an admin-only form', () => {
    const page = [gatedDialog]
    expect(serves(page, member)).toBe(false)
    expect(serves(page, undefined)).toBe(false)
    expect(serves(page, admin)).toBe(true)
  })

  test('denies a member a page whose NESTED dialog embeds an admin-only form', () => {
    const page = [{ type: 'container', children: [{ type: 'flex', children: [gatedDialog] }] }]
    expect(serves(page, member)).toBe(false)
  })

  test('denies through a responsive children override', () => {
    const page = [
      { type: 'container', children: [], responsive: { md: { children: [gatedDialog] } } },
    ]
    expect(serves(page, member)).toBe(false)
  })

  test('allows when the gated dialog is hidden from the session by visibility', () => {
    const page = [{ ...gatedDialog, visibility: { roles: ['admin'] } }]
    expect(serves(page, member)).toBe(true)
  })

  test('allows a dialog embedding a public form', () => {
    const page = [{ type: 'dialog', props: { id: 'n' }, formRef: 'newsletter' }]
    expect(serves(page, undefined)).toBe(true)
  })

  test('denies through a card footer, and reads no form in a card drawn once per record', () => {
    expect(serves([{ type: 'card', footer: [gatedDialog] }], member)).toBe(false)
    expect(serves([{ type: 'gallery', galleryCard: { children: [gatedDialog] } }], member)).toBe(
      true
    )
  })

  test('allows a page embedding no form', () => {
    expect(serves([{ type: 'text', content: 'Hello' }], undefined)).toBe(true)
    expect(embeddedFormsServe(undefined, app, undefined)).toBe(true)
  })
})
