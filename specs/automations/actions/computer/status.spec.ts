/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import {
  atelierNordDesk,
  byHand,
  makePersonFolder,
  removePersonFolders,
  runByHand,
  serverFolderEnv,
  stepError,
} from './computer-folders'
import { removeServerHosts, serverHost } from './computer-host'
import {
  refusedAtelierNordApp,
  validateApp,
  type AutomationConfig,
  type AutomationStep,
} from './computer-runs'
import type { ServerFixtures } from '@/specs/fixtures/types'

/**
 * E2E Tests for computer/status
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-STATUS
 * Source: docs/user-stories/as-developer/automations/actions/computer/status.md;
 *         src/domain/models/app/automations/actions/computer/status.ts;
 *         ADR-115 D3 (read on request by the engine, no sampler), D8 (the recorder seam)
 *
 * The engine reads the machine itself, so the criteria run on a server the
 * operator opened to the family, with the recorder seam on (`./computer-host`):
 * the operating system's answer is the spec's to choose, and each read the
 * engine made is recorded. The seam answers what the system's adapter would:
 * the figures it could read, and only those. Turning a missing figure into
 * `unknown` or `null` is the engine's, in front of the seam.
 *
 * Whole file on spawn: the seam is read from the engine's environment at boot.
 */

test.afterEach(async () => {
  await removePersonFolders()
  await removeServerHosts()
})

/** The step that reads the machine: no props, as a weak model writes it. */
const READ_MACHINE = { name: 'machine', type: 'computer', operator: 'status' } as const

/** The night export: read the machine, go on only on mains power, then write the month's export. */
const NIGHT_EXPORT: readonly AutomationStep[] = [
  READ_MACHINE,
  {
    name: 'onlyOnPower',
    type: 'filter',
    operator: 'continue',
    props: {
      condition: {
        conditions: [
          { field: '{{steps.machine.power.source}}', operator: 'equals', value: 'mains' },
        ],
      },
      onFalse: 'stop',
    },
  },
  {
    name: 'writeExport',
    type: 'computer',
    operator: 'write',
    props: {
      folder: 'exports',
      path: 'ledger-2026-12.csv',
      content: 'date,label,amount\n2026-12-15,Invoice F-2026-1042,480.00\n',
    },
  },
]

/** What the system answers for a laptop on battery at `batteryPercent`. */
const laptopOnBattery = (batteryPercent: number) => ({
  status: {
    ok: true as const,
    result: { power: { source: 'battery', batteryPercent }, network: { online: true } },
  },
})

/** Start Atelier Nord's app on a server under `env`, and sign its admin in. */
const bootDesk = async (
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'>,
  automations: readonly AutomationConfig[],
  env: Readonly<Record<string, string>>
): Promise<void> => {
  await startServerWithSchema(atelierNordDesk(automations), { mode: 'spawn', env })
  await createAuthenticatedAdmin()
}

