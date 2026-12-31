/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, spyOn, test } from 'bun:test'
import { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationMemberDatabaseError } from '@/application/ports/repositories/auth/organization-member-repository'
import { ErasureNotCommitted } from '@/infrastructure/database/account-purge-transaction'
import {
  abandonableStatement,
  openStatementScope,
  runInStatementScope,
  stopStatements,
} from '@/infrastructure/database/sql/statement-abandonment'
import {
  answerErasure,
  ELSEWHERE_UNREACHED_MESSAGE,
  NOTHING_ERASED_MESSAGE,
  ONLY_ELSEWHERE_ERASED_MESSAGE,
} from './account-erasure-answer'
import type { ElsewhereStepOutcome } from '@/application/ports/services/retention-sweeps'
import type { PurgeOutcome } from '@/infrastructure/database/account-purge-rail'

/** One erasure of Mia's account: what it answered, and what it ran, in order. */
const erasing = async (
  erase: () => Promise<PurgeOutcome>,
  elsewhere: () => Promise<ElsewhereStepOutcome | undefined>
): Promise<{ readonly answer: unknown; readonly ran: readonly string[] }> => {
  let ran: readonly string[] = []
  const answer = await answerErasure({
    userId: 'mia',
    app: {},
    database: {} as never,
    eraseRowsElsewhere: async () => {
      ran = [...ran, 'elsewhere']
      return elsewhere()
    },
    erase: () => {
      ran = [...ran, 'account']
      return erase()
    },
    recordSkipped: async (_database, userId, skip) => {
      ran = [...ran, `skipped ${userId} ${skip.tables.join()}`]
    },
  }).catch((error: unknown) => error)
  return { answer, ran }
}

const ending = (outcome: PurgeOutcome, elsewhere?: ElsewhereStepOutcome) =>
  erasing(
    () => Promise.resolve(outcome),
    () => Promise.resolve(elsewhere)
  )

const failing = (failure: unknown, elsewhere?: ElsewhereStepOutcome) =>
  erasing(
    () => Promise.reject(failure),
    () => Promise.resolve(elsewhere)
  )

const erased = (): Promise<PurgeOutcome> => Promise.resolve({ _tag: 'Erased' })

const LAST_ADMIN = { reason: 'last-admin', message: 'The last admin.' } as const

/** A database's failure as its driver words it, quoting what the statement held. */
const quoting = new Error('Failed query: INSERT INTO audit_log\nparams: mia@example.com')

const refused = new ErasureNotCommitted(quoting)

/** One read of the app's own database, as the request being served sends it. */
const readOwnDatabase = async (): Promise<void> => {
  await abandonableStatement('select role from auth_user', () =>
    Object.assign(Promise.resolve([]), { values: () => Promise.resolve([]) })
  )()
}

describe('answerErasure, when its request ends first', () => {
  for (const reason of ['deadline', 'left'] as const) {
    for (const rows of [true, false]) {
      test(`goes to its end once the outside step is asked (${reason}, ${rows ? 'with' : 'without'} outside rows)`, async () => {
        const scope = openStatementScope({ readRequest: true, deadlineStops: true })
        const { answer, ran } = await runInStatementScope(scope, () =>
          erasing(
            async () => {
              await readOwnDatabase()
              return { _tag: 'Erased' }
            },
            async () => {
              // Its request ends while the step still asks whether the account may go.
              stopStatements(scope, reason)
              await readOwnDatabase()
              return { status: 'erased', rows }
            }
          )
        )
        expect(answer).toBeUndefined()
        expect(ran).toEqual(['elsewhere', 'account'])
        expect(scope.interrupt.signal.aborted).toBe(false)
      })
    }
  }

  test('its log lines say what became of the account, never what was answered', async () => {
    const lines: string[] = []
    const kept = (text: unknown) => {
      lines.push(...String(text).split('\n'))
      return true
    }
    const spies = [
      spyOn(process.stdout, 'write').mockImplementation(kept),
      spyOn(process.stderr, 'write').mockImplementation(kept),
    ]
    try {
      await ending(
        { _tag: 'Erased' },
        { status: 'deferred', connection: 'ops-db', kind: 'unreachable' }
      )
      await failing(refused, { status: 'erased', rows: true })
      await failing(refused, { status: 'erased', rows: false })
      await erasing(erased, () => Promise.reject(new AuthDatabaseError({ cause: 'away' })))
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }
    const said = lines.flatMap((line) => line.split(/(?=\[account-purge\])/).slice(1))
    expect(said).toEqual([
      "[account-purge] an erasure asked for at once was refused: rows in connection 'ops-db' (unreachable) could not all be erased; the account was kept, and asking again finishes it",
      '[account-purge] an erasure failed after the rows in another database were erased; the account was kept, and asking again finishes it',
      '[account-purge] an erasure failed and changed nothing; it can be asked again',
      '[account-purge] an erasure failed and changed nothing; it can be asked again',
    ])
  })
})

