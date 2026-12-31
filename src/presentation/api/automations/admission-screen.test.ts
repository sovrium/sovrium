/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { Hono } from 'hono'
import { AppSchema, type App } from '@/domain/models/app'
import { automationAdmissionScreenFor } from './admission-screen'

const RELAY_TOKEN = 'relay-token-of-the-orders-inbox'

/** A shop with a POST webhook, a switched-off webhook, a mail relay and a function endpoint. */
/** One step, as every automation needs: what it does is not screened. */
const STEPS = [
  {
    name: 'recordDelivery',
    type: 'record',
    operator: 'create',
    props: { table: 'orders', data: { item: 'x' } },
  },
]

const SHOP: App = Schema.decodeSync(AppSchema)({
  name: 'harbour-shop',
  env: [{ key: 'ORDERS_MAIL_TOKEN', description: 'Bearer token of the orders mail relay' }],
  tables: [{ id: 1, name: 'orders', fields: [{ id: 1, name: 'item', type: 'single-line-text' }] }],
  automations: [
    { name: 'delivery-arrived', trigger: { type: 'webhook', method: 'POST' }, actions: STEPS },
    {
      name: 'old-delivery',
      enabled: false,
      trigger: { type: 'webhook', method: 'POST' },
      actions: STEPS,
    },
    {
      name: 'quote',
      trigger: { type: 'webhook', method: 'POST', path: 'quote', auth: { type: 'public' } },
      actions: STEPS,
    },
    {
      name: 'orders-inbox',
      trigger: { type: 'email', source: { type: 'relay', token: '$env.ORDERS_MAIL_TOKEN' } },
      actions: STEPS,
    },
    {
      name: 'old-inbox',
      enabled: false,
      trigger: { type: 'email', source: { type: 'relay', token: '$env.ORDERS_MAIL_TOKEN' } },
      actions: STEPS,
    },
  ],
})

const screen = automationAdmissionScreenFor(SHOP)

/** What the screen says of one request: `skipped` when it does not match it. */
const standingOf = async (
  path: string,
  init: { readonly method?: string; readonly token?: string } = {}
): Promise<unknown> => {
  const probe = new Hono().all('*', async (c) =>
    c.json(screen.matches(c) ? await screen.screen(c) : { _tag: 'skipped' })
  )
  const response = await probe.request(path, {
    method: init.method ?? 'POST',
    ...(init.token === undefined ? {} : { headers: { Authorization: `Bearer ${init.token}` } }),
  })
  return response.json()
}

const WRITE_EXPORT = { _tag: 'ranked', place: 'export', write: true }
const WRITE_OWN = { _tag: 'ranked', place: 'own-action', write: true }
const NO_CREDENTIAL = { _tag: 'ranked', place: 'page-load', write: false }

describe('automationAdmissionScreenFor', () => {
  // A request no server published services for reads the live environment.
  const before = process.env['ORDERS_MAIL_TOKEN']
  beforeAll(() => {
    process.env['ORDERS_MAIL_TOKEN'] = RELAY_TOKEN
  })
  afterAll(() => {
    if (before === undefined) delete process.env['ORDERS_MAIL_TOKEN']
    else process.env['ORDERS_MAIL_TOKEN'] = before
  })

  test('a declared webhook called with a method it accepts keeps a write’s place, paused or not', async () => {
    // Built from the configuration alone, with no service published: no pause,
    // stored in the database, can reach the screen, so a paused automation
    // keeps the place its declaration gives it.
    expect(await standingOf('/api/automations/delivery-arrived/webhook')).toEqual(WRITE_EXPORT)
  })

  test('a switched-off, unknown or path-bound webhook ranks as a request with no credential', async () => {
    expect(await standingOf('/api/automations/old-delivery/webhook')).toEqual(NO_CREDENTIAL)
    expect(await standingOf('/api/automations/late-delivery/webhook')).toEqual(NO_CREDENTIAL)
    expect(await standingOf('/api/automations/quote/webhook')).toEqual(NO_CREDENTIAL)
  })

  test('a method the webhook does not accept ranks as a request with no credential', async () => {
    const get = { method: 'GET' }
    expect(await standingOf('/api/automations/delivery-arrived/webhook', get)).toEqual(
      NO_CREDENTIAL
    )
    const put = { method: 'PUT' }
    expect(await standingOf('/api/automations/delivery-arrived/webhook', put)).toEqual(
      NO_CREDENTIAL
    )
  })

  test('the relay with its own token keeps a write’s place', async () => {
    expect(await standingOf('/api/automations/orders-inbox/email', { token: RELAY_TOKEN })).toEqual(
      WRITE_OWN
    )
  })

  test('a wrong or missing relay token ranks as a request with no credential', async () => {
    const wrong = { token: 'relay-guessed-token' }
    expect(await standingOf('/api/automations/orders-inbox/email', wrong)).toEqual(NO_CREDENTIAL)
    expect(await standingOf('/api/automations/orders-inbox/email')).toEqual(NO_CREDENTIAL)
  })

  test('an automation with no relay, or a switched-off relay, ranks as no credential', async () => {
    const token = { token: RELAY_TOKEN }
    expect(await standingOf('/api/automations/delivery-arrived/email', token)).toEqual(
      NO_CREDENTIAL
    )
    expect(await standingOf('/api/automations/old-inbox/email', token)).toEqual(NO_CREDENTIAL)
    expect(await standingOf('/api/automations/nobody/email', token)).toEqual(NO_CREDENTIAL)
  })

  test('the approval links, a relay path read, and other automation routes are not screened', async () => {
    expect(await standingOf('/api/automations/approvals/email')).toEqual({ _tag: 'skipped' })
    expect(await standingOf('/api/automations/orders-inbox/email', { method: 'GET' })).toEqual({
      _tag: 'skipped',
    })
    expect(await standingOf('/api/automations/delivery-arrived/runs', { method: 'GET' })).toEqual({
      _tag: 'skipped',
    })
  })
})
