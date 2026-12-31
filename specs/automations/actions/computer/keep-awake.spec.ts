/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { desktopAnswers, test, type HostCall } from '@/specs/fixtures/computer-desktop'
import {
  DESKTOP_OWNER,
  bootOutcome,
  ownerApi,
  runComputerAutomation,
  validateApp,
  atelierNordApp,
  refusedAtelierNordApp,
  type AutomationStep,
} from './computer-runs'

/**
 * E2E Tests for computer/keepAwake
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-KEEP-AWAKE
 * Source: docs/user-stories/as-developer/automations/actions/computer/keep-awake.md;
 *         src/domain/models/app/automations/actions/computer/keep-awake.ts;
 *         ADR-115 D3a (held while the run works), D8 (the recorder seam)
 *
 * No spec sleeps a real machine. The engine runs `keepAwake` itself, and under
 * `SOVRIUM_TEST_COMPUTER_HOST` (turned on by `startDesktopEngine`) it records
 * every take and release it would have asked of the OS: `holds()` pairs them,
 * `hostCalls()` reads them raw. A `notify` step answered late by the desktop
 * fake is how a run "works" for a measured while without waiting: a request in
 * flight is work, a `delay` is a wait.
 *
 * A crash (no shutdown hook) is not covered here: the macOS adapter ties its
 * `caffeinate` to the engine's pid, which its own unit test holds.
 *
 * Whole file on spawn: every engine is started the way the desktop app starts it.
 */

/** A step that keeps the machine awake: no props, as a weak model writes it. */
const STAY_AWAKE = { name: 'stayAwake', type: 'computer', operator: 'keepAwake' } as const

/** A step the desktop fake answers, standing for the long work of the import. */
const tellOwner = (name: string, title: string) => ({
  name,
  type: 'computer',
  operator: 'notify',
  props: { title },
})

/** A wait in place, short enough for a spec and long enough to be measured. */
const WAIT_TWO_SECONDS = {
  name: 'letTheBankCatchUp',
  type: 'delay',
  operator: 'wait',
  props: { duration: '2s' },
} as const

/** The owner's app: one automation a webhook starts, the night import, holding `steps`. */
const atelierNord = (steps: readonly AutomationStep[]) => atelierNordApp('night-import', steps)

/** The night import as the owner asked for it: stay awake, import, tell her. */
const NIGHT_IMPORT = atelierNord([STAY_AWAKE, tellOwner('tellOwner', 'Night import finished')])

/** A loop over `{{trigger.data.customers}}` doing `actions` for each customer. */
const forEachCustomer = (name: string, actions: readonly AutomationStep[]): AutomationStep => ({
  name,
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.customers}}', actions },
})

/**
 * The owner's app with two batch automations, each staying awake then looping
 * over customers: the weekly reminders pause a second between two customers,
 * the month-end statements wait two minutes for the bank inside the loop.
 */
const BATCHES = {
  ...atelierNordApp('weekly-reminders', []),
  automations: [
    ...(atelierNordApp('weekly-reminders', [
      STAY_AWAKE,
      forEachCustomer('remindEach', [
        tellOwner('remindCustomer', 'Reminder sent'),
        { name: 'spaceOut', type: 'delay', operator: 'wait', props: { duration: '1s' } },
      ]),
    ]).automations ?? []),
    ...(atelierNordApp('month-end-statements', [
      STAY_AWAKE,
      forEachCustomer('statementEach', [
        { name: 'waitForBank', type: 'delay', operator: 'wait', props: { duration: '2m' } },
        tellOwner('statementSent', 'Statement sent'),
      ]),
    ]).automations ?? []),
  ],
}

const TWO_CUSTOMERS = { customers: ['Maison Lefèvre', 'Atelier Brun'] }

/** Answer every desktop request after `ms`, as a slow piece of work would end. */
const answerAfter = (ms: number) => async () => {
  await new Promise((resolve) => setTimeout(resolve, ms))
  return desktopAnswers.ok
}

