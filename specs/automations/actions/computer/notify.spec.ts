/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { desktopAnswers, test } from '@/specs/fixtures/computer-desktop'
import {
  DESKTOP_OWNER,
  ownerApi,
  runComputerAutomation,
  validateApp,
  atelierNordApp,
  refusedAtelierNordApp,
  type AutomationStep,
} from './computer-runs'

/**
 * E2E Tests for computer/notify
 *
 * User Story: US-AUTOMATIONS-ACTIONS-COMPUTER-NOTIFY
 * Source: docs/user-stories/as-developer/automations/actions/computer/notify.md;
 *         src/domain/models/app/automations/actions/computer/notify.ts;
 *         ADR-115 D3 (the desktop app shows it), D4 (the channel), D5 (the caps)
 *
 * The desktop app is played by `startDesktopEngine` (ADR-115 D8): it speaks the
 * channel on the engine's stdio, answers each request as the spec says, and
 * re-checks every request against the desktop's own caps (a request over a cap
 * is a contract violation). The desktop's per-app rate count and its sliding
 * window are the shell's, unit-tested in Rust: here the engine only passes the
 * desktop's `computer_rate_limited` on.
 *
 * Whole file on spawn: every engine is started the way the desktop app starts
 * it, a child holding its stdio.
 */

/** The owner's app: one automation a public webhook starts, holding `steps`. */
const atelierNord = (steps: readonly AutomationStep[]) => atelierNordApp('invoice-paid', steps)

/** The step most criteria run: a paid invoice, told to the owner. */
const TELL_OWNER = {
  name: 'tellOwner',
  type: 'computer',
  operator: 'notify',
  props: {
    title: 'Invoice {{trigger.data.number}} paid',
    body: '{{trigger.data.customer}} paid {{trigger.data.total}} EUR.',
  },
} as const

/** The invoice a customer just paid, as the payment provider posts it. */
const PAID_INVOICE = { number: 'F-2026-0142', customer: 'Maison Lefèvre', total: '1250.00' }

