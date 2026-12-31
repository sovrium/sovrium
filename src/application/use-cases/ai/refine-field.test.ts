/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import { Duration, Effect, Exit, Option } from 'effect'
import {
  AiComputeStatusRepository,
  AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { resolveRefinementBudget } from '@/domain/models/process-env/ai/ai-refinement-caps'
import { refineAiComputeField } from './refine-field'

const METERED_ENV = { AI_PROVIDER: 'openai', AI_CHAT_RATE_WINDOW: '3600' }

const store = {
  readStatus: () => Effect.void,
  readStatusesForRecords: () => Effect.succeed(new Map()),
  upsertStatus: () => Effect.void,
  readFieldValue: () => Effect.succeed('baseline'),
  readSnapshot: () =>
    Effect.succeed({
      sources: { body: 'a long note' },
      sourceValues: { body: 'a long note' },
      value: 'baseline',
      valueText: 'baseline',
    }),
  writeBack: () => Effect.succeed(true),
  inTurn: <A, E, R>(_key: unknown, run: Effect.Effect<A, E, R>) => run,
  hasSuccessor: () => Effect.succeed(false),
  refinesWritesInProcess: Effect.succeed(true),
}

const ai = { chat: () => Effect.succeed({ content: 'refined summary' }) }

/**
 * A pacing whose window is already spent for a metered provider: the call
 * waits for ever when the budget read from `env` has a window limit, and runs
 * at once otherwise. The real permits and windows are pinned next to their
 * Live (`infrastructure/ai/refinement-pacing.test.ts`).
 */
const spentWindow = RefinementPacing.of({
  pace: (_appId, env, call) =>
    resolveRefinementBudget(env).limit === undefined ? call : Effect.never,
})

/** A pacing that never holds a call back. */
const unpaced = RefinementPacing.of({ pace: (_appId, _env, call) => call })

const refineUnder = (appId: string, env: Readonly<Record<string, string | undefined>>) =>
  refineAiComputeField({
    appId,
    tableName: 'notes',
    recordId: '1',
    fieldName: 'summary',
    kind: 'ai-summary',
    field: { type: 'ai-summary', sourceFields: ['body'] },
    baselineValue: 'baseline',
    showSources: (stored) => stored,
    refusesOutput: () => false,
  }).pipe(
    Effect.timeoutOption(Duration.millis(300)),
    Effect.provideService(AiComputeStatusRepository, store as never),
    Effect.provideService(AiService, ai as never),
    Effect.provideService(ProcessEnv, env),
    Effect.provideService(RefinementPacing, spentWindow)
  )

describe('refineAiComputeField', () => {
  test('reads the pacing budget from the environment the port provides', async () => {
    const appId = `refine-env-${crypto.randomUUID()}`
    // The app's whole window is spent, as a metered provider counts it. Metered environment provided: the refinement waits for the window.
    expect(await Effect.runPromise(refineUnder(appId, METERED_ENV))).toEqual(Option.none())
    // A local provider in the provided environment has no window budget.
    expect(await Effect.runPromise(refineUnder(appId, {}))).toEqual(Option.some('refined'))
  })
})

/**
 * A record held in memory, with the store a refinement reads and writes it
 * through: the write-back holds only while the record is what the refinement
 * read, as the SQL statement's condition does.
 */
const recordStore = (options: { readonly successor?: boolean } = {}) => {
  const record = { body: 'Quarterly notes: revenue grew 12%.', summary: 'Quarterly notes: rev' }
  const statuses: string[] = []
  const snapshot = () => ({
    sources: { body: record.body },
    sourceValues: { body: record.body },
    value: record.summary,
    valueText: record.summary,
  })
  const port = {
    ...store,
    readStatus: () =>
      Effect.succeed(
        statuses.length === 0
          ? undefined
          : { status: statuses.at(-1) as 'pending', attempt: statuses.length }
      ),
    upsertStatus: (_key: unknown, status: string) => Effect.sync(() => void statuses.push(status)),
    deleteStatus: () => Effect.sync(() => void statuses.splice(0)),
    readSnapshot: () => Effect.sync(snapshot),
    writeBack: (params: {
      readonly value: unknown
      readonly expected: ReturnType<typeof snapshot>
    }) =>
      Effect.sync(() => {
        const holds =
          params.expected.sources.body === record.body &&
          params.expected.valueText === record.summary
        // The status becomes `refined` in the value's own transaction.
        if (holds) record.summary = String(params.value)
        if (holds) statuses.push('refined')
        return holds
      }),
    hasSuccessor: () => Effect.succeed(options.successor === true),
  }
  return { record, statuses, port }
}

const summaryInput = (baselineValue: unknown) => ({
  appId: 'refine-race',
  tableName: 'notes',
  recordId: '1',
  fieldName: 'summary',
  kind: 'ai-summary' as const,
  field: { type: 'ai-summary' as const, sourceFields: ['body'], maxLength: 20 },
  baselineValue,
  showSources: (stored: Readonly<Record<string, unknown>>) => stored,
  refusesOutput: () => false,
})

const runWith = (
  port: ReturnType<typeof recordStore>['port'],
  chat: (request: { messages: readonly { role: string; content: string }[] }) => string
) =>
  Effect.runPromise(
    refineAiComputeField(summaryInput('Quarterly notes: rev')).pipe(
      Effect.provideService(AiComputeStatusRepository, port as never),
      Effect.provideService(AiService, {
        chat: (request: never) => Effect.sync(() => ({ content: chat(request) })),
      } as never),
      Effect.provideService(ProcessEnv, {}),
      Effect.provideService(RefinementPacing, unpaced)
    )
  )

const userText = (request: { messages: readonly { role: string; content: string }[] }) =>
  request.messages.find((message) => message.role === 'user')?.content ?? ''

describe('a refinement never outlives its source', () => {
  test('a record deleted for good while it waits for its turn is never sent, and keeps no status', async () => {
    const { statuses, port } = recordStore()
    // The first read sees the record; by its turn it is gone.
    const reads = [true, false]
    const gone = {
      ...port,
      readSnapshot: () =>
        Effect.map(port.readSnapshot(), (read) => (reads.shift() === true ? read : undefined)),
    }
    const asked: string[] = []
    const outcome = await runWith(gone as unknown as typeof port, (request) => {
      asked.push(userText(request))
      return 'never'
    })
    expect(outcome).toBe('noop')
    expect(asked).toEqual([])
    // Its `pending` mark goes too, whichever way the record left the table.
    expect(statuses).toEqual([])
  })

  test('a record moved to the trash while it waits for its turn is never sent, and stays pending', async () => {
    const { statuses, port } = recordStore()
    const reads = [false, true]
    const trashing = {
      ...port,
      readSnapshot: () =>
        Effect.map(port.readSnapshot(), (read) => ({ ...read, deleted: reads.shift() === true })),
    }
    const asked: string[] = []
    const outcome = await runWith(trashing as unknown as typeof port, (request) => {
      asked.push(userText(request))
      return 'never'
    })
    expect(outcome).toBe('noop')
    expect(asked).toEqual([])
    // Owed: the start-up resume refines it once restored.
    expect(statuses).toEqual(['pending'])
  })

  test('a source emptied while it waits for its turn is never sent, and leaves no status', async () => {
    const { record, statuses, port } = recordStore()
    const reads = [true, false]
    const emptying = {
      ...port,
      readSnapshot: () =>
        Effect.sync(() => {
          // By its turn, a write cleared the body (and the status with it).
          if (reads.shift() === false) record.body = ''
          return {
            sources: { body: record.body },
            sourceValues: { body: record.body },
            value: record.summary,
            valueText: record.summary,
          }
        }),
    }
    const asked: string[] = []
    const outcome = await runWith(emptying as unknown as typeof port, (request) => {
      asked.push(userText(request))
      return 'A summary of nothing.'
    })
    expect(outcome).toBe('noop')
    expect(asked).toEqual([])
    expect(statuses).toEqual([])
  })

  test('a source rewritten during the call, with a newer refinement waiting: nothing is written', async () => {
    const { record, statuses, port } = recordStore({ successor: true })
    const outcome = await runWith(port, () => {
      // The person rewrites the body; both bodies share the 20-character baseline.
      record.body = 'Quarterly notes: revenue fell 8%.'
      return 'Revenue grew 12%.'
    })
    expect(outcome).toBe('noop')
    expect(record.summary).toBe('Quarterly notes: rev')
    expect(statuses).toEqual(['pending'])
  })

  test('a source rewritten during the call, with none waiting: it refines again from the new source', async () => {
    const { record, statuses, port } = recordStore()
    const asked: string[] = []
    const outcome = await runWith(port, (request) => {
      asked.push(userText(request))
      if (asked.length === 1) record.body = 'Quarterly notes: revenue fell 8%.'
      return userText(request).includes('fell') ? 'Revenue fell 8%.' : 'Revenue grew 12%.'
    })
    expect(outcome).toBe('refined')
    expect(record.summary).toBe('Revenue fell 8%.')
    expect(asked.map((text) => text.replace('Source content: ', ''))).toEqual([
      'Quarterly notes: revenue grew 12%.',
      'Quarterly notes: revenue fell 8%.',
    ])
    expect(statuses.at(-1)).toBe('refined')
  })

  test('a person editing the field during the call keeps her value, and the field reads skipped', async () => {
    const { record, statuses, port } = recordStore()
    const outcome = await runWith(port, () => {
      record.summary = 'My own words.'
      return 'Revenue grew 12%.'
    })
    expect(outcome).toBe('skipped')
    expect(record.summary).toBe('My own words.')
    expect(statuses.at(-1)).toBe('skipped')
  })

  test('a provider refusal about a source the record no longer holds is not recorded as failed', async () => {
    const { record, statuses, port } = recordStore({ successor: true })
    const outcome = await Effect.runPromise(
      refineAiComputeField(summaryInput('Quarterly notes: rev')).pipe(
        Effect.provideService(AiComputeStatusRepository, port as never),
        Effect.provideService(AiService, {
          chat: () =>
            Effect.suspend(() => {
              record.body = 'Quarterly notes: revenue fell 8%.'
              return Effect.fail({ message: 'provider busy' })
            }),
        } as never),
        Effect.provideService(ProcessEnv, {}),
        Effect.provideService(RefinementPacing, unpaced)
      )
    )
    expect(outcome).toBe('noop')
    expect(statuses).toEqual(['pending'])
  })

  test('a late request for sources a refinement already refined changes nothing', async () => {
    const { record, statuses, port } = recordStore()
    record.summary = 'Revenue grew 12%.'
    statuses.push('refined')
    const asked: string[] = []
    const outcome = await runWith(port, (request) => {
      asked.push(userText(request))
      return 'again'
    })
    expect(outcome).toBe('noop')
    expect(asked).toEqual([])
    expect(statuses).toEqual(['refined'])
  })
})

describe('an output the table blocks', () => {
  test('is not stored: the field keeps what it held, and the refinement reads failed', async () => {
    const { record, statuses, port } = recordStore()
    const outcome = await Effect.runPromise(
      refineAiComputeField({
        ...summaryInput('Quarterly notes: rev'),
        refusesOutput: (_field, value) => String(value).includes('4242'),
      }).pipe(
        Effect.provideService(AiComputeStatusRepository, port as never),
        Effect.provideService(AiService, {
          chat: () => Effect.succeed({ content: 'Card 4242 4242 4242 4242' }),
        } as never),
        Effect.provideService(ProcessEnv, {}),
        Effect.provideService(RefinementPacing, unpaced)
      )
    )
    expect(outcome).toBe('failed')
    expect(record.summary).toBe('Quarterly notes: rev')
    expect(statuses.at(-1)).toBe('failed')
  })
})

/** Every line written to the console or the standard streams while `run` runs. */
const captureOutput = async (run: () => Promise<unknown>): Promise<string> => {
  const lines: string[] = []
  const push = (...args: readonly unknown[]) => void lines.push(args.map(String).join(' '))
  const spies = [
    ...(['log', 'error', 'warn', 'info', 'debug'] as const).map((level) =>
      spyOn(console, level).mockImplementation(push)
    ),
    spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      push(chunk)
      return true
    }),
    spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      push(chunk)
      return true
    }),
  ]
  try {
    await run()
  } finally {
    spies.forEach((spy) => spy.mockRestore())
  }
  return lines.join('\n')
}

