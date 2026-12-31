/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  IRIS,
  KOFI,
  SURVEY,
  createRecord,
  removeResponses,
  responseFields,
  scaffoldNotes,
  signIn,
  startReceiver,
  useSeededTemplate,
} from './northlight'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: integrations and the API (area INT)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-009)
 * Rows: docs/user-stories/template-apps/survey/stories.md, INT-01 to INT-06
 *
 * Every criterion asserts what the template does, and the regression replays them all. INT-05 (the
 * ready-made connector catalogue) is out of scope by product design. The app boots with
 * RESEARCH_WEBHOOK_URL pointing at a local receiver.
 */

const hook: { receiver: Awaited<ReturnType<typeof startReceiver>> | undefined } = {
  receiver: undefined,
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-069 — INT-02 */
async function expectResponsesApi(browser: Browser, url: string): Promise<void> {
  // Kofi, a member, makes his own API key on the Account page, named Notebook
  const context = await browser.newContext()
  const made: { key: string } = { key: '' }
  try {
    const page = await context.newPage()
    await signIn(page, url, KOFI)
    await page.goto(`${url}/account`)
    await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible()
    const keys = page.getByRole('region', { name: 'API keys' })
    await waitForIslandReady(page, '[aria-label="API keys"] [data-island="auth-form"]')
    await keys.getByLabel('Name', { exact: true }).fill('Notebook')
    await keys.getByRole('button', { name: 'Make an API key' }).click()
    // The key is shown to him once, on the screen
    const secret = page.getByTestId('api-key-secret')
    await expect(secret).toBeVisible()
    made.key = (await secret.innerText()).trim()
    expect(made.key.length).toBeGreaterThan(20)
    await page.getByRole('checkbox', { name: 'I have copied this key' }).check()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.goto(`${url}/account`)
    await expect(page.getByTestId('api-key-secret')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText(made.key)
  } finally {
    await context.close()
  }
  // That key, in x-api-key, reads the six responses with their answers, with his role
  const read = await fetch(`${url}/api/tables/research_survey_responses/records?limit=100`, {
    headers: { 'x-api-key': made.key },
  })
  expect(read.status).toBe(200)
  const { records } = (await read.json()) as {
    records: readonly { fields: Readonly<Record<string, unknown>> }[]
  }
  expect(records).toHaveLength(6)
  expect(records.every((r) => typeof r.fields['role'] === 'string')).toBe(true)
  // Without it, the same read is refused
  const anonymous = await fetch(`${url}/api/tables/research_survey_responses/records`)
  expect(anonymous.status).not.toBe(200)
}

/** APP-TEMPLATE-SURVEY-070 — INT-01 */
async function expectResponsePosted(page: Page, url: string): Promise<void> {
  const pain = 'Synthesis takes longer than the interviews themselves.'
  try {
    await createRecord(page.request, url, 'research_survey_responses', responseFields(pain))
    await expect
      .poll(
        () => (hook.receiver?.received ?? []).some((r) => JSON.stringify(r.body).includes(pain)),
        { timeout: 30_000 }
      )
      .toBe(true)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-071 — INT-03 */
async function expectScriptEmbedExplained(url: string): Promise<void> {
  const notes = await scaffoldNotes()
  // How a page's own script opens the survey and hears it sent, with no frame written by hand
  expect(notes).toContain('/forms/embed.js')
  expect(notes).toMatch(/Sovrium\.forms\.open\(['"]research-survey['"]/)
  expect(notes).toContain('sovrium:form-submitted')
  // The script the notes name is the one the app serves
  const launcher = await fetch(`${url}/forms/embed.js`)
  expect(launcher.status).toBe(200)
  expect(launcher.headers.get('content-type') ?? '').toContain('javascript')
}

/** APP-TEMPLATE-SURVEY-072 — INT-04 */
async function expectMcpTools(page: Page, url: string): Promise<void> {
  const response = await page.request.get(`${url}/api/admin/mcp/tools?category=table`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { tools: readonly { name: string }[] }
  expect(body.tools.some((t) => t.name.includes('research_survey_responses'))).toBe(true)
}

/** APP-TEMPLATE-SURVEY-073 — INT-06 */
async function expectTrackersAfterConsent(browser: Browser, url: string): Promise<void> {
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    const asked: string[] = []
    for (const provider of [
      'https://www.googletagmanager.com/**',
      'https://connect.facebook.net/**',
    ]) {
      await page.route(provider, async (route) => {
        asked.push(route.request().url())
        await route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      })
    }
    // The check-in carries Google Analytics and the Meta Pixel behind the marketing purpose
    await page.goto(`${url}/forms/interview-check-in`)
    const accept = page.getByRole('button', { name: 'Accept all', exact: true })
    await expect(accept).toBeVisible()
    // Nothing is asked of either provider before the visitor accepts
    expect(asked).toEqual([])
    // Pressed again while the banner's island has not attached its handler yet
    await expect(async () => {
      if (asked.length === 0 && (await accept.isVisible())) await accept.click({ timeout: 2000 })
      await expect.poll(() => asked.length, { timeout: 2000 }).toBeGreaterThanOrEqual(2)
    }).toPass({ timeout: 30_000 })
    expect(asked.some((address) => address.includes('gtag/js?id=G-XXXXXXXXXX'))).toBe(true)
    expect(asked.some((address) => address.includes('connect.facebook.net/'))).toBe(true)
  } finally {
    await visitor.close()
  }
  // The survey itself carries no tracker and still asks no consent
  const survey = await browser.newContext()
  try {
    const page = await survey.newPage()
    await page.goto(`${url}${SURVEY}`)
    await expect(page.getByRole('button', { name: 'Accept all', exact: true })).toHaveCount(0)
  } finally {
    await survey.close()
  }
}

/** APP-TEMPLATE-SURVEY-097 — INT-06 */
async function expectPrivacyPolicyNamesTheTrackers(browser: Browser, url: string): Promise<void> {
  // The privacy page answers anyone, with no account
  const policy = await fetch(`${url}/privacy`, { redirect: 'manual' })
  expect(policy.status).toBe(200)
  const visitor = await browser.newContext()
  try {
    const page = await visitor.newPage()
    // The cookie notice on the check-in links its policy, and the link opens the privacy page
    await page.goto(`${url}/forms/interview-check-in`)
    const notice = page.locator('[data-consent-banner]')
    await expect(notice).toBeVisible()
    await notice.getByRole('link', { name: 'Read the privacy policy' }).click()
    await expect(page).toHaveURL(`${url}/privacy`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'How we use your answers' })
    ).toBeVisible()
    // Which names the two trackers, and the one page they load on
    const main = page.locator('body')
    await expect(main).toContainText('Google Analytics')
    await expect(main).toContainText('Meta Pixel')
    await expect(main).toContainText('interview check-in')
  } finally {
    await visitor.close()
  }
}

test.describe('US-TEMPLATE-SURVEY-009: Integrations and the API', () => {
  test.beforeAll(async () => {
    hook.receiver = await startReceiver()
  })

  test.afterAll(async () => {
    await hook.receiver?.close()
  })

  const app = useSeededTemplate(() => ({
    RESEARCH_WEBHOOK_URL: `${hook.receiver?.url ?? ''}/responses`,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-069: INT-02 · a member makes his own API key, Notebook, with Make an API key on the Account page, sees it once, and that key in x-api-key reads the six responses with their answers, while a caller with no key reads nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where auth turns on API keys and its Account page draws the createApiKey form
      // WHEN: Kofi opens /account, names a key Notebook, presses Make an API key and reads it, then a script reads the responses with it, and another with no key
      // THEN: the key shown once and gone on reload, six responses with their answers to the key, nothing to the caller without one
      await expectResponsesApi(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-070: INT-01 · the template posts each new response to the address in RESEARCH_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where an automation posts new responses to RESEARCH_WEBHOOK_URL
      // WHEN: a response arrives
      // THEN: the receiver gets it
      await expectResponsePosted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-071: INT-03 · the template tells, in the scaffold notes, how a page script opens the survey with Sovrium.forms.open and hears sovrium:form-submitted, from the launcher the app serves',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the script note and the survey opts in to embedding
      // WHEN: its notes are read and /forms/embed.js is fetched
      // THEN: the launcher, the open call for the survey and the submitted event in the notes, and the script served as JavaScript
      await expectScriptEmbedExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-072: INT-04 · the template opens its data to an AI client, a tool listing the responses among the MCP tools',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which turns on its MCP server
      // WHEN: Iris lists the MCP tools over the tables
      // THEN: one over the responses
      await expectMcpTools(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-073: INT-06 · the template loads Google Analytics and the Meta Pixel on its interview check-in only once a visitor accepts the marketing purpose, and the survey carries none',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the check-in declares trackers behind a consent purpose the app declares
      // WHEN: a visitor opens the check-in, then accepts, and another opens the survey
      // THEN: nothing fetched before, both providers after, and no consent asked on the survey
      await expectTrackersAfterConsent(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-097: INT-06 · the cookie notice links Read the privacy policy to /privacy, a page open to anyone that names Google Analytics and the Meta Pixel and the interview check-in they load on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, whose consent declares policyHref /privacy and the privacy page names the trackers
      // WHEN: a signed-out visitor opens the check-in and follows the cookie notice's policy link
      // THEN: /privacy answers 200 and opens, naming Google Analytics, the Meta Pixel and the interview check-in
      await expectPrivacyPolicyNamesTheTrackers(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-INT-REGRESSION: the responses reach other systems as the template wires them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      await test.step('APP-TEMPLATE-SURVEY-070: a response posted', async () => {
        await expectResponsePosted(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-072: the MCP tools', async () => {
        await expectMcpTools(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-069: the responses API', async () => {
        await expectResponsesApi(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-071: a page script', async () => {
        await expectScriptEmbedExplained(app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-073: trackers after consent', async () => {
        await expectTrackersAfterConsent(browser, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-097: the privacy policy', async () => {
        await expectPrivacyPolicyNamesTheTrackers(browser, app.url())
      })
    }
  )
})
