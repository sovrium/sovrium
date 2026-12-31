/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { parsedStepOutput } from '@/specs/fixtures/automations'
import { test, type DesktopEngine } from '@/specs/fixtures/computer-desktop'
import { atelierNordDesk, byHand, runByHand, serverFolderEnv, stepError } from './computer-folders'
import {
  DESKTOP_OWNER,
  ownerApi,
  refusedAtelierNordApp,
  validateApp,
  type AutomationConfig,
} from './computer-runs'

/**
 * E2E Tests for computer/clipboard (write only)
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-CLIPBOARD
 * Source: docs/user-stories/as-developer/automations/actions/computer/clipboard.md;
 *         src/domain/models/app/automations/actions/computer/clipboard.ts;
 *         ADR-115 D3 (the desktop app writes it), D4 (the `clipboard` request), D6 (the length only), D10 (no reading)
 *
 * The desktop app is played by `startDesktopEngine`: it records each
 * `clipboard` request it receives (`requests()`), answers it, and re-checks
 * its text against the desktop's own cap (a request over it is a contract
 * violation). A clipboard the desktop was never asked to write is unchanged,
 * so each refusal criterion asserts that no `clipboard` request was sent.
 *
 * Whole file on spawn: every engine is started the way the desktop app starts it.
 */

/** The tracking number of Maison Lefèvre's parcel, as the carrier booked it. */
const TRACKING_NUMBER = '6A12345678901'

/** Atelier Nord's IBAN, which the owner pastes into a supplier's payment form. */
const ATELIER_IBAN = 'FR76 3000 6000 0112 3456 7890 189'

/** One automation started by hand that puts `text` on the clipboard. */
const copying = (name: string, text: string): AutomationConfig =>
  byHand(name, [{ name: 'copyIt', type: 'computer', operator: 'clipboard', props: { text } }])

/** The texts the desktop app was asked to put on the clipboard, in order. */
const clipboardTexts = (desktop: Pick<DesktopEngine, 'requests'>): readonly unknown[] =>
  desktop
    .requests()
    .filter((request) => request.op === 'clipboard')
    .map((request) => request.args['text'])

/** One depot scan of a delivery log, plain ASCII with nothing JSON escapes: one byte a character. */
const DEPOT_SCAN = '2026-12-14 Lyon, parcel scanned at the depot; '

/** A delivery log that fits one 65,536-byte message to the desktop app, with room for the request around it. */
const LOG_THAT_FITS = `Delivery log: ${DEPOT_SCAN.repeat(1400)}`

/** The same log a few hundred bytes past the message limit. */
const LOG_JUST_PAST = `Delivery log: ${DEPOT_SCAN.repeat(1430)}`

/** A French delivery log: accented letters, quotes, line breaks and an emoji take more bytes than characters. */
const ACCENTED_LOG = `Journal de livraison\n${'Reçu à l’entrepôt d’Évry : "étiqueté" 📦\n'.repeat(1200)}`

/** The bytes `text` takes in the request line, as JSON writes it there. */
const bytesInMessage = (text: string): number =>
  new TextEncoder().encode(JSON.stringify(text)).length

/** An app whose clipboard step `copyTracking` takes `props`, validated as written. */
const copyTrackingWith = (props: Record<string, unknown>) =>
  refusedAtelierNordApp('parcel-booked', [
    { name: 'copyTracking', type: 'computer', operator: 'clipboard', props },
  ])

