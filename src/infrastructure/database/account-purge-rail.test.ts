/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { PgDialect } from 'drizzle-orm/pg-core'
import { users as authUsersPg } from '@/infrastructure/auth/better-auth/schema'
import {
  eraseUnderLastAdminRail,
  ADMIN_CANDIDATE_LOCK,
  erasedAccountLock,
  selectAdminCandidates,
  type ErasureSubject,
} from './account-purge-rail'
import { dialectOf } from './drizzle/layer'
import type { AdminCandidate } from '@/domain/models/app/auth/roles/role-write-validation'

const APP = {}
const LAST_ADMIN = "Cannot remove the last remaining admin. Promote another user to 'admin' first."

const ELODIE: ErasureSubject = { email: 'elodie.bernard@example.com', role: 'admin', banned: false }

/** Records the order in which the erasure ran its steps. */
const recordedErasure = (
  subject: ErasureSubject | undefined,
  candidates: readonly AdminCandidate[],
  ownerless: readonly { readonly id: string; readonly name: string }[] = [],
  stillThere = true
) => {
  const calls: string[] = []
  const steps = {
    readSubject: () => {
      calls.push('read-subject')
      return Promise.resolve(subject)
    },
    lockAdminCandidates: () => {
      calls.push('lock-and-count')
      return Promise.resolve(candidates)
    },
    holdSoleOwnerships: () => {
      calls.push('hold-organisations')
      return Promise.resolve(ownerless)
    },
    holdSubject: () => {
      calls.push('hold-account')
      return Promise.resolve(stillThere)
    },
    erase: () => {
      calls.push('erase')
      return Promise.resolve()
    },
  }
  return { calls, steps }
}

describe('eraseUnderLastAdminRail', () => {
  test('counts the other admins under the lock, then holds the account before erasing', async () => {
    const { calls, steps } = recordedErasure(ELODIE, [
      { id: 'elodie', role: 'admin', banned: false },
      { id: 'chloe', role: 'admin', banned: false },
    ])
    const outcome = await eraseUnderLastAdminRail('elodie', APP, steps)
    expect(outcome).toEqual({ _tag: 'Erased' })
    expect(calls).toEqual([
      'read-subject',
      'lock-and-count',
      'hold-organisations',
      'hold-account',
      'erase',
    ])
  })

  test('the last admin is refused with the rail message and nothing is written', async () => {
    const { calls, steps } = recordedErasure(ELODIE, [
      { id: 'elodie', role: 'admin', banned: false },
      { id: 'chloe', role: 'admin', banned: true },
    ])
    const outcome = await eraseUnderLastAdminRail('elodie', APP, steps)
    expect(outcome).toEqual({
      _tag: 'Refused',
      refusal: { reason: 'last-admin', message: LAST_ADMIN },
    })
    expect(calls).toEqual(['read-subject', 'lock-and-count'])
  })

  test('a member is erased without a count', async () => {
    const { calls, steps } = recordedErasure({ ...ELODIE, role: 'member' }, [])
    expect(await eraseUnderLastAdminRail('hugo', APP, steps)).toEqual({ _tag: 'Erased' })
    expect(calls).toEqual(['read-subject', 'hold-organisations', 'hold-account', 'erase'])
  })

  test('an admin already banned takes no admin away and is erased without a count', async () => {
    const { calls, steps } = recordedErasure({ ...ELODIE, banned: true }, [])
    expect(await eraseUnderLastAdminRail('elodie', APP, steps)).toEqual({ _tag: 'Erased' })
    expect(calls).toEqual(['read-subject', 'hold-organisations', 'hold-account', 'erase'])
  })

  test('the last owner of an open organisation is refused, naming it, and nothing is written', async () => {
    const organizations = [{ id: 'org-nord', name: 'Atelier Nord' }]
    const { calls, steps } = recordedErasure({ ...ELODIE, role: 'member' }, [], organizations)
    expect(await eraseUnderLastAdminRail('hugo', APP, steps)).toEqual({
      _tag: 'Refused',
      refusal: {
        reason: 'last-owner',
        message: expect.stringContaining("'Atelier Nord'"),
        organizations,
      },
    })
    expect(calls).toEqual(['read-subject', 'hold-organisations'])
  })

  test('an account already gone is neither counted nor written about', async () => {
    const { calls, steps } = recordedErasure(undefined, [])
    expect(await eraseUnderLastAdminRail('ghost', APP, steps)).toEqual({ _tag: 'Gone' })
    expect(calls).toEqual(['read-subject'])
  })

  test('an account another erasure took while this one waited for it is not written about', async () => {
    const { calls, steps } = recordedErasure({ ...ELODIE, role: 'member' }, [], [], false)
    expect(await eraseUnderLastAdminRail('hugo', APP, steps)).toEqual({ _tag: 'Gone' })
    expect(calls).toEqual(['read-subject', 'hold-organisations', 'hold-account'])
  })
})

describe('erasedAccountLock', () => {
  test('holds the account row for its delete, with the id bound', () => {
    const query = new PgDialect().sqlToQuery(erasedAccountLock(dialectOf('postgres'), 'elodie'))
    expect(query.sql).toEndWith('FOR UPDATE')
    expect(query.sql).not.toContain("'elodie'")
    expect(query.params).toEqual(['elodie'])
  })
})

describe('selectAdminCandidates', () => {
  test('on PostgreSQL locks the admin rows with bound values', () => {
    const query = selectAdminCandidates(drizzle.mock(), authUsersPg, ['engineer', 'admin'])
      .for(ADMIN_CANDIDATE_LOCK)
      .toSQL()
    expect(query.sql.toLowerCase()).toContain('order by')
    expect(query.sql.toLowerCase()).toContain('for no key update')
    expect(query.sql).not.toContain("'admin'")
    expect(query.sql).not.toContain("'engineer'")
    expect(query.params).toEqual(['engineer', 'admin', false])
  })
})
