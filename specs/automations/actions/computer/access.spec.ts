/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tmpdir } from 'node:os'
import { expect } from '@/specs/fixtures'
import { findAutomationRunsByName, findRunSteps } from '@/specs/fixtures/automations'
import { desktopAnswers, test } from '@/specs/fixtures/computer-desktop'
import {
  DESKTOP_OWNER,
  bootOutcome,
  ownerApi,
  runComputerAutomation,
  serverHostRecorder,
  validateApp,
  atelierNordApp,
  type AutomationStep,
} from './computer-runs'

/**
 * E2E Tests for the computer family's switch, channel and failure codes
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-ACCESS
 * Source: docs/user-stories/as-developer/automations/actions/computer/access.md;
 *         src/domain/models/app/automations/actions/computer/;
 *         ADR-115 D1 (switch-on), D2 (codes), D3 (who executes what), D4 (the channel)
 *
 * The desktop app is played by `startDesktopEngine` (ADR-115 D8). An engine
 * without the desktop app is a plain spawned server; its engine-run operations
 * are read through the same recorder seam (`serverHostRecorder`).
 *
 * The bans reach the `folder` trigger here (-017, -019) and the agents'
 * `tools.computer` grants (-018, -020). Not here, with who holds them: that an
 * AI edit adds a step with no consent card belongs to the typed edit
 * operations' specs once one adds an automation step; that the schema documents
 * every operator is the Doc Annotation Census gate's.
 *
 * Whole file on spawn: every engine is started as a separate process.
 */

/** A notification for the owner: done by the desktop app. */
const TELL_OWNER = {
  name: 'tellOwner',
  type: 'computer',
  operator: 'notify',
  props: { title: 'Order {{trigger.data.number}} to prepare' },
} as const

/** Keeping the machine awake: done by the engine. */
const STAY_AWAKE = { name: 'stayAwake', type: 'computer', operator: 'keepAwake' } as const

/** The owner's app: one automation a webhook starts, holding `steps`. */
const atelierNord = (steps: readonly AutomationStep[]) => atelierNordApp('order-placed', steps)

/** The app most criteria run: stay awake (allowed to fail), then tell the owner. */
const ORDER_PLACED = atelierNord([{ ...STAY_AWAKE, continueOnError: true }, TELL_OWNER])

/** The order a customer just placed. */
const ORDER = { number: 'C-2026-0388', customer: 'Maison Lefèvre' }

/** The same app with no computer step: the control of every start-up refusal. */
const NO_COMPUTER_STEP = atelierNord([
  {
    name: 'label',
    type: 'data',
    operator: 'set',
    props: { fields: { order: 'Order {{trigger.data.number}}' } },
  },
])

/** The owner's app whose one automation starts when a scan lands in Scans, with no computer step. */
const SCAN_ARRIVED = {
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'scan-arrived',
      trigger: { type: 'folder' as const, folder: 'scans' },
      actions: [
        {
          name: 'label',
          type: 'data' as const,
          operator: 'set' as const,
          props: { fields: { scan: '{{trigger.data.file.name}}' } },
        },
      ],
    },
  ],
}

