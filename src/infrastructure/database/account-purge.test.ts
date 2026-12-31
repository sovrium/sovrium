/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StorageError } from '@/application/ports/services/storage-service'
import { retryOwedObjectDeletes } from '@/infrastructure/storage/owed-deletes-retry'
import { purgeAccount } from './account-purge'
import { removeErasedObjects } from './account-purge-bytes'
import { purgeDueAccounts } from './account-purge-sweep'
import { ErasureNotCommitted } from './account-purge-transaction'
import { getDb, resetDbCache } from './drizzle/db-bun'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { runMigrations } from './drizzle/migrate'
import type { PurgeOutcome } from './account-purge-rail'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { LogAttributes } from '@/infrastructure/telemetry/telemetry-sink'

const APP = { name: 'test', runs: undefined }

/** The SQLite file the erasure tests run on, as the service the erasure is handed. */
const erasureDatabase = (): DatabaseService => ({ client: getDb(), dialect: dialectOf('sqlite') })

/** A database a sweep whose every step is injected never reads. */
const UNREAD_DATABASE: DatabaseService = {
  client: {} as DatabaseService['client'],
  dialect: dialectOf('sqlite'),
}
const REFUSED: PurgeOutcome = {
  _tag: 'Refused',
  refusal: { reason: 'last-admin', message: 'Cannot remove the last remaining admin.' },
}

/** A sweep whose erasures refuse the accounts named in `refused`. */
const recordedSweep = (
  due: readonly string[],
  refused: readonly string[],
  alreadyRecorded: readonly string[] = []
) => {
  const attempted: string[] = []
  const entries: AuditLogEntry[] = []
  const logged: { readonly message: string; readonly attributes?: LogAttributes }[] = []
  const deps = {
    findDueAccountIds: () => Promise.resolve(due),
    purge: (userId: string): Promise<PurgeOutcome> => {
      attempted.push(userId)
      return Promise.resolve(refused.includes(userId) ? REFUSED : { _tag: 'Erased' })
    },
    deferralRecorded: (userId: string) =>
      Promise.resolve(
        alreadyRecorded.includes(userId) || entries.some((entry) => entry.resource.id === userId)
      ),
    recordDeferral: (entry: Readonly<AuditLogEntry>) => {
      entries.push(entry)
      return Promise.resolve()
    },
    warn: (message: string, attributes?: LogAttributes) => {
      logged.push(attributes === undefined ? { message } : { message, attributes })
    },
    retryOwedDeletes: () => Promise.resolve(),
  }
  return { attempted, entries, logged, deps }
}

/** Every logged line, message and attributes, as one text to search. */
const loggedText = (logged: readonly { message: string; attributes?: LogAttributes }[]) =>
  JSON.stringify(logged)

/**
 * A DELETE the database refused, as it reaches the sweep: drizzle's query
 * wrapper, whose message quotes the statement and its bound values, over the
 * `bun:sql` error, whose detail quotes the key values.
 */
const refusedDelete = (address: string): Error =>
  Object.assign(
    new Error(`Failed query: DELETE FROM "assignments" WHERE "email" = $1\nparams: ${address}`),
    {
      name: 'DrizzleQueryError',
      query: 'DELETE FROM "assignments" WHERE "email" = $1',
      params: [address],
      cause: Object.assign(new Error('update or delete on table "assignments" violates a key'), {
        name: 'PostgresError',
        code: 'ERR_POSTGRES_SERVER_ERROR',
        errno: '23503',
        constraint: 'answers_assignment_fkey',
        detail: `Key (email)=(${address}) is still referenced from table "answers".`,
      }),
    }
  )

/**
 * The abort PostgreSQL raises when the erasure and a write of the person being
 * erased want the same rows, as it reaches `purgeAccount`: drizzle's query
 * wrapper over the `bun:sql` error, whose SQLSTATE sits on `errno`.
 */
