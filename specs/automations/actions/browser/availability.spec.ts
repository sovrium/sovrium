/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  BROWSER_OFF,
  BROWSER_RUN_REQUEST_TIMEOUT_MS,
  BROWSER_STEP,
  BROWSER_UNSET,
  browserApp,
  browserEnv,
  runBrowserAutomation,
} from '@/specs/fixtures/browser'
import { startBrowserSite, type BrowserSite } from '@/specs/fixtures/browser-site'
import { captureCliOutput, cleanupTempConfigFile, createTempConfigFile } from '@/specs/fixtures/cli'
import { rendererEnv } from '@/specs/fixtures/documents'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for browser availability — the operator's switch, the start-up
 * conflicts with the document renderer, the refusal codes, and one browser
 * session at a time
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-005
 * Source: src/domain/models/app/automations/actions/browser/ (config);
 *         the BROWSER_* variables (ADR-043 D1, D2, D4, D10)
 *
 * Server + Chrome only. `BROWSER_BACKEND=auto` on the macOS desktop app
 * (an installed Chrome or Edge first, WebKit otherwise), the WebKit guard and
 * Windows are checked by hand before a release, never claimed here.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
})

/** One harmless browser automation: open the declaration form. */
const openForm = (site: BrowserSite) =>
  browserApp({
    'open-form': {
      allowedHosts: [site.host],
      steps: [{ do: 'goto', url: `${site.origin}/declarations/new` }],
    },
  })

/** The text of a boot refusal, or '' when the server started. */
const bootRefusal = async (start: Promise<unknown>): Promise<string> =>
  start.then(
    () => '',
    (error: unknown) => String(error instanceof Error ? error.message : error)
  )

/**
 * Boot the app once per environment, all at the same time, through
 * `sovrium start`, and return each boot's output once its process exits. A
 * boot refused at start-up exits within a second or two; one that starts
 * instead is stopped after ten seconds and its output — with no refusal in
 * it — is returned, so the assertion names what was missing.
 */