/** A port whose write-back fails with `driverError` under drizzle's wrapper, recording each status. */
const failingWriteBack = (driverError: Readonly<Error>) => {
  const { record, port } = recordStore()
  const statuses: { readonly status: string; readonly error?: string }[] = []
  const failing = {
    ...port,
    upsertStatus: (_key: unknown, status: string, extra?: { readonly error?: string }) =>
      Effect.sync(
        () => void statuses.push({ status, ...(extra?.error ? { error: extra.error } : {}) })
      ),
    writeBack: () =>
      Effect.fail(
        new AiComputeStoreError({
          step: 'write-value',
          cause: Object.assign(new Error('Failed query'), {
            name: 'DrizzleQueryError',
            cause: driverError,
          }),
        })
      ),
  }
  return { record, statuses, port: failing as unknown as typeof port }
}

const runExit = (port: ReturnType<typeof recordStore>['port']) =>
  Effect.runPromiseExit(
    refineAiComputeField(summaryInput('Quarterly notes: rev')).pipe(
      Effect.provideService(AiComputeStatusRepository, port as never),
      Effect.provideService(AiService, {
        chat: () => Effect.succeed({ content: 'Revenue grew 12%.' }),
      } as never),
      Effect.provideService(ProcessEnv, {}),
      Effect.provideService(RefinementPacing, unpaced)
    )
  )