test.describe("US-AUTOMATIONS-ACTIONS-COMPUTER-STATUS: Read the machine's power and network state in a run", () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-STATUS-001: should return the power source, the battery level and whether the machine is online, as the system reports them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the owner's laptop runs on battery at 64 percent, and is online
      const host = await serverHost({
        status: {
          ok: true,
          result: { power: { source: 'battery', batteryPercent: 64 }, network: { online: true } },
        },
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [byHand('check-machine', [READ_MACHINE])],
        serverFolderEnv({}, host.env)
      )

      // WHEN: a run reads the machine
      const run = await runByHand(request, 'check-machine')

      // THEN: the step answers what the system reported
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('machine').output)).toEqual({
        power: { source: 'battery', batteryPercent: 64 },
        network: { online: true },
      })

      // AND: the system was read once, by this run, when the step ran
      const reads = await host.callsOf('status')
      expect(reads).toHaveLength(1)
      expect(reads[0]?.args).toEqual({})
      expect(reads[0]?.runId).toBe(run.id)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-STATUS-002: should answer unknown or null for a figure the system does not report',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a machine whose system says it is online and says nothing of its power
      const host = await serverHost({
        status: { ok: true, result: { network: { online: true } } },
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [byHand('check-machine', [READ_MACHINE])],
        serverFolderEnv({}, host.env)
      )

      // WHEN: a run reads the machine
      const run = await runByHand(request, 'check-machine')

      // THEN: the figure it reported is given, and the ones it did not are unknown and null, never a guess
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('machine').output)).toEqual({
        power: { source: 'unknown', batteryPercent: null },
        network: { online: true },
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-STATUS-003: should let a later filter step read the status and stop the run when the machine is on battery',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the night export, on a laptop running on battery
      const host = await serverHost({
        status: {
          ok: true,
          result: { power: { source: 'battery', batteryPercent: 38 }, network: { online: true } },
        },
      })
      const exports = await makePersonFolder('exports')
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [byHand('night-export', NIGHT_EXPORT)],
        serverFolderEnv({ exports }, host.env)
      )

      // WHEN: the export runs on battery
      const onBattery = await runByHand(request, 'night-export')

      // THEN: the run stopped at the filter, and nothing was exported
      expect(onBattery.status, onBattery.error).not.toBe('failed')
      expect(await exports.names()).toEqual([])

      // WHEN: the laptop is plugged in and the export runs again
      await host.answer({
        status: {
          ok: true,
          result: { power: { source: 'mains', batteryPercent: 39 }, network: { online: true } },
        },
      })
      const onMains = await runByHand(request, 'night-export')

      // THEN: the run went on past the filter and wrote the export
      expect(onMains.status, onMains.error).toBe('completed')
      expect(await exports.names()).toEqual(['ledger-2026-12.csv'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-STATUS-004: should refuse a status step given any prop, naming the prop',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a status step asking for the battery only, beside one with empty props
      const withProp = refusedAtelierNordApp('check-machine', [
        { ...READ_MACHINE, props: { battery: true } },
      ])
      const empty = refusedAtelierNordApp('check-machine', [{ ...READ_MACHINE, props: {} }])

      // WHEN: each config is validated
      const [refused, accepted] = await Promise.all([validateApp(withProp), validateApp(empty)])

      // THEN: empty props are accepted, and the prop is refused where it is written
      expect(accepted.exitCode, accepted.text).toBe(0)
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('["props"]["battery"]')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-STATUS-005: should fail computer_unsupported naming the system where it cannot be read, and computer_unavailable with the family off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a system Sovrium cannot read the power state of
      const host = await serverHost({
        status: {
          ok: false,
          code: 'computer_unsupported',
          message:
            'computer_unsupported: reading the power and network state is not supported on windows',
        },
      })
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [byHand('check-machine', [READ_MACHINE])],
        serverFolderEnv({}, host.env)
      )

      // WHEN: a run reads the machine
      const unsupported = await runByHand(request, 'check-machine')

      // THEN: the step fails computer_unsupported, naming the system
      expect(unsupported.status).toBe('failed')
      expect(stepError(unsupported, 'machine')).toMatch(/^computer_unsupported/)
      expect(stepError(unsupported, 'machine')).toContain('windows')

      // WHEN: the operator turns the family off and the run reads the machine again
      const off = await serverHost()
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        [byHand('check-machine', [READ_MACHINE])],
        serverFolderEnv({}, { ...off.env, SOVRIUM_COMPUTER_ACCESS: 'off' })
      )
      const unavailable = await runByHand(request, 'check-machine')

      // THEN: the step fails computer_unavailable, and the system was never read
      expect(unavailable.status).toBe('failed')
      expect(stepError(unavailable, 'machine')).toMatch(/^computer_unavailable/)
      expect(await off.callsOf('status')).toEqual([])
    }
  )

  // The file's ONE @regression: one step per criterion. Two boots: the server
  // with the seam on (its answers changed between runs), then the same app
  // with the family off.
  test(
    "APP-AUTOMATION-ACTION-COMPUTER-STATUS-REGRESSION: a run reads the machine's power and network state, and decides on it",
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-STATUS-004: a status step given a prop is refused at it', async () => {
        const refused = await validateApp(
          refusedAtelierNordApp('check-machine', [{ ...READ_MACHINE, props: { battery: true } }])
        )
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('["props"]["battery"]')
      })

      const host = await serverHost(laptopOnBattery(64))
      const exports = await makePersonFolder('exports')
      const automations = [
        byHand('check-machine', [READ_MACHINE]),
        byHand('night-export', NIGHT_EXPORT),
      ]
      await bootDesk(
        { startServerWithSchema, createAuthenticatedAdmin },
        automations,
        serverFolderEnv({ exports }, host.env)
      )

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-STATUS-001: the power source, the battery level and online, read once by the run', async () => {
        const run = await runByHand(request, 'check-machine')
        expect(parsedStepOutput(run.step('machine').output)).toEqual({
          power: { source: 'battery', batteryPercent: 64 },
          network: { online: true },
        })
        const reads = await host.callsOf('status')
        expect(reads).toHaveLength(1)
        expect(reads[0]?.args).toEqual({})
        expect(reads[0]?.runId).toBe(run.id)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-STATUS-002: unknown and null for what the system does not report', async () => {
        await host.answer({ status: { ok: true, result: { network: { online: true } } } })
        const run = await runByHand(request, 'check-machine')
        expect(parsedStepOutput(run.step('machine').output)).toEqual({
          power: { source: 'unknown', batteryPercent: null },
          network: { online: true },
        })
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-STATUS-003: a filter stops the export on battery, and lets it run on mains', async () => {
        await host.answer(laptopOnBattery(38))
        const stopped = await runByHand(request, 'night-export')
        expect(stopped.status, stopped.error).not.toBe('failed')
        expect(await exports.names()).toEqual([])
        await host.answer({
          status: {
            ok: true,
            result: { power: { source: 'mains', batteryPercent: 39 }, network: { online: true } },
          },
        })
        const ran = await runByHand(request, 'night-export')
        expect(ran.status, ran.error).toBe('completed')
        expect(await exports.names()).toEqual(['ledger-2026-12.csv'])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-STATUS-005: computer_unsupported naming the system, then computer_unavailable with the family off', async () => {
        await host.answer({
          status: {
            ok: false,
            code: 'computer_unsupported',
            message:
              'computer_unsupported: reading the power and network state is not supported on windows',
          },
        })
        const unsupported = await runByHand(request, 'check-machine')
        expect(stepError(unsupported, 'machine')).toMatch(/^computer_unsupported/)
        expect(stepError(unsupported, 'machine')).toContain('windows')
        const off = await serverHost()
        await bootDesk(
          { startServerWithSchema, createAuthenticatedAdmin },
          automations,
          serverFolderEnv({}, { ...off.env, SOVRIUM_COMPUTER_ACCESS: 'off' })
        )
        const unavailable = await runByHand(request, 'check-machine')
        expect(stepError(unavailable, 'machine')).toMatch(/^computer_unavailable/)
        expect(await off.callsOf('status')).toEqual([])
      })
    }
  )
})
