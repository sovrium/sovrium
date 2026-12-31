/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  emailExportActionAdmits,
  openEmailExportActionOf,
  pageDeclaresEmailExport,
  resolveEmailExportAction,
  type EmailExportSend,
} from './page-email-export-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const button = (action: Readonly<Record<string, unknown>>) => ({
  type: 'button',
  content: 'Email this list',
  action: { action: 'openEmailExport', table: 'Workshop Registrations', ...action },
})

const makeApp = (overrides: Readonly<Record<string, unknown>>): App =>
  ({
    name: 'workshops',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 2,
        name: 'Workshop Registrations',
        fields: [],
        views: [
          { id: 'confirmed', name: 'Confirmed' },
          { id: 'everyone', name: 'Everyone' },
        ],
      },
    ],
    pages: [],
    ...overrides,
  }) as unknown as App

const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

const send = (overrides: Partial<EmailExportSend> = {}): EmailExportSend => ({
  tableName: 'Workshop Registrations',
  viewId: 'confirmed',
  format: 'csv',
  ...overrides,
})

const pageWith = (components: readonly unknown[], access?: readonly string[]) => ({
  pages: [
    { name: 'registrations', path: '/registrations', components, ...(access ? { access } : {}) },
  ],
})

describe('pageDeclaresEmailExport', () => {
  test('admits nothing on an app whose pages declare no email export', () => {
    const app = makeApp(pageWith([{ type: 'heading', content: 'Registrations' }]))
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(false)
    expect(pageDeclaresEmailExport(app, send({ viewId: undefined }), { session: member })).toBe(
      false
    )
  })

  test('admits exactly the view an action names, and no view only for an action naming none', () => {
    const app = makeApp(pageWith([button({ view: 'confirmed' })]))
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(true)
    expect(pageDeclaresEmailExport(app, send({ viewId: 'everyone' }), { session: member })).toBe(
      false
    )
    expect(pageDeclaresEmailExport(app, send({ viewId: undefined }), { session: member })).toBe(
      false
    )
    const whole = makeApp(pageWith([button({})]))
    expect(pageDeclaresEmailExport(whole, send({ viewId: undefined }), { session: member })).toBe(
      true
    )
    expect(pageDeclaresEmailExport(whole, send(), { session: member })).toBe(false)
  })

  test('admits a view named by its name as by its id, and only the formats listed', () => {
    const app = makeApp(pageWith([button({ view: 'Confirmed', formats: ['csv'] })]))
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(true)
    expect(pageDeclaresEmailExport(app, send({ format: 'xlsx' }), { session: member })).toBe(false)
  })

  test("judges the page's access for the sender", () => {
    const app = makeApp(pageWith([button({ view: 'confirmed' })], ['admin']))
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(false)
    expect(pageDeclaresEmailExport(app, send(), { session: admin })).toBe(true)
    expect(pageDeclaresEmailExport(app, send(), { session: undefined })).toBe(false)
  })

  test('finds an action nested in children and inside a placed component template', () => {
    const nested = makeApp(
      pageWith([{ type: 'section', children: [{ type: 'div', children: [button({})] }] }])
    )
    expect(pageDeclaresEmailExport(nested, send({ viewId: undefined }), { session: member })).toBe(
      true
    )
    const templated = makeApp({
      components: [{ name: 'export-bar', type: 'div', children: [button({})] }],
      ...pageWith([{ $ref: 'export-bar' }]),
    })
    expect(
      pageDeclaresEmailExport(templated, send({ viewId: undefined }), { session: member })
    ).toBe(true)
  })

  test('fails closed on an action whose table or view a template variable supplies', () => {
    const app = makeApp({
      components: [
        { name: 'export-bar', type: 'div', children: [button({ table: '$table', view: '$view' })] },
      ],
      ...pageWith([{ $ref: 'export-bar', vars: { table: 'Workshop Registrations' } }]),
    })
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(false)
  })

  test('drops a button the page hides from the sender', () => {
    const hidden = { ...button({ view: 'confirmed' }), visibility: { roles: ['admin'] } }
    const app = makeApp(pageWith([hidden]))
    expect(pageDeclaresEmailExport(app, send(), { session: member })).toBe(false)
  })
})

describe('the reading the button shares with its route', () => {
  test('reads the action a node carries, and nothing from another action kind', () => {
    expect(openEmailExportActionOf(button({ view: 'confirmed' }))).toEqual({
      table: 'Workshop Registrations',
      view: 'confirmed',
    })
    expect(openEmailExportActionOf({ action: { action: 'openImport', table: 'x' } })).toBe(
      undefined
    )
  })

  test('resolves a table by id or name, never by its database name', () => {
    const app = makeApp({})
    expect(resolveEmailExportAction(app, { table: '2' })?.table.name).toBe('Workshop Registrations')
    expect(resolveEmailExportAction(app, { table: 'workshop_registrations' })).toBeUndefined()
    expect(resolveEmailExportAction(app, { table: '2', view: 'missing' })).toBeUndefined()
  })

  test('admits a send only for the table the action names', () => {
    const app = makeApp({})
    expect(
      emailExportActionAdmits(app, { table: '2' }, send({ tableName: 'Other', viewId: undefined }))
    ).toBe(false)
  })
})
