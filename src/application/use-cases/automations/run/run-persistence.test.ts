/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { underMessageRun } from '@/application/ports/services/message-run'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { finaliseRun } from './run-persistence'
import { persistQueuedRun } from './run-row-start'
import { createCalledWriteOnlyValues } from './write-only-values'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** No definition is looked up: every insert names its definition. */
const noDefinitions = {} as AutomationRepository['Service']

/** `repo` as the run rows' store, with no definition lookups. */
const withRepositories =
  (repo: AutomationRunRepository['Service']) =>
  <A, E>(
    effect: Effect.Effect<
      A,
      E,
      AutomationRunRepository | AutomationRepository | OrganizationBoundary
    >
  ) =>
    effect.pipe(
      Effect.provideService(AutomationRunRepository, repo),
      Effect.provideService(AutomationRepository, noDefinitions),
      withinReach(NEUTRAL_REACH)
    )

/** A run repository whose queued row has vanished: `finaliseRun` finds nothing to update. */
const vanishedRowRepository = () => {
  const created: Array<Record<string, unknown>> = []
  const repo = {
    finaliseRun: () => Effect.void,
    findById: () => Effect.undefined,
    create: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        created.push(input)
        return { id: 'run-2' }
      }),
  } as unknown as AutomationRunRepository['Service']
  return { repo, created }
}

const finalise = (
  repo: AutomationRunRepository['Service'],
  startedByHand?: boolean,
  messageRunId?: string
) =>
  Effect.runPromise(
    finaliseRun({
      runId: 'run-1',
      automationId: 'definition-1',
      engineStatus: 'success',
      engineError: undefined,
      triggerData: {},
      startedAt: new Date('2026-10-16T08:00:00Z'),
      finishedAt: new Date('2026-10-16T08:00:01Z'),
      steps: [],
      userId: 'u-1',
      ...(startedByHand === undefined ? {} : { startedByHand }),
    }).pipe(
      Effect.provideService(AutomationRunRepository, repo),
      underMessageRun(messageRunId),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('finaliseRun when the queued row has vanished', () => {
  test('the row it inserts instead keeps a hand-started run started by hand', async () => {
    const { repo, created } = vanishedRowRepository()

    const id = await finalise(repo, true)

    expect(id).toBe('run-2')
    expect(created[0]).toMatchObject({ triggeredByUserId: 'u-1', startedByHand: true })
  })

  test('the row it inserts for a run nobody started by hand records no hand-starter', async () => {
    const { repo, created } = vanishedRowRepository()

    await finalise(repo)

    expect(created[0]?.['startedByHand']).toBeUndefined()
  })

  test('a run a received message led to is not inserted again: it left with the message', async () => {
    const { repo, created } = vanishedRowRepository()

    const id = await finalise(repo, false, 'received-run')

    expect(id).toBe('run-1')
    expect(created).toEqual([])
  })
})

describe('finaliseRun when another server closed the run meanwhile', () => {
  test('keeps the row as it was closed and inserts no second row', async () => {
    const { repo, created } = vanishedRowRepository()
    const closed = {
      ...repo,
      findById: () => Effect.succeed({ id: 'run-1', status: 'failed' }),
    } as unknown as AutomationRunRepository['Service']

    const id = await finalise(closed)

    expect(id).toBe('run-1')
    expect(created).toEqual([])
  })

  test('inserts no second row when the closed run cannot be read back', async () => {
    const { repo, created } = vanishedRowRepository()
    const unreadable = {
      ...repo,
      findById: () => Effect.fail(new AutomationRunDatabaseError({ cause: 'connection reset' })),
    } as unknown as AutomationRunRepository['Service']

    const id = await finalise(unreadable)

    expect(id).toBe('run-1')
    expect(created).toEqual([])
  })
})

describe('finaliseRun when its end cannot be written', () => {
  test('leaves the open row for the restart reaper and inserts no second row', async () => {
    const { repo, created } = vanishedRowRepository()
    const refused = {
      ...repo,
      finaliseRun: () => Effect.fail(new AutomationRunDatabaseError({ cause: 'steps refused' })),
    } as unknown as AutomationRunRepository['Service']

    const id = await finalise(refused)

    expect(id).toBeUndefined()
    expect(created).toEqual([])
  })
})

/** A run repository that records the run row it creates and the finalisations it applies. */
const recordingRepository = () => {
  const created: Array<Record<string, unknown>> = []
  const finalised: Array<Record<string, unknown>> = []
  const repo = {
    create: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        created.push(input)
        return { id: 'run-1' }
      }),
    finaliseRun: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        finalised.push(input)
        return { id: 'run-1' }
      }),
  } as unknown as AutomationRunRepository['Service']
  return { repo, created, finalised }
}