describe('answerErasure', () => {
  test('an account erased, or gone already, is answered alike', async () => {
    expect((await ending({ _tag: 'Erased' })).answer).toBeUndefined()
    expect((await ending({ _tag: 'Gone' })).answer).toBeUndefined()
  })

  test('a refusal answers 409 with the words of the last-admin rail', async () => {
    const { answer } = await ending({ _tag: 'Refused', refusal: LAST_ADMIN })
    expect(answer).toBeInstanceOf(APIError)
    expect((answer as APIError).statusCode).toBe(409)
    expect((answer as APIError).message).toBe('The last admin.')
  })

  test('a failure that committed nothing answers 500, says so, and quotes nothing of its cause', async () => {
    const told = (await failing(refused)).answer as APIError
    expect(told).toBeInstanceOf(APIError)
    expect(told.statusCode).toBe(500)
    expect(told.body?.message).toBe(NOTHING_ERASED_MESSAGE)
    expect(JSON.stringify(told.body)).not.toContain('mia@example.com')
    expect(told.cause).toBeUndefined()
  })

  test('a failure that may have followed the commit never says that nothing was erased', async () => {
    const afterCommit = new Error('the file store is away')
    expect((await failing(afterCommit)).answer).toBe(afterCommit)
    expect((await failing(afterCommit, { status: 'erased', rows: true })).answer).toBe(afterCommit)
  })
})

describe('answerErasure, with rows in an outside database', () => {
  test('they go before the account', async () => {
    const { answer, ran } = await ending({ _tag: 'Erased' }, { status: 'erased', rows: true })
    expect(answer).toBeUndefined()
    expect(ran).toEqual(['elsewhere', 'account'])
  })

  test('one that cannot be reached answers 503, names no connection, and leaves the account', async () => {
    const { answer, ran } = await ending(
      { _tag: 'Erased' },
      { status: 'deferred', connection: 'ops-db', kind: 'unreachable' }
    )
    expect((answer as APIError).statusCode).toBe(503)
    expect((answer as APIError).body?.message).toBe(ELSEWHERE_UNREACHED_MESSAGE)
    expect(JSON.stringify((answer as APIError).body)).not.toContain('ops-db')
    expect(new Headers((answer as APIError).headers).get('Retry-After')).toBe('30')
    expect(ran).toEqual(['elsewhere'])
  })

  for (const [what, failure] of [
    ['who she is', new AuthDatabaseError({ cause: quoting })],
    ['who owns what', new OrganizationMemberDatabaseError({ cause: quoting })],
    ['a connection', new ErasureNotCommitted(quoting)],
  ] as const) {
    test(`an app without ${what} to read answers 500, says that nothing was erased, and quotes nothing`, async () => {
      const { answer, ran } = await erasing(erased, () => Promise.reject(failure))
      const told = answer as APIError
      expect(told).toBeInstanceOf(APIError)
      expect(told.statusCode).toBe(500)
      expect(told.body?.message).toBe(NOTHING_ERASED_MESSAGE)
      expect(JSON.stringify(told.body)).not.toContain('mia@example.com')
      expect(told.cause).toBeUndefined()
      expect(ran).toEqual(['elsewhere'])
    })
  }

  test('a step that fails any other way never says that nothing was erased', async () => {
    const broken = new Error('a fault between two rows')
    const { answer, ran } = await erasing(erased, () => Promise.reject(broken))
    expect(answer).toBe(broken)
    expect(ran).toEqual(['elsewhere'])
  })

  test('the last administrator is refused before the account is tried', async () => {
    const { answer, ran } = await ending(
      { _tag: 'Erased' },
      { status: 'refused', refusal: LAST_ADMIN }
    )
    expect((answer as APIError).statusCode).toBe(409)
    expect((answer as APIError).message).toBe('The last admin.')
    expect(ran).toEqual(['elsewhere'])
  })

  test('an account that then fails to go is never told that nothing was erased', async () => {
    const told = (await failing(refused, { status: 'erased', rows: true })).answer as APIError
    expect(told.statusCode).toBe(500)
    expect(told.body?.message).toBe(ONLY_ELSEWHERE_ERASED_MESSAGE)
    expect(JSON.stringify(told.body)).not.toContain('mia@example.com')
  })

  test('when there was none of hers, nothing was erased and she is told so', async () => {
    const told = (await failing(refused, { status: 'erased', rows: false })).answer as APIError
    expect(told.body?.message).toBe(NOTHING_ERASED_MESSAGE)
  })

  test('a refusal that comes after them says that they went', async () => {
    const { answer } = await ending(
      { _tag: 'Refused', refusal: LAST_ADMIN },
      { status: 'erased', rows: true }
    )
    expect((answer as APIError).statusCode).toBe(409)
    expect((answer as APIError).message).toMatch(/^The last admin\. Rows .* already erased\.$/)
  })

  test('rows left for an address never proved are recorded once the account is erased, not before', async () => {
    const skip = {
      status: 'skipped',
      reason: 'address-not-verified',
      tables: ['customers'],
    } as const
    expect((await ending({ _tag: 'Erased' }, skip)).ran).toEqual([
      'elsewhere',
      'account',
      'skipped mia customers',
    ])
    expect((await ending({ _tag: 'Gone' }, skip)).ran).toEqual(['elsewhere', 'account'])
    expect((await failing(refused, skip)).ran).toEqual(['elsewhere', 'account'])
  })
})
