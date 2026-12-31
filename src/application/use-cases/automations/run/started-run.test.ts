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
  type PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { withPasswordsMasked } from '../run-password-view'
import { judgeFrom, readingsOf } from './run-judge'
import type { App } from '@/domain/models/app'

const PASSWORD = 'Genet-Marine-47!'
const LEA = 'lea@maison.test'
const LETTER = `Welcome. Your first password is ${PASSWORD}`
const HIDDEN = 'Welcome. Your first password is ***'
const SINCE = new Date('2026-12-01T00:00:00Z')

const note = [{ name: 'keep', type: 'email', operator: 'send', props: {} }]

const appOf = (automations: Readonly<Record<string, readonly unknown[]>>): App =>
  ({
    name: 'maison',
    automations: Object.entries(automations).map(([name, actions]) => ({
      name,
      triggers: [{ type: 'manual' }],
      actions,
    })),
  }) as unknown as App

/** `join` writes a letter, opens the account it tells of, and hands the letter to `note`. */
const app = appOf({
  join: [
    { name: 'write', type: 'code', operator: 'runTypescript', props: { code: 'return {}' } },
    {
      name: 'open',
      type: 'auth',
      operator: 'createUser',
      props: { email: '{{trigger.data.email}}', password: '{{trigger.data.secret}}' },
    },
  ],
  note,
})

const judge = judgeFrom(app, {
  readings: readingsOf(app),
  since: SINCE,
  unreadable: false,
  appNames: ['maison'],
})

const AT = new Date('2026-12-20T08:00:00Z')

const row = (id: string, rest: object = {}) => ({
  id,
  automationName: 'note',
  status: 'completed' as string,
  triggerData: { input: { letter: LETTER, place: 'Quai 9' } } as unknown,
  error: null,
  relay: { run: 'join-1', through: 1 } as unknown,
  follows: true,
  startedAt: AT,
  ...rest,
})

/** `join`, which completed: its row holds the three stars in place of the password. */
const JOIN = row('join-1', {
  automationName: 'join',
  relay: null,
  triggerData: { body: { email: LEA, secret: '***', place: 'Quai 9' } },
})

const WRITTEN = {
  runId: 'join-1',
  actionName: 'write',
  input: null,
  output: { letter: HIDDEN },
  error: null,
  clientError: null,
  logs: null,
  nested: null,
} as unknown as PersistedStep

const kept = {
  runId: 'note-1',
  actionName: 'keep',
  input: { body: `Kept: ${LETTER}` },
  output: null,
  error: null,
  clientError: null,
  logs: null,
  nested: null,
} as unknown as PersistedStep

/** `run` as its page reads it, `rows` being the history, with the statements it took. */
const read = async (
  run: ReturnType<typeof row>,
  rows: ReadonlyArray<ReturnType<typeof row>>,
  { steps = Effect.succeed([WRITTEN]) as unknown, by = judge } = {}
) => {
  const asked: string[] = []
  const repo = {
    findRunsByIds: (ids: readonly string[]) =>
      Effect.sync(() => {
        asked.push(`runs ${ids.join(',')}`)
        return rows.filter(({ id }) => ids.includes(id))
      }),
    findStepsByRunIds: (ids: readonly string[]) => {
      asked.push(`steps ${ids.join(',')}`)
      return steps
    },
  } as unknown as AutomationRunRepository['Service']
  const shown = await Effect.runPromise(
    withPasswordsMasked(by, run, [kept]).pipe(Effect.provideService(AutomationRunRepository, repo))
  )
  return { data: shown.run.triggerData, wrote: shown.steps[0]?.input, asked }
}

describe('a run another run started', () => {
  test('hides what the row of that run hides, wherever it says it again', async () => {
    const { data, wrote, asked } = await read(row('note-1'), [JOIN])
    expect(data).toEqual({ input: { letter: HIDDEN, place: 'Quai 9' } })
    expect(wrote).toEqual({ body: `Kept: ${HIDDEN}` })
    expect(asked).toEqual(['runs join-1', 'steps join-1'])
  })

  test('hides it two runs away too', async () => {
    const between = row('note-0')
    const far = row('note-1', { relay: { run: 'note-0', through: 1 } })
    const { data, asked } = await read(far, [JOIN, between])
    expect(data).toEqual({ input: { letter: HIDDEN, place: 'Quai 9' } })
    expect(asked).toEqual(['runs note-0', 'runs join-1', 'steps join-1'])
  })

  test('hides a text whole when the row of that run says no copy of it', async () => {
    const other = { ...WRITTEN, output: { letter: 'Another letter' } }
    const { data, wrote } = await read(row('note-1'), [JOIN], { steps: Effect.succeed([other]) })
    expect(data).toEqual({ input: { letter: '***', place: 'Quai 9' } })
    expect(wrote).toEqual({ body: 'Kept: ***' })
  })
})

describe('every text it was handed is hidden', () => {
  const HIDDEN_WHOLE = { input: { letter: '***', place: '***' } }

  test('once that run has left the history, or does not hold what started it', async () => {
    for (const rows of [[], [{ ...JOIN, triggerData: null }]]) {
      const { data, wrote } = await read(row('note-1'), rows)
      expect(data).toEqual(HIDDEN_WHOLE)
      expect(JSON.stringify(wrote)).not.toContain(PASSWORD)
    }
  })

  test('when the steps of that run cannot be read', async () => {
    const steps = Effect.fail(new AutomationRunDatabaseError({ cause: 'refused' }))
    const { data } = await read(row('note-1'), [JOIN], { steps })
    expect(data).toEqual(HIDDEN_WHOLE)
  })

  test('when an eleventh run would have to be read, or the runs name one another', async () => {
    const chain = Array.from({ length: 12 }, (_unused, at) =>
      row(`hop-${at}`, { relay: { run: `hop-${at + 1}`, through: 1 } })
    )
    const { data, asked } = await read(
      row('note-1', { relay: { run: 'hop-0', through: 1 } }),
      chain
    )
    expect(data).toEqual(HIDDEN_WHOLE)
    expect(asked.filter((statement) => statement.startsWith('runs'))).toHaveLength(10)
    const round = row('note-2', { relay: { run: 'note-1', through: 1 } })
    const loop = await read(row('note-1', { relay: { run: 'note-2', through: 1 } }), [round])
    expect(loop.data).toEqual(HIDDEN_WHOLE)
  })
})

describe('in an app that opens no account', () => {
  test('it is read whole, for no statement, even once that run has left', async () => {
    const plain = appOf({ note })
    const by = judgeFrom(plain, {
      readings: readingsOf(plain),
      since: SINCE,
      unreadable: false,
      appNames: ['maison'],
    })
    const { data, asked } = await read(row('note-1'), [], { by })
    expect(data).toEqual({ input: { letter: LETTER, place: 'Quai 9' } })
    expect(asked).toEqual([])
  })
})