const webhookData = { method: 'POST', path: '/hook', body: { iban: 'FR76 3000' } }
const webhook = (history: 'minimal' | 'none' | 'full'): Trigger =>
  ({ type: 'webhook', method: 'POST', history }) as Trigger

const queue = (repo: AutomationRunRepository['Service'], trigger: Trigger) =>
  Effect.runPromise(
    persistQueuedRun({
      automationId: 'definition-1',
      trigger,
      triggerData: webhookData,
      userId: undefined,
    }).pipe(withRepositories(repo))
  )

const finaliseAs = (
  repo: AutomationRunRepository['Service'],
  trigger: Trigger,
  engineStatus: 'waiting-approval' | 'waiting-delay' | 'success' | 'failure'
) =>
  Effect.runPromise(
    finaliseRun({
      runId: 'run-1',
      automationId: 'definition-1',
      engineStatus,
      engineError: undefined,
      triggerData: webhookData,
      startedAt: new Date('2026-10-16T08:00:00Z'),
      finishedAt: new Date('2026-10-16T08:00:01Z'),
      steps: [],
      userId: undefined,
      source: { app: { name: 'probe' } as never, name: 'probe', trigger },
    }).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provideService(AutomationRunRepository, {
        ...repo,
        clearRunHistory: () => Effect.void,
        deleteRun: () => Effect.succeed(true),
      })
    )
  )

describe('the request body a run row keeps while the run is under way', () => {
  test('a minimal or none run is queued without its body, a full run with it', async () => {
    const { repo, created } = recordingRepository()

    await queue(repo, webhook('minimal'))
    await queue(repo, webhook('none'))
    await queue(repo, webhook('full'))

    expect(created[0]?.['triggerData']).toEqual({ method: 'POST', path: '/hook' })
    expect(created[1]?.['triggerData']).toEqual({ method: 'POST', path: '/hook' })
    expect(created[2]?.['triggerData']).toEqual(webhookData)
  })

  test('a minimal run pausing stores its body for its resume; one ending drops it, a full one writes none', async () => {
    const { repo, finalised } = recordingRepository()

    await finaliseAs(repo, webhook('minimal'), 'waiting-approval')
    await finaliseAs(repo, webhook('none'), 'waiting-delay')
    await finaliseAs(repo, webhook('minimal'), 'success')
    await finaliseAs(repo, webhook('full'), 'waiting-approval')

    expect(finalised[0]?.['triggerData']).toEqual(webhookData)
    expect(finalised[1]?.['triggerData']).toEqual(webhookData)
    expect(finalised[2]?.['triggerData']).toBeNull()
    expect(finalised[3]).not.toHaveProperty('triggerData')
  })

  test('a minimal or none run that ends drops its trigger data in the write that ends it', async () => {
    const { repo, finalised } = recordingRepository()

    await finaliseAs(repo, webhook('none'), 'failure')
    await finaliseAs(repo, webhook('minimal'), 'failure')
    await finaliseAs(repo, webhook('full'), 'failure')

    // The row is never read as ended still carrying what it does not keep: the
    // history drop that follows is a second write a reader can land before.
    expect(finalised[0]?.['triggerData']).toBeNull()
    expect(finalised[1]?.['triggerData']).toBeNull()
    expect(finalised[2]).not.toHaveProperty('triggerData')
  })
})