test.describe('US-AUTOMATIONS-ACTIONS-COMPUTER-NOTIFY: Show a notification on the computer running the app', () => {
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-001: should ask the desktop app to show one notification with the rendered title and body, and succeed once it was shown',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner's app open in the desktop app, telling her when an invoice is paid
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: Maison Lefèvre pays invoice F-2026-0142
      const run = await runComputerAutomation(api, 'invoice-paid', PAID_INVOICE)

      // THEN: the desktop app was asked once to show the rendered notification
      const shown = desktop.requests().filter((request) => request.op === 'notify')
      expect(shown).toHaveLength(1)
      expect(shown[0]?.args).toEqual({
        title: 'Invoice F-2026-0142 paid',
        body: 'Maison Lefèvre paid 1250.00 EUR.',
      })

      // AND: the step succeeded with what the engine built from its own request
      expect(run.status).toBe('completed')
      expect(run.step('tellOwner').output).toEqual({ shown: true })

      // AND: nothing broke the channel's contract
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-002: should render the title and body from the trigger and from an earlier step, when the step is reached',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: an earlier step that labels the customer with her city, read by the notification
      const desktop = await startDesktopEngine(
        atelierNord([
          {
            name: 'label',
            type: 'data',
            operator: 'set',
            props: { fields: { customer: '{{trigger.data.customer}} ({{trigger.data.city}})' } },
          },
          {
            ...TELL_OWNER,
            props: {
              title: 'Invoice {{trigger.data.number}} paid',
              body: '{{steps.label.customer}} paid {{trigger.data.total}} EUR.',
            },
          },
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      // WHEN: Maison Lefèvre, in Lyon, pays invoice F-2026-0142
      await runComputerAutomation(api, 'invoice-paid', { ...PAID_INVOICE, city: 'Lyon' })

      // THEN: the notification reads the trigger in its title and the earlier step in its body
      const shown = await desktop.waitForRequest('notify')
      expect(shown.args).toEqual({
        title: 'Invoice F-2026-0142 paid',
        body: 'Maison Lefèvre (Lyon) paid 1250.00 EUR.',
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-003: should cut a rendered body over 500 characters with an ellipsis, and succeed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a notification whose body is the customer's note, as long as she wrote it
      const desktop = await startDesktopEngine(
        atelierNord([
          {
            ...TELL_OWNER,
            props: { title: 'New note from a customer', body: '{{trigger.data.note}}' },
          },
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)
      const note = Array.from(
        { length: 16 },
        (_, line) =>
          `Line ${String(line + 1)}: please deliver the oak table to the back entrance, after 2 pm.`
      ).join(' ')
      expect(note.length).toBeGreaterThan(900)

      // WHEN: her 900-character note comes in
      const run = await runComputerAutomation(api, 'invoice-paid', { note })

      // THEN: the desktop app received a body of at most 500 characters, ending with an ellipsis
      const shown = await desktop.waitForRequest('notify')
      const body = String(shown.args.body)
      expect(body.length).toBeLessThanOrEqual(500)
      expect(body.endsWith('…')).toBe(true)
      expect(note.startsWith(body.slice(0, -1).trimEnd())).toBe(true)
      expect(body.length).toBeGreaterThan(450)

      // AND: the step succeeded, and the desktop saw no request over its cap
      expect(run.status).toBe('completed')
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-004: should cut a rendered title over 100 characters with an ellipsis, and show the automation name for a title that renders empty',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: a notification whose title is the order's headline, as the shop wrote it
      const desktop = await startDesktopEngine(
        atelierNord([
          {
            ...TELL_OWNER,
            props: { title: '{{trigger.data.headline}}', body: 'Order {{trigger.data.number}}' },
          },
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)
      const headline =
        'Urgent: Maison Lefèvre asks for the oak table, the six chairs and the walnut sideboard before Friday noon'
      expect(headline.length).toBeGreaterThan(100)

      // WHEN: an order arrives with a 104-character headline
      const long = await runComputerAutomation(api, 'invoice-paid', { headline, number: '1042' })

      // THEN: the title shown holds at most 100 characters, ending with an ellipsis
      const first = await desktop.waitForRequest('notify')
      const title = String(first.args.title)
      expect(title.length).toBeLessThanOrEqual(100)
      expect(title.endsWith('…')).toBe(true)
      expect(headline.startsWith(title.slice(0, -1).trimEnd())).toBe(true)
      expect(long.status).toBe('completed')

      // WHEN: an order arrives with no headline at all
      const empty = await runComputerAutomation(api, 'invoice-paid', {
        headline: '',
        number: '1043',
      })

      // THEN: the title shown is the automation's name, and the step still succeeds
      const second = await desktop.waitForRequest((request) => request.id !== first.id)
      expect(second.args).toEqual({ title: 'invoice-paid', body: 'Order 1043' })
      expect(empty.status).toBe('completed')
      expect(desktop.violations()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-005: should refuse at validation a notify step with no title, or with a title written longer than 100 characters, naming the automation and the step',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: three configs: a notification with no title, one with a 113-character
      // written title, and the same step with a written title of 40 characters
      const noTitle = refusedAtelierNordApp('invoice-paid', [
        { ...TELL_OWNER, props: { body: 'Maison Lefèvre paid her invoice.' } },
      ])
      const longTitle = atelierNord([
        {
          ...TELL_OWNER,
          props: {
            title:
              'An invoice has just been paid by one of your customers this morning, open the app to see which one and how much',
          },
        },
      ])
      const control = atelierNord([
        { ...TELL_OWNER, props: { title: 'An invoice has been paid by a customer' } },
      ])
      expect(
        'An invoice has just been paid by one of your customers this morning, open the app to see which one and how much'
          .length
      ).toBeGreaterThan(100)

      // WHEN: each is validated
      const missing = await validateApp(noTitle)
      const tooLong = await validateApp(longTitle)
      const accepted = await validateApp(control)

      // THEN: the control is accepted
      expect(accepted.exitCode, accepted.text).toBe(0)

      // AND: the missing title is refused at the prop, under the automation's step
      expect(missing.exitCode).not.toBe(0)
      expect(missing.text).toContain('["automations"][0]["actions"][0]["props"]["title"]')

      // AND: the written title over 100 characters is refused, naming them and the limit
      expect(tooLong.exitCode).not.toBe(0)
      expect(tooLong.text).toContain('invoice-paid')
      expect(tooLong.text).toContain('tellOwner')
      expect(tooLong.text).toContain('100')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-006: should fail with computer_permission_denied, saying where to turn notifications back on, when the person turned them off',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner turned Sovrium's notifications off in her system settings
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        answer: () =>
          desktopAnswers.refuse(
            'computer_permission_denied',
            'computer_permission_denied: notifications from Sovrium are off; turn them on in System Settings > Notifications > Sovrium'
          ),
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an invoice is paid
      const run = await runComputerAutomation(api, 'invoice-paid', PAID_INVOICE)

      // THEN: the desktop app was asked, and refused
      await desktop.waitForRequest('notify')

      // AND: the step fails with the code first, and says where to turn them back on
      expect(run.status).toBe('failed')
      const error = String(run.step('tellOwner').error)
      expect(error.startsWith('computer_permission_denied')).toBe(true)
      expect(error).toContain('System Settings > Notifications > Sovrium')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-007: should fail with computer_rate_limited when the desktop app answers that the app reached its limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the desktop app shows the first notification, then answers that this app reached its limit
      let answered = 0
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        answer: () => {
          answered += 1
          return answered === 1
            ? desktopAnswers.ok
            : desktopAnswers.refuse(
                'computer_rate_limited',
                'computer_rate_limited: this app showed 10 notifications in the last minute'
              )
        },
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: two invoices are paid one after the other
      const first = await runComputerAutomation(api, 'invoice-paid', PAID_INVOICE)
      const second = await runComputerAutomation(api, 'invoice-paid', {
        ...PAID_INVOICE,
        number: 'F-2026-0143',
      })

      // THEN: the first was shown
      expect(first.status).toBe('completed')

      // AND: the second fails with the desktop's code first, its message passed on
      expect(second.status).toBe('failed')
      const error = String(second.step('tellOwner').error)
      expect(error.startsWith('computer_rate_limited')).toBe(true)
      expect(error).toContain('10 notifications in the last minute')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-008: should fail with computer_unsupported without the desktop app, with the family on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: the same app started on a server, the operator having turned computer access on
      await startServerWithSchema(atelierNord([TELL_OWNER]), {
        mode: 'spawn',
        env: { SOVRIUM_COMPUTER_ACCESS: 'on' },
      })
      await createAuthenticatedAdmin()

      // WHEN: an invoice is paid
      const run = await runComputerAutomation(request, 'invoice-paid', PAID_INVOICE)

      // THEN: the step fails computer_unsupported: there is no desktop app to show it
      expect(run.status).toBe('failed')
      expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-009: should fail with computer_unavailable with the family off, and keep the app running',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the owner switched computer access off for this app
      const desktop = await startDesktopEngine(atelierNord([TELL_OWNER]), {
        adminBootstrap: DESKTOP_OWNER,
        access: 'off',
      })
      const api = await ownerApi(playwright, desktop)

      // WHEN: an invoice is paid
      const run = await runComputerAutomation(api, 'invoice-paid', PAID_INVOICE)

      // THEN: the step fails computer_unavailable and the desktop app was never asked
      expect(run.status).toBe('failed')
      expect(String(run.step('tellOwner').error).startsWith('computer_unavailable')).toBe(true)
      expect(desktop.requests()).toEqual([])

      // AND: the app keeps serving
      const health = await api.get('/api/health')
      expect(health.ok()).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-010: should let an automation a public webhook starts template its title and body, and start',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startDesktopEngine, playwright }) => {
      // GIVEN: the notification of an automation anyone may start, through its public webhook
      const app = atelierNord([TELL_OWNER])
      const validated = await validateApp(app)
      expect(validated.exitCode, validated.text).toBe(0)
      const desktop = await startDesktopEngine(app, { adminBootstrap: DESKTOP_OWNER })

      // WHEN: the payment provider, signed in as nobody, posts a paid invoice
      const stranger = await playwright.request.newContext({ baseURL: desktop.url })
      await stranger.post('/api/automations/invoice-paid/webhook', { data: PAID_INVOICE })

      // THEN: the notification shows what the stranger sent, rendered
      const shown = await desktop.waitForRequest('notify')
      expect(shown.args).toEqual({
        title: 'Invoice F-2026-0142 paid',
        body: 'Maison Lefèvre paid 1250.00 EUR.',
      })
    }
  )

  // The file's ONE @regression: one step per criterion.
  test(
    'APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-REGRESSION: the owner is told on her computer, within the caps, and told why when she is not',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      startDesktopEngine,
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      playwright,
    }) => {
      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-005: a missing title, or a written title over 100 characters, is refused at validation', async () => {
        const missing = await validateApp(
          refusedAtelierNordApp('invoice-paid', [
            { ...TELL_OWNER, props: { body: 'Maison Lefèvre paid her invoice.' } },
          ])
        )
        expect(missing.exitCode).not.toBe(0)
        expect(missing.text).toContain('["props"]["title"]')
        const tooLong = await validateApp(
          atelierNord([
            {
              ...TELL_OWNER,
              props: {
                title:
                  'An invoice has just been paid by one of your customers this morning, open the app to see which one and how much',
              },
            },
          ])
        )
        expect(tooLong.exitCode).not.toBe(0)
        expect(tooLong.text).toContain('tellOwner')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-008: without the desktop app the step fails computer_unsupported', async () => {
        await startServerWithSchema(atelierNord([TELL_OWNER]), {
          mode: 'spawn',
          env: { SOVRIUM_COMPUTER_ACCESS: 'on' },
        })
        await createAuthenticatedAdmin()
        const run = await runComputerAutomation(request, 'invoice-paid', PAID_INVOICE)
        expect(String(run.step('tellOwner').error).startsWith('computer_unsupported')).toBe(true)
      })

      // One desktop engine serves every desktop criterion: its answer policy is changed per step
      const desktop = await startDesktopEngine(
        atelierNord([
          {
            name: 'label',
            type: 'data',
            operator: 'set',
            props: { fields: { customer: '{{trigger.data.customer}} ({{trigger.data.city}})' } },
          },
          {
            ...TELL_OWNER,
            props: {
              title: '{{trigger.data.headline}}',
              body: '{{steps.label.customer}} paid {{trigger.data.total}} EUR.{{trigger.data.note}}',
            },
          },
        ]),
        { adminBootstrap: DESKTOP_OWNER }
      )
      const api = await ownerApi(playwright, desktop)

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-001: the desktop app is asked once, and the step succeeds with shown', async () => {
        const run = await runComputerAutomation(api, 'invoice-paid', {
          ...PAID_INVOICE,
          city: 'Lyon',
          headline: 'Invoice F-2026-0142 paid',
          note: '',
        })
        expect(run.status).toBe('completed')
        expect(run.step('tellOwner').output).toEqual({ shown: true })
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-002: the title reads the trigger and the body an earlier step', async () => {
        const shown = await desktop.waitForRequest('notify')
        expect(shown.args).toEqual({
          title: 'Invoice F-2026-0142 paid',
          body: 'Maison Lefèvre (Lyon) paid 1250.00 EUR.',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-003 + APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-004: a long body and an empty title are cut or replaced, never refused', async () => {
        const before = desktop.requests().length
        const run = await runComputerAutomation(api, 'invoice-paid', {
          ...PAID_INVOICE,
          city: 'Lyon',
          headline: '',
          note: ' Please deliver the oak table to the back entrance, after 2 pm.'.repeat(12),
        })
        expect(run.status).toBe('completed')
        const shown = desktop.requests()[before]
        expect(shown?.args.title).toBe('invoice-paid')
        expect(String(shown?.args.body).length).toBeLessThanOrEqual(500)
        expect(String(shown?.args.body).endsWith('…')).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-006: a refused permission fails with its code and where to turn it on', async () => {
        desktop.setAnswer(() =>
          desktopAnswers.refuse(
            'computer_permission_denied',
            'computer_permission_denied: notifications from Sovrium are off; turn them on in System Settings > Notifications > Sovrium'
          )
        )
        const run = await runComputerAutomation(api, 'invoice-paid', {
          ...PAID_INVOICE,
          city: 'Lyon',
          headline: 'Invoice paid',
          note: '',
        })
        expect(String(run.step('tellOwner').error).startsWith('computer_permission_denied')).toBe(
          true
        )
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-007: the desktop app’s rate limit is passed on', async () => {
        desktop.setAnswer(() => desktopAnswers.refuse('computer_rate_limited'))
        const run = await runComputerAutomation(api, 'invoice-paid', {
          ...PAID_INVOICE,
          city: 'Lyon',
          headline: 'Invoice paid',
          note: '',
        })
        expect(String(run.step('tellOwner').error).startsWith('computer_rate_limited')).toBe(true)
        expect(desktop.violations()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-010: a stranger starts it through the public webhook', async () => {
        desktop.setAnswer(() => desktopAnswers.ok)
        const stranger = await playwright.request.newContext({ baseURL: desktop.url })
        await stranger.post('/api/automations/invoice-paid/webhook', {
          data: { ...PAID_INVOICE, city: 'Lyon', headline: 'Paid by a stranger', note: '' },
        })
        await desktop.waitForRequest((shown) => shown.args.title === 'Paid by a stranger')
      })

      await test.step('APP-AUTOMATION-ACTION-COMPUTER-NOTIFY-009: with the family off the step fails computer_unavailable and the app keeps serving', async () => {
        const off = await startDesktopEngine(atelierNord([TELL_OWNER]), {
          adminBootstrap: DESKTOP_OWNER,
          access: 'off',
        })
        const offApi = await ownerApi(playwright, off)
        const run = await runComputerAutomation(offApi, 'invoice-paid', PAID_INVOICE)
        expect(String(run.step('tellOwner').error).startsWith('computer_unavailable')).toBe(true)
        expect(off.requests()).toEqual([])
        expect((await offApi.get('/api/health')).ok()).toBe(true)
      })
    }
  )
})
