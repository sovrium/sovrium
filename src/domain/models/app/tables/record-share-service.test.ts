/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { hasSharePermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { declaresShare } from './record-share-rule-service'
import {
  SHARE_MINTS_PER_HOUR,
  admitMint,
  forbiddenWritesOfAny,
  isFieldReadableByAll,
  givableLevels,
  highestGivableLevel,
  mayChangeShare,
  isShareExpiryValid,
  isSharedFieldReadable,
  levelOfOperations,
  liveShareOperations,
  mayGiveLevel,
  mintsInWindow,
  shareLevelRank,
  sharedForbiddenWrites,
  type ShareOperation,
} from './record-share-service'
import type { App } from '@/domain/models/app'

const held = (...operations: ShareOperation[]) => new Set(operations)
const NOW = Date.parse('2027-03-01T10:00:00.000Z')

const app = {
  name: 'budgets',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'cost_centre', type: 'single-line-text' },
        { id: 3, name: 'auditor_note', type: 'single-line-text' },
        { id: 4, name: 'supplier_iban', type: 'single-line-text', writeOnly: true },
        { id: 5, name: 'approved_amount', type: 'decimal' },
      ],
      permissions: {
        read: ['admin', 'member'],
        share: ['member'],
        fields: [
          { field: 'cost_centre', read: ['admin', 'member'] },
          { field: 'auditor_note', read: ['admin', 'viewer'], write: ['admin', 'viewer'] },
          { field: 'approved_amount', write: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const people = {
  recipient: { role: 'viewer', groups: [] },
  sharer: { role: 'member', groups: [] },
}

describe('share levels', () => {
  test('rank the four levels narrowest first', () => {
    expect(['view', 'comment', 'edit', 'full'].map((l) => shareLevelRank(l as 'view'))).toEqual([
      0, 1, 2, 3,
    ])
  })

  test('a sharer gives at most what she holds', () => {
    expect(givableLevels(held('read', 'comment'))).toEqual(['view', 'comment'])
    expect(mayGiveLevel('edit', held('read', 'comment'))).toBe(false)
    expect(mayGiveLevel('full', held('read', 'update'))).toBe(false)
    expect(givableLevels(held('read', 'comment', 'update', 'share'))).toEqual([
      'view',
      'comment',
      'edit',
      'full',
    ])
    expect(givableLevels(held())).toEqual([])
  })
})

describe('liveShareOperations: min(level, the sharer operations now)', () => {
  test('gives the level operations the sharer still holds', () => {
    const share = { level: 'edit' as const, expiresAt: null }
    expect([...liveShareOperations(share, held('read', 'comment', 'update'), NOW)]).toEqual([
      'read',
      'comment',
      'update',
    ])
    expect([...liveShareOperations(share, held('read', 'comment'), NOW)]).toEqual([
      'read',
      'comment',
    ])
  })

  test('gives nothing once the sharer no longer reads the record', () => {
    const share = { level: 'full' as const, expiresAt: null }
    expect(liveShareOperations(share, held('comment', 'update', 'share'), NOW).size).toBe(0)
  })

  test('gives nothing past the end date, and everything before it', () => {
    const before = { level: 'view' as const, expiresAt: NOW + 1 }
    const at = { level: 'view' as const, expiresAt: NOW }
    expect(liveShareOperations(before, held('read'), NOW).has('read')).toBe(true)
    expect(liveShareOperations(at, held('read'), NOW).size).toBe(0)
  })

  test('names the widest level an operation set reaches', () => {
    expect(levelOfOperations(held('read', 'comment'))).toBe('comment')
    expect(levelOfOperations(held('read', 'update'))).toBe('view')
    expect(levelOfOperations(held())).toBeUndefined()
  })
})

describe('hasSharePermission', () => {
  test('is off when the table declares no share rule, admins included', () => {
    const table = { permissions: { read: ['admin'] } } as never
    expect(declaresShare(table)).toBe(false)
    expect(hasSharePermission(table, { role: 'admin' })).toBe(false)
  })

  test('admits the audience and an admin, never anyone else', () => {
    const table = app.tables?.[0]
    expect(hasSharePermission(table, { role: 'member', groups: [] })).toBe(true)
    expect(hasSharePermission(table, { role: 'admin', groups: [] })).toBe(true)
    expect(hasSharePermission(table, { role: 'viewer', groups: [] })).toBe(false)
  })
})

const readable = (field: string) => isSharedFieldReadable(app, 'budgets', people, field)

describe('the field intersection', () => {
  test('a field shows only when both roles read it', () => {
    expect(readable('title')).toBe(true)
    expect(readable('cost_centre')).toBe(false)
    expect(readable('auditor_note')).toBe(false)
  })

  test('a write-only field is never shown', () => {
    expect(readable('supplier_iban')).toBe(false)
  })

  test('a change reaches only the fields both may write', () => {
    expect(sharedForbiddenWrites(app, 'budgets', people, { title: 'x' })).toEqual([])
    expect(sharedForbiddenWrites(app, 'budgets', people, { approved_amount: 1 })).toEqual([
      'approved_amount',
    ])
    expect(sharedForbiddenWrites(app, 'budgets', people, { auditor_note: 'y' })).toEqual([
      'auditor_note',
    ])
  })
})

describe('isShareExpiryValid (an injected now)', () => {
  test('refuses now, the past and more than 366 days ahead', () => {
    expect(isShareExpiryValid(NOW, NOW)).toBe(false)
    expect(isShareExpiryValid(NOW - 60_000, NOW)).toBe(false)
    expect(isShareExpiryValid(NOW + 367 * 86_400_000, NOW)).toBe(false)
    expect(isShareExpiryValid(Number.NaN, NOW)).toBe(false)
  })

  test('accepts a date after now within the year', () => {
    expect(isShareExpiryValid(NOW + 60_000, NOW)).toBe(true)
    expect(isShareExpiryValid(NOW + 366 * 86_400_000, NOW)).toBe(true)
  })
})

describe('admitMint (an injected clock)', () => {
  const now = NOW
  const fullHour = Array.from({ length: SHARE_MINTS_PER_HOUR }, (_, i) => now - 3_000_000 + i)

  test('admits up to the ceiling within the rolling hour', () => {
    expect(admitMint(fullHour.slice(1), now)).toEqual({ admitted: true })
  })

  test('refuses past it, naming the seconds until the oldest mint leaves the hour', () => {
    expect(admitMint(fullHour, now)).toEqual({ admitted: false, retryAfter: 600 })
  })

  test('forgets the mints older than an hour', () => {
    expect(mintsInWindow([now - 3_600_000, now - 1], now)).toEqual([now - 1])
    expect(admitMint(fullHour, now + 3_600_000)).toEqual({ admitted: true })
    expect(admitMint(fullHour.slice(0, 10), now, 10).admitted).toBe(false)
    expect(admitMint(fullHour.slice(0, 9), now, 10).admitted).toBe(true)
  })
})

describe('the field intersection along a chain of shares', () => {
  const chain = [people.recipient, people.sharer, { role: 'admin', groups: [] }]

  test('a field shows only when every person on the chain reads it', () => {
    expect(isFieldReadableByAll(app, 'budgets', chain, 'title')).toBe(true)
    expect(isFieldReadableByAll(app, 'budgets', chain, 'cost_centre')).toBe(false)
  })

  test('a change is refused for a field anyone on the chain may not write', () => {
    expect(forbiddenWritesOfAny(app, 'budgets', chain, { title: 'x', approved_amount: 1 })).toEqual(
      ['approved_amount']
    )
  })
})

describe('highestGivableLevel', () => {
  test('is the widest level the operations held allow', () => {
    expect(highestGivableLevel(held('read', 'share'), 0)).toBe('view')
    expect(highestGivableLevel(held('read', 'comment', 'update', 'share'), 0)).toBe('full')
  })

  test('is none once the record has been passed on as far as a share may go', () => {
    expect(highestGivableLevel(held('read', 'comment', 'update', 'share'), 3)).toBe('full')
    expect(highestGivableLevel(held('read', 'comment', 'update', 'share'), 4)).toBeUndefined()
  })
})

describe('mayChangeShare', () => {
  const share = { sharedBy: 'hugo' }

  test('the person who made or last changed the share may change it', () => {
    expect(mayChangeShare(share, { userId: 'hugo', adminEquivalent: false })).toBe(true)
  })

  test('another member who may share may not', () => {
    expect(mayChangeShare(share, { userId: 'clara', adminEquivalent: false })).toBe(false)
  })

  test('a full holder who did not make it may not', () => {
    expect(mayChangeShare(share, { userId: 'ines', adminEquivalent: false })).toBe(false)
  })

  test('an admin may', () => {
    expect(mayChangeShare(share, { userId: 'odile', adminEquivalent: true })).toBe(true)
  })
})
