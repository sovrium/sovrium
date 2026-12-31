/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  PORTAL_SECRETS,
  browserApp,
  browserEnv,
  runBrowserAutomation,
  type BrowserRunResult,
} from '@/specs/fixtures/browser'
import {
  BROWSER_SITE_ACCOUNT,
  startBrowserSite,
  type BrowserSite,
} from '@/specs/fixtures/browser-site'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import type { AiTestRequest } from '@/specs/fixtures/ai'

/**
 * E2E Tests for browser self-healing — a model suggests another locator after
 * a miss, the run uses it once and reports it, and nothing writes the config
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-SELF-HEAL
 * Source: src/domain/models/app/automations/actions/browser/run.ts (selfHeal), steps.ts (heal)
 *
 * Every config here is written against the ORIGINAL declaration form; the spec
 * then switches the test site to a redesigned version (`setFormVersion`):
 * version 2 renames "Amount (EUR)" to "Amount due (EUR)", "Period" to
 * "Declaration period", and adds a "Contact email" field; version 3 also
 * renames "Submit declaration" to "Send declaration". The AI mock answers the
 * heal request with a locator as JSON, seeded on the locator that missed.
 * Server + Chrome only, as every browser spec.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** The heal request carries the locator that missed; this is its label. */
const MISSED_AMOUNT = 'Amount (EUR)'

/** What the model answers: the renamed field, by its new label. */
const AMOUNT_SUGGESTION = JSON.stringify({ label: 'Amount due (EUR)' })

/**
 * The declaration, written against the original form. The period is found by
 * its element id, which the redesign kept, so the only miss is the amount.
 */
const declarationSteps = (origin: string, amount = '1250.40') => [
  { do: 'goto', url: `${origin}/declarations/new` },
  { do: 'select', target: { selector: '#period' }, option: 'September 2026' },
  { do: 'fill', target: { label: MISSED_AMOUNT }, value: amount, timeoutMs: 3000 },
  { do: 'check', target: { label: 'I certify this declaration is accurate' } },
  {
    do: 'click',
    target: { role: 'button', name: 'Submit declaration' },
    irreversible: true,
    timeoutMs: 3000,
  },
  { do: 'assert', url: '/confirmation' },
]

/** The output's list of guesses, as the stories describe it. */
interface HealedEntry {
  readonly step: number
  readonly from: Readonly<Record<string, unknown>>
  readonly suggested: Readonly<Record<string, unknown>>
}

const healedOf = (run: BrowserRunResult): readonly HealedEntry[] =>
  ((run.output as { readonly healed?: readonly HealedEntry[] } | undefined)?.healed ??
    []) as readonly HealedEntry[]

