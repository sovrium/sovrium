/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fetchChannelViolations } from './fetch-channel-validation'

const exportButton = (action: Readonly<Record<string, unknown>>) => ({
  type: 'button',
  content: 'Export CSV',
  action: { type: 'fetch', url: '/api/export?format=csv', bindTo: 'invoice-filter', ...action },
})

describe('fetchChannelViolations', () => {
  test('accepts bindTo on a download and on a navigation', () => {
    expect(
      fetchChannelViolations(
        [exportButton({ mode: 'download' }), exportButton({ mode: 'navigate' })],
        'page "invoices"'
      )
    ).toEqual([])
  })

  test('refuses bindTo on a background fetch, naming the button, bindTo and both modes', () => {
    const [violation, ...rest] = fetchChannelViolations(
      [exportButton({ mode: 'fetch' })],
      'page "invoices"'
    )
    expect(rest).toEqual([])
    expect(violation).toMatch(/^page "invoices": 'Export CSV' declares bindTo 'invoice-filter'/)
    expect(violation).toContain('mode: download and mode: navigate')
  })

  test('refuses bindTo when the mode is left to its default fetch, and on oauth', () => {
    expect(fetchChannelViolations([exportButton({})], 'p')).toHaveLength(1)
    expect(fetchChannelViolations([exportButton({ mode: 'oauth' })], 'p')[0]).toContain(
      'whose mode is oauth'
    )
  })

  test('names a control by its label when it has no text, and ignores other actions', () => {
    const item = { label: 'Download', action: { type: 'fetch', bindTo: 'c', url: '/x' } }
    expect(fetchChannelViolations([item], 'p')[0]).toContain("'Download' declares bindTo")
    expect(
      fetchChannelViolations([{ type: 'button', action: { type: 'navigate', bindTo: 'c' } }], 'p')
    ).toEqual([])
  })
})