const bootRefusalsAtOnce = async <Name extends string>(
  app: AppEncoded,
  envs: Readonly<Record<Name, Readonly<Record<string, string>>>>
): Promise<Readonly<Record<Name, string>>> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const entries = await Promise.all(
      (Object.entries(envs) as [Name, Readonly<Record<string, string>>][]).map(
        async ([name, env]) => {
          const { output, exitCode } = await captureCliOutput(configPath, {
            env: { PORT: '0', ...env },
          })
          expect(
            exitCode !== null && exitCode !== 0,
            `the "${name}" boot was not refused (exit ${String(exitCode)}):\n${output}`
          ).toBe(true)
          return [name, output] as const
        }
      )
    )
    return Object.fromEntries(entries) as Record<Name, string>
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-005: Availability', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-001: With no browser variable set, the app starts and validates; a browser step fails with browser_unavailable naming BROWSER_PROVIDER',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server with no BROWSER_* variable at all — the default on a server
      await startServerWithSchema(openForm(site), { env: BROWSER_UNSET })
      await createAuthenticatedAdmin()

      // WHEN: The browser automation runs
      const run = await runBrowserAutomation(request, 'open-form')

      // THEN: The step fails with browser_unavailable, naming the variable to set
      expect(run.status).toBe('failed')
      expect(run.error).toContain('browser_unavailable')
      expect(run.error).toContain('BROWSER_PROVIDER')

      // AND: No browser went anywhere
      expect(site.siteHits()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-002: BROWSER_PROVIDER=off refuses every browser step the same way, and the site receives no request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server where the operator switched the browser off, a
      // browser path being set all the same
      await startServerWithSchema(openForm(site), {
        env: { ...browserEnv(), ...BROWSER_OFF },
      })
      await createAuthenticatedAdmin()

      // WHEN: The browser automation runs
      const run = await runBrowserAutomation(request, 'open-form')

      // THEN: It is refused with browser_unavailable, and the site saw nothing
      expect(run.status).toBe('failed')
      expect(run.error).toContain('browser_unavailable')
      expect(site.siteHits()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-003: A local browser path and a remote browser address set together refuse to start with browser_config_conflict, naming both variables',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Both a local Chrome and a remote browser address
      const env = { ...browserEnv(), BROWSER_CDP_URL: 'http://127.0.0.1:9222' }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses, naming the conflict and both variables
      expect(refusal).toContain('browser_config_conflict')
      expect(refusal).toContain('BROWSER_CHROME_PATH')
      expect(refusal).toContain('BROWSER_CDP_URL')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-004: A browser path different from the document renderer refuses to start with browser_config_conflict, naming both variables',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: The renderer pointed at one executable and the browser at another
      const env = {
        ...rendererEnv(),
        RENDERER_CHROME_PATH: process.execPath,
        ...browserEnv(),
      }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses, naming both variables
      expect(refusal).toContain('browser_config_conflict')
      expect(refusal).toContain('BROWSER_CHROME_PATH')
      expect(refusal).toContain('RENDERER_CHROME_PATH')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-005: A remote browser address different from the document renderer refuses to start with browser_config_conflict, naming both variables',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two different remote browsers, one for each
      const env = {
        RENDERER_PROVIDER: 'webview',
        RENDERER_CDP_URL: 'http://127.0.0.1:9333',
        BROWSER_PROVIDER: 'webview',
        BROWSER_BACKEND: 'chrome',
        BROWSER_CHROME_PATH: '',
        BROWSER_CDP_URL: 'http://127.0.0.1:9222',
      }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses, naming both variables
      expect(refusal).toContain('browser_config_conflict')
      expect(refusal).toContain('BROWSER_CDP_URL')
      expect(refusal).toContain('RENDERER_CDP_URL')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-006: The browser without its sandbox while the document renderer keeps it, or the reverse, refuses to start with browser_config_conflict',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: One Chrome for both, the browser asking for no sandbox and the
      // renderer keeping it
      const env = {
        ...rendererEnv(),
        ...browserEnv(),
        RENDERER_CHROME_PATH: chromium.executablePath(),
        RENDERER_NO_SANDBOX: '',
        BROWSER_NO_SANDBOX: '1',
      }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses, naming both sandbox variables
      expect(refusal).toContain('browser_config_conflict')
      expect(refusal).toContain('BROWSER_NO_SANDBOX')
      expect(refusal).toContain('RENDERER_NO_SANDBOX')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-007: BROWSER_CONCURRENCY above 1 with Chrome refuses to start with browser_config_conflict',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two browser sessions at once asked for, on Chrome
      const env = { ...browserEnv(), BROWSER_CONCURRENCY: '2' }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses, naming the variable
      expect(refusal).toContain('browser_config_conflict')
      expect(refusal).toContain('BROWSER_CONCURRENCY')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-008: Asking for the WebKit browser on a server refuses to start with browser_backend_refused, naming BROWSER_BACKEND',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: WebKit asked for, outside the desktop app
      const env = {
        ...BROWSER_UNSET,
        BROWSER_PROVIDER: 'webview',
        BROWSER_BACKEND: 'webkit',
        SOVRIUM_INSTALL_METHOD: '',
      }

      // WHEN: The app starts
      const refusal = await bootRefusal(startServerWithSchema(openForm(site), { env }))

      // THEN: It refuses with browser_backend_refused, naming the variable
      expect(refusal).toContain('browser_backend_refused')
      expect(refusal).toContain('BROWSER_BACKEND')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-009: A browser that closes as it starts fails the step with browser_launch_failed and a hint about the sandbox',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A "browser" executable that exits the moment it is started
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-dead-chrome-'))
      const deadChrome = join(dir, 'chrome')
      await writeFile(deadChrome, '#!/bin/sh\nexit 1\n')
      await chmod(deadChrome, 0o755)
      try {
        await startServerWithSchema(openForm(site), {
          env: { ...browserEnv(), BROWSER_CHROME_PATH: deadChrome },
        })
        await createAuthenticatedAdmin()

        // WHEN: The browser automation runs
        const run = await runBrowserAutomation(request, 'open-form')

        // THEN: The step fails with browser_launch_failed and the sandbox hint
        expect(run.status).toBe('failed')
        expect(run.error).toContain('browser_launch_failed')
        expect(run.error).toContain('BROWSER_NO_SANDBOX')
        expect(site.siteHits()).toEqual([])
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-010: A second browser run waits for the first to finish, and both complete',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that keeps its page busy for 1.5 s
      await startServerWithSchema(
        browserApp({
          'long-task': {
            allowedHosts: [site.host],
            steps: [
              { do: 'goto', url: `${site.origin}/hold?ms=1500` },
              { do: 'waitFor', target: { text: 'Done' }, timeoutMs: 10_000 },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: It is started twice at the same moment
      const [first, second] = await Promise.all([
        runBrowserAutomation(request, 'long-task'),
        runBrowserAutomation(request, 'long-task'),
      ])

      // THEN: Both complete, and the site never had both visits open at once
      expect(first.status).toBe('completed')
      expect(second.status).toBe('completed')
      expect(site.siteHits().filter((hit) => hit.startsWith('GET /hold'))).toHaveLength(2)
      expect(site.maxConcurrentVisits()).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-011: An HTML document renders while a browser run is open in the same process, and both succeed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: One Chrome for both the browser and the document renderer, a
      // browser automation that stays on a page for 3 s, and an invoice render
      await startServerWithSchema(
        browserApp({}, {
          automations: [
            {
              name: 'long-task',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: BROWSER_STEP,
                  type: 'browser',
                  operator: 'run',
                  props: {
                    allowedHosts: [site.host],
                    steps: [
                      { do: 'goto', url: `${site.origin}/hold?ms=3000` },
                      { do: 'waitFor', target: { text: 'Done' }, timeoutMs: 10_000 },
                    ],
                  },
                },
              ],
            },
            {
              name: 'issue-invoice',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'render',
                  type: 'document',
                  operator: 'generatePdf',
                  props: {
                    template: { inline: '<h1>Invoice {{invoice.number}}</h1>' },
                    data: { invoice: '{{trigger.data}}' },
                    output: { filename: 'invoice.pdf' },
                  },
                },
                respondWithStepOutput('{{steps.render}}'),
              ],
            },
          ],
        } as never),
        {
          env: {
            ...rendererEnv(),
            ...browserEnv(),
            RENDERER_CHROME_PATH: chromium.executablePath(),
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: The browser run starts, and an invoice is rendered while its page is open
      const browsing = runBrowserAutomation(request, 'long-task')
      await expect.poll(() => site.siteHits().some((hit) => hit.startsWith('GET /hold'))).toBe(true)
      const rendered = await request.post('/api/automations/issue-invoice/webhook', {
        data: { number: 'INV-2026-0042' },
        timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS,
      })

      // THEN: The render succeeded during the browser run…
      expect(rendered.status()).toBe(200)
      const { output } = (await rendered.json()) as { output: { contentType: string } }
      expect(output.contentType).toBe('application/pdf')

      // AND: …and the browser run completed too
      expect((await browsing).status).toBe('completed')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test: the start-up refusals first, then a reboot per operator posture
  // (unset, off, a dead browser, and the working one shared with the renderer).
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-REGRESSION: An operator turns the browser on, runs an automation that uses it, and finds a misconfiguration refused when the app starts',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const app = openForm(site)

      // The six refusals are pure start-up checks: each boot is refused
      // before a port or a database is opened, so they are run at once,
      // straight through `sovrium start`, rather than one server after another.
      let refusals: Readonly<Record<string, string>> = {}

      await test.step('Setup: start the app under each misconfiguration at once', async () => {
        refusals = await bootRefusalsAtOnce(app, {
          pathAndRemote: { ...browserEnv(), BROWSER_CDP_URL: 'http://127.0.0.1:9222' },
          pathUnlikeRenderer: {
            ...rendererEnv(),
            RENDERER_CHROME_PATH: process.execPath,
            ...browserEnv(),
          },
          remoteUnlikeRenderer: {
            RENDERER_PROVIDER: 'webview',
            RENDERER_CDP_URL: 'http://127.0.0.1:9333',
            BROWSER_PROVIDER: 'webview',
            BROWSER_BACKEND: 'chrome',
            BROWSER_CHROME_PATH: '',
            BROWSER_CDP_URL: 'http://127.0.0.1:9222',
          },
          sandboxesDisagree: {
            ...rendererEnv(),
            ...browserEnv(),
            RENDERER_CHROME_PATH: chromium.executablePath(),
            RENDERER_NO_SANDBOX: '',
            BROWSER_NO_SANDBOX: '1',
          },
          concurrencyOnChrome: { ...browserEnv(), BROWSER_CONCURRENCY: '2' },
          webkitOnServer: {
            ...BROWSER_UNSET,
            BROWSER_PROVIDER: 'webview',
            BROWSER_BACKEND: 'webkit',
            SOVRIUM_INSTALL_METHOD: '',
          },
        })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-003: path and remote address together are refused', async () => {
        expect(refusals.pathAndRemote).toContain('browser_config_conflict')
        expect(refusals.pathAndRemote).toContain('BROWSER_CDP_URL')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-004: a path unlike the renderer is refused', async () => {
        expect(refusals.pathUnlikeRenderer).toContain('RENDERER_CHROME_PATH')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-005: a remote address unlike the renderer is refused', async () => {
        expect(refusals.remoteUnlikeRenderer).toContain('RENDERER_CDP_URL')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-006: sandboxes that disagree are refused', async () => {
        expect(refusals.sandboxesDisagree).toContain('RENDERER_NO_SANDBOX')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-007: concurrency above 1 on Chrome is refused', async () => {
        expect(refusals.concurrencyOnChrome).toContain('BROWSER_CONCURRENCY')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-008: WebKit on a server is refused', async () => {
        expect(refusals.webkitOnServer).toContain('browser_backend_refused')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-001: nothing set means browser_unavailable', async () => {
        await startServerWithSchema(app, { env: BROWSER_UNSET })
        await createAuthenticatedAdmin()
        const run = await runBrowserAutomation(request, 'open-form')
        expect(run.error).toContain('browser_unavailable')
        expect(run.error).toContain('BROWSER_PROVIDER')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-002: off refuses every step', async () => {
        await startServerWithSchema(app, {
          env: { ...browserEnv(), ...BROWSER_OFF },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        expect((await runBrowserAutomation(request, 'open-form')).error).toContain(
          'browser_unavailable'
        )
        expect(site.siteHits()).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-009: a browser dying at start is reported', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-dead-chrome-'))
        const deadChrome = join(dir, 'chrome')
        await writeFile(deadChrome, '#!/bin/sh\nexit 1\n')
        await chmod(deadChrome, 0o755)
        try {
          await startServerWithSchema(app, {
            env: { ...browserEnv(), BROWSER_CHROME_PATH: deadChrome },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const run = await runBrowserAutomation(request, 'open-form')
          expect(run.error).toContain('browser_launch_failed')
          expect(run.error).toContain('BROWSER_NO_SANDBOX')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('Setup: the browser on, sharing Chrome with the renderer', async () => {
        await startServerWithSchema(
          browserApp({}, {
            automations: [
              {
                name: 'long-task',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: BROWSER_STEP,
                    type: 'browser',
                    operator: 'run',
                    props: {
                      allowedHosts: [site.host],
                      steps: [
                        { do: 'goto', url: `${site.origin}/hold?ms=3000` },
                        { do: 'waitFor', target: { text: 'Done' }, timeoutMs: 10_000 },
                      ],
                    },
                  },
                ],
              },
              {
                name: 'issue-invoice',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'render',
                    type: 'document',
                    operator: 'generatePdf',
                    props: {
                      template: { inline: '<h1>Invoice {{invoice.number}}</h1>' },
                      data: { invoice: '{{trigger.data}}' },
                      output: { filename: 'invoice.pdf' },
                    },
                  },
                  respondWithStepOutput('{{steps.render}}'),
                ],
              },
            ],
          } as never),
          {
            env: {
              ...rendererEnv(),
              ...browserEnv(),
              RENDERER_CHROME_PATH: chromium.executablePath(),
            },
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-011: a render during a browser run succeeds', async () => {
        const browsing = runBrowserAutomation(request, 'long-task')
        await expect
          .poll(() => site.siteHits().some((hit) => hit.startsWith('GET /hold')))
          .toBe(true)
        const rendered = await request.post('/api/automations/issue-invoice/webhook', {
          data: { number: 'INV-2026-0042' },
          timeout: BROWSER_RUN_REQUEST_TIMEOUT_MS,
        })
        expect(rendered.status()).toBe(200)
        expect((await browsing).status).toBe('completed')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-010: a second run waits for the first', async () => {
        const [first, second] = await Promise.all([
          runBrowserAutomation(request, 'long-task'),
          runBrowserAutomation(request, 'long-task'),
        ])
        expect(first.status).toBe('completed')
        expect(second.status).toBe('completed')
        expect(site.maxConcurrentVisits()).toBe(1)
      })
    }
  )
})
