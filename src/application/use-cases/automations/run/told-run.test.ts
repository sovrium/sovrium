/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { withEndHidden } from './ending-run'
import { judgeFrom, readingsOf } from './run-judge'
import { toldRunOf } from './told-run'
import type { FinaliseRunInput } from './run-persistence'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Genet-Marine-47!'
const LEA = 'lea@maison.test'
const REFUSED = `The first secret ${PASSWORD} of ${LEA} was used before`
const HIDDEN = `The first secret *** of ${LEA} was used before`

const script = (name: string, code: string) => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code, inputData: { password: '{{trigger.data.first_secret}}' } },
})

/** `join` opens an account with what a script made of a value it was sent; `announce` opens none. */
const app = {
  name: 'maison',
  automations: [
    {
      name: 'join',
      triggers: [{ type: 'webhook' }],
      actions: [
        script('check', 'throw new Error()'),
        script('tidy', 'return { password: p.trim() }'),
        {
          name: 'open',
          type: 'auth',
          operator: 'createUser',
          props: { email: '{{trigger.data.email}}', password: '{{steps.tidy.password}}' },
        },
      ],
    },
    { name: 'announce', triggers: [{ type: 'webhook' }], actions: [script('check', 'return 1')] },
  ],
} as unknown as App

const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since: new Date('2026-12-01T00:00:00Z'),
  unreadable: false,
  appNames: ['maison'],
})

const triggerData = { body: { email: LEA, first_secret: PASSWORD } }

const ended = (
  name: 'join' | 'announce',
  rest: Partial<FinaliseRunInput> = {}
): FinaliseRunInput => ({
  runId: 'run-1',
  automationId: 'definition-1',
  engineStatus: 'failure',
  engineError: REFUSED,
  triggerData,
  startedAt: new Date('2026-12-20T08:00:00Z'),
  finishedAt: new Date('2026-12-20T08:00:01Z'),
  steps: [{ name: 'check', type: 'code', status: 'failure', error: REFUSED }] as never,
  outputs: {},
  userId: undefined,
  source: { app, name },
  ...rest,
})

/** The row a run of this version ends on. */
const ROW = {
  id: 'run-1',
  automationName: 'join',
  status: 'failed',
  triggerData,
  error: HIDDEN,
  follows: false,
  relay: null,
  startedAt: new Date('2026-12-20T08:00:00Z'),
}

type FindById = AutomationRunRepository['Service']['findById']

const told = async (
  input: FinaliseRunInput,
  read: unknown = Effect.succeed(ROW)
): Promise<{
  readonly error: string | undefined
  readonly shown: (value: unknown) => unknown
  readonly told: boolean
  readonly statements: number
}> => {
  const asked: string[] = []
  // Any statement but this one is an unknown method, and dies.
  const repo = {
    findById: ((id: string) => {
      asked.push(id)
      return read
    }) as unknown as FindById,
  } as AutomationRunRepository['Service']
  const answer = await Effect.runPromise(
    toldRunOf(input).pipe(
      Effect.provideService(AutomationRunRepository, repo),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) })
    )
  )
  return {
    error: answer?.error,
    shown: answer?.asItsPageShows ?? ((value) => value),
    told: answer !== undefined,
    statements: asked.length,
  }
}

describe('a run that failed is told as its own page shows it', () => {
  test('the sentence and the address stay, for one statement', async () => {
    const { error, statements } = await told(ended('join'))
    expect(error).toBe(HIDDEN)
    expect(statements).toBe(1)
  })

  test('from its row, whatever an earlier version or another server wrote there', async () => {
    const raw = await told(ended('join'), Effect.succeed({ ...ROW, error: REFUSED }))
    expect(raw.error).toBe(HIDDEN)
    const closed = await told(ended('join'), Effect.succeed({ ...ROW, error: 'timed out' }))
    expect(closed.error).toBe('timed out')
  })

  test('what its steps answered leaves with the same words hidden', async () => {
    const { shown } = await told(ended('join'))
    expect(shown({ tidy: PASSWORD, about: LEA, said: `for ${PASSWORD}`, count: 3 })).toEqual({
      tidy: '***',
      about: LEA,
      said: 'for ***',
      count: 3,
    })
  })

  test('one that waited since an earlier version is judged by its steps too, for one statement', async () => {
    const waited = ended('join', {
      source: { app, name: 'join', writeOnly: { before: {} } },
      outputs: { tidy: { password: 'Made-Up-Elsewhere-9' } },
      engineError: 'Made-Up-Elsewhere-9 was used before',
    })
    const row = { ...ROW, follows: undefined, error: 'Made-Up-Elsewhere-9 was used before' }
    const { error, statements } = await told(waited, Effect.succeed(row))
    expect(error).toBe('*** was used before')
    expect(statements).toBe(1)
  })
})