describe('a write-back the database refuses', () => {
  test('is logged by table, field, record and code, with nothing the row or the reply held, and reads failed', async () => {
    const { record, port } = recordStore()
    const statuses: { readonly status: string; readonly error?: string }[] = []
    // The driver's error, as PostgreSQL reports a CHECK refusal: its text quotes the row.
    const driverError = Object.assign(
      new Error('new row for relation "notes" violates check constraint "refuse_refined"'),
      {
        name: 'PostgresError',
        code: 'ERR_POSTGRES_SERVER_ERROR',
        errno: '23514',
        detail: 'Failing row contains (1, Quarterly notes: revenue grew 12%., Revenue grew 12%.).',
      }
    )
    const refusing = {
      ...port,
      upsertStatus: (_key: unknown, status: string, extra?: { readonly error?: string }) =>
        Effect.sync(
          () => void statuses.push({ status, ...(extra?.error ? { error: extra.error } : {}) })
        ),
      writeBack: () =>
        Effect.fail(
          new AiComputeStoreError({
            step: 'write-value',
            cause: Object.assign(new Error(`Failed query: UPDATE "notes" SET "summary" = $1`), {
              name: 'DrizzleQueryError',
              params: ['Revenue grew 12%.', 1],
              cause: driverError,
            }),
          })
        ),
    }
    let outcome: unknown
    const output = await captureOutput(async () => {
      outcome = await runWith(refusing as unknown as typeof port, () => 'Revenue grew 12%.')
    })
    expect(outcome).toBe('failed')
    expect(statuses.at(-1)).toEqual({
      status: 'failed',
      error: 'The database refused the refined value',
    })
    expect(record.summary).toBe('Quarterly notes: rev')
    const line = output
      .split('\n')
      .find((text) => text.includes('[ai-compute] refined value refused'))
    expect(line).toContain('notes.summary')
    expect(line).toContain('record 1')
    expect(line).toContain('23514')
    for (const secret of ['Quarterly notes', 'revenue grew', 'Revenue grew 12%', 'Failing row']) {
      expect(output).not.toContain(secret)
    }
  })

  test('a unique refusal reads failed with the generic message, logged once', async () => {
    const pg = Object.assign(new Error('duplicate key value violates unique constraint'), {
      ...{ name: 'PostgresError', code: 'ERR_POSTGRES_SERVER_ERROR', errno: '23505' },
    })
    const { record, statuses, port } = failingWriteBack(pg)
    let exit: unknown
    const output = await captureOutput(async () => {
      exit = await runExit(port)
    })
    expect(exit).toEqual(Exit.succeed('failed'))
    expect(statuses.at(-1)).toEqual({
      status: 'failed',
      error: 'The database refused the refined value',
    })
    expect(record.summary).toBe('Quarterly notes: rev')
    const lines = output.split('\n').filter((text) => text.includes('refined value refused'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('23505')
  })

  test('a deadlock or a busy SQLite is no refusal: it fails the refinement and leaves pending', async () => {
    const deadlock = Object.assign(new Error('deadlock detected'), {
      ...{ name: 'PostgresError', code: 'ERR_POSTGRES_SERVER_ERROR', errno: '40P01' },
    })
    const busy = Object.assign(new Error('database is locked'), {
      ...{ name: 'SQLiteError', code: 'SQLITE_BUSY', errno: 5 },
    })
    for (const transient of [deadlock, busy]) {
      const { record, statuses, port } = failingWriteBack(transient)
      let exit: Exit.Exit<unknown, unknown> | undefined
      const output = await captureOutput(async () => {
        exit = await runExit(port)
      })
      expect(exit !== undefined && Exit.isFailure(exit)).toBe(true)
      expect(statuses.map((entry) => entry.status)).toEqual(['pending'])
      expect(record.summary).toBe('Quarterly notes: rev')
      expect(output).not.toContain('refined value refused')
    }
  })
})