describe('the values an in-process start handed a run, across the life of its row', () => {
  const HANDED = 'cs_live_handed_by_the_asking_run'
  const handedData = { method: 'POST', path: '/hook', body: { clientSecret: HANDED, node: 'eu-3' } }
  const writeOnly = { handed: [HANDED], called: createCalledWriteOnlyValues() }
  const source = (trigger: Trigger) => ({
    app: { name: 'probe' } as never,
    name: 'probe',
    trigger,
    writeOnly,
  })
  /** A repository whose finalisation answers the row as it stood: whole, its list kept. */
  const endingRepository = () => {
    const { repo, created, finalised } = recordingRepository()
    const replaced: Array<{ readonly data: unknown; readonly options: unknown }> = []
    return {
      created,
      finalised,
      replaced,
      repo: {
        ...repo,
        finaliseRun: (input: Record<string, unknown>) =>
          Effect.sync(() => {
            finalised.push(input)
            return {
              id: 'run-1',
              status: 'failed',
              triggerData: handedData,
              handedValues: [HANDED],
            }
          }),
        replaceTriggerData: (_id: string, data: unknown, options: unknown) =>
          Effect.sync(() => {
            replaced.push({ data, options })
          }),
        clearRunHistory: () => Effect.void,
        deleteRun: () => Effect.succeed(true),
      } as unknown as AutomationRunRepository['Service'],
    }
  }
  const finaliseHanded = (
    repo: AutomationRunRepository['Service'],
    trigger: Trigger,
    engineStatus: 'waiting-approval' | 'failure'
  ) =>
    Effect.runPromise(
      finaliseRun({
        runId: 'run-1',
        automationId: 'definition-1',
        engineStatus,
        engineError: undefined,
        triggerData: handedData,
        startedAt: new Date('2026-10-16T08:00:00Z'),
        finishedAt: new Date('2026-10-16T08:00:01Z'),
        steps: [],
        userId: undefined,
        source: source(trigger),
      }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provideService(AutomationRunRepository, {
          ...repo,
          clearRunHistory: () => Effect.void,
          deleteRun: () => Effect.succeed(true),
        })
      )
    )

  test('the queued row keeps the data whole and lists the values beside it', async () => {
    const { repo, created } = recordingRepository()
    await Effect.runPromise(
      persistQueuedRun({
        automationId: 'definition-1',
        trigger: webhook('full'),
        triggerData: handedData,
        userId: undefined,
        writeOnly,
      }).pipe(withRepositories(repo))
    )
    expect(JSON.stringify(created[0]?.['triggerData'])).toContain(HANDED)
    expect(created[0]?.['withheld']).toMatchObject({ handedValues: [HANDED] })
  })

  test('a minimal run pausing stores its body whole, for its resume', async () => {
    const { repo, finalised, replaced } = endingRepository()
    await finaliseHanded(repo, webhook('minimal'), 'waiting-approval')
    expect(JSON.stringify(finalised[0]?.['triggerData'])).toContain(HANDED)
    expect(replaced).toEqual([])
  })

  test('a run that ends stores its data with them masked, and their places for their list', async () => {
    const { repo, replaced } = endingRepository()
    await finaliseHanded(repo, webhook('full'), 'failure')
    expect(JSON.stringify(replaced[0]?.data)).not.toContain(HANDED)
    expect(JSON.stringify(replaced[0]?.data)).toContain('eu-3')
    // The place it stood at takes its list's place: a replay does not read `***` as a value.
    expect(replaced[0]?.options).toEqual({
      withheld: { sentPasswords: [], unkeptPlaces: ['/body/clientSecret'] },
    })
  })

  test('the row inserted again when the queued one vanished masks them', async () => {
    const { repo, created } = vanishedRowRepository()
    await finaliseHanded(repo, webhook('full'), 'failure')
    expect(JSON.stringify(created[0]?.['triggerData'])).not.toContain(HANDED)
    expect(JSON.stringify(created[0]?.['triggerData'])).toContain('eu-3')
    expect(created[0]?.['handedValues']).toBeUndefined()
  })
})