describe('a run that cannot be read is told as three stars', () => {
  const unread: ReadonlyArray<readonly [string, unknown]> = [
    ['the read fails', Effect.fail(new AutomationRunDatabaseError({ cause: 'refused' }))],
    ['its row is gone', Effect.undefined],
    ['its end was not written', Effect.succeed({ ...ROW, status: 'running', error: null })],
    ['its row says no error', Effect.succeed({ ...ROW, error: null })],
  ]
  test.each(unread)('when %s', async (_why, read) => {
    const { error, shown } = await told(ended('join'), read)
    expect(error).toBe('***')
    expect(JSON.stringify(shown({ tidy: PASSWORD }))).not.toContain(PASSWORD)
  })
})

describe('a run that hides nothing', () => {
  test('is told whole and is not read again, even when its row could not be', async () => {
    const gone = await told(ended('announce'), Effect.undefined)
    expect(gone.error).toBe(REFUSED)
    expect(gone.shown({ code: 'PORTE-4471' })).toEqual({ code: 'PORTE-4471' })
    expect(gone.statements).toBe(0)
  })

  test('nor is one that went through, waits, or a filter stopped', async () => {
    for (const engineStatus of ['success', 'waiting-approval', 'skipped'] as const) {
      const answer = await told(ended('announce', { engineStatus, engineError: undefined }))
      expect([engineStatus, answer.told, answer.statements]).toEqual([engineStatus, false, 0])
    }
  })

  test('a confidential one is told by its fixed sentence, without a read', async () => {
    const source = { app, name: 'join', confidential: true }
    const { error, shown, statements } = await told(ended('join', { source }))
    expect(error).not.toContain(PASSWORD)
    expect(error).not.toBe('***')
    expect(shown(PASSWORD)).toBe('***')
    expect(statements).toBe(0)
  })
})

describe('a run that did not fail and hides something', () => {
  test('answers what its page shows, without an error and without a read', async () => {
    for (const engineStatus of ['success', 'waiting-approval'] as const) {
      const answer = await told(ended('join', { engineStatus, engineError: undefined }))
      expect([answer.told, answer.error, answer.statements]).toEqual([true, undefined, 0])
      expect(answer.shown({ letter: `for ${PASSWORD}` })).toEqual({ letter: 'for ***' })
    }
  })

  test('answers three stars for every text when its row holds the size of its body alone', async () => {
    const large = { body: { ...triggerData.body, note: 'n'.repeat(70_000) } }
    const waiting = { engineStatus: 'waiting-approval', engineError: undefined } as const
    const answer = await told(ended('join', { ...waiting, triggerData: large }))
    expect(answer.shown({ letter: `Dear ${LEA}`, sent: true })).toEqual({
      letter: '***',
      sent: true,
    })
  })
})

/** `input` as its end is stored: no other run is read for one that none started. */
const hiddenEnd = (input: FinaliseRunInput): Promise<FinaliseRunInput> =>
  Effect.runPromise(
    withEndHidden(input).pipe(
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.succeed(judge) })
    )
  )

/** The error `input` leaves in its row. */
const stored = async (input: FinaliseRunInput): Promise<string | undefined> =>
  (await hiddenEnd(input)).engineError

describe('the error an ended run stores', () => {
  test('hides what a row that keeps no starting data could not find in it later', async () => {
    expect(await stored(ended('join'))).toBe(HIDDEN)
  })

  test('is whole for a run that opens no account', async () => {
    expect(await stored(ended('announce'))).toBe(REFUSED)
  })

  test('asks nothing for a run that went through', async () => {
    const input = ended('join', { engineStatus: 'success', engineError: undefined })
    const kept = await Effect.runPromise(
      withEndHidden(input).pipe(
        Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
        Effect.provideService(RunHistoryJudge, { judgeOf: () => Effect.die('asked') })
      )
    )
    expect(kept).toBe(input)
  })

  test('is three stars when the body is too large to keep: its page reads the same', async () => {
    const large = { body: { ...triggerData.body, note: 'n'.repeat(70_000) } }
    expect(await stored(ended('join', { triggerData: large }))).toBe('***')
    expect(await stored(ended('announce', { triggerData: large }))).toBe(REFUSED)
  })
})
