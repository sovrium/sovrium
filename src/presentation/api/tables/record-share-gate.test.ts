/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { liveShareOperations } from '@/domain/models/app/tables/record-share-service'
import { commentNeedOf, readMarkNeedOf } from './record-share-gate'
import { grantShare, shareGrants } from './record-share-grant'
import type { Context } from 'hono'

const MARK = '/api/tables/applications/records/7/read'

/** A request context as the grant store reads it: its raw request alone. */
const contextOf = (path: string): Context =>
  ({ req: { raw: new Request(`http://localhost${path}`) } }) as unknown as Context

describe('readMarkNeedOf', () => {
  test('marking a record read or unread needs a read of that record', () => {
    const read = { kind: 'record', recordId: '7', operation: 'read', mark: true } as const
    expect(readMarkNeedOf('POST', MARK)).toEqual(read)
    expect(readMarkNeedOf('DELETE', MARK)).toEqual(read)
  })

  test('no other method on the address needs a share', () => {
    for (const method of ['GET', 'HEAD', 'PATCH', 'PUT']) {
      expect(readMarkNeedOf(method, MARK)).toBeUndefined()
    }
  })

  test('no other shape of the path needs a share', () => {
    for (const path of [
      `${MARK}/`,
      `${MARK}/x`,
      '/api/tables/applications/records/7/READ',
      '/api/tables/applications/records/7/Read',
      '/api/tables/applications/records/7',
      '/api/tables/applications/records/read',
      '/api/tables/applications/records/7/8/read',
      '/api/tables/applications/records/7/comments/read',
      `/prefix${MARK}`,
    ]) {
      expect(readMarkNeedOf('POST', path)).toBeUndefined()
    }
  })
})

describe('commentNeedOf', () => {
  const thread = '/api/tables/quotes/records/1/comments'
  const comment = { kind: 'record', recordId: '1', operation: 'comment' } as const

  test("a comment's file is read at the comment's own level", () => {
    expect(commentNeedOf('GET', `${thread}/c1/attachments/a1`)).toEqual(comment)
    expect(commentNeedOf('GET', `${thread}/c1`)).toEqual(comment)
    expect(commentNeedOf('GET', thread)).toEqual(comment)
  })

  test('a share opens no other method on a file', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(commentNeedOf(method, `${thread}/c1/attachments/a1`)).toBeUndefined()
    }
  })

  test('no other shape of a file path needs a share', () => {
    for (const path of [
      `${thread}/c1/attachments`,
      `${thread}/c1/attachments/a1/x`,
      `${thread}/c1/attachments/`,
      `${thread}/c1/files/a1`,
      `${thread}/mentionable/attachments/a1`,
    ]) {
      expect(commentNeedOf('GET', path)).toBeUndefined()
    }
  })
})

describe('a share grant on a mark', () => {
  test('opens only the record it was judged on, for the operation it was judged for', () => {
    const c = contextOf(MARK)
    grantShare(c, { tableName: 'applications', recordId: '7', operation: 'read' })
    expect(shareGrants(c, { tableName: 'applications', recordId: '7' }, 'read')).toBe(true)
    expect(shareGrants(c, { tableName: 'applications', recordId: '8' }, 'read')).toBe(false)
    expect(shareGrants(c, { tableName: 'openings', recordId: '7' }, 'read')).toBe(false)
    expect(shareGrants(c, { tableName: 'applications', recordId: '7' }, 'comment')).toBe(false)
  })

  test('a request the gate granted nothing holds no grant', () => {
    const c = contextOf(MARK)
    expect(shareGrants(c, { tableName: 'applications', recordId: '7' }, 'read')).toBe(false)
  })

  test('an expired share gives no read, so the gate grants no mark', () => {
    const now = Date.parse('2026-11-16T12:00:00.000Z')
    const share = { level: 'view' as const, expiresAt: now - 1 }
    expect([...liveShareOperations(share, new Set(['read']), now)]).toEqual([])
    expect([
      ...liveShareOperations({ ...share, expiresAt: now + 60_000 }, new Set(['read']), now),
    ]).toEqual(['read'])
  })
})
