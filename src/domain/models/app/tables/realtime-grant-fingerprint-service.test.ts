/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { grantFingerprint, type ResolvedGrant } from './realtime-grant-fingerprint-service'

const alice: ResolvedGrant = {
  allowed: true,
  columns: ['title', 'client_id'],
  rows: { kind: 'every-row' },
  rowContext: {
    userId: 'u1',
    email: 'alice@acme.example',
    role: 'member',
    isUnrestricted: false,
    assignments: new Map([
      ['clients', ['c2', 'c1']],
      ['sites', ['s1']],
    ]),
  },
}

/** Alice's grant once the rows of `chainMatches` were looked up for her. */
const lookedUp = (chainMatches: ReadonlyMap<string, readonly unknown[]>) =>
  grantFingerprint({ ...alice, rowContext: { ...alice.rowContext!, chainMatches } })

describe('grantFingerprint', () => {
  test('is the same for the same grant whatever order its sets were read in', () => {
    const reordered: ResolvedGrant = {
      ...alice,
      columns: ['client_id', 'title'],
      rowContext: {
        ...alice.rowContext!,
        assignments: new Map([
          ['sites', ['s1']],
          ['clients', ['c1', 'c2']],
        ]),
      },
    }
    expect(grantFingerprint(reordered)).toBe(grantFingerprint(alice))
  })

  test('changes when the table is no longer readable', () => {
    expect(grantFingerprint({ ...alice, allowed: false })).not.toBe(grantFingerprint(alice))
  })

  test('changes when an account value a row rule reads changes', () => {
    const north = {
      ...alice,
      rowContext: { ...alice.rowContext!, attributes: { region: 'north' } },
    }
    const south = {
      ...alice,
      rowContext: { ...alice.rowContext!, attributes: { region: 'south' } },
    }
    expect(grantFingerprint(north)).not.toBe(grantFingerprint(south))
    expect(grantFingerprint(north)).toBe(grantFingerprint({ ...north }))
  })

  test('changes when the rows a looked-up condition admits change, whatever order they were read in', () => {
    const held = lookedUp(
      new Map([
        ['crew', [3, 12]],
        ['project', ['p1']],
      ])
    )
    const reordered = new Map([
      ['project', ['p1']],
      ['crew', ['12', '3']],
    ])
    expect(lookedUp(reordered)).toBe(held)
    expect(lookedUp(new Map([['crew', [3]]]))).not.toBe(held)
    expect(
      lookedUp(
        new Map([
          ['crew', [3, 12]],
          ['project', []],
        ])
      )
    ).not.toBe(held)
  })

  test('changes when the readable columns change, and tells "every column" from a list', () => {
    expect(grantFingerprint({ ...alice, columns: ['title'] })).not.toBe(grantFingerprint(alice))
    expect(grantFingerprint({ ...alice, columns: undefined })).not.toBe(grantFingerprint(alice))
  })

  test('changes when the rows the reader may read change, whatever order the ids were read in', () => {
    const granted: ResolvedGrant = { ...alice, rows: { kind: 'granted-rows', ids: ['7', '3'] } }
    expect(grantFingerprint({ ...alice, rows: { kind: 'granted-rows', ids: ['3', '7'] } })).toBe(
      grantFingerprint(granted)
    )
    expect(grantFingerprint({ ...alice, rows: { kind: 'granted-rows', ids: ['3'] } })).not.toBe(
      grantFingerprint(granted)
    )
    expect(grantFingerprint({ ...alice, rows: { kind: 'no-row' } })).not.toBe(
      grantFingerprint(granted)
    )
    expect(grantFingerprint(granted)).not.toBe(grantFingerprint(alice))
  })

  test('changes when an assignment is withdrawn', () => {
    const withdrawn: ResolvedGrant = {
      ...alice,
      rowContext: { ...alice.rowContext!, assignments: new Map([['sites', ['s1']]]) },
    }
    expect(grantFingerprint(withdrawn)).not.toBe(grantFingerprint(alice))
  })

  test('changes when the caller becomes unrestricted or changes role', () => {
    expect(
      grantFingerprint({ ...alice, rowContext: { ...alice.rowContext!, isUnrestricted: true } })
    ).not.toBe(grantFingerprint(alice))
    expect(
      grantFingerprint({ ...alice, rowContext: { ...alice.rowContext!, role: 'viewer' } })
    ).not.toBe(grantFingerprint(alice))
  })

  test('changes when a row is granted a role or loses one, whatever order they were read in', () => {
    const granted: ResolvedGrant = {
      ...alice,
      grants: new Map([['7', ['invoicing', 'auditor']]]),
    }
    expect(grantFingerprint({ ...alice, grants: new Map([['7', ['auditor', 'invoicing']]]) })).toBe(
      grantFingerprint(granted)
    )
    expect(grantFingerprint({ ...alice, grants: new Map([['7', ['auditor']]]) })).not.toBe(
      grantFingerprint(granted)
    )
    expect(grantFingerprint(granted)).not.toBe(grantFingerprint(alice))
    expect(grantFingerprint({ ...alice, grants: new Map() })).toBe(grantFingerprint(alice))
  })

  test('tells a table with no row rule from one with a context', () => {
    expect(grantFingerprint({ ...alice, rowContext: undefined })).not.toBe(grantFingerprint(alice))
  })

  test('changes with whose records she reaches, and says nothing of it where nobody asks', () => {
    const owner = grantFingerprint({ ...alice, reach: 'one:org-a:owner' })
    expect(owner).not.toBe(grantFingerprint({ ...alice, reach: 'one:org-a:member' }))
    expect(owner).not.toBe(grantFingerprint({ ...alice, reach: 'one:org-b:owner' }))
    expect(grantFingerprint(alice)).not.toContain('reach')
  })
})
