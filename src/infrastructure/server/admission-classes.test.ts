/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMISSION_CLASS_TABLE,
  admissionPlaceOf,
  admissionRowOf,
  isPageLoad,
  readsFileOffApi,
  UNCLASSED_ADMISSION_CLASS,
} from './admission-classes'

describe('admission classes', () => {
  test('the health probe, the scrape and the engine’s own assets are outside admission', () => {
    expect(admissionPlaceOf('GET', '/api/health', false)).toBe('exempt')
    expect(admissionPlaceOf('GET', '/api/metrics', false)).toBe('exempt')
    expect(admissionPlaceOf('GET', '/assets/islands/grid-abc.js', false)).toBe('exempt')
    expect(admissionPlaceOf('GET', '/sovrium-search/index.json', false)).toBe('exempt')
  })

  test('a path naming a file off the API is admitted like a page load, never exempt', () => {
    // A page route with a parameter answers these too, and /sitemap.xml reads records.
    expect(admissionPlaceOf('GET', '/favicon.ico', false)).toBe('page-load')
    expect(admissionPlaceOf('GET', '/blog/a-post.png', false)).toBe('page-load')
    expect(admissionPlaceOf('GET', '/sitemap.xml', false)).toBe('page-load')
    expect(readsFileOffApi('GET', '/blog/a-post.png')).toBe(true)
    expect(readsFileOffApi('head', '/logo.avif')).toBe(true)
    expect(readsFileOffApi('GET', '/orders.html')).toBe(false)
    expect(readsFileOffApi('GET', '/orders')).toBe(false)
    expect(readsFileOffApi('POST', '/upload.png')).toBe(false)
    expect(readsFileOffApi('GET', '/api/openapi.json')).toBe(false)
  })

  test('a reader’s own reads and writes rank first', () => {
    expect(admissionPlaceOf('GET', '/api/tables/orders/records', false)).toBe('own-action')
    expect(admissionPlaceOf('POST', '/api/tables/orders/records', false)).toBe('own-action')
    expect(admissionPlaceOf('POST', '/api/reads', false)).toBe('own-action')
    expect(admissionPlaceOf('POST', '/contact', false)).toBe('own-action')
  })

  test('a page load, its partial and sign-in rank second', () => {
    expect(admissionPlaceOf('GET', '/orders', false)).toBe('page-load')
    expect(admissionPlaceOf('GET', '/', false)).toBe('page-load')
    expect(admissionPlaceOf('GET', '/orders.html', false)).toBe('page-load')
    expect(admissionPlaceOf('POST', '/api/auth/sign-in/email', false)).toBe('page-load')
  })

  test('exports rank last', () => {
    expect(admissionPlaceOf('GET', '/api/tables/orders/export', false)).toBe('export')
    expect(admissionPlaceOf('POST', '/api/tables/orders/export/email', false)).toBe('export')
    expect(admissionPlaceOf('POST', '/api/automations/nightly/webhook', false)).toBe('export')
  })

  test('a read sent on its own ranks below a page load; the header never raises a class', () => {
    expect(admissionPlaceOf('GET', '/api/tables/orders/records', true)).toBe('background-refresh')
    expect(admissionPlaceOf('GET', '/api/tables/orders/export', true)).toBe('export')
    expect(admissionPlaceOf('GET', '/api/health', true)).toBe('exempt')
    expect(admissionPlaceOf('POST', '/api/automations/nightly/webhook', true)).toBe('export')
  })

  test('a form’s submissions export and the error-report receiver rank last', () => {
    expect(admissionPlaceOf('GET', '/api/admin/forms/contact/submissions/export', false)).toBe(
      'export'
    )
    expect(admissionPlaceOf('GET', '/api/admin/forms/contact/submissions', false)).toBe(
      'own-action'
    )
    expect(admissionPlaceOf('POST', '/api/42/envelope', false)).toBe('export')
    expect(admissionPlaceOf('POST', '/api/42/envelope/', false)).toBe('export')
    expect(admissionRowOf('POST', '/api/42/envelope')?.path).toBe('/api/:project/envelope')
    expect(admissionRowOf('POST', '/api/42/envelope/')?.path).toBe('/api/:project/envelope/')
    // A slug's own path ending in `envelope` keeps its slug's class.
    expect(admissionPlaceOf('POST', '/api/database-functions/envelope', false)).toBe('own-action')
  })

  test('a database function call reaches its own row, not a neighbour’s prefix', () => {
    expect(admissionRowOf('POST', '/api/database-functions/customer_revenue')?.path).toBe(
      '/api/database-functions*'
    )
    expect(admissionPlaceOf('POST', '/api/database-functions/customer_revenue', false)).toBe(
      'own-action'
    )
  })

  test('the MCP endpoint under the API has no row: its admission screen ranks it at any mount', () => {
    expect(admissionRowOf('POST', '/api/v1/mcp')).toBeUndefined()
    expect(admissionRowOf('POST', '/api/mcp')).toBeUndefined()
    expect(admissionPlaceOf('POST', '/mcp', false)).toBe('own-action')
  })

  test('prefixes no route serves are not rows', () => {
    const unserved = [
      '/api/chat',
      '/api/embeddings',
      '/api/items',
      '/api/records',
      '/api/tags',
      '/api/v2/x',
      '/api/database/x',
    ]
    expect(unserved.map((path) => admissionRowOf('GET', path))).toEqual(
      unserved.map(() => undefined)
    )
  })

  test('a webhook and the mail relay are writes whatever they carry; telemetry is a read', () => {
    const webhook = admissionRowOf('POST', '/api/automations/delivery-arrived/webhook')
    expect(webhook).toMatchObject({ place: 'export', write: true })
    const relay = admissionRowOf('POST', '/api/automations/orders-inbox/email')
    expect(relay).toMatchObject({ place: 'own-action', write: true })
    expect(admissionRowOf('POST', '/v1/logs')).toMatchObject({ place: 'export', write: false })
    expect(admissionRowOf('POST', '/api/1/envelope/')).toMatchObject({
      place: 'export',
      write: false,
    })
    // Every other automation route keeps its slug's row, which sets no flag.
    expect(admissionRowOf('POST', '/api/automations/orders-inbox/run')?.write).toBeUndefined()
    // An approval email's decision is no relayed message, though its path looks like one.
    const decision = admissionRowOf('POST', '/api/automations/approvals/email')
    expect(decision).toMatchObject({ place: 'own-action' })
    expect(decision?.write).toBeUndefined()
    // A read of the OTLP path is a page's, never the receiver's.
    expect(admissionRowOf('GET', '/v1/logs')?.path).toBe('/*')
  })

  test('a calendar feed is an export; its token route keeps the tables row', () => {
    expect(admissionRowOf('GET', '/api/tables/shifts/calendar-feed/abc123.ics')).toMatchObject({
      place: 'export',
      write: false,
    })
    expect(admissionPlaceOf('GET', '/api/tables/shifts/calendar-feed/token', false)).toBe(
      'own-action'
    )
  })

  test('a row sets no write flag unless it means one', () => {
    const flagged = ADMISSION_CLASS_TABLE.filter((row) => row.write !== undefined).map(
      (row) => row.path
    )
    expect(flagged).toEqual([
      '/api/automations/:automation/webhook',
      '/api/tables/:table/calendar-feed/:token.ics',
      '/api/automations/:automation/email',
      '/api/:project/envelope',
      '/api/:project/envelope/',
      '/v1/logs',
    ])
  })

  test('an API path no row names is unclassed, the lowest class, never a page load', () => {
    expect(admissionRowOf('GET', '/api/not-a-route')).toBeUndefined()
    expect(admissionPlaceOf('GET', '/api/not-a-route', false)).toBe(UNCLASSED_ADMISSION_CLASS)
    expect(UNCLASSED_ADMISSION_CLASS).toBe('export')
  })
})

describe('isPageLoad', () => {
  test('a read off the API naming no file loads a page', () => {
    expect(isPageLoad('GET', '/')).toBe(true)
    expect(isPageLoad('HEAD', '/projects/7')).toBe(true)
    expect(isPageLoad('GET', '/about.html')).toBe(true)
  })

  test('an API read, a file, or a write off the API does not', () => {
    expect(isPageLoad('GET', '/api/tables/orders/records')).toBe(false)
    expect(isPageLoad('GET', '/api')).toBe(false)
    expect(isPageLoad('GET', '/logo.png')).toBe(false)
    expect(isPageLoad('POST', '/contact')).toBe(false)
  })
})