/** Every chat request the model received, as one string, for "never sent" scans. */
const transcriptOf = (requests: readonly AiTestRequest[]): string => JSON.stringify(requests)

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-SELF-HEAL: Self-heal', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-001: With selfHeal, a field whose label the site renamed is found from the model suggestion, the run completes, and the site receives the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A run written against the original form, with selfHeal on, and a
      // model that answers with the renamed field
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)

      // WHEN: The site has renamed the amount field, and the automation runs
      site.setFormVersion(2)
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The run completed, the site received the amount in the renamed
      // field, and the model was asked exactly once
      expect(run.status, run.error).toBe('completed')
      expect(site.submissions()).toHaveLength(1)
      expect(site.submissions()[0]).toMatchObject({ period: '2026-09', amount: '1250.40' })
      expect(await ai.getChatRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-002: The run output lists each healed step under healed, with its position, the locator that missed and the locator suggested',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The same self-healing run, and the renamed form
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      site.setFormVersion(2)

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The output names the third step, what missed and what was used —
      // the line a developer would paste into the config
      expect(run.status, run.error).toBe('completed')
      expect(healedOf(run)).toEqual([
        { step: 3, from: { label: 'Amount (EUR)' }, suggested: { label: 'Amount due (EUR)' } },
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-003: The config file is byte for byte the same after a run that healed a step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ ai }) => {
      // GIVEN: An app started from a config file on disk, with a self-healing
      // run written against the original form
      const app = browserApp({
        'submit-declaration': {
          allowedHosts: [site.host],
          selfHeal: true,
          steps: declarationSteps(site.origin),
        },
      })
      const configPath = await createTempConfigFile(JSON.stringify(app, null, 2), 'json')
      const before = await readFile(configPath)
      const beforeMtime = (await stat(configPath)).mtimeMs
      const beforeFiles = await readdir(dirname(configPath))
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      site.setFormVersion(2)

      try {
        const server = await startCliWithConfigFile(configPath, {
          env: { ...browserEnv(), ...ai.getEnv() },
        })
        try {
          // WHEN: The run heals the renamed field and submits
          const response = await fetch(`${server.url}/api/automations/submit-declaration/webhook`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          expect([200, 202]).toContain(response.status)
          await expect.poll(() => site.submissions().length, { timeout: 30_000 }).toBe(1)

          // THEN: The config file has the same bytes and the same modification
          // time, and nothing was written beside it
          const after = await readFile(configPath)
          expect(createHash('sha256').update(after).digest('hex')).toBe(
            createHash('sha256').update(before).digest('hex')
          )
          expect((await stat(configPath)).mtimeMs).toBe(beforeMtime)
          expect(await readdir(dirname(configPath))).toEqual(beforeFiles)
          expect(after.toString('utf8')).toContain('"label": "Amount (EUR)"')
          expect(after.toString('utf8')).not.toContain('Amount due (EUR)')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-004: An irreversible click whose element is not found is never healed: the step fails, the model is not asked, and the site receives no submission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run, and a site that renamed BOTH the amount field
      // and the submit button
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      await ai.seedResponse(
        'Submit declaration',
        JSON.stringify({ role: 'button', name: 'Send declaration' })
      )
      site.setFormVersion(3)

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The amount was healed, but the irreversible click failed on its
      // own locator: the model was asked about the amount only, and nothing
      // was submitted
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Submit declaration')
      expect(site.submissions()).toEqual([])
      const requests = await ai.getChatRequests()
      expect(requests).toHaveLength(1)
      expect(transcriptOf(requests)).not.toContain('Submit declaration"')
      expect(healedOf(run).map((entry) => entry.step)).toEqual([3])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-005: A suggestion matching several elements, or an element of the wrong kind, is not used: the step fails naming the suggestion and the site receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: The renamed form, and a model whose first answer points at a
      // checkbox (no field to type into) and whose second matches every text
      // field on the page
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(
        MISSED_AMOUNT,
        JSON.stringify({ label: 'I certify this declaration is accurate' }),
        { once: true }
      )
      await ai.seedResponse(MISSED_AMOUNT, JSON.stringify({ role: 'textbox' }), { once: true })
      site.setFormVersion(2)

      // WHEN: The automation runs with the wrong-kind suggestion
      const wrongKind = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The suggestion was not used: the step failed naming it
      expect(wrongKind.status).toBe('failed')
      expect(wrongKind.error).toContain('I certify this declaration is accurate')
      expect(healedOf(wrongKind)).toEqual([])

      // WHEN: It runs again with the suggestion that matches several fields
      const ambiguous = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: That one is refused too, naming how many elements it matched
      expect(ambiguous.status).toBe('failed')
      expect(ambiguous.error).toMatch(/textbox/)
      expect(ambiguous.error).toMatch(/\d+ elements/)

      // AND: Neither run sent the site anything
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-006: A step with heal false fails on a miss as it would without selfHeal, and the model is not asked',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run whose amount step opts out
      const steps = declarationSteps(site.origin).map((step) =>
        step.do === 'fill' ? { ...step, heal: false } : step
      )
      await startServerWithSchema(
        browserApp({
          'submit-declaration': { allowedHosts: [site.host], selfHeal: true, steps },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      site.setFormVersion(2)

      // WHEN: The automation runs against the renamed form
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The step failed on its own locator, and no model was asked
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Amount (EUR)')
      expect(await ai.getChatRequests()).toEqual([])
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-007: heal true on an optional step or on an irreversible click fails validation when the app starts, naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A run asking to heal its irreversible submit
      const onIrreversible = browserApp({
        'submit-declaration': {
          allowedHosts: [site.host],
          steps: [
            { do: 'goto', url: `${site.origin}/declarations/new` },
            {
              do: 'click',
              label: 'Send the declaration',
              target: { role: 'button', name: 'Submit declaration' },
              irreversible: true,
              heal: true,
            },
          ],
        },
      })

      // WHEN: The app starts
      // THEN: It refuses, naming the automation and the step
      await expect(startServerWithSchema(onIrreversible, { env: browserEnv() })).rejects.toThrow(
        /submit-declaration[\s\S]*Send the declaration[\s\S]*irreversible/
      )

      // GIVEN: A run asking to heal an optional step
      const onOptional = browserApp({
        'sign-in': {
          allowedHosts: [site.host],
          steps: [
            { do: 'goto', url: `${site.origin}/login` },
            {
              do: 'fill',
              label: 'Type the email',
              target: { label: 'Email' },
              value: '$env.PORTAL_EMAIL',
              optional: true,
              heal: true,
            },
          ],
        },
      })

      // WHEN: The app starts
      // THEN: It refuses, naming that step too
      await expect(startServerWithSchema(onOptional, { env: browserEnv() })).rejects.toThrow(
        /sign-in[\s\S]*Type the email[\s\S]*optional/
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-008: With no AI provider configured, a miss fails as it would without selfHeal, and the failure says no suggestion could be asked for',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A self-healing run on an app with no AI provider at all
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: { ...browserEnv(), AI_PROVIDER: '' } }
      )
      await createAuthenticatedAdmin()
      site.setFormVersion(2)

      // WHEN: The automation runs against the renamed form
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The step failed on its locator, saying why no suggestion was used
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Amount (EUR)')
      expect(run.error).toMatch(/no suggestion/i)
      expect(run.error).toContain('AI_PROVIDER')
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-009: The model receives what the page shows as page content, outside its instructions, and never a value typed from env',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run that first types the account email from the
      // environment into the new contact field, then misses the amount
      const [goto, ...rest] = declarationSteps(site.origin)
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: [
              goto,
              { do: 'fill', target: { label: 'Contact email' }, value: '$env.PORTAL_EMAIL' },
              ...rest,
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      site.setFormVersion(2)

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The email reached the site (the positive control)…
      expect(run.status, run.error).toBe('completed')
      expect(site.submissions()[0]?.contact).toBe(BROWSER_SITE_ACCOUNT.email)

      // …the model saw the page — outside its system instructions…
      const [heal] = await ai.getChatRequests()
      expect(heal).toBeDefined()
      expect(heal?.systemPrompt ?? '').not.toContain('Amount due (EUR)')
      expect(
        (heal?.messages ?? []).some(
          (message) => message.role !== 'system' && message.content.includes('Amount due (EUR)')
        )
      ).toBe(true)

      // …and never the email typed from the environment
      expect(transcriptOf(await ai.getRequests())).not.toContain(BROWSER_SITE_ACCOUNT.email)
    }
  )

  // The test-site page `/settings/api`: an "Authorization" field and a "Key
  // name" field; once the Authorization value changes, the page shows the token
  // after "Bearer " alone under "Token saved".
  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-010: A secret from env the page shows again as text, alone or out of the longer value it was typed in, reads *** in the page the model is sent to suggest a locator',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run that types an Authorization value holding the
      // portal password from the environment, leaves the field (so the page
      // shows the token alone), then misses the key name field by an old label
      await startServerWithSchema(
        browserApp({
          'save-api-key': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: [
              { do: 'goto', url: `${site.origin}/settings/api` },
              {
                do: 'fill',
                target: { label: 'Authorization' },
                value: 'Bearer {{$env.PORTAL_PASSWORD}}',
              },
              { do: 'press', key: 'Tab', target: { label: 'Authorization' } },
              {
                do: 'fill',
                target: { label: 'API key name' },
                value: 'Invoice export',
                timeoutMs: 3000,
              },
            ],
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse('API key name', JSON.stringify({ label: 'Key name' }))

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'save-api-key')

      // THEN: The run healed the key name field and completed, and the model
      // was sent the page with the token line on it (the controls: the page
      // was read after the token was shown, and an ordinary label reads as is)
      expect(run.status, run.error).toBe('completed')
      expect(healedOf(run)).toEqual([
        { step: 4, from: { label: 'API key name' }, suggested: { label: 'Key name' } },
      ])
      const transcript = transcriptOf(await ai.getRequests())
      expect(transcript).toContain('Token saved')
      expect(transcript).toContain('Key name')

      // AND: The password appears nowhere in what the model was sent: not in
      // the field it was typed into, nor in the token shown alone
      expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.password)
    }
  )

  // The test-site page `/settings/api`: an "Authorization" field and a "Key
  // name" field. The AI mock answers the heal request with a label holding
  // the four-digit code the run typed on the page.
  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-011: A suggested locator holding a value typed from env on the page is not tried: the step fails with its own error, and the run records neither the suggestion nor the value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run that types a four-digit access code from the
      // environment, then misses the key name field by an old label, and a
      // model that answers with a label holding the code
      const accessCode = '7342'
      await startServerWithSchema(
        browserApp(
          {
            'save-api-key': {
              allowedHosts: [site.host],
              selfHeal: true,
              steps: [
                { do: 'goto', url: `${site.origin}/settings/api` },
                { do: 'fill', target: { label: 'Authorization' }, value: '$env.ACCESS_CODE' },
                {
                  do: 'fill',
                  target: { label: 'API key name' },
                  value: 'Invoice export',
                  timeoutMs: 3000,
                },
              ],
            },
          },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'ACCESS_CODE'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, ACCESS_CODE: accessCode } }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse('API key name', JSON.stringify({ label: `Key ${accessCode}` }))

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'save-api-key')

      // THEN: The model was asked (the control), and the step failed with its
      // own miss, naming the label it was written with
      expect((await ai.getRequests()).length).toBeGreaterThan(0)
      expect(run.status).toBe('failed')
      expect(run.error).toContain('API key name')

      // AND: The suggestion was not used, and the run records neither it nor
      // the code
      expect(healedOf(run)).toEqual([])
      expect(run.error).not.toContain(`Key ${accessCode}`)
      expect(run.error).not.toContain(accessCode)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-012: A fill typing a value from env is never healed: on a miss the step fails on its own locator, the model is not asked, and the site receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run whose declared amount comes from the
      // environment, written against the original form
      const steps = declarationSteps(site.origin, '$env.DECLARED_AMOUNT')
      await startServerWithSchema(
        browserApp(
          { 'submit-declaration': { allowedHosts: [site.host], selfHeal: true, steps } },
          {
            env: [...Object.keys(PORTAL_SECRETS), 'DECLARED_AMOUNT'].map((key) => ({
              key,
              required: false,
            })),
          }
        ),
        { env: { ...browserEnv(), ...PORTAL_SECRETS, DECLARED_AMOUNT: '1250.40' } }
      )
      await createAuthenticatedAdmin()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)

      // WHEN: The automation runs against the original form (the control)
      const control = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The amount was typed and the declaration received
      expect(control.status, control.error).toBe('completed')
      expect(site.submissions()).toHaveLength(1)

      // WHEN: The site renames the amount field and the automation runs again
      site.setFormVersion(2)
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The step failed on its own locator and no model was asked
      expect(run.status).toBe('failed')
      expect(run.error).toContain('Amount (EUR)')
      expect(healedOf(run)).toEqual([])
      expect(await ai.getChatRequests()).toEqual([])

      // AND: The site received no second declaration
      expect(site.submissions()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-013: A suggestion naming the element by a CSS selector is not used: the step fails with its own error and the site receives nothing, while a suggestion by label is used',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A self-healing run written against the original form, on a site
      // that renamed the amount field, and a model that answers with a CSS
      // selector naming the renamed field
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      site.setFormVersion(2)
      await ai.seedResponse(MISSED_AMOUNT, JSON.stringify({ selector: 'input[name="amount"]' }))

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: The model was asked once (the control), and the step failed on
      // its own locator without using the selector
      expect(await ai.getChatRequests()).toHaveLength(1)
      expect(run.status).toBe('failed')
      expect(run.error).toContain(MISSED_AMOUNT)
      expect(healedOf(run)).toEqual([])
      expect(site.submissions()).toEqual([])

      // WHEN: The model answers with the field's new label instead
      await ai.reset()
      await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
      const healed = await runBrowserAutomation(request, 'submit-declaration')

      // THEN: That suggestion was used and the declaration received
      expect(healed.status, healed.error).toBe('completed')
      expect(site.submissions()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-HEAL-REGRESSION: A developer run survives a renamed field on the site, reports the guess, and leaves its config and the submit button untouched',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-007: heal true on an irreversible click is refused at start', async () => {
        const refused = browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/declarations/new` },
              {
                do: 'click',
                label: 'Send the declaration',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
                heal: true,
              },
            ],
          },
        })
        await expect(startServerWithSchema(refused, { env: browserEnv() })).rejects.toThrow(
          /Send the declaration[\s\S]*irreversible/
        )
      })

      const [goto, ...rest] = declarationSteps(site.origin)
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: [
              goto,
              {
                do: 'fill',
                target: { label: 'Contact email' },
                value: '$env.PORTAL_EMAIL',
                optional: true,
                timeoutMs: 2000,
              },
              ...rest,
            ],
          },
          'env-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin, '$env.PORTAL_EMAIL'),
          },
          'strict-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin).map((step) =>
              step.do === 'fill' ? { ...step, heal: false } : step
            ),
          },
        }),
        { env: { ...browserEnv(), ...PORTAL_SECRETS } }
      )
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-006: heal false opts a step out', async () => {
        await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION, { once: true })
        site.setFormVersion(2)
        const run = await runBrowserAutomation(request, 'strict-declaration')
        expect(run.status).toBe('failed')
        expect(await ai.getChatRequests()).toEqual([])
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-012: a fill typing a value from env is never healed', async () => {
        await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION, { once: true })
        site.setFormVersion(2)
        const submissionsBefore = site.submissions().length
        const run = await runBrowserAutomation(request, 'env-declaration')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Amount (EUR)')
        expect(healedOf(run)).toEqual([])
        expect(await ai.getChatRequests()).toEqual([])
        expect(site.submissions()).toHaveLength(submissionsBefore)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-013: a suggestion naming a CSS selector is not used', async () => {
        await ai.seedResponse(MISSED_AMOUNT, JSON.stringify({ selector: 'input[name="amount"]' }), {
          once: true,
        })
        site.setFormVersion(2)
        const submissionsBefore = site.submissions().length
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(await ai.getChatRequests()).toHaveLength(1)
        expect(run.status).toBe('failed')
        expect(run.error).toContain(MISSED_AMOUNT)
        expect(healedOf(run)).toEqual([])
        expect(site.submissions()).toHaveLength(submissionsBefore)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-005: a suggestion of the wrong kind is not used', async () => {
        await ai.seedResponse(
          MISSED_AMOUNT,
          JSON.stringify({ label: 'I certify this declaration is accurate' }),
          { once: true }
        )
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('I certify this declaration is accurate')
        expect(site.submissions()).toEqual([])
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-004: an irreversible click is never healed', async () => {
        await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION, { once: true })
        site.setFormVersion(3)
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(run.status).toBe('failed')
        expect(run.error).toContain('Submit declaration')
        expect(await ai.getChatRequests()).toHaveLength(1)
        expect(site.submissions()).toEqual([])
        await ai.reset()
      })

      let healedRun: BrowserRunResult | undefined

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-001: the renamed field is found and the value submitted', async () => {
        await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION, { once: true })
        site.setFormVersion(2)
        healedRun = await runBrowserAutomation(request, 'submit-declaration')
        expect(healedRun.status, healedRun.error).toBe('completed')
        expect(site.submissions()).toHaveLength(1)
        expect(site.submissions()[0]).toMatchObject({ amount: '1250.40' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-002: the output lists the guess', async () => {
        expect(healedRun && healedOf(healedRun)).toEqual([
          { step: 4, from: { label: 'Amount (EUR)' }, suggested: { label: 'Amount due (EUR)' } },
        ])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-009: the model saw the page as content, never the email', async () => {
        const [heal] = await ai.getChatRequests()
        expect(heal?.systemPrompt ?? '').not.toContain('Amount due (EUR)')
        expect(transcriptOf(await ai.getRequests())).not.toContain(BROWSER_SITE_ACCOUNT.email)
        await ai.reset()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-003: the config file is untouched by a healed run', async () => {
        const app = browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin, '990.00'),
          },
        })
        const configPath = await createTempConfigFile(JSON.stringify(app, null, 2), 'json')
        const before = await readFile(configPath)
        await ai.seedResponse(MISSED_AMOUNT, AMOUNT_SUGGESTION)
        site.setFormVersion(2)
        try {
          const server = await startCliWithConfigFile(configPath, {
            env: { ...browserEnv(), ...ai.getEnv() },
          })
          try {
            const submitted = site.submissions().length
            const response = await fetch(
              `${server.url}/api/automations/submit-declaration/webhook`,
              { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
            )
            expect([200, 202]).toContain(response.status)
            await expect
              .poll(() => site.submissions().length, { timeout: 30_000 })
              .toBe(submitted + 1)
            expect((await readFile(configPath)).equals(before)).toBe(true)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-008: with no AI provider a miss fails the step', async () => {
        const noAi = browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            selfHeal: true,
            steps: declarationSteps(site.origin),
          },
        })
        await startServerWithSchema(noAi, { env: { ...browserEnv(), AI_PROVIDER: '' } })
        await createAuthenticatedAdmin()
        const run = await runBrowserAutomation(request, 'submit-declaration')
        expect(run.status).toBe('failed')
        expect(run.error).toMatch(/no suggestion/i)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-010: a secret shown again as text reads *** in the heal request', async () => {
        await startServerWithSchema(
          browserApp(
            {
              'save-api-key': {
                allowedHosts: [site.host],
                selfHeal: true,
                steps: [
                  { do: 'goto', url: `${site.origin}/settings/api` },
                  {
                    do: 'fill',
                    target: { label: 'Authorization' },
                    value: 'Bearer {{$env.PORTAL_PASSWORD}}',
                  },
                  { do: 'press', key: 'Tab', target: { label: 'Authorization' } },
                  {
                    do: 'fill',
                    target: { label: 'API key name' },
                    value: 'Invoice export',
                    timeoutMs: 3000,
                  },
                ],
              },
              'save-api-code': {
                allowedHosts: [site.host],
                selfHeal: true,
                steps: [
                  { do: 'goto', url: `${site.origin}/settings/api` },
                  { do: 'fill', target: { label: 'Authorization' }, value: '$env.ACCESS_CODE' },
                  {
                    do: 'fill',
                    target: { label: 'API key name' },
                    value: 'Invoice export',
                    timeoutMs: 3000,
                  },
                ],
              },
            },
            {
              env: [...Object.keys(PORTAL_SECRETS), 'ACCESS_CODE'].map((key) => ({
                key,
                required: false,
              })),
            }
          ),
          {
            env: { ...browserEnv(), ...PORTAL_SECRETS, ACCESS_CODE: '7342' },
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        await ai.reset()
        await ai.seedResponse('API key name', JSON.stringify({ label: 'Key name' }))
        const run = await runBrowserAutomation(request, 'save-api-key')
        expect(run.status, run.error).toBe('completed')
        expect(healedOf(run)).toEqual([
          { step: 4, from: { label: 'API key name' }, suggested: { label: 'Key name' } },
        ])
        const transcript = transcriptOf(await ai.getRequests())
        expect(transcript).toContain('Token saved')
        expect(transcript).toContain('Key name')
        expect(transcript).not.toContain(BROWSER_SITE_ACCOUNT.password)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-HEAL-011: a suggestion holding a typed code is not tried', async () => {
        await ai.reset()
        await ai.seedResponse('API key name', JSON.stringify({ label: 'Key 7342' }))
        const run = await runBrowserAutomation(request, 'save-api-code')
        expect((await ai.getRequests()).length).toBeGreaterThan(0)
        expect(run.status).toBe('failed')
        expect(run.error).toContain('API key name')
        expect(healedOf(run)).toEqual([])
        expect(run.error).not.toContain('7342')
      })
    }
  )
})
