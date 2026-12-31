/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasReachLimits, limitedKeyRequest } from './api-key-limits-service'

const records = { table: 'notes', ids: ['1'] }
const ask = (
  scope: Parameters<typeof limitedKeyRequest>[0],
  method: string,
  path: string,
  starts?: string
) => limitedKeyRequest(scope, { method, path, starts })
/** What a key limited to records alone is held to. */
const at = (method: string, path: string) => ask({ records }, method, path)

describe('limitedKeyRequest', () => {
  test('holds a key without these limits to nothing', () => {
    expect(ask({}, 'DELETE', '/api/anything')).toEqual({ kind: 'open' })
  })

  test('starts only the automations a key names, and changes nothing else', () => {
    const scope = { automations: ['print'] }
    expect(ask(scope, 'POST', '/api/automations/print/trigger', 'print').kind).toBe('open')
    expect(ask(scope, 'POST', '/api/automations/summarise/webhook', 'summarise').kind).toBe(
      'refused'
    )
    expect(ask(scope, 'GET', '/api/automations/summarise/webhook', 'summarise').kind).toBe(
      'refused'
    )
    expect(ask(scope, 'POST', '/api/tables/notes/records').kind).toBe('refused')
    expect(ask(scope, 'GET', '/api/tables/notes/records').kind).toBe('open')
    expect(ask({ records }, 'POST', '/fn/print', 'print').kind).toBe('open')
  })

  test('reads the table and the record a request names', () => {
    expect(at('GET', '/api/tables/notes/records')).toEqual({ kind: 'table', table: 'notes' })
    expect(at('GET', '/api/tables/notes/export')).toEqual({ kind: 'table', table: 'notes' })
    expect(at('POST', '/api/tables/notes/records')).toEqual({ kind: 'add', table: 'notes' })
    expect(at('GET', '/api/tables/notes/records/1')).toEqual({
      kind: 'record',
      table: 'notes',
      id: '1',
      changes: false,
    })
    expect(at('PATCH', '/api/tables/notes/records/1')).toMatchObject({ changes: true })
    expect(at('GET', '/api/buckets/photos/files/a/b.png')).toEqual({
      kind: 'file',
      bucket: 'photos',
      key: 'a/b.png',
    })
    expect(at('GET', '/api/search/records').kind).toBe('open')
  })

  test('closes every route it does not list, and a malformed segment', () => {
    expect(at('GET', '/api/tables').kind).toBe('refused')
    expect(at('GET', '/api/reads').kind).toBe('refused')
    expect(at('POST', '/api/tables/notes/records/batch').kind).toBe('refused')
    expect(at('GET', '/api/tables/notes/records/1/shares').kind).toBe('refused')
    expect(at('PUT', '/api/tables/notes/records/1').kind).toBe('refused')
    expect(at('GET', '/api/tables/%E0%A4%A/records/1').kind).toBe('refused')
    expect(at('POST', '/api/buckets/photos/files').kind).toBe('refused')
  })
})

describe('hasReachLimits', () => {
  test('says whether a scope narrows beyond access and surfaces', () => {
    expect(hasReachLimits(undefined)).toBe(false)
    expect(hasReachLimits({})).toBe(false)
    expect(hasReachLimits({ records })).toBe(true)
    expect(hasReachLimits({ automations: ['print'] })).toBe(true)
  })
})