const lockConflict = (sqlState: '40P01' | '40001'): Error =>
  Object.assign(new Error('Failed query: DELETE FROM "auth"."user" WHERE id = $1'), {
    query: 'DELETE FROM "auth"."user" WHERE id = $1',
    params: ['erased'],
    cause: Object.assign(new Error('could not complete the transaction'), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
      errno: sqlState,
    }),
  })

describe('purgeDueAccounts', () => {
  test('skips a refused account, counts only the erased ones, and goes on with the next', async () => {
    const { attempted, deps } = recordedSweep(['elodie', 'hugo', 'ines'], ['elodie'])
    expect(await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)).toBe(2)
    expect(attempted).toEqual(['elodie', 'hugo', 'ines'])
  })

  test('records the first deferral of a scheduled erasure', async () => {
    const { entries, deps } = recordedSweep(['elodie'], ['elodie'])
    await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.resource).toEqual({ type: 'user', id: 'elodie' })
  })

  test('a later deferring sweep records nothing more', async () => {
    const { entries, deps } = recordedSweep(['elodie'], ['elodie'])
    await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)
    await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)
    expect(entries).toHaveLength(1)
  })

  test('a deferral already on the trail is not recorded again', async () => {
    const { entries, deps } = recordedSweep(['elodie'], ['elodie'], ['elodie'])
    expect(await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)).toBe(0)
    expect(entries).toEqual([])
  })

  test('a failed erasure holds back no other due account, and its failure is raised after', async () => {
    const { attempted, logged, deps } = recordedSweep(['elodie', 'hugo', 'ines'], [])
    const refused = new ErasureNotCommitted(refusedDelete('hugo@example.com'))
    const failing = {
      ...deps,
      purge: (userId: string) => (userId === 'hugo' ? Promise.reject(refused) : deps.purge(userId)),
    }
    await expect(purgeDueAccounts(UNREAD_DATABASE, [], APP, failing)).rejects.toBe(refused)
    expect(attempted).toEqual(['elodie', 'ines'])
    expect(logged).toEqual([
      {
        message:
          '[account-purge] an erasure failed: this database still holds the account as it was; it is tried again at the next sweep',
        attributes: {
          'account.id': 'hugo',
          'error.class': 'DrizzleQueryError',
          'db.error_code': '23503',
          'db.constraint': 'answers_assignment_fkey',
        },
      },
    ])
  })

  test('a failed erasure speaks of the account alone once her rows elsewhere are gone', async () => {
    const { logged, deps } = recordedSweep(['hugo'], [])
    const refused = new ErasureNotCommitted(refusedDelete('hugo@example.com'))
    const failing = {
      ...deps,
      eraseElsewhere: () => Promise.resolve({ status: 'erased', rows: true } as const),
      purge: () => Promise.reject(refused),
    }
    await expect(purgeDueAccounts(UNREAD_DATABASE, [], APP, failing)).rejects.toBe(refused)
    expect(logged[0]?.message).toContain('this database still holds the account')
    expect(logged[0]?.message).not.toMatch(/nothing/)
  })

  test('a failure nobody knows committed nothing does not say the account is as it was', async () => {
    const { logged, deps } = recordedSweep(['hugo'], [])
    const failing = { ...deps, purge: () => Promise.reject(new Error('the file store is away')) }
    await expect(purgeDueAccounts(UNREAD_DATABASE, [], APP, failing)).rejects.toThrow()
    expect(logged).toHaveLength(1)
    expect(logged[0]?.message).toContain('an erasure failed')
    expect(logged[0]?.message).not.toContain('as it was')
  })

  test('an account another road erased meanwhile is neither counted nor deferred', async () => {
    const { entries, logged, deps } = recordedSweep(['hugo'], [])
    const gone = { ...deps, purge: () => Promise.resolve({ _tag: 'Gone' } as const) }
    expect(await purgeDueAccounts(UNREAD_DATABASE, [], APP, gone)).toBe(0)
    expect(entries).toEqual([])
    expect(logged).toEqual([])
  })

  test('a failed erasure is logged without a value bound to its statement', async () => {
    const { logged, deps } = recordedSweep(['hugo'], [])
    const failing = { ...deps, purge: () => Promise.reject(refusedDelete('hugo@example.com')) }
    await expect(purgeDueAccounts(UNREAD_DATABASE, [], APP, failing)).rejects.toThrow()
    const text = loggedText(logged)
    expect(text).not.toContain('hugo@example.com')
    expect(text).not.toContain('Failed query')
    expect(text).not.toContain('params')
    expect(text).toContain('"account.id":"hugo"')
    expect(text).toContain('answers_assignment_fkey')
  })

  test('a deferral that cannot be recorded fails that account alone', async () => {
    const { attempted, logged, deps } = recordedSweep(['elodie', 'hugo', 'ines'], ['elodie'])
    const unwritable = new Error('the audit trail cannot be written')
    const failing = { ...deps, recordDeferral: () => Promise.reject(unwritable) }
    await expect(purgeDueAccounts(UNREAD_DATABASE, [], APP, failing)).rejects.toBe(unwritable)
    expect(attempted).toEqual(['elodie', 'hugo', 'ines'])
    const failures = logged.filter((line) => line.message.includes('an erasure failed'))
    expect(failures.map((line) => line.attributes?.['account.id'])).toEqual(['elodie'])
  })

  test('an erasure is counted once committed, even when what follows it cannot be written', async () => {
    const { attempted, logged, deps } = recordedSweep(['hugo', 'ines'], [])
    const skipped = {
      status: 'skipped',
      reason: 'address-not-verified',
      tables: ['contacts'],
    } as const
    const following = {
      ...deps,
      eraseElsewhere: () => Promise.resolve(skipped),
      elsewhereDeferral: { record: () => Promise.reject(new Error('the trail is unwritable')) },
    }
    expect(await purgeDueAccounts(UNREAD_DATABASE, [], APP, following)).toBe(2)
    expect(attempted).toEqual(['hugo', 'ines'])
    expect(logged.map((line) => line.attributes?.['account.id'])).toEqual(['hugo', 'ines'])
    expect(logged.every((line) => !line.message.includes('tried again'))).toBe(true)
    expect(logged[0]?.message).toContain('was erased')
  })

  test('an erased account records no deferral', async () => {
    const { entries, deps } = recordedSweep(['hugo'], [])
    expect(await purgeDueAccounts(UNREAD_DATABASE, [], APP, deps)).toBe(1)
    expect(entries).toEqual([])
  })
})