describe('a run its caller waited for, ending without its refs', () => {
  const minimalCall = { type: 'automation-call', history: 'minimal' } as Trigger
  const finaliseCalled = (repo: AutomationRunRepository['Service'], handRefsTo?: string) =>
    Effect.runPromise(
      finaliseRun({
        runId: 'run-1',
        automationId: 'definition-1',
        engineStatus: 'success',
        engineError: undefined,
        triggerData: {},
        startedAt: new Date('2026-10-16T08:00:00Z'),
        finishedAt: new Date('2026-10-16T08:00:01Z'),
        steps: [],
        userId: undefined,
        source: {
          app: { name: 'probe' } as never,
          name: 'probe',
          trigger: minimalCall,
          ...(handRefsTo === undefined ? {} : { handRefsTo }),
        },
      }).pipe(Effect.provideService(AutomationRunRepository, repo), withinReach(NEUTRAL_REACH))
    )

  test('hands its refs to the caller as it drops its history', async () => {
    const cleared: Array<{ readonly runId: string; readonly options: unknown }> = []
    const { repo } = recordingRepository()
    await finaliseCalled(
      {
        ...repo,
        clearRunHistory: (runId: string, options: unknown) =>
          Effect.sync(() => {
            cleared.push({ runId, options })
          }),
      } as unknown as AutomationRunRepository['Service'],
      'caller-1'
    )
    expect(cleared).toEqual([{ runId: 'run-1', options: { handRefsTo: 'caller-1' } }])
  })

  test('hands nothing when no caller waited for it', async () => {
    const cleared: unknown[] = []
    const { repo } = recordingRepository()
    await finaliseCalled({
      ...repo,
      clearRunHistory: (_runId: string, options: unknown) =>
        Effect.sync(() => {
          cleared.push(options)
        }),
    } as unknown as AutomationRunRepository['Service'])
    expect(cleared).toEqual([undefined])
  })

  test('on the fallback insert, keeps no refs on its row and hands them to its caller', async () => {
    const handed: string[] = []
    const { repo, created } = vanishedRowRepository()
    await finaliseCalled(
      {
        ...repo,
        handRunRefs: (toRunId: string) =>
          Effect.sync(() => {
            handed.push(toRunId)
          }),
      } as unknown as AutomationRunRepository['Service'],
      'caller-1'
    )
    expect(handed).toEqual(['caller-1'])
    expect(created[0]).not.toHaveProperty('refs')
  })

  test('on the fallback insert, keeps its refs on its row when the hand-over fails', async () => {
    const { repo, created } = vanishedRowRepository()
    await finaliseCalled(
      {
        ...repo,
        handRunRefs: () => Effect.fail(new AutomationRunDatabaseError({ cause: 'gone' })),
      } as unknown as AutomationRunRepository['Service'],
      'caller-1'
    )
    expect(created[0]).toHaveProperty('refs')
  })
})

describe('the password a run was sent to open an account with, once it ends', () => {
  const PASSWORD = 'Genet-Marine-47!'
  const app = {
    name: 'maison',
    automations: [
      {
        name: 'open',
        triggers: [{ type: 'manual' }],
        actions: [
          {
            name: 'openAccount',
            type: 'auth',
            operator: 'createUser',
            props: { password: '{{trigger.data.password}}' },
          },
        ],
      },
    ],
  } as never
  const sent = { body: { email: 'lea@maison.test', password: PASSWORD } }

  /** End the run as `engineStatus`: the step rows it stored, and what replaced its trigger data. */
  const endedAs = async (engineStatus: Parameters<typeof finaliseRun>[0]['engineStatus']) => {
    const stored: unknown[] = []
    const replaced: unknown[] = []
    const repo = {
      // Answers the row as the write left it: its data whole, what it withholds listed beside.
      finaliseRun: (input: {
        readonly steps: unknown
        readonly status: string
        readonly withheld?: object
      }) =>
        Effect.sync(() => {
          stored.push(input.steps)
          return { id: 'run-1', status: input.status, triggerData: sent, ...input.withheld }
        }),
      replaceTriggerData: (_id: string, data: unknown) =>
        Effect.sync(() => {
          replaced.push(data)
        }),
    } as unknown as AutomationRunRepository['Service']
    await Effect.runPromise(
      finaliseRun({
        runId: 'run-1',
        automationId: 'definition-1',
        engineStatus,
        engineError: undefined,
        triggerData: sent,
        startedAt: new Date('2026-12-24T08:00:00Z'),
        finishedAt: new Date('2026-12-24T08:00:01Z'),
        steps: [{ name: 'note', type: 'code', status: 'success', output: { said: PASSWORD } }],
        userId: undefined,
        source: { app, name: 'open' },
      }).pipe(Effect.provideService(AutomationRunRepository, repo), withinReach(NEUTRAL_REACH))
    )
    return { stored: JSON.stringify(stored), replaced }
  }

  test('a completed run stores `***` in its place', async () => {
    const { stored, replaced } = await endedAs('success')
    expect(replaced).toEqual([{ body: { email: 'lea@maison.test', password: '***' } }])
    expect(stored).not.toContain(PASSWORD)
  })

  test.each(['failure', 'timed-out', 'cancelled', 'exhausted'] as const)(
    'a run that ended %s keeps it in the data that started it, and in no step',
    async (status) => {
      const { stored, replaced } = await endedAs(status)
      expect(replaced.filter((data) => JSON.stringify(data) !== JSON.stringify(sent))).toEqual([])
      expect(stored).toContain('***')
      expect(stored).not.toContain(PASSWORD)
    }
  )
})
