/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import { purgeDueAccounts } from './account-purge-sweep'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import type { PurgeOutcome } from './account-purge-rail'
import type { AccountRemovalRefusal } from '@/application/ports/contracts/account-removal-refusal'
import type { ElsewhereStepOutcome } from '@/application/ports/services/retention-sweeps'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

const APP = { name: 'test', runs: undefined }

/** A database a sweep whose every step is injected never reads. */
const UNREAD_DATABASE: DatabaseService = {
  client: {} as DatabaseService['client'],
  dialect: dialectOf('sqlite'),
}

const LAST_ADMIN: AccountRemovalRefusal = {
  reason: 'last-admin',
  message: "Cannot remove the last remaining admin. Promote another user to 'admin' first.",
}
const LAST_OWNER: AccountRemovalRefusal = {
  reason: 'last-owner',
  message:
    "This account is the last owner of 'Atelier Nord'. Name another owner there, or close it, first.",
  organizations: [{ id: 'org-nord', name: 'Atelier Nord' }],
}

/** What asking about an account, and erasing it, come to: free to go unless told otherwise. */
interface Answers {
  /** Whose outside step fails because the app's own database cannot be read, and how. */
  readonly unread?: Readonly<Record<string, Error>>
  /** Refused before her outside rows; `undefined` runs a sweep with no outside step. */
  readonly asked?: Readonly<Record<string, AccountRemovalRefusal>>
  /** Refused by the erasure itself, while it holds the rows it counts. */
  readonly held?: Readonly<Record<string, AccountRemovalRefusal>>
}

/** One sweep over `due`, and everything it did. */
const sweeping = (due: readonly string[], { asked, held = {}, unread = {} }: Answers) => {
  const elsewhere: string[] = []
  const purged: string[] = []
  const entries: AuditLogEntry[] = []
  const warnings: string[] = []
  const eraseElsewhere = (userId: string): Promise<ElsewhereStepOutcome> => {
    const failure = unread[userId]
    if (failure !== undefined) return Promise.reject(failure)
    const refusal = asked?.[userId]
    if (refusal !== undefined) return Promise.resolve({ status: 'refused', refusal })
    elsewhere.push(userId)
    return Promise.resolve({ status: 'erased', rows: true })
  }
  const purge = (userId: string): Promise<PurgeOutcome> => {
    const refusal = held[userId]
    if (refusal !== undefined) return Promise.resolve({ _tag: 'Refused', refusal })
    purged.push(userId)
    return Promise.resolve({ _tag: 'Erased' })
  }
  const run = () =>
    purgeDueAccounts(UNREAD_DATABASE, [], APP, {
      findDueAccountIds: () => Promise.resolve(due),
      purge,
      ...(asked === undefined ? {} : { eraseElsewhere }),
      deferralRecorded: (userId) =>
        Promise.resolve(entries.some((entry) => entry.resource.id === userId)),
      recordDeferral: (entry) => {
        entries.push(entry)
        return Promise.resolve()
      },
      elsewhereDeferral: {
        dueAt: () => Promise.resolve(undefined),
        entriesSinceScheduled: () => Promise.resolve([]),
        record: (entry) => {
          entries.push(entry)
          return Promise.resolve()
        },
      },
      warn: (message) => {
        warnings.push(message)
      },
      retryOwedDeletes: () => Promise.resolve(),
    })
  return { run, elsewhere, purged, entries, warnings }
}

describe('purgeDueAccounts, for an account that may not go', () => {
  test('leaves her outside rows and her account, and erases the others due', async () => {
    const { run, elsewhere, purged } = sweeping(['olive', 'nadia', 'paul'], {
      asked: { olive: LAST_OWNER, nadia: LAST_ADMIN },
    })
    expect(await run()).toBe(1)
    expect(elsewhere).toEqual(['paul'])
    expect(purged).toEqual(['paul'])
  })

  test('says the true reason of each, in the entry and in the warning', async () => {
    const { run, entries, warnings } = sweeping(['olive', 'nadia'], {
      asked: { olive: LAST_OWNER, nadia: LAST_ADMIN },
    })
    await run()
    expect(entries.map(({ action, metadata }) => [action, metadata])).toEqual([
      ['account.deletion.deferred', { reason: 'last-owner', organizations: [{ id: 'org-nord' }] }],
      ['account.deletion.deferred', { reason: 'last-admin' }],
    ])
    expect(warnings).toEqual([
      "[account-purge] erasure of olive deferred: This account is the last owner of 'Atelier Nord'. Name another owner there, or close it, first.",
      '[account-purge] erasure of nadia deferred: it is the last account that can administer the app',
    ])
  })

  test('is recorded once for its date, and warned about at every sweep', async () => {
    const { run, entries, warnings } = sweeping(['olive'], { asked: { olive: LAST_OWNER } })
    await run()
    await run()
    expect(entries).toHaveLength(1)
    expect(warnings).toHaveLength(2)
  })

  test('says the same reason when the erasure itself refuses, in an app with no outside table', async () => {
    const { run, entries, warnings } = sweeping(['olive'], { held: { olive: LAST_OWNER } })
    expect(await run()).toBe(0)
    expect(entries[0]?.metadata).toMatchObject({ reason: 'last-owner' })
    expect(warnings[0]).toContain("the last owner of 'Atelier Nord'")
  })
})

describe('purgeDueAccounts, when the app’s own database cannot be read for an account', () => {
  test('warns, writes no entry, keeps the account and erases the next one due', async () => {
    const failure = new AuthDatabaseError({ cause: new Error('connection refused') })
    const { run, purged, entries, warnings } = sweeping(['nadia', 'paul'], {
      asked: {},
      unread: { nadia: failure },
    })
    // The sweep says that it did not finish, once every account was tried.
    await expect(run()).rejects.toBe(failure)
    expect(purged).toEqual(['paul'])
    expect(entries).toEqual([])
    expect(warnings).toEqual([
      '[account-purge] an erasure failed before it was settled; an account still there is tried again at the next sweep',
    ])
  })
})
