/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FetchActionSchema } from './action-fetch'
import { fetchChannelFields } from './action-fetch-channel'

describe('fetchChannelFields', () => {
  const decode = Schema.decodeUnknownSync(FetchActionSchema)
  const exportAction = {
    type: 'fetch',
    mode: 'download',
    url: '/api/admin/audit-log?format=csv&reads=false',
    filename: 'audit-log.csv',
  } as const

  test('exposes bindTo and sharedFilter', () => {
    expect(Object.keys(fetchChannelFields).sort()).toEqual(['bindTo', 'sharedFilter'])
  })

  test('a download action takes bindTo', () => {
    const decoded = decode({ ...exportAction, bindTo: 'audit-log-filter' })
    expect(decoded.bindTo).toBe('audit-log-filter')
    expect(decoded.sharedFilter).toBeUndefined()
  })

  test('a navigate action takes bindTo with a sharedFilter naming the params it carries', () => {
    const decoded = decode({
      type: 'fetch',
      mode: 'navigate',
      url: '/api/admin/users?format=csv',
      bindTo: 'users-filter',
      sharedFilter: { params: ['role', 'status'] },
    })
    expect(decoded.sharedFilter?.params).toEqual(['role', 'status'])
  })

  test('an action without bindTo decodes unchanged', () => {
    const decoded = decode(exportAction)
    expect(decoded.bindTo).toBeUndefined()
  })

  test('an empty bindTo is refused', () => {
    expect(() => decode({ ...exportAction, bindTo: '' })).toThrow()
  })

  test('a sharedFilter with an empty params list is refused', () => {
    expect(() =>
      decode({ ...exportAction, bindTo: 'audit-log-filter', sharedFilter: { params: [] } })
    ).toThrow()
  })

  test('the schema accepts bindTo on any mode, leaving the mode rule to the page check that names the button', () => {
    const decoded = decode({ type: 'fetch', url: '/api/x', bindTo: 'invoice-filter' })
    expect(decoded.bindTo).toBe('invoice-filter')
  })
})