const takes = (calls: readonly HostCall[]) => calls.filter((call) => call.op === 'keepAwake.take')
const releases = (calls: readonly HostCall[]) =>
  calls.filter((call) => call.op === 'keepAwake.release')

/** Milliseconds between two recorded calls. */
const between = (from: HostCall, to: HostCall): number => Date.parse(to.at) - Date.parse(from.at)

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-KEEP-AWAKE: Keep the machine awake while a run works', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-001: should start one hold at the keepAwake step and release it when the run succeeds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the night import, open in the desktop app
      const desktop = await startDesktopEngine(NIGHT_IMPORT, { adminBootstrap: DESKTOP_OWNER })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the import runs to its end
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: one hold was taken by the step, for this run, tied to the engine, and released at its end
      expect(run.status).toBe('completed')
      expect(await desktop.holds()).toEqual([
        expect.objectContaining({ runId: run.id, takenBy: 'step', releasedBy: 'run-ended' }),
      ])
      const [take] = takes(await desktop.hostCalls())
      expect(take?.enginePid).toBe(desktop.pid)
      expect(take?.args).toEqual({ reason: 'step', capMs: 14_400_000 })

      // AND: the step says until when the cap would hold it
      const output = run.step('stayAwake').output as { readonly heldUntil?: string }
      expect(Date.parse(String(output.heldUntil))).toBeGreaterThan(Date.now() + 3 * 3_600_000)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-002: should release the hold when the run fails at a later step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the night import, whose last step the desktop app refuses
      const desktop = await startDesktopEngine(NIGHT_IMPORT, {
        adminBootstrap: DESKTOP_OWNER,
        answer: () => desktopAnswers.refuse('computer_permission_denied'),
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the import runs and fails at that step
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: the run failed, and its hold was released at its end all the same
      expect(run.status).toBe('failed')
      expect(await desktop.holds()).toEqual([
        expect.objectContaining({ runId: run.id, takenBy: 'step', releasedBy: 'run-ended' }),
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-003: should release the hold at the cap, say so on the run, and let the run carry on to its end',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an operator cap of 1.5 seconds, and an import step that works for 3 seconds
      const desktop = await startDesktopEngine(NIGHT_IMPORT, {
        adminBootstrap: DESKTOP_OWNER,
        env: { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '1500' },
        answer: answerAfter(3000),
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the import runs
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: the hold was released by the cap, while the run was still working
      const calls = await desktop.hostCalls()
      const [take] = takes(calls)
      const [release] = releases(calls)
      expect(take?.args).toEqual({ reason: 'step', capMs: 1500 })
      expect(release?.runId).toBe(run.id)
      expect(release?.args.reason).toBe('cap')
      expect(between(take as HostCall, release as HostCall)).toBeGreaterThanOrEqual(1400)
      expect(between(take as HostCall, release as HostCall)).toBeLessThan(2900)

      // AND: no second release at the end: the cap released it for good
      expect(releases(calls)).toHaveLength(1)

      // AND: the run carried on to its end, and its record says the cap released the hold
      expect(run.status).toBe('completed')
      expect(run.raw).toContain('SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-004: should count only the time held against the cap, never the time the run waits',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a cap of 3 seconds, and a run that works 1.8 s, waits 2 s, then works 1.8 s again
      const desktop = await startDesktopEngine(
        atelierNord([
          STAY_AWAKE,
          tellOwner('importDay', 'Imported the day'),
          WAIT_TWO_SECONDS,
          tellOwner('importNight', 'Imported the night'),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          env: { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '3000' },
          answer: answerAfter(1800),
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the run goes through its two stretches of work
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })
      expect(run.status).toBe('completed')

      // THEN: the wait released the hold, not the cap: the 2-second wait was not counted
      const calls = await desktop.hostCalls()
      expect(releases(calls).map((call) => call.args.reason)).toEqual(['waiting', 'cap'])
      expect(takes(calls).map((call) => call.args.reason)).toEqual(['step', 'resumed'])

      // AND: the two held stretches add up to the cap, give or take the clock
      const [firstTake, secondTake] = takes(calls)
      const [firstRelease, secondRelease] = releases(calls)
      const held =
        between(firstTake as HostCall, firstRelease as HostCall) +
        between(secondTake as HostCall, secondRelease as HostCall)
      expect(held).toBeGreaterThanOrEqual(2800)
      expect(held).toBeLessThanOrEqual(3400)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-005: should release the hold while the run waits on a delay',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an import that stays awake, then waits two seconds for the bank
      const desktop = await startDesktopEngine(
        atelierNord([
          STAY_AWAKE,
          WAIT_TWO_SECONDS,
          tellOwner('tellOwner', 'Night import finished'),
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the run reaches the wait
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: the hold was released for the wait, before the wait was over
      const calls = await desktop.hostCalls()
      const waiting = releases(calls).find((call) => call.args.reason === 'waiting')
      expect(waiting?.runId).toBe(run.id)
      const [take] = takes(calls)
      expect(between(take as HostCall, waiting as HostCall)).toBeLessThan(1500)
      expect(run.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-006: should take the hold again when the run resumes, before its next step, without a second keepAwake step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: keepAwake, a wait, then the long export; the desktop fake notes
      // which holds were taken when the export's request reached it
      const seenAtExport: string[] = []
      const desktop = await startDesktopEngine(
        atelierNord([STAY_AWAKE, WAIT_TWO_SECONDS, tellOwner('export', 'Export finished')]),
        {
          adminBootstrap: DESKTOP_OWNER,
          answer: async () => {
            for (const call of takes(await desktop.hostCalls())) {
              seenAtExport.push(String(call.args.reason))
            }
            return desktopAnswers.ok
          },
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the run waits, then resumes into the export
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: by the time the export ran, the hold had been taken again on resume
      expect(seenAtExport).toEqual(['step', 'resumed'])

      // AND: the stretches read take, release for the wait, take on resume, release at the end
      expect((await desktop.holds()).map((hold) => [hold.takenBy, hold.releasedBy])).toEqual([
        ['step', 'waiting'],
        ['resumed', 'run-ended'],
      ])
      expect(run.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-007: should start no second hold for a second keepAwake step in the same run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an import that asks twice to stay awake, once per phase
      const desktop = await startDesktopEngine(
        atelierNord([
          STAY_AWAKE,
          tellOwner('importDay', 'Imported the day'),
          { ...STAY_AWAKE, name: 'stayAwakeAgain' },
          tellOwner('importNight', 'Imported the night'),
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the run goes through both
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: one hold, taken once and released once
      expect(run.status).toBe('completed')
      const calls = await desktop.hostCalls()
      expect(takes(calls)).toHaveLength(1)
      expect(releases(calls)).toHaveLength(1)
      expect(run.step('stayAwakeAgain').status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-008: should let two runs holding at once each release their own hold when they end',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the import, whose last step takes 1.5 seconds
      const desktop = await startDesktopEngine(NIGHT_IMPORT, {
        adminBootstrap: DESKTOP_OWNER,
        answer: answerAfter(1500),
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the shop's import and the warehouse's import start at once
      const [shop, warehouse] = await Promise.all([
        runComputerAutomation(api, 'night-import', { batch: 'shop' }),
        runComputerAutomation(api, 'night-import', { batch: 'warehouse' }),
      ])

      // THEN: two holds, one per run, each released when its own run ended
      const holds = await desktop.holds()
      expect(holds).toHaveLength(2)
      expect(new Set(holds.map((hold) => hold.runId))).toEqual(new Set([shop?.id, warehouse?.id]))
      expect(holds.every((hold) => hold.releasedBy === 'run-ended')).toBe(true)

      // AND: while both worked, both holds were taken before either was released
      const calls = await desktop.hostCalls()
      const lastTake = Math.max(...takes(calls).map((call) => call.seq))
      const firstRelease = Math.min(...releases(calls).map((call) => call.seq))
      expect(lastTake).toBeLessThan(firstRelease)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-009: should let the hold go with the engine when the engine stops while a run holds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an import holding the machine awake, its last step never answered
      const desktop = await startDesktopEngine(NIGHT_IMPORT, {
        adminBootstrap: DESKTOP_OWNER,
        answer: () => desktopAnswers.silent,
      })
      const api = await ownerApi(playwright, desktop)
      void api
        .post('/api/automations/night-import/webhook', { data: { batch: '2026-12-17' } })
        .catch(() => {})
      const take = await desktop.waitForHostCall('keepAwake.take')

      // THEN (before): the hold belongs to this engine
      expect(take.enginePid).toBe(desktop.pid)

      // WHEN: the engine is stopped while the run still holds
      await desktop.stop()

      // THEN: the hold was released as the engine stopped
      const after = (await desktop.hostCalls()).filter((call) => call.seq > take.seq)
      expect(after).toContainEqual(expect.objectContaining({ op: 'keepAwake.release' }))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-010: should refuse at validation a keepAwake step given any prop, naming the prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a keepAwake step written with a duration, as if it took one, and the same step without
      const withProp = refusedAtelierNordApp('night-import', [
        { ...STAY_AWAKE, props: { minutes: 30 } },
      ])

      // WHEN: both are validated
      const refused = await validateApp(withProp)
      const accepted = await validateApp(NIGHT_IMPORT)

      // THEN: the step without props is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: the one given a prop is refused, naming it
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('minutes')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-011: should refuse to start when SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS is not a positive whole number, naming the variable',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the night import, under four operator values: three wrong, one right
      // WHEN: it is started under each
      const [words, zero, fraction, oneHour] = await Promise.all([
        bootOutcome(NIGHT_IMPORT, { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: 'four hours' }),
        bootOutcome(NIGHT_IMPORT, { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '0' }),
        bootOutcome(NIGHT_IMPORT, { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '1.5' }),
        bootOutcome(NIGHT_IMPORT, { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '3600000' }),
      ])

      // THEN: a whole number of milliseconds starts
      expect(oneHour.refused, oneHour.output).toBe(false)

      // AND: each wrong value refuses to start, naming the variable
      for (const outcome of [words, zero, fraction]) {
        expect(outcome.refused, outcome.output).toBe(true)
        expect(outcome.output).toContain('SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-012: should fail with computer_unsupported naming the system where it has no adapter, and run the later steps when the step allows failure',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a machine whose system has no keep-awake adapter, and an import
      // whose keepAwake may fail without stopping it
      const desktop = await startDesktopEngine(
        atelierNord([
          { ...STAY_AWAKE, continueOnError: true },
          tellOwner('tellOwner', 'Night import finished'),
        ]),
        {
          adminBootstrap: DESKTOP_OWNER,
          hostAnswers: {
            'keepAwake.take': {
              ok: false,
              code: 'computer_unsupported',
              message: 'computer_unsupported: keeping a windows machine awake is not supported yet',
            },
          },
        }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: the import runs
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: the keepAwake step failed with the code first, naming the system
      const error = String(run.step('stayAwake').error)
      expect(error.startsWith('computer_unsupported')).toBe(true)
      expect(error).toContain('windows')

      // AND: the import went on to tell the owner
      await desktop.waitForRequest('notify')
      expect(run.step('tellOwner').status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-013: should fail with computer_unavailable with the family off, and take no hold',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner switched computer access off for this app
      const desktop = await startDesktopEngine(NIGHT_IMPORT, {
        adminBootstrap: DESKTOP_OWNER,
        access: 'off',
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the import runs
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      // THEN: the step failed computer_unavailable, and nothing was asked of the machine
      expect(run.status).toBe('failed')
      expect(String(run.step('stayAwake').error).startsWith('computer_unavailable')).toBe(true)
      expect(await desktop.hostCalls()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-014: should keep the hold through a short pause inside a loop, and release it when a wait inside a loop parks the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the weekly reminders pause one second between two customers; the
      // month-end statements wait two minutes for the bank inside their loop
      const desktop = await startDesktopEngine(BATCHES, { adminBootstrap: DESKTOP_OWNER })
      const api = await ownerApi(playwright, desktop)

      // WHEN: the reminders go out to two customers
      const reminders = await runComputerAutomation(api, 'weekly-reminders', TWO_CUSTOMERS)

      // THEN: the run held the machine in one stretch, through both pauses, until it ended
      expect(reminders.status).toBe('completed')
      const reminderHolds = (await desktop.holds()).filter((hold) => hold.runId === reminders.id)
      expect(reminderHolds.map((hold) => [hold.takenBy, hold.releasedBy])).toEqual([
        ['step', 'run-ended'],
      ])

      // WHEN: the statements start, and the first customer's wait parks the run
      const statements = await runComputerAutomation(api, 'month-end-statements', TWO_CUSTOMERS)

      // THEN: the run waits, and its hold was released for the wait
      expect(statements.status).toBe('waiting-delay')
      const statementHolds = (await desktop.holds()).filter((hold) => hold.runId === statements.id)
      expect(statementHolds.map((hold) => [hold.takenBy, hold.releasedBy])).toEqual([
        ['step', 'waiting'],
      ])
    }
  )

  // The file's ONE @regression: one step per criterion.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-REGRESSION: the machine stays awake while the run works, and only then',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-010: a keepAwake step given a prop is refused at validation', async () => {
        const refused = await validateApp(
          refusedAtelierNordApp('night-import', [{ ...STAY_AWAKE, props: { minutes: 30 } }])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('minutes')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-011: a cap that is not a positive whole number refuses to start', async () => {
        const words = await bootOutcome(NIGHT_IMPORT, {
          SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: 'four hours',
        })
        expect(words.refused, words.output).toBe(true)
        expect(words.output).toContain('SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS')
      })

      // One engine serves the held-time criteria: stay awake, work, wait, work again
      const desktop = await startDesktopEngine(
        atelierNord([
          STAY_AWAKE,
          tellOwner('importDay', 'Imported the day'),
          { ...STAY_AWAKE, name: 'stayAwakeAgain' },
          WAIT_TWO_SECONDS,
          tellOwner('importNight', 'Imported the night'),
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)
      const run = await runComputerAutomation(api, 'night-import', { batch: '2026-12-17' })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-001: one hold is taken by the step and released at the end', async () => {
        expect(run.status).toBe('completed')
        const holds = await desktop.holds()
        expect(holds[0]).toEqual(expect.objectContaining({ runId: run.id, takenBy: 'step' }))
        expect(holds.at(-1)?.releasedBy).toBe('run-ended')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-005 + APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-006 + APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-007: released to wait, taken on resume, never twice', async () => {
        expect((await desktop.holds()).map((hold) => [hold.takenBy, hold.releasedBy])).toEqual([
          ['step', 'waiting'],
          ['resumed', 'run-ended'],
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-002: a run failing at a later step releases its hold', async () => {
        desktop.setAnswer(() => desktopAnswers.refuse('computer_permission_denied'))
        const failed = await runComputerAutomation(api, 'night-import', { batch: '2026-12-18' })
        expect(failed.status).toBe('failed')
        const own = (await desktop.holds()).filter((hold) => hold.runId === failed.id)
        expect(own.at(-1)?.releasedBy).toBe('run-ended')
        desktop.setAnswer(() => desktopAnswers.ok)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-012: a system without an adapter fails computer_unsupported', async () => {
        await desktop.setHostAnswers({
          'keepAwake.take': {
            ok: false,
            code: 'computer_unsupported',
            message: 'computer_unsupported: keeping a windows machine awake is not supported yet',
          },
        })
        const unsupported = await runComputerAutomation(api, 'night-import', {
          batch: '2026-12-19',
        })
        expect(String(unsupported.step('stayAwake').error).startsWith('computer_unsupported')).toBe(
          true
        )
        await desktop.setHostAnswers({})
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-009: stopping the engine lets the hold go', async () => {
        desktop.setAnswer(() => desktopAnswers.silent)
        const before = (await desktop.hostCalls()).length
        void api
          .post('/api/automations/night-import/webhook', { data: { batch: '2026-12-20' } })
          .catch(() => {})
        const take = await desktop.waitForHostCall(
          (call) => call.op === 'keepAwake.take' && call.seq > before
        )
        expect(take.enginePid).toBe(desktop.pid)
        await desktop.stop()
        const after = (await desktop.hostCalls()).filter((call) => call.seq > take.seq)
        expect(after).toContainEqual(expect.objectContaining({ op: 'keepAwake.release' }))
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-003 + APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-004: the cap releases a working run, and waiting does not count', async () => {
        const capped = await startDesktopEngine(
          atelierNord([
            STAY_AWAKE,
            tellOwner('importDay', 'Imported the day'),
            WAIT_TWO_SECONDS,
            tellOwner('importNight', 'Imported the night'),
          ]),
          {
            adminBootstrap: DESKTOP_OWNER,
            env: { SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS: '3000' },
            answer: answerAfter(1800),
          }
        )
        const cappedApi = await ownerApi(playwright, capped)
        const long = await runComputerAutomation(cappedApi, 'night-import', { batch: 'year-end' })
        expect(long.status).toBe('completed')
        const calls = await capped.hostCalls()
        expect(releases(calls).map((call) => call.args.reason)).toEqual(['waiting', 'cap'])
        expect(long.raw).toContain('SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-008: two runs at once each release their own hold', async () => {
        const busy = await startDesktopEngine(NIGHT_IMPORT, {
          adminBootstrap: DESKTOP_OWNER,
          answer: answerAfter(1500),
        })
        const busyApi = await ownerApi(playwright, busy)
        const both = await Promise.all([
          runComputerAutomation(busyApi, 'night-import', { batch: 'shop' }),
          runComputerAutomation(busyApi, 'night-import', { batch: 'warehouse' }),
        ])
        const holds = await busy.holds()
        expect(new Set(holds.map((hold) => hold.runId))).toEqual(new Set(both.map((r) => r.id)))
        expect(holds.every((hold) => hold.releasedBy === 'run-ended')).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-013: with the family off the step fails computer_unavailable', async () => {
        const off = await startDesktopEngine(NIGHT_IMPORT, {
          adminBootstrap: DESKTOP_OWNER,
          access: 'off',
        })
        const offApi = await ownerApi(playwright, off)
        const refused = await runComputerAutomation(offApi, 'night-import', { batch: 'off' })
        expect(String(refused.step('stayAwake').error).startsWith('computer_unavailable')).toBe(
          true
        )
        expect(await off.hostCalls()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-014: a short pause inside a loop keeps the hold, a parking wait releases it', async () => {
        const batches = await startDesktopEngine(BATCHES, { adminBootstrap: DESKTOP_OWNER })
        const batchesApi = await ownerApi(playwright, batches)
        const reminders = await runComputerAutomation(batchesApi, 'weekly-reminders', TWO_CUSTOMERS)
        const statements = await runComputerAutomation(
          batchesApi,
          'month-end-statements',
          TWO_CUSTOMERS
        )
        const stretches = (runId: string) =>
          batches
            .holds()
            .then((holds) =>
              holds
                .filter((hold) => hold.runId === runId)
                .map((hold) => [hold.takenBy, hold.releasedBy])
            )
        expect(reminders.status).toBe('completed')
        expect(await stretches(reminders.id)).toEqual([['step', 'run-ended']])
        expect(statements.status).toBe('waiting-delay')
        expect(await stretches(statements.id)).toEqual([['step', 'waiting']])
      })
    }
  )
})