test.describe("US-AUTOMATIONS-ACTIONS-COMPUTER-CLIPBOARD: Put text on the owner's clipboard", () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-001: should ask the desktop app to put the rendered text on the clipboard, and succeed once it says so',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app copies the tracking number when a parcel is booked
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('parcel-booked', '{{trigger.data.trackingNumber}}')]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: Maison Lefèvre's parcel is booked
      const run = await runByHand(api, 'parcel-booked', { trackingNumber: TRACKING_NUMBER })

      // THEN: the desktop app was asked once, with the rendered number
      expect(clipboardTexts(desktop)).toEqual([TRACKING_NUMBER])

      // AND: the step succeeded once it answered, saying how long the text was
      expect(run.status, run.error).toBe('completed')
      expect(parsedStepOutput(run.step('copyIt').output)).toEqual({
        copied: true,
        length: TRACKING_NUMBER.length,
      })
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-002: should keep in run history the length of the text and none of the text',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright, executeQuery }) => {
      // GIVEN: the owner's app copies her IBAN, written in the step, when a supplier asks to be paid
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('supplier-payment', ATELIER_IBAN)]),
        { adminBootstrap: DESKTOP_OWNER, databaseEngine: 'postgres' }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a supplier asks to be paid
      const run = await runByHand(api, 'supplier-payment', { supplier: 'Papeterie Roux' })

      // THEN: the IBAN reached the clipboard (the text travelled)
      expect(clipboardTexts(desktop)).toEqual([ATELIER_IBAN])
      expect(run.status, run.error).toBe('completed')

      // AND: the run as the API shows it, and every run-history table, hold its length and none of it
      expect(parsedStepOutput(run.step('copyIt').output)).toEqual({
        copied: true,
        length: ATELIER_IBAN.length,
      })
      expect(run.raw).not.toContain(ATELIER_IBAN)
      expect(run.raw).not.toContain('FR76')
      for (const table of ['system.automation_runs', 'system.automation_run_steps']) {
        const rows = JSON.stringify((await executeQuery(`SELECT * FROM ${table}`)).rows)
        expect(rows, table).toContain(run.id)
        expect(rows, table).not.toContain('FR76')
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-003: should put a text that fits one 65,536-byte message on the clipboard whole, and fail text_too_large naming that limit for one just past it, leaving the clipboard unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app copies the reply it drafted for a customer
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('reply-drafted', '{{trigger.data.reply}}')]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)
      expect(bytesInMessage(LOG_THAT_FITS)).toBeLessThan(65_000)
      expect(bytesInMessage(LOG_JUST_PAST)).toBeGreaterThan(65_536)

      // WHEN: a reply that pasted a delivery log is drafted, then one that pasted a little more of it
      const fits = await runByHand(api, 'reply-drafted', { reply: LOG_THAT_FITS })
      const past = await runByHand(api, 'reply-drafted', { reply: LOG_JUST_PAST })

      // THEN: the one that fits reached the clipboard whole, never cut
      expect(fits.status, fits.error).toBe('completed')
      expect(parsedStepOutput(fits.step('copyIt').output)).toEqual({
        copied: true,
        length: LOG_THAT_FITS.length,
      })

      // AND: the one past the limit failed text_too_large, naming the 65,536-byte limit, and the desktop app was never asked to write it
      expect(past.status).toBe('failed')
      expect(stepError(past, 'copyIt')).toMatch(/^text_too_large/)
      expect(stepError(past, 'copyIt')).toMatch(/65[,\s.]?536/)
      expect(clipboardTexts(desktop)).toEqual([LOG_THAT_FITS])
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-004: should refuse a clipboard step with no text, saying where in the config',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: a clipboard step written without its text, beside one written right
      // WHEN: each config is validated
      const [refused, accepted] = await Promise.all([
        validateApp(copyTrackingWith({})),
        validateApp(copyTrackingWith({ text: '{{trigger.data.trackingNumber}}' })),
      ])

      // THEN: the step with its text is accepted, and the one without is refused at its text
      expect(accepted.exitCode, accepted.text).toBe(0)
      expect(refused.exitCode).not.toBe(0)
      expect(refused.text).toContain('["actions"][0]["props"]["text"]')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-005: should have no computer operator or agent tool that returns what is on the clipboard',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an app asking to read the clipboard as an automation step, and an agent asking for it as a tool
      const readingStep = refusedAtelierNordApp('paste-iban', [
        { name: 'readIt', type: 'computer', operator: 'paste', props: {} },
      ])
      const readingAgent = {
        name: 'atelier-nord',
        agents: [
          {
            name: 'bookkeeper',
            role: 'member',
            systemPrompt: 'Fill in supplier payments.',
            tools: { actions: ['computer.readClipboard'], computer: { folders: ['bank'] } },
            permissions: { type: 'agent', trigger: 'none' },
          },
        ],
      }

      // WHEN: each config is validated
      const [step, agent] = await Promise.all([validateApp(readingStep), validateApp(readingAgent)])

      // THEN: neither exists to be configured
      expect(step.exitCode).not.toBe(0)
      expect(agent.exitCode).not.toBe(0)
      expect(agent.text).toContain('computer.readClipboard')

      // GIVEN: the one clipboard step there is, writing the IBAN
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('supplier-payment', ATELIER_IBAN)]),
        { adminBootstrap: DESKTOP_OWNER }
      )

      // WHEN: it runs
      const run = await runByHand(await ownerApi(playwright, desktop), 'supplier-payment')

      // THEN: it wrote (the step works), and what it gives back is whether it copied and how long the text was, nothing more
      expect(clipboardTexts(desktop)).toEqual([ATELIER_IBAN])
      expect(Object.keys(parsedStepOutput(run.step('copyIt').output) as object).toSorted()).toEqual(
        ['copied', 'length']
      )

      // AND: the desktop app was never asked for any operation but the write
      expect(desktop.requests().map((request) => request.op)).toEqual(['clipboard'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-006: should fail computer_unsupported without the desktop app, with the family on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same app put online on a server, the operator having turned computer access on
      await startServerWithSchema(
        atelierNordDesk([copying('parcel-booked', '{{trigger.data.trackingNumber}}')]),
        { mode: 'spawn', env: serverFolderEnv({}) }
      )
      await createAuthenticatedAdmin()

      // WHEN: a parcel is booked
      const run = await runByHand(request, 'parcel-booked', { trackingNumber: TRACKING_NUMBER })

      // THEN: the step fails computer_unsupported: there is no desktop app, and no clipboard of a person, on a server
      expect(run.status).toBe('failed')
      expect(stepError(run, 'copyIt')).toMatch(/^computer_unsupported/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-007: should fail computer_unavailable with the family off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner switched computer access off for this app
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('parcel-booked', '{{trigger.data.trackingNumber}}')]),
        { adminBootstrap: DESKTOP_OWNER, access: 'off' }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: a parcel is booked
      const run = await runByHand(api, 'parcel-booked', { trackingNumber: TRACKING_NUMBER })

      // THEN: the step fails computer_unavailable, and the desktop app was never asked
      expect(run.status).toBe('failed')
      expect(stepError(run, 'copyIt')).toMatch(/^computer_unavailable/)
      expect(desktop.requests()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-008: should fail text_too_large, naming the 65,536-byte limit, for a text of fewer than 50,000 characters whose accented letters, quotes, line breaks and emoji take more than one message, and send no request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app copies the reply it drafted for a customer
      const desktop = await startDesktopEngine(
        atelierNordDesk([copying('reply-drafted', '{{trigger.data.reply}}')]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)
      expect([...ACCENTED_LOG].length).toBeLessThan(50_000)
      expect(bytesInMessage(ACCENTED_LOG)).toBeGreaterThan(65_536)

      // WHEN: a reply that pasted a French delivery log is drafted
      const run = await runByHand(api, 'reply-drafted', { reply: ACCENTED_LOG })

      // THEN: the step failed text_too_large, naming the message limit in bytes
      expect(run.status).toBe('failed')
      expect(stepError(run, 'copyIt')).toMatch(/^text_too_large/)
      expect(stepError(run, 'copyIt')).toMatch(/65[,\s.]?536/)

      // AND: the desktop app was never asked, so the clipboard is unchanged and no line was dropped
      expect(clipboardTexts(desktop)).toEqual([])
      expect(desktop.violations()).toEqual([])
    }
  )

  // The file's ONE @regression: one step per criterion. Three boots: the
  // desktop engine with the family on (on PostgreSQL, so the run history is
  // read), the same app on a server, the desktop engine with the family off.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-REGRESSION: a run puts text on the owner clipboard, and never reads it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startDesktopEngine,
      startServerWithSchema,
      createAuthenticatedAdmin,
      playwright,
      executeQuery,
      request,
    }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-004: a clipboard step with no text is refused', async () => {
        const refused = await validateApp(copyTrackingWith({}))
        expect(refused.exitCode).not.toBe(0)
        expect(refused.text).toContain('["actions"][0]["props"]["text"]')
      })

      const app = atelierNordDesk([
        copying('parcel-booked', '{{trigger.data.trackingNumber}}'),
        copying('supplier-payment', ATELIER_IBAN),
        copying('reply-drafted', '{{trigger.data.reply}}'),
      ])
      const desktop = await startDesktopEngine(app, {
        adminBootstrap: DESKTOP_OWNER,
        databaseEngine: 'postgres',
      })
      const api = await ownerApi(playwright, desktop)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-001: the rendered text asked of the desktop app, success once it says so', async () => {
        const run = await runByHand(api, 'parcel-booked', { trackingNumber: TRACKING_NUMBER })
        expect(clipboardTexts(desktop)).toEqual([TRACKING_NUMBER])
        expect(parsedStepOutput(run.step('copyIt').output)).toEqual({
          copied: true,
          length: TRACKING_NUMBER.length,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-002: run history keeps the length, none of the text', async () => {
        const run = await runByHand(api, 'supplier-payment', { supplier: 'Papeterie Roux' })
        expect(clipboardTexts(desktop).at(-1)).toBe(ATELIER_IBAN)
        expect(run.raw).not.toContain('FR76')
        for (const table of ['system.automation_runs', 'system.automation_run_steps']) {
          const rows = JSON.stringify((await executeQuery(`SELECT * FROM ${table}`)).rows)
          expect(rows, table).toContain(run.id)
          expect(rows, table).not.toContain('FR76')
        }
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-003: a text that fits one 65,536-byte message is copied whole; one just past fails text_too_large, unsent', async () => {
        const fits = await runByHand(api, 'reply-drafted', { reply: LOG_THAT_FITS })
        expect(clipboardTexts(desktop).at(-1)).toBe(LOG_THAT_FITS)
        const past = await runByHand(api, 'reply-drafted', { reply: LOG_JUST_PAST })
        expect(fits.status, fits.error).toBe('completed')
        expect(stepError(past, 'copyIt')).toMatch(/^text_too_large/)
        expect(stepError(past, 'copyIt')).toMatch(/65[,\s.]?536/)
        expect(clipboardTexts(desktop)).toHaveLength(3)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-008: an accented text under 50,000 characters, too long for one message, fails text_too_large, unsent', async () => {
        const run = await runByHand(api, 'reply-drafted', { reply: ACCENTED_LOG })
        expect(stepError(run, 'copyIt')).toMatch(/^text_too_large/)
        expect(stepError(run, 'copyIt')).toMatch(/65[,\s.]?536/)
        expect(clipboardTexts(desktop)).toHaveLength(3)
        expect(desktop.violations()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-005: no operator or tool reads the clipboard; the write gives copied and length only', async () => {
        const [step, agent] = await Promise.all([
          validateApp(
            refusedAtelierNordApp('paste-iban', [
              { name: 'readIt', type: 'computer', operator: 'paste', props: {} },
            ])
          ),
          validateApp({
            name: 'atelier-nord',
            agents: [
              {
                name: 'bookkeeper',
                role: 'member',
                systemPrompt: 'Fill in supplier payments.',
                tools: { actions: ['computer.readClipboard'], computer: { folders: ['bank'] } },
                permissions: { type: 'agent', trigger: 'none' },
              },
            ],
          }),
        ])
        expect(step.exitCode).not.toBe(0)
        expect(agent.text).toContain('computer.readClipboard')
        expect(desktop.requests().map((sent) => sent.op)).toEqual([
          'clipboard',
          'clipboard',
          'clipboard',
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-006: computer_unsupported without the desktop app', async () => {
        await startServerWithSchema(app, { mode: 'spawn', env: serverFolderEnv({}) })
        await createAuthenticatedAdmin()
        const run = await runByHand(request, 'parcel-booked', { trackingNumber: TRACKING_NUMBER })
        expect(stepError(run, 'copyIt')).toMatch(/^computer_unsupported/)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-CLIPBOARD-007: computer_unavailable with the family off, the desktop app never asked', async () => {
        const off = await startDesktopEngine(app, { adminBootstrap: DESKTOP_OWNER, access: 'off' })
        const run = await runByHand(await ownerApi(playwright, off), 'parcel-booked', {
          trackingNumber: TRACKING_NUMBER,
        })
        expect(stepError(run, 'copyIt')).toMatch(/^computer_unavailable/)
        expect(off.requests()).toEqual([])
      })
    }
  )
})
