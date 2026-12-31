/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ACTION_URL } from '@/domain/kernel/url/action-address-pin'
import { requestAddress, scopedActionConfig } from './request-address-fill'

describe('requestAddress', () => {
  const remove = '/api/tables/docs/records/$record.slug'

  test('fills a row value into the path as one segment', () => {
    expect(requestAddress(remove, { slug: 'report.final' })).toBe(
      '/api/tables/docs/records/report.final'
    )
    expect(requestAddress(remove, { slug: 'ada@example.com' })).toBe(
      '/api/tables/docs/records/ada%40example.com'
    )
    expect(requestAddress('/api/tables/docs/records/$record.id', { id: 12 })).toBe(
      '/api/tables/docs/records/12'
    )
  })

  test.each(['a/b', '../../other/records/1', '..', 'a?x=1', 'a#b', 'a\\b', ''])(
    'requests nothing when the row value %p cannot be one segment',
    (slug) => {
      expect(requestAddress(remove, { slug })).toBeUndefined()
    }
  )

  test('requests nothing when the row holds no such value', () => {
    expect(requestAddress(remove, {})).toBeUndefined()
    expect(requestAddress(remove, { slug: null })).toBeUndefined()
  })

  test('fills a row value into the query as one query value', () => {
    expect(requestAddress('/api/search?q=$record.name', { name: 'a b&c=d' })).toBe(
      '/api/search?q=a%20b%26c%3Dd'
    )
  })

  test('picks the first value of a fallback chain, still as one value', () => {
    expect(requestAddress('/api/x/$record.slug|$record.id', { slug: '', id: 7 })).toBe('/api/x/7')
  })

  test('keeps the site the config wrote, and refuses one a row names', () => {
    expect(requestAddress('https://hooks.example.com/x?id=$record.id', { id: 7 })).toBe(
      'https://hooks.example.com/x?id=7'
    )
    expect(
      requestAddress('$record.website', { website: 'https://elsewhere.example/x' })
    ).toBeUndefined()
    expect(requestAddress('https://$record.host/x', { host: 'elsewhere.example' })).toBeUndefined()
    expect(requestAddress('//$record.host/x', { host: 'elsewhere.example' })).toBeUndefined()
  })

  test('addresses a stored file by its whole key, inside its bucket', () => {
    const file = '/api/buckets/$record.bucket/files/$record.key'
    expect(requestAddress(file, { bucket: 'media', key: 'invoices/2026/a b.pdf' })).toBe(
      '/api/buckets/media/files/invoices/2026/a%20b.pdf'
    )
    expect(requestAddress(file, { bucket: 'media', key: '../private/files/x' })).toBeUndefined()
    expect(requestAddress(file, { bucket: 'a/b', key: 'x' })).toBeUndefined()
  })

  test('sends an address with nothing to fill as written, with or without a row', () => {
    expect(requestAddress('/api/auth/admin/ban-user', undefined)).toBe('/api/auth/admin/ban-user')
    expect(requestAddress('/api/tables/docs/records/7', { id: 1 })).toBe(
      '/api/tables/docs/records/7'
    )
  })

  test('requests nothing from an address refused when the page was drawn', () => {
    expect(requestAddress('refused:', undefined)).toBeUndefined()
  })
})

const filled = (action: unknown, element: Record<string, unknown>): unknown =>
  JSON.parse(scopedActionConfig(JSON.stringify(action), { step: element }) || 'null')

describe('scopedActionConfig', () => {
  test('a quote in a value stays inside its string and adds no key', () => {
    expect(
      filled(
        { type: 'fetch', method: 'POST', url: '/api/x', body: { note: '$step.note' } },
        { note: '","method":"DELETE' }
      )
    ).toEqual({
      type: 'fetch',
      method: 'POST',
      url: '/api/x',
      body: { note: '","method":"DELETE' },
    })
  })

  test('a request address takes its value as one path part', () => {
    const action = { type: 'fetch', method: 'DELETE', url: '/api/tables/steps/records/$step.id' }
    expect(filled(action, { id: 7 })).toEqual({ ...action, url: '/api/tables/steps/records/7' })
    expect(filled(action, { id: '../../users/me' })).toEqual({ ...action, url: REFUSED_ACTION_URL })
  })

  test('a request address a value would take off the site is refused', () => {
    expect(filled({ type: 'fetch', url: '$step.target' }, { target: '//elsewhere' })).toEqual({
      type: 'fetch',
      url: REFUSED_ACTION_URL,
    })
  })

  test('a navigating url takes the destination the navigation rule gives it', () => {
    const action = { type: 'fetch', mode: 'navigate', url: '$step.link' }
    expect(filled(action, { link: '/steps/2' })).toEqual({ ...action, url: '/steps/2' })
    expect((filled(action, { link: 'about:blank#step' }) as { url: string }).url).not.toContain(
      'about:'
    )
  })

  test('an action that does not parse sends nothing', () => {
    expect(scopedActionConfig('{"url": $step.id}', { step: { id: 1 } })).toBe('')
  })
})