/** The owner's app with one agent only automations run, holding `actions` on Contracts. */
const withComputerAgent = (actions: readonly string[]) => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  agents: [
    {
      name: 'contract-filer',
      role: 'member',
      systemPrompt: 'Each Monday, read the new contracts and file them by client.',
      tools: { actions, computer: { folders: ['contracts'] } },
      permissions: { type: 'agent' as const, trigger: 'none' as const },
    },
  ],
})

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-ACCESS: Use the computer family where it can act, and know why where it cannot', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-001: should start an app using computer steps with the family off, and fail each step computer_unavailable when it runs',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the owner's app started on a server, where nobody turned computer access on
      await startServerWithSchema(ORDER_PLACED, {
        mode: 'spawn',
        env: { SOVRIUM_COMPUTER_ACCESS: '' },
      })
      await createAuthenticatedAdmin()

      // WHEN: an order is placed
      const run = await runComputerAutomation(request, 'order-placed', ORDER)

      // THEN: the app started, and each computer step failed computer_unavailable, recorded on the run
      expect(String(run.step('stayAwake').error).startsWith('computer_unavailable')).toBe(true)
      expect(String(run.step('tellOwner').error).startsWith('computer_unavailable')).toBe(true)
      expect(run.status).toBe('failed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-002: should switch the family on when the desktop app starts the engine with no SOVRIUM_COMPUTER_ACCESS',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app opened in the desktop app, the switch left as the shell leaves it
      const desktop = await startDesktopEngine(ORDER_PLACED, { adminBootstrap: DESKTOP_OWNER })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: both steps acted: the machine was held awake and the owner told
      expect(run.status).toBe('completed')
      await desktop.waitForHostCall('keepAwake.take')
      expect((await desktop.waitForRequest('notify')).args).toEqual({
        title: 'Order C-2026-0388 to prepare',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-003: should switch the family off in the desktop app when SOVRIUM_COMPUTER_ACCESS is off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner switched computer access off for this app in the desktop app
      const desktop = await startDesktopEngine(ORDER_PLACED, {
        adminBootstrap: DESKTOP_OWNER,
        access: 'off',
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: each computer step failed computer_unavailable, and nothing reached the machine
      expect(String(run.step('stayAwake').error).startsWith('computer_unavailable')).toBe(true)
      expect(String(run.step('tellOwner').error).startsWith('computer_unavailable')).toBe(true)
      expect(desktop.requests()).toEqual([])
      expect(await desktop.hostCalls()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-004: should act with an engine-run step and fail a desktop-run step computer_unsupported, without the desktop app and with the family on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the owner's app on a server whose operator turned computer access on
      const host = await serverHostRecorder()
      try {
        await startServerWithSchema(ORDER_PLACED, {
          mode: 'spawn',
          env: { SOVRIUM_COMPUTER_ACCESS: 'on', ...host.env },
        })
        await createAuthenticatedAdmin()

        // WHEN: an order is placed
        const run = await runComputerAutomation(request, 'order-placed', ORDER)

        // THEN: keepAwake acted: the engine held the machine for this run and released it
        expect(run.step('stayAwake').status).toBe('completed')
        expect((await host.calls()).map((call) => call.op)).toEqual([
          'keepAwake.take',
          'keepAwake.release',
        ])

        // AND: notify failed computer_unsupported: there is no desktop app to show it
        expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-005: should refuse to start on a SOVRIUM_COMPUTER_ACCESS other than on, off or blank, naming the variable and its values, and accept any letter case',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the owner's app, under an operator's typo and under two spellings that are right
      // WHEN: it is started under each
      const [typo, upper, mixed] = await Promise.all([
        bootOutcome(ORDER_PLACED, { SOVRIUM_COMPUTER_ACCESS: 'enabled' }),
        bootOutcome(ORDER_PLACED, { SOVRIUM_COMPUTER_ACCESS: 'ON' }),
        bootOutcome(ORDER_PLACED, { SOVRIUM_COMPUTER_ACCESS: 'Off' }),
      ])

      // THEN: ON and Off start
      expect(upper.refused, upper.output).toBe(false)
      expect(mixed.refused, mixed.output).toBe(false)

      // AND: the typo refuses to start, naming the variable and the values it accepts
      expect(typo.refused, typo.output).toBe(true)
      expect(typo.output).toContain('SOVRIUM_COMPUTER_ACCESS')
      expect(typo.output).toContain('enabled')
      expect(typo.output).toMatch(/\bon\b/)
      expect(typo.output).toMatch(/\boff\b/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-006: should refuse at validation a config that tries to turn the family on with a key of its own, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: the owner's app, once with a top-level key claiming computer access, once without
      const claiming = { ...ORDER_PLACED, computer: { access: 'on' } }

      // WHEN: both are validated
      const refused = await validateApp(claiming)
      const accepted = await validateApp(ORDER_PLACED)

      // THEN: the app without the key is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: the key is refused, by name: no config grants itself the machine
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('computer')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-007: should refuse to start an app holding a computer step when the operator bans the whole family, naming the automation',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned the computer family on this server
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }

      // WHEN: the owner's app, then the same app without a computer step, are started under the ban
      const [holding, control] = await Promise.all([
        bootOutcome(ORDER_PLACED, ban),
        bootOutcome(NO_COMPUTER_STEP, ban),
      ])

      // THEN: the app without a computer step starts
      expect(control.refused, control.output).toBe(false)

      // AND: the app holding computer steps refuses to start, naming the automation
      expect(holding.refused, holding.output).toBe(true)
      expect(holding.output).toContain('order-placed')
      expect(holding.output).toContain('SOVRIUM_AUTOMATION_DISABLED_ACTIONS')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-008: should refuse to start an app holding a notify step under a computer.notify ban, and start one holding only keepAwake steps',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned notifications on the screen, and nothing else of the family
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.notify' }

      // WHEN: an app telling the owner, and an app only keeping the machine awake, are started
      const [notifying, keepingAwake] = await Promise.all([
        bootOutcome(atelierNord([TELL_OWNER]), ban),
        bootOutcome(atelierNord([STAY_AWAKE]), ban),
      ])

      // THEN: the app only keeping the machine awake starts
      expect(keepingAwake.refused, keepingAwake.output).toBe(false)

      // AND: the app with a notify step refuses to start, naming the automation
      expect(notifying.refused, notifying.output).toBe(true)
      expect(notifying.output).toContain('order-placed')
      expect(notifying.output).toContain('computer.notify')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-009: should fail the first computer step computer_unavailable when the desktop app has not said hello within 2 seconds',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an engine started by a desktop app that never says hello
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        hello: 'manual',
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: the step failed computer_unavailable, saying the desktop app did not answer
      const step = run.step('tellOwner')
      expect(String(step.error).startsWith('computer_unavailable')).toBe(true)
      expect(String(step.error)).toContain('did not answer')

      // AND: it gave up after the 2-second hello wait, not the 10-second reply wait
      const took =
        Date.parse(String((step as { completedAt?: string }).completedAt)) -
        Date.parse(String((step as { startedAt?: string }).startedAt))
      expect(took).toBeGreaterThanOrEqual(1800)
      expect(took).toBeLessThan(8000)

      // AND: with no key to put on it, the engine wrote no frame at all
      expect(desktop.requests()).toEqual([])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-010: should fail a request the desktop app does not answer within 10 seconds computer_unavailable, never send it again, and retry the step as its retry says',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      test.setTimeout(120_000)
      // GIVEN: a desktop app that hears requests and never answers, and a step retried once
      const desktop = await startDesktopEngine(
        atelierNord([{ ...TELL_OWNER, retry: { maxAttempts: 2 } }]),
        { adminBootstrap: DESKTOP_OWNER, answer: () => desktopAnswers.silent }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER, { followMs: 90_000 })

      // THEN: the step failed computer_unavailable, saying the desktop app did not answer
      const error = String(run.step('tellOwner').error)
      expect(error.startsWith('computer_unavailable')).toBe(true)
      expect(error).toContain('did not answer')

      // AND: one request per attempt, each with its own id, ten seconds or more apart: never re-sent
      const asked = desktop.requests().filter((request) => request.op === 'notify')
      expect(asked).toHaveLength(2)
      expect(asked[0]?.id).not.toBe(asked[1]?.id)
      expect((asked[1]?.receivedAt ?? 0) - (asked[0]?.receivedAt ?? 0)).toBeGreaterThanOrEqual(
        10_000
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-011: should fail an operation the desktop app does not list as one it performs computer_unsupported',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a desktop build that says at hello it can open things, and not show notifications
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        ops: ['open'],
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: the step failed computer_unsupported, and the desktop app was never asked
      expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
      expect(desktop.requests()).toEqual([])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-012: should never act on a channel message without the key given at hello, in either direction, and log one protocol warning',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a stray writer that forges a refusal with another key just before the real answer
      const forgedKey = 'f'.repeat(64)
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        answer: (request) => {
          desktop.sendRaw(
            JSON.stringify({
              v: 1,
              k: forgedKey,
              type: 'reply',
              id: request.id,
              ok: false,
              code: 'computer_permission_denied',
              message: 'computer_permission_denied: forged by a stray writer',
            })
          )
          return desktopAnswers.ok
        },
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: the forged refusal was ignored: the keyed answer decided the step
      expect(run.status).toBe('completed')
      expect(run.raw).not.toContain('forged by a stray writer')

      // AND: the engine logged exactly one protocol warning for it
      expect(desktop.stderr().match(/protocol/gi) ?? []).toHaveLength(1)

      // AND: the engine never wrote a frame with another key or none
      expect(desktop.unkeyedLines()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-013: should write every log line to the error stream under the desktop app, keeping the output stream for desktop messages',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app opened in the desktop app
      const desktop = await startDesktopEngine(ORDER_PLACED, { adminBootstrap: DESKTOP_OWNER })
      const api = await ownerApi(playwright, desktop)

      // WHEN: it boots and runs an automation that logs and asks the desktop app something
      await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: the output stream carried frames and nothing else
      expect(desktop.strayStdout()).toEqual([])

      // AND: the log lines the desktop showed before are all on the error stream, the address included
      expect(desktop.stderr()).toContain(`127.0.0.1:${String(desktop.port)}`)
      expect(desktop.stderr()).toContain('atelier-nord')

      // AND: the frames still reached the desktop app on the output stream
      await desktop.waitForRequest('notify')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-014: should fail an in-flight request computer_unavailable and stop the engine when the desktop app goes away',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright, executeQuery }) => {
      // GIVEN: a notification the desktop app has received and not yet answered
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        answer: () => desktopAnswers.silent,
      })
      const api = await ownerApi(playwright, desktop)
      void api.post('/api/automations/order-placed/webhook', { data: ORDER }).catch(() => {})
      await desktop.waitForRequest('notify')

      // WHEN: the desktop app goes away
      const exitCode = await desktop.disappear()

      // THEN: the engine stopped
      expect(exitCode).toBe(0)

      // AND: the in-flight step was recorded as failed computer_unavailable
      const [run] = await findAutomationRunsByName(executeQuery, 'order-placed', 'sqlite')
      expect(run).toBeDefined()
      const steps = await findRunSteps(executeQuery, String(run?.id), 'sqlite')
      const step = steps.find((recorded) => recorded.actionName === 'tellOwner')
      expect(String(step?.error).startsWith('computer_unavailable')).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-015: should start every failure message of the family with its code and never show an absolute path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a desktop app that refuses the notification, and a machine without a keep-awake adapter
      const desktop = await startDesktopEngine(ORDER_PLACED, {
        adminBootstrap: DESKTOP_OWNER,
        answer: () => desktopAnswers.refuse('computer_permission_denied'),
        hostAnswers: {
          'keepAwake.take': {
            ok: false,
            code: 'computer_unsupported',
            message: 'computer_unsupported: keeping a linux machine awake is not supported yet',
          },
        },
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an order is placed, and both steps fail
      const run = await runComputerAutomation(api, 'order-placed', ORDER)

      // THEN: each message starts with its code
      const awake = String(run.step('stayAwake').error)
      const told = String(run.step('tellOwner').error)
      expect(awake.startsWith('computer_unsupported')).toBe(true)
      expect(told.startsWith('computer_permission_denied')).toBe(true)

      // AND: none shows a path on the machine: not the temporary directory, not the recorder's
      for (const message of [awake, told]) {
        expect(message).not.toContain(tmpdir())
        expect(message).not.toContain(desktop.hostDir)
        expect(message).not.toMatch(/(^|\s)\/(Users|home|private|var|tmp)\//)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-016: should refuse to start an app holding a file step under a computer.files ban, and start one holding only notify steps',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned the file operators on this server, and nothing else of the family
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files' }
      const saveReceipt = {
        name: 'saveReceipt',
        type: 'computer',
        operator: 'write',
        props: { folder: 'receipts', path: 'order-receipt.txt', content: 'Order received.' },
      } as const

      // WHEN: an app saving the order receipt into a folder, and an app only telling the owner, are started
      const [filing, notifying] = await Promise.all([
        bootOutcome(atelierNord([TELL_OWNER, saveReceipt]), ban),
        bootOutcome(atelierNord([TELL_OWNER]), ban),
      ])

      // THEN: the app only telling the owner starts
      expect(notifying.refused, notifying.output).toBe(false)

      // AND: the app with a file step refuses to start, naming the automation and the banned group
      expect(filing.refused, filing.output).toBe(true)
      expect(filing.output).toContain('order-placed')
      expect(filing.output).toContain('computer.files')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-017: should refuse to start an app holding a folder trigger under a computer ban, naming the automation, and start one with no part of the family',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned the whole family on this server
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }

      // WHEN: an app started by scans landing in a folder, and an app using no part of the family, are started
      const [watching, plain] = await Promise.all([
        bootOutcome(SCAN_ARRIVED, ban),
        bootOutcome(NO_COMPUTER_STEP, ban),
      ])

      // THEN: the app using no part of the family starts
      expect(plain.refused, plain.output).toBe(false)

      // AND: the app with the folder trigger refuses to start, naming its automation and the ban
      expect(watching.refused, watching.output).toBe(true)
      expect(watching.output).toContain('scan-arrived')
      expect(watching.output).toContain('computer')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-018: should refuse to start an app holding a tools.computer grant under a computer ban, naming the agent',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned the whole family on this server
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }

      // WHEN: an app whose agent lists Contracts, and an app using no part of the family, are started
      const [granted, plain] = await Promise.all([
        bootOutcome(withComputerAgent(['computer.list']), ban),
        bootOutcome(NO_COMPUTER_STEP, ban),
      ])

      // THEN: the app using no part of the family starts
      expect(plain.refused, plain.output).toBe(false)

      // AND: the app whose agent holds a computer tool refuses to start, naming the agent and the ban
      expect(granted.refused, granted.output).toBe(true)
      expect(granted.output).toContain('contract-filer')
      expect(granted.output).toContain('computer')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-019: should refuse to start an app holding a folder trigger under a computer.files ban, naming the automation and the group, and start one holding only notify steps',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned everything that reaches a folder's content, and nothing else
      const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files' }

      // WHEN: an app started by scans landing in a folder, and an app only telling the owner, are started
      const [watching, notifying] = await Promise.all([
        bootOutcome(SCAN_ARRIVED, ban),
        bootOutcome(atelierNord([TELL_OWNER]), ban),
      ])

      // THEN: the app only telling the owner starts
      expect(notifying.refused, notifying.output).toBe(false)

      // AND: the app with the folder trigger refuses to start, naming its automation and the banned group
      expect(watching.refused, watching.output).toBe(true)
      expect(watching.output).toContain('scan-arrived')
      expect(watching.output).toContain('computer.files')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-020: should refuse to start an agent holding a file tool under a computer.files ban, and one holding computer.read under a computer.read ban, naming the agent and the tool, and start one holding only computer.notify',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: an operator who banned what reaches a folder's content, and another who banned reading only
      const files = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files' }
      const reading = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.read' }

      // WHEN: a listing agent and a notifying agent start under the files ban, and a reading agent under the read ban
      const [listing, notifying, readingAgent] = await Promise.all([
        bootOutcome(withComputerAgent(['computer.list']), files),
        bootOutcome(withComputerAgent(['computer.notify']), files),
        bootOutcome(withComputerAgent(['computer.read']), reading),
      ])

      // THEN: the agent only telling the owner starts: a notification reaches no folder's content
      expect(notifying.refused, notifying.output).toBe(false)

      // AND: the listing agent refuses to start, naming it and the tool the group turns off
      expect(listing.refused, listing.output).toBe(true)
      expect(listing.output).toContain('contract-filer')
      expect(listing.output).toContain('computer.list')

      // AND: the reading agent refuses to start under the read ban, naming it and the tool
      expect(readingAgent.refused, readingAgent.output).toBe(true)
      expect(readingAgent.output).toContain('contract-filer')
      expect(readingAgent.output).toContain('computer.read')
    }
  )

  // The file's ONE @regression: one step per criterion.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-ACCESS-REGRESSION: the family acts where it can, fails with a code where it cannot, and keeps the channel to the desktop app',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startDesktopEngine,
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      playwright,
    }) => {
      test.setTimeout(240_000)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-006: no config key turns the family on', async () => {
        const refused = await validateApp({ ...ORDER_PLACED, computer: { access: 'on' } })
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('computer')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-005 + APP-AUTOMATION-ACTION-COMPUTER-ACCESS-007 + APP-AUTOMATION-ACTION-COMPUTER-ACCESS-008: a typo and the operator bans refuse to start', async () => {
        const [typo, whole, notifyOnly, awakeOnly] = await Promise.all([
          bootOutcome(ORDER_PLACED, { SOVRIUM_COMPUTER_ACCESS: 'enabled' }),
          bootOutcome(ORDER_PLACED, { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }),
          bootOutcome(atelierNord([TELL_OWNER]), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.notify',
          }),
          bootOutcome(atelierNord([STAY_AWAKE]), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.notify',
          }),
        ])
        expect(typo.refused, typo.output).toBe(true)
        expect(typo.output).toContain('SOVRIUM_COMPUTER_ACCESS')
        expect(whole.refused, whole.output).toBe(true)
        expect(whole.output).toContain('order-placed')
        expect(notifyOnly.refused, notifyOnly.output).toBe(true)
        expect(awakeOnly.refused, awakeOnly.output).toBe(false)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-016: a computer.files ban refuses a file step and lets notify start', async () => {
        const ban = { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files' }
        const saveReceipt = {
          name: 'saveReceipt',
          type: 'computer',
          operator: 'write',
          props: { folder: 'receipts', path: 'order-receipt.txt', content: 'Order received.' },
        } as const
        const [filing, notifying] = await Promise.all([
          bootOutcome(atelierNord([TELL_OWNER, saveReceipt]), ban),
          bootOutcome(atelierNord([TELL_OWNER]), ban),
        ])
        expect(notifying.refused, notifying.output).toBe(false)
        expect(filing.refused, filing.output).toBe(true)
        expect(filing.output).toContain('order-placed')
        expect(filing.output).toContain('computer.files')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-017 + APP-AUTOMATION-ACTION-COMPUTER-ACCESS-019: the bans refuse a folder trigger', async () => {
        const [whole, files, plain, notifying] = await Promise.all([
          bootOutcome(SCAN_ARRIVED, { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }),
          bootOutcome(SCAN_ARRIVED, { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files' }),
          bootOutcome(NO_COMPUTER_STEP, { SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer' }),
          bootOutcome(atelierNord([TELL_OWNER]), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files',
          }),
        ])
        expect(plain.refused, plain.output).toBe(false)
        expect(notifying.refused, notifying.output).toBe(false)
        expect(whole.refused, whole.output).toBe(true)
        expect(whole.output).toContain('scan-arrived')
        expect(files.refused, files.output).toBe(true)
        expect(files.output).toContain('scan-arrived')
        expect(files.output).toContain('computer.files')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-018 + APP-AUTOMATION-ACTION-COMPUTER-ACCESS-020: the bans refuse an agent tool', async () => {
        const [whole, files, notifying, reading] = await Promise.all([
          bootOutcome(withComputerAgent(['computer.list']), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer',
          }),
          bootOutcome(withComputerAgent(['computer.list']), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files',
          }),
          bootOutcome(withComputerAgent(['computer.notify']), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.files',
          }),
          bootOutcome(withComputerAgent(['computer.read']), {
            SOVRIUM_AUTOMATION_DISABLED_ACTIONS: 'computer.read',
          }),
        ])
        expect(whole.refused, whole.output).toBe(true)
        expect(whole.output).toContain('contract-filer')
        expect(files.refused, files.output).toBe(true)
        expect(files.output).toContain('computer.list')
        expect(notifying.refused, notifying.output).toBe(false)
        expect(reading.refused, reading.output).toBe(true)
        expect(reading.output).toContain('computer.read')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-001: on a server the family is off by default', async () => {
        await startServerWithSchema(ORDER_PLACED, {
          mode: 'spawn',
          env: { SOVRIUM_COMPUTER_ACCESS: '' },
        })
        await createAuthenticatedAdmin()
        const run = await runComputerAutomation(request, 'order-placed', ORDER)
        expect(String(run.step('stayAwake').error).startsWith('computer_unavailable')).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-004: turned on without the desktop app, it acts where the engine can', async () => {
        const host = await serverHostRecorder()
        try {
          await startServerWithSchema(ORDER_PLACED, {
            mode: 'spawn',
            env: { SOVRIUM_COMPUTER_ACCESS: 'on', ...host.env },
          })
          await createAuthenticatedAdmin()
          const run = await runComputerAutomation(request, 'order-placed', ORDER)
          expect(run.step('stayAwake').status).toBe('completed')
          expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
          expect((await host.calls()).map((call) => call.op)).toContain('keepAwake.take')
        } finally {
          await host.cleanup()
        }
      })

      // One desktop engine serves the on-by-default and channel criteria
      const desktop = await startDesktopEngine(ORDER_PLACED, { adminBootstrap: DESKTOP_OWNER })
      const api = await ownerApi(playwright, desktop)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-002: the desktop app switches the family on', async () => {
        const run = await runComputerAutomation(api, 'order-placed', ORDER)
        expect(run.status).toBe('completed')
        await desktop.waitForHostCall('keepAwake.take')
        await desktop.waitForRequest('notify')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-013: logs go to the error stream, frames alone to the output stream', async () => {
        expect(desktop.strayStdout()).toEqual([])
        expect(desktop.stderr()).toContain(`127.0.0.1:${String(desktop.port)}`)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-012: a forged reply is never acted on', async () => {
        desktop.setAnswer((asked) => {
          desktop.sendRaw(
            JSON.stringify({
              v: 1,
              k: 'f'.repeat(64),
              type: 'reply',
              id: asked.id,
              ok: false,
              code: 'computer_permission_denied',
              message: 'computer_permission_denied: forged by a stray writer',
            })
          )
          return desktopAnswers.ok
        })
        const run = await runComputerAutomation(api, 'order-placed', ORDER)
        expect(run.status).toBe('completed')
        expect(desktop.unkeyedLines()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-015: failure messages start with their code and show no path', async () => {
        desktop.setAnswer(() => desktopAnswers.refuse('computer_permission_denied'))
        const run = await runComputerAutomation(api, 'order-placed', ORDER)
        const told = String(run.step('tellOwner').error)
        expect(told.startsWith('computer_permission_denied')).toBe(true)
        expect(told).not.toContain(tmpdir())
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-010: a request left unanswered for 10 seconds fails computer_unavailable', async () => {
        desktop.setAnswer(() => desktopAnswers.silent)
        const run = await runComputerAutomation(api, 'order-placed', ORDER, { followMs: 45_000 })
        expect(String(run.step('tellOwner').error)).toContain('did not answer')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-014: when the desktop app goes away the in-flight request fails and the engine stops', async () => {
        desktop.setAnswer(() => desktopAnswers.silent)
        const before = desktop.requests()
        void api.post('/api/automations/order-placed/webhook', { data: ORDER }).catch(() => {})
        await desktop.waitForRequest((asked) => !before.includes(asked))
        expect(await desktop.disappear()).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-003: SOVRIUM_COMPUTER_ACCESS=off switches it off in the desktop app', async () => {
        const off = await startDesktopEngine(ORDER_PLACED, {
          adminBootstrap: DESKTOP_OWNER,
          access: 'off',
        })
        const run = await runComputerAutomation(
          await ownerApi(playwright, off),
          'order-placed',
          ORDER
        )
        expect(String(run.step('tellOwner').error).startsWith('computer_unavailable')).toBe(true)
        expect(off.requests()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-009: no hello within 2 seconds fails the step computer_unavailable', async () => {
        const mute = await startDesktopEngine(atelierNord([TELL_OWNER]), {
          adminBootstrap: DESKTOP_OWNER,
          hello: 'manual',
        })
        const run = await runComputerAutomation(
          await ownerApi(playwright, mute),
          'order-placed',
          ORDER
        )
        expect(String(run.step('tellOwner').error)).toContain('did not answer')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-ACCESS-011: an operation the desktop app does not list fails computer_unsupported', async () => {
        const partial = await startDesktopEngine(atelierNord([TELL_OWNER]), {
          adminBootstrap: DESKTOP_OWNER,
          ops: ['open'],
        })
        const run = await runComputerAutomation(
          await ownerApi(playwright, partial),
          'order-placed',
          ORDER
        )
        expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
      })
    }
  )
})