describe('purgeAccount — the bytes it removes are the rows it deleted', () => {
  let priorDatabaseUrl: string | undefined
  let tempDir: string
  let dbPath: string

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-account-purge-'))
    dbPath = join(tempDir, 'erasure.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  })

  afterAll(() => {
    const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
      .$client
    client?.close?.()
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  /** Write straight to the file, outside the client under test. */
  const write = (statement: string, ...values: readonly (string | number)[]): void => {
    const raw = new Database(dbPath)
    try {
      raw.query(statement).run(...values)
    } finally {
      raw.close()
    }
  }

  const catalogue = (key: string, uploadedBy: string): void =>
    write(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, created_at)
       VALUES (?, ?, ?, 'text/plain', 5, 'local', ?, ?)`,
      crypto.randomUUID(),
      key,
      key,
      uploadedBy,
      Date.now()
    )

  test('a file she stored while the erasure was starting loses its bytes with its row', async () => {
    // GIVEN: a member with one file already catalogued as hers
    const now = Date.now()
    write(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('marion', 'Marion', 'marion@example.com', 0, ?, ?)`,
      now,
      now
    )
    catalogue('uploads/marion-cv.txt', 'marion')

    // WHEN: she is erased, and a second upload of hers commits after the erasure
    // has started but before its transaction opens
    const removed: { readonly userId: string; readonly keys: readonly string[] }[] = []
    const outcome = await purgeAccount('marion', [], APP, {
      database: erasureDatabase(),
      inTransaction: (body) => {
        catalogue('uploads/marion-late.txt', 'marion')
        return getDb().transaction(body)
      },
      removeObjects: (userId, keys) => {
        removed.push({ userId, keys })
        return Promise.resolve()
      },
    })

    // THEN: the byte-deletion port is handed the keys of BOTH rows it deleted
    expect(outcome).toEqual({ _tag: 'Erased' })
    expect(removed).toHaveLength(1)
    expect(removed[0]?.userId).toBe('marion')
    expect([...(removed[0]?.keys ?? [])].sort()).toEqual([
      'uploads/marion-cv.txt',
      'uploads/marion-late.txt',
    ])

    // AND: no catalog row of hers survives
    const raw = new Database(dbPath, { readonly: true })
    try {
      const rows = raw
        .query(`SELECT key FROM system_file_storage_metadata WHERE uploaded_by_id = 'marion'`)
        .all()
      expect(rows).toEqual([])
    } finally {
      raw.close()
    }
  })

  const member = (id: string): void => {
    const now = Date.now()
    write(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, ?)`,
      id,
      id,
      `${id}@example.com`,
      now,
      now
    )
  }

  const accountExists = (id: string): boolean => {
    const raw = new Database(dbPath, { readonly: true })
    try {
      return raw.query('SELECT id FROM auth_user WHERE id = ?').all(id).length === 1
    } finally {
      raw.close()
    }
  }

  /** Store one `auth_verification` row, as Better Auth or Sovrium writes it. */
  const token = (id: string, identifier: string, value: string): void =>
    write(
      `INSERT INTO auth_verification (id, identifier, value, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      identifier,
      value,
      Date.now() + 3_600_000,
      Date.now(),
      Date.now()
    )

  const remainingTokens = (): readonly string[] => {
    const raw = new Database(dbPath, { readonly: true })
    try {
      return (
        raw.query('SELECT id FROM auth_verification ORDER BY id').all() as { id: string }[]
      ).map((row) => row.id)
    } finally {
      raw.close()
    }
  }

  describe('an erasure whose byte delete the store refuses once', () => {
    test('ends, after the next sweep, with no surviving bytes, and logs neither the key nor the file name', async () => {
      // GIVEN: Mia, with her passport scan stored on a store that refuses
      // the first delete it is asked for
      member('mia')
      const folder = crypto.randomUUID()
      const key = `uploads/${folder}/passport-scan.pdf`
      catalogue(key, 'mia')
      const stored = new Set([key])
      const refusals = { left: 1 }
      const lines: string[] = []
      const seams = {
        deleteBytes: (owedKey: string) =>
          Effect.suspend(() => {
            if (refusals.left > 0) {
              refusals.left -= 1
              return Effect.fail(
                new StorageError({
                  cause: Object.assign(
                    new Error(`EISDIR: illegal operation on a directory, unlink '/srv/${owedKey}'`),
                    { code: 'EISDIR' }
                  ),
                })
              )
            }
            stored.delete(owedKey)
            return Effect.void
          }),
        logError: (message: string, cause?: unknown) => {
          lines.push(cause === undefined ? message : `${message} ${String(cause)}`)
        },
      }

      // WHEN: she is erased while the store refuses
      const outcome = await purgeAccount('mia', [], APP, {
        database: erasureDatabase(),
        inTransaction: (body) => getDb().transaction(body),
        removeObjects: (userId, keys) =>
          removeErasedObjects(erasureDatabase(), userId, keys, seams),
      })

      // THEN (control): the erasure committed, and the bytes survived its own attempt
      expect(outcome).toEqual({ _tag: 'Erased' })
      expect(stored.has(key)).toBe(true)

      // WHEN: the next erasure sweep runs, with nobody due
      await purgeDueAccounts(erasureDatabase(), [], APP, {
        findDueAccountIds: () => Promise.resolve([]),
        retryOwedDeletes: () => retryOwedObjectDeletes(erasureDatabase(), seams),
      })

      // THEN: no bytes of hers survive
      expect(stored.has(key)).toBe(false)

      // AND: the refusal was logged, by count and code, without the key or the file name
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.join('\n')).toContain('EISDIR')
      expect(lines.join('\n')).not.toContain('passport-scan.pdf')
      expect(lines.join('\n')).not.toContain(folder)
    })
  })

  describe('the pending tokens of the person being erased', () => {
    test('erasure removes every token that is hers and keeps every token of somebody else', async () => {
      // GIVEN: Léa, about to be erased, and Hugo, who stays
      member('lea')
      member('hugo')
      const leaInvitedHugo = JSON.stringify({ userId: 'hugo', invitedBy: 'lea' })

      // AND: Léa's pending tokens, keyed every way they are written
      token('v-lea-reset', 'reset-password:tok-lea', 'lea')
      token('v-lea-invite', 'invitation:inv-lea', 'lea')
      token(
        'v-lea-invite-env',
        'invitation:inv-lea-2',
        JSON.stringify({ userId: 'lea', invitedBy: 'hugo' })
      )
      token('v-lea-delete', 'delete-account-del-lea', 'lea')
      token('v-lea-trust', 'trust-device-abc', 'lea')
      token('v-lea-2fa-otp', '2fa-otp-lea!session-1', 'hash:0')
      token('v-lea-email', 'lea@example.com', 'jwt')
      token('v-lea-otp', 'email-verification-otp-lea@example.com', 'hash:0')
      token('v-lea-signin-otp', 'sign-in-otp-lea@example.com', 'hash:0')
      token('v-lea-reset-otp', 'forget-password-otp-lea@example.com', 'hash:0')

      // AND: Hugo's, including the invitation Léa sent him
      token('v-hugo-reset', 'reset-password:tok-hugo', 'hugo')
      token('v-hugo-invite', 'invitation:inv-hugo', leaInvitedHugo)
      token('v-hugo-otp', 'email-verification-otp-hugo@example.com', 'hash:0')
      token('v-hugo-2fa-otp', '2fa-otp-hugo!session-2', 'hash:0')

      // WHEN: Léa is erased
      const outcome = await purgeAccount('lea', [], APP, {
        database: erasureDatabase(),
        inTransaction: (body) => getDb().transaction(body),
        removeObjects: () => Promise.resolve(),
      })

      // THEN: none of her tokens remains, and all of Hugo's do
      expect(outcome).toEqual({ _tag: 'Erased' })
      expect(remainingTokens()).toEqual([
        'v-hugo-2fa-otp',
        'v-hugo-invite',
        'v-hugo-otp',
        'v-hugo-reset',
      ])

      // AND: the invitation she sent Hugo no longer names her, and still names him
      const raw = new Database(dbPath, { readonly: true })
      try {
        const values = raw.query('SELECT value FROM auth_verification').all() as {
          value: string
        }[]
        expect(values.filter((row) => row.value.includes('lea'))).toEqual([])
        expect(
          raw.query(`SELECT value FROM auth_verification WHERE id = 'v-hugo-invite'`).all()
        ).toEqual([{ value: 'hugo' }])
      } finally {
        raw.close()
      }
    })
  })

  describe('an erasure that meets a write of the person being erased', () => {
    test.each([
      ['a deadlock', '40P01', 'lucie'],
      ['a serialization failure', '40001', 'noah'],
    ] as const)(
      'an erasure the database aborts on %s with her own write runs again and completes',
      async (_conflict, sqlState, userId) => {
        // GIVEN: a member being erased while she is still writing, and a database
        // that settles their meeting by aborting the erasure's first transaction
        member(userId)
        const attempts: string[] = []

        // WHEN: she is erased
        const outcome = await purgeAccount(userId, [], APP, {
          database: erasureDatabase(),
          inTransaction: (body) => {
            attempts.push(attempts.length === 0 ? 'aborted' : 'committed')
            return attempts.length === 1
              ? Promise.reject(lockConflict(sqlState))
              : getDb().transaction(body)
          },
          removeObjects: () => Promise.resolve(),
        })

        // THEN: the erasure ran again after the abort and completed
        expect(attempts).toEqual(['aborted', 'committed'])
        expect(outcome).toEqual({ _tag: 'Erased' })

        // AND: her account is gone
        expect(accountExists(userId)).toBe(false)
      }
    )

    test('a failure that is not a lock conflict is not run again, and erases nothing', async () => {
      // GIVEN: a member, and a database that has gone away
      member('ines')
      const attempts: number[] = []
      const unreachable = Object.assign(new Error('Failed to connect'), {
        name: 'PostgresError',
        code: 'ERR_POSTGRES_CONNECTION_REFUSED',
      })

      // WHEN: she is erased
      const erasure = purgeAccount('ines', [], APP, {
        database: erasureDatabase(),
        inTransaction: () => {
          attempts.push(attempts.length + 1)
          return Promise.reject(unreachable)
        },
        removeObjects: () => Promise.resolve(),
      })

      // THEN: the caller is told nothing was erased and why, after a single attempt, and her
      // account stays
      const failure = await erasure.catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ErasureNotCommitted)
      expect((failure as ErasureNotCommitted).cause).toBe(unreachable)
      expect(attempts).toEqual([1])
      expect(accountExists('ines')).toBe(true)
    })
  })

  const purgedEntries = (): number => {
    const raw = new Database(dbPath, { readonly: true })
    try {
      return raw
        .query(`SELECT id FROM system_audit_log WHERE action = 'account.deletion.purged'`)
        .all().length
    } finally {
      raw.close()
    }
  }

  describe('an erasure that fails once it is committed, or is asked again', () => {
    test('a file store that fails after the commit never says that nothing was erased', async () => {
      // GIVEN: a member with a stored file, and a file store that is away
      member('paul')
      catalogue('uploads/paul-cv.txt', 'paul')
      const away = new Error('the file store is away')

      // WHEN: he is erased
      const failure = await purgeAccount('paul', [], APP, {
        database: erasureDatabase(),
        inTransaction: (body) => getDb().transaction(body),
        removeObjects: () => Promise.reject(away),
      }).catch((error: unknown) => error)

      // THEN: his account is gone, and the failure is not one that erased nothing
      expect(accountExists('paul')).toBe(false)
      expect(failure).toBe(away)
      expect(failure).not.toBeInstanceOf(ErasureNotCommitted)
    })

    test('an answer lost at the commit does not say that nothing was erased', async () => {
      // GIVEN: a member, and a database that commits her erasure and loses the connection
      member('rosa')
      const lost = Object.assign(new Error('Connection closed'), {
        code: 'ERR_POSTGRES_CONNECTION_CLOSED',
      })

      // WHEN: she is erased
      const failure = await purgeAccount('rosa', [], APP, {
        database: erasureDatabase(),
        inTransaction: async (body) => {
          await getDb().transaction(body)
          throw lost
        },
        removeObjects: () => Promise.resolve(),
      }).catch((error: unknown) => error)

      // THEN
      expect(accountExists('rosa')).toBe(false)
      expect(failure).toBe(lost)
    })

    test('erasures of one account asked at the same moment write one entry', async () => {
      // GIVEN: a member
      member('tess')
      const before = purgedEntries()

      // WHEN: her erasure is asked three times at once, then once more
      const seams = {
        database: erasureDatabase(),
        inTransaction: <T>(body: Parameters<ReturnType<typeof getDb>['transaction']>[0]) =>
          getDb().transaction(body) as Promise<T>,
        removeObjects: () => Promise.resolve(),
      } as unknown as Parameters<typeof purgeAccount>[3]
      const ask = () => purgeAccount('tess', [], APP, seams)
      const outcomes = [...(await Promise.all([ask(), ask(), ask()])), await ask()]

      // THEN: one of them erased her, and it alone is told
      expect(outcomes.map(({ _tag }) => _tag).toSorted()).toEqual([
        'Erased',
        'Gone',
        'Gone',
        'Gone',
      ])
      expect(purgedEntries() - before).toBe(1)
    })
  })
})
