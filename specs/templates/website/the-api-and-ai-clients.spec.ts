/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { asApiKey, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import {
  JONAH,
  MINA,
  PUBLISHED,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './kestrel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the website template: the API and AI clients (area INT)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-011)
 * Rows: docs/user-stories/template-apps/website/stories.md, INT-01 to INT-11
 *
 * A criterion the template meets runs as a test, and the regression folds those
 * criteria; one the template does not meet yet stays `test.fixme`, a `host` row
 * among them (no template can wire it, DEC-1564), and is not in the regression.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-070 — INT-01 */
async function expectApiKeyFromAccount(page: Page, url: string): Promise<void> {
  // Jonah creates a key for the newsletter tool on his own account page
  await page.context().clearCookies()
  await signIn(page, url, JONAH)
  await page.goto(`${url}/admin/account`)
  await expect(page.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible()
  await page
    .locator('[aria-label="Create an API key"]')
    .getByRole('textbox')
    .fill('Newsletter export')
  const minted = page.waitForResponse((r) => r.url().includes('/api/auth/api-key/create'))
  await page.getByRole('button', { name: 'Create key' }).click()
  const { key } = (await (await minted).json()) as { key: string }

  // The key is shown once, with the warning that it will not be shown again
  await expect(page.getByText(key)).toBeVisible()
  await expect(page.getByText('Copy this key now — it will not be shown again.')).toBeVisible()

  // The tool reads the posts with it, as Jonah reads them: drafts included
  const response = await fetch(`${url}/api/tables/posts/records?limit=100`, {
    headers: { 'x-api-key': key },
  })
  expect(response.status).toBe(200)
  expect(((await response.json()) as { records: readonly unknown[] }).records).toHaveLength(6)
  await page.context().clearCookies()
  await signIn(page, url, MINA)
}

/** APP-TEMPLATE-WEBSITE-071 — INT-02 */
async function expectDeliveryApi(url: string): Promise<void> {
  // The scaffold notes name the address another channel reads the posts from
  expect(await scaffoldNotes()).toContain('/api/tables/posts/records')
  // Read with no account, it answers the four published posts and nothing unpublished
  const response = await fetch(`${url}/api/tables/posts/records?limit=100`)
  expect(response.status).toBe(200)
  const { records } = (await response.json()) as {
    records: readonly { fields: Readonly<Record<string, unknown>> }[]
  }
  expect(records.map((r) => r.fields['title']).sort()).toEqual([...PUBLISHED].sort())
}

/** APP-TEMPLATE-WEBSITE-072 — INT-03 */
async function expectLibraryExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('sovrium library add')
}

/** APP-TEMPLATE-WEBSITE-073 — INT-08 */
async function expectStaticBuildExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium build')
  expect(notes).toMatch(/static hosting/i)
}

/** APP-TEMPLATE-WEBSITE-074 — INT-09 */
async function expectDeployExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('sovrium deploy')
}

/** APP-TEMPLATE-WEBSITE-075 — INT-10 */
async function expectMcpOffered(page: Page, url: string): Promise<void> {
  // The scaffold names the switch
  expect(await scaffoldFile('.env.example')).toContain('MCP_ENABLED')
  // Turned on, the MCP endpoint asks an AI client for a key
  const anonymous = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect(anonymous.status).toBe(401)
  // With Mina's key, it offers the posts, the case studies, the team, the
  // services and the inbox: she is the admin, who reads them all
  const key = (await (
    await page.request.post(`${url}/api/auth/api-key/create`, { data: { name: 'AI client' } })
  ).json()) as { key?: string }
  expect(key.key).toBeTruthy()
  const tools = await fetch(`${url}/mcp`, {
    method: 'POST',
    headers: {
      ...buildMcpRequestHeaders('tools/list', undefined, asApiKey(String(key.key))),
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(buildMcpRequestBody(2, 'tools/list')),
  })
  expect(tools.status).toBe(200)
  const listed = await tools.text()
  for (const table of ['posts', 'case_studies', 'team', 'services', 'messages']) {
    expect(listed, table).toContain(`kestrel-finch_${table}_list`)
  }
}

/** APP-TEMPLATE-WEBSITE-076 — INT-11 */
async function expectConsentBanner(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/`)
  await expect(page.getByRole('button', { name: 'Refuse all' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Accept all' })).toBeVisible()
}

test.describe('US-TEMPLATE-WEBSITE-011: The API and AI clients', () => {
  const app = useSeededTemplate({ MCP_ENABLED: 'true' })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-070: INT-01 · on Your account, a member creates a key named for an outside tool, shown once, and the tool reads the posts with it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah on /admin/account
      // WHEN: he creates a key named Newsletter export, and the tool reads the posts with it
      // THEN: the key is shown once, and the tool reads the six posts Jonah reads
      await expectApiKeyFromAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-071: INT-02 · the scaffold notes name /api/tables/posts/records, where any channel reads the four published posts with no account',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, and the seeded site
      // WHEN: its notes are read, and the address it names is read with no account
      // THEN: the notes name it, and it answers the four published posts
      await expectDeliveryApi(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-072: INT-03 · the template tells, in the scaffold notes, how to add a block from the Sovrium library with sovrium library add',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the library note
      // WHEN: its notes are read
      // THEN: it names sovrium library add
      await expectLibraryExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-073: INT-08 · the template tells, in the scaffold notes, how sovrium build writes the public pages for static hosting',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the static export note
      // WHEN: its notes are read
      // THEN: it names sovrium build and static hosting
      await expectStaticBuildExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-074: INT-09 · the template tells, in the scaffold notes, how to publish the site from the command line with sovrium deploy',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the publishing note
      // WHEN: its notes are read
      // THEN: it names sovrium deploy
      await expectDeployExplained()
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-075: INT-10 · with MCP_ENABLED, which the scaffold names, an AI client signed in as the admin is offered the posts, the case studies, the team, the services and the inbox, as the admin reads them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the site booted with MCP_ENABLED, its tables declaring nothing for AI
      // WHEN: an AI client lists the tools, with no key and then with Mina's
      // THEN: refused, then offered the four content tables and the inbox
      await expectMcpOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-076: INT-11 · the template asks a visitor consent before any tracking, with Refuse all and Accept all on the public pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares its consent purposes
      // WHEN: a visitor opens the home page
      // THEN: the consent banner offers Refuse all and Accept all
      await expectConsentBanner(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-INT-REGRESSION: other tools and AI clients reach the site content',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-070: an API key', async () => {
        await expectApiKeyFromAccount(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-071: the content API', async () => {
        await expectDeliveryApi(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-075: the MCP server', async () => {
        await expectMcpOffered(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-076: consent first', async () => {
        await expectConsentBanner(page, url)
      })
      // `host` rows, never folded: APP-TEMPLATE-WEBSITE-072 to APP-TEMPLATE-WEBSITE-074
    }
  )
})
