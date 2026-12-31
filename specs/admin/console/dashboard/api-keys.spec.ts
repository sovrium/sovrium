/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { request as playwrightRequest } from '@playwright/test'
import { CONSOLE_VIEWER, signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { holdRequests, pressAgain } from '@/specs/fixtures/in-flight'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Admin API-keys surface
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/api-keys.md
 * Source: src/admin/config/pages/api-keys.ts
 * Endpoint contract: docs/user-stories/as-developer/authentication/api-keys.md
 *
 * Implementation-agnostic by design:
 * The reveal is asserted through `data-testid="api-key-reveal"` and by ROLE and
 * TEXT — never through `[data-island="api-key-create"]`. How the
 * page is built is not these specs' to decide. The one thing they DO pin is that the revealed
 * string is the real credential: it is hashed and compared against the stored
 * row, so a placeholder or a truncated prefix fails.
 */

const ADMIN = {
  email: 'operator@example.com',
  password: 'AdminPass123!',
  name: 'Priya Raghunathan',
} as const

const API_KEYS_APP = {
  name: 'admin-dashboard-api-keys-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
  },
} as const

const SURFACE_PATH = '/_admin/api-keys'
const REVEAL = '[data-testid="api-key-reveal"]'

/** Open the surface and fail fast, and legibly, while it does not exist. */
const openSurface = async (page: Page): Promise<void> => {
  const response = await page.goto(SURFACE_PATH)
  expect(response?.status()).toBe(200)
}

/**
 * Drive the page's own create affordance and return the revealed credential.
 * Deliberately goes through the UI rather than the API: the value under test is
 * what the OPERATOR sees, not what the endpoint returns.
 */
const mintKeyThroughSurface = async (page: Page, name: string): Promise<string> => {
  await page.getByRole('button', { name: /create|new key/i }).click()
  await page.getByRole('textbox', { name: /name/i }).fill(name)
  await page
    .getByRole('button', { name: /create|generate/i })
    .last()
    .click()

  const reveal = page.locator(REVEAL)
  await expect(reveal).toBeVisible()
  return ((await reveal.textContent()) ?? '').trim()
}

const storedHashFor = async (
  executeQuery: ExecuteQueryFn,
  name: string
): Promise<string | undefined> => {
  const result = await executeQuery('SELECT key FROM auth.api_key WHERE name = $1', [name])
  const rows = result.rows as ReadonlyArray<{ readonly key: string }>
  return rows[0]?.key
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-API-KEYS: mint an API key, copy it once, and revoke it from the account cluster', () => {
  test(
    'ADMIN-DASHBOARD-API-KEYS-001: the page lists the operator’s own keys by name and prefix, and renders no key value anywhere',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator with one existing key, minted through the endpoint
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Invoice reconciliation job' },
      })
      expect(created.status()).toBe(200)
      const { key } = (await created.json()) as { readonly key: string }

      // WHEN: the operator opens the API-keys page
      await openSurface(page)

      // THEN: the key is listed by the name they gave it — the positive control
      // for the absence asserted next
      await expect(page.getByText('Invoice reconciliation job')).toBeVisible()

      // AND: its value appears nowhere in the rendered document
      expect(await page.content()).not.toContain(key)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-002: creating a key reveals the real credential once, with a copy affordance, and it is gone after acknowledgement',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an operator on the API-keys page
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)

      // WHEN: they mint a key through the page
      const revealed = await mintKeyThroughSurface(page, 'Warehouse sync')

      // THEN: what is on screen is the REAL credential, not a placeholder or a
      // truncated prefix — proven by hashing it into the stored row
      expect(revealed.length).toBeGreaterThan(0)
      const storedHash = await storedHashFor(executeQuery, 'Warehouse sync')
      expect(storedHash).toBe(createHash('sha256').update(revealed).digest('base64url'))

      // AND: it can be copied — a value you may never see again is useless
      // without this
      await expect(page.getByRole('button', { name: /copy/i })).toBeVisible()

      // WHEN: the operator confirms they have saved it
      await page.getByRole('button', { name: /done|saved|dismiss|close/i }).click()

      // THEN: the credential is gone from the document, not merely hidden
      await expect(page.locator(REVEAL)).toHaveCount(0)
      expect(await page.content()).not.toContain(revealed)

      // AND: the key itself is still listed — so the disappearance above is the
      // secret being discarded, not the whole panel failing to render
      await expect(page.getByText('Warehouse sync')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-003: reloading the page never shows the value again, while the key stays listed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator who has just minted a key and seen it once
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)
      const revealed = await mintKeyThroughSurface(page, 'Quarterly export')

      // WHEN: they reload the page
      await openSurface(page)

      // THEN: the key is still theirs and still listed (positive control)
      await expect(page.getByText('Quarterly export')).toBeVisible()

      // AND: the credential is not re-displayed — it is unrecoverable by design
      await expect(page.locator(REVEAL)).toHaveCount(0)
      expect(await page.content()).not.toContain(revealed)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-004: revoking from the page deletes the row and removes it from the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an operator with two keys, so the revoke has to hit the right one
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const name of ['Retired build agent', 'Live payments worker']) {
        const created = await page.request.post('/api/auth/api-key/create', { data: { name } })
        expect(created.status()).toBe(200)
      }
      await openSurface(page)

      // WHEN: they revoke one of them
      const row = page.getByRole('row').filter({ hasText: 'Retired build agent' })
      await row.getByRole('button', { name: /revoke|delete/i }).click()
      await page
        .getByRole('button', { name: /revoke|delete|confirm/i })
        .last()
        .click()

      // THEN: the row is gone from the database — the effect, not just the UI
      await expect
        .poll(async () => (await storedHashFor(executeQuery, 'Retired build agent')) ?? null)
        .toBeNull()

      // AND: the other key is untouched — proving the revoke was scoped to the
      // row that was clicked and did not clear the operator's whole key set
      expect(await storedHashFor(executeQuery, 'Live payments worker')).toBeDefined()

      // AND: the list reflects the revocation
      await expect(page.getByText('Retired build agent')).toHaveCount(0)
      await expect(page.getByText('Live payments worker')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-007: a revoke in flight holds its row busy, and pressing Revoke again sends no second delete',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an operator with one key, its delete held at a gate
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Nightly export job' },
      })
      expect(created.status()).toBe(200)
      await openSurface(page)
      const held = await holdRequests(page, '**/api/auth/api-key/delete')
      const row = page.getByRole('row').filter({ hasText: 'Nightly export job' })
      const revoke = row.getByRole('button', { name: 'Revoke', exact: true })

      // WHEN: they revoke it
      await revoke.click()
      await page.getByRole('button', { name: 'Revoke key', exact: true }).click()

      // THEN: while the delete is on its way the row's Revoke reads busy
      await expect(revoke).toHaveAttribute('aria-busy', 'true')
      await expect(revoke).toHaveAttribute('aria-disabled', 'true')

      // WHEN: they press Revoke again meanwhile
      await pressAgain(page, revoke)

      // THEN: the question is not asked again, and one delete left the page
      await expect(page.getByRole('button', { name: 'Revoke key', exact: true })).toHaveCount(0)
      expect(held.count()).toBe(1)

      // WHEN: the server answers
      held.release()

      // THEN: the key is gone, revoked once
      await expect
        .poll(async () => (await storedHashFor(executeQuery, 'Nightly export job')) ?? null)
        .toBeNull()
      await expect(page.getByText('Nightly export job')).toHaveCount(0)
      expect(held.count()).toBe(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-005: an anonymous caller receives 404, never 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose API-keys surface exists for its operator
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)
      const origin = new URL(page.url()).origin

      // WHEN: a caller with no session asks for the same path
      const anonymous = await playwrightRequest.newContext({ baseURL: origin })
      const response = await anonymous.get(SURFACE_PATH)

      // THEN: the surface does not acknowledge its own existence (S1
      // anti-enumeration). 403 would confirm there is something there to find.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-006: on an instance that declares auth.apiKeys, the API page holds no second copy of the manager — no Keys tab — and its Manage keys link leads to /_admin/api-keys, where the manager is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on an app that declares `auth.apiKeys`
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the API page
      const response = await page.goto('/_admin/api')
      expect(response?.status()).toBe(200)

      // THEN: keys have ONE home. The API page carries no sub-view strip and no key
      // manager of its own.
      const manage = page.getByRole('link', { name: 'Manage keys', exact: true })
      await expect(manage).toBeVisible()
      await expect(page.getByRole('tablist', { name: 'API sub-views' })).toHaveCount(0)
      await expect(page.getByRole('tab', { name: 'Keys', exact: true })).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'Your API keys' })).toHaveCount(0)

      // WHEN: they follow the pointer
      await manage.click()

      // THEN: it lands on Developers › API keys, where the manager mounts
      await expect(page).toHaveURL(SURFACE_PATH)
      await expect(page.getByRole('region', { name: 'Your API keys' })).toBeVisible()
    }
  )

  // ==========================================================================
  // THE MANAGER ON THE SHADCN/UI ANATOMY (008 … 010)
  //
  // The keys are a shadcn/ui Table, the create form opens in a Dialog, and the
  // one-time value sits in a read-only Input Group whose Copy is the group's
  // button. These criteria hold the drawing; minting, revealing once and revoking are
  // asserted above.
  // ==========================================================================

  test(
    "ADMIN-DASHBOARD-API-KEYS-008: should list the keys in shadcn/ui's Table anatomy, and an empty list as an Empty",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator with no key yet
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)

      // THEN: the empty list is an Empty saying so
      await expect(page.locator('[data-slot="empty"]')).toContainText('You have no API keys yet.')

      // WHEN: two keys exist and the page is read again
      for (const name of ['Invoice reconciliation job', 'Warehouse sync']) {
        const created = await page.request.post('/api/auth/api-key/create', { data: { name } })
        expect(created.status()).toBe(200)
      }
      await openSurface(page)

      // THEN: they are listed in the Table anatomy — header, heads, rows and cells
      const table = page.getByRole('table', { name: 'Your API keys' })
      await expect(table).toHaveAttribute('data-slot', 'table')
      await expect(
        table.locator('[data-slot="table-header"] [data-slot="table-head"]')
      ).toHaveCount(4)
      const rows = table.locator('[data-slot="table-body"] [data-slot="table-row"]')
      await expect(rows).toHaveCount(2)
      await expect(
        rows.filter({ hasText: 'Warehouse sync' }).locator('[data-slot="table-cell"]')
      ).toHaveCount(4)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-009: should open the create form in a dialog, its name a labelled field showing an example name, and close it on Escape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on the API-keys page
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)
      const create = page.getByRole('button', { name: 'Create key', exact: true })

      // WHEN: they press Create key
      await create.click()

      // THEN: the form opens in a modal dialog
      const dialog = page.getByRole('dialog', { name: 'Create an API key' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toHaveAttribute('data-slot', 'dialog-content')

      // AND: the name is a field — its label naming the control, its help a
      // field description
      const field = dialog.locator('[data-slot="field"]').filter({
        has: page.getByRole('textbox', { name: 'Name' }),
      })
      await expect(field.locator('[data-slot="field-label"]')).toHaveText('Name')
      await expect(field.locator('[data-slot="field-description"]')).toContainText(
        'Name it after the job that will use it'
      )
      // AND: the empty field shows an example of such a name rather than a
      // second question beside the help
      await expect(field.getByRole('textbox', { name: 'Name' })).toHaveAttribute(
        'placeholder',
        'e.g. Zapier sync'
      )

      // WHEN: they press Escape
      await page.keyboard.press('Escape')

      // THEN: the dialog closes and focus returns to Create key
      await expect(dialog).toHaveCount(0)
      await expect(create).toBeFocused()
    }
  )

  test(
    "ADMIN-DASHBOARD-API-KEYS-010: should show the one-time value in a read-only Input Group whose Copy is the group's button",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator on the API-keys page
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await openSurface(page)

      // WHEN: they mint a key
      const revealed = await mintKeyThroughSurface(page, 'Courier label printer')
      expect(revealed.length).toBeGreaterThan(0)

      // THEN: the value sits in an input group
      const group = page.locator('[data-slot="input-group"]').filter({ has: page.locator(REVEAL) })
      await expect(group).toHaveCount(1)

      // AND: Copy is the group's own button
      await expect(
        group.locator('[data-slot="input-group-button"]').filter({ hasText: /copy/i })
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-011: an operator holding the read-only viewer role creates her own key from the page, sees it listed, and revokes it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an instance with API keys, and an operator signed in with the
      // console's read-only viewer role. Read-only covers the app's data, not
      // her own account: a key is self-service, and reads no more than she can.
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await openSurface(page)

      // WHEN: she creates a key through the page
      const revealed = await mintKeyThroughSurface(page, 'Monthly report reader')

      // THEN: the value is revealed to her, and the key is stored under her account
      expect(revealed.length).toBeGreaterThan(0)
      expect(await storedHashFor(executeQuery, 'Monthly report reader')).toBeDefined()
      const owners = await executeQuery(
        'SELECT u.email FROM auth.api_key k JOIN auth."user" u ON u.id = k.reference_id WHERE k.name = $1',
        ['Monthly report reader']
      )
      expect((owners.rows as ReadonlyArray<{ readonly email: string }>)[0]?.email).toBe(
        CONSOLE_VIEWER.email
      )

      // AND: once acknowledged, it is listed by name
      await page.reload()
      await expect(page.getByRole('row').filter({ hasText: 'Monthly report reader' })).toHaveCount(
        1
      )

      // WHEN: she revokes it through the page
      const row = page.getByRole('row').filter({ hasText: 'Monthly report reader' })
      await row.getByRole('button', { name: /revoke|delete/i }).click()
      await page
        .getByRole('button', { name: /revoke|delete|confirm/i })
        .last()
        .click()

      // THEN: the row is gone from the database and from the list
      await expect
        .poll(async () => (await storedHashFor(executeQuery, 'Monthly report reader')) ?? null)
        .toBeNull()
      await expect(page.getByText('Monthly report reader')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-API-KEYS-012: a reader in another time zone reads when each key was created on the operator’s clock, as the run history writes a moment',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance operated in Paris (SOVRIUM_TIMEZONE), and one key
      // created at 09:15 UTC on 30 December 2025 — 10:15 in Paris
      await startServerWithSchema(API_KEYS_APP, {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/auth/api-key/create', {
        data: { name: 'Payroll export' },
      })
      expect(created.status()).toBe(200)
      await executeQuery(
        `UPDATE auth.api_key SET created_at = '2025-12-30T09:15:00Z' WHERE name = 'Payroll export'`
      )

      // WHEN: the operator opens the page from a browser set in New York, six
      // hours behind Paris
      const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
        ?.baseURL
      const context = await page
        .context()
        .browser()!
        .newContext({
          timezoneId: 'America/New_York',
          ...(baseURL === undefined ? {} : { baseURL }),
        })
      await context.addCookies(await page.context().cookies())
      const reader = await context.newPage()
      const response = await reader.goto(SURFACE_PATH)
      expect(response?.status()).toBe(200)

      // THEN: the key's row reads when it was created on the Paris wall clock,
      // with the year of another year and a 24-hour time
      const row = reader.getByRole('row').filter({ hasText: 'Payroll export' })
      await expect(row).toContainText('Dec 30, 2025, 10:15')

      // AND: never the New York hour, the seconds, or a 12-hour clock
      await expect(row).not.toContainText('04:15')
      await expect(row).not.toContainText(/\b(AM|PM)\b/)
      await expect(row).not.toContainText(/\d{2}:\d{2}:\d{2}/)
      await context.close()
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — the whole operator workflow in one pass.
  // No visual baseline at author time; see the file header.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-API-KEYS-REGRESSION: an operator mints a key, copies it once, confirms it is gone after reload, and revokes it',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await startServerWithSchema(API_KEYS_APP, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      let revealed = ''

      await test.step('ADMIN-DASHBOARD-API-KEYS-002: minting reveals the real credential once, with a copy affordance', async () => {
        await openSurface(page)
        revealed = await mintKeyThroughSurface(page, 'Warehouse sync')
        expect(await storedHashFor(executeQuery, 'Warehouse sync')).toBe(
          createHash('sha256').update(revealed).digest('base64url')
        )
        await expect(page.getByRole('button', { name: /copy/i })).toBeVisible()
        await page.getByRole('button', { name: /done|saved|dismiss|close/i }).click()
        await expect(page.locator(REVEAL)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-001 + ADMIN-DASHBOARD-API-KEYS-003: the key is listed by name and its value is never rendered again', async () => {
        await openSurface(page)
        await expect(page.getByText('Warehouse sync')).toBeVisible()
        await expect(page.locator(REVEAL)).toHaveCount(0)
        expect(await page.content()).not.toContain(revealed)
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-004: revoking from the page deletes the row', async () => {
        const row = page.getByRole('row').filter({ hasText: 'Warehouse sync' })
        await row.getByRole('button', { name: /revoke|delete/i }).click()
        await page
          .getByRole('button', { name: /revoke|delete|confirm/i })
          .last()
          .click()
        await expect
          .poll(async () => (await storedHashFor(executeQuery, 'Warehouse sync')) ?? null)
          .toBeNull()
        await expect(page.getByText('Warehouse sync')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-007: a revoke in flight holds its row busy and sends one delete', async () => {
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Nightly export job' },
        })
        expect(created.status()).toBe(200)
        await openSurface(page)
        const held = await holdRequests(page, '**/api/auth/api-key/delete')
        const row = page.getByRole('row').filter({ hasText: 'Nightly export job' })
        const revoke = row.getByRole('button', { name: 'Revoke', exact: true })
        await revoke.click()
        await page.getByRole('button', { name: 'Revoke key', exact: true }).click()
        await expect(revoke).toHaveAttribute('aria-busy', 'true')
        await pressAgain(page, revoke)
        await expect(page.getByRole('button', { name: 'Revoke key', exact: true })).toHaveCount(0)
        expect(held.count()).toBe(1)
        held.release()
        await expect(page.getByText('Nightly export job')).toHaveCount(0)
        expect(held.count()).toBe(1)
        await page.unroute('**/api/auth/api-key/delete')
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-008: with every key revoked, the list is an Empty', async () => {
        await openSurface(page)
        await expect(page.locator('[data-slot="empty"]')).toContainText('You have no API keys yet.')
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-009: the create form opens in a dialog', async () => {
        await page.getByRole('button', { name: 'Create key', exact: true }).click()
        await expect(page.getByRole('dialog', { name: 'Create an API key' })).toHaveAttribute(
          'data-slot',
          'dialog-content'
        )
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-010: the one-time value sits in an input group', async () => {
        await mintKeyThroughSurface(page, 'Courier label printer')
        await expect(
          page.locator('[data-slot="input-group"]').filter({ has: page.locator(REVEAL) })
        ).toHaveCount(1)
        await page.getByRole('button', { name: /done|saved|dismiss|close/i }).click()
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-006: the API page holds no second manager, and its pointer leads to the one home of keys', async () => {
        const response = await page.goto('/_admin/api')
        expect(response?.status()).toBe(200)
        await expect(page.getByRole('tablist', { name: 'API sub-views' })).toHaveCount(0)
        await expect(page.getByRole('region', { name: 'Your API keys' })).toHaveCount(0)
        await page.getByRole('link', { name: 'Manage keys', exact: true }).click()
        await expect(page).toHaveURL(SURFACE_PATH)
        await expect(page.getByRole('region', { name: 'Your API keys' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-005: the surface stays invisible to an anonymous caller', async () => {
        const anonymous = await playwrightRequest.newContext({
          baseURL: new URL(page.url()).origin,
        })
        expect((await anonymous.get(SURFACE_PATH)).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-011: an operator holding the read-only viewer role creates and revokes her own key', async () => {
        await signInConsoleViewer({ signUp, signIn, executeQuery })
        await openSurface(page)
        expect((await mintKeyThroughSurface(page, 'Monthly report reader')).length).toBeGreaterThan(
          0
        )
        await page.reload()
        const row = page.getByRole('row').filter({ hasText: 'Monthly report reader' })
        await expect(row).toHaveCount(1)
        await row.getByRole('button', { name: /revoke|delete/i }).click()
        await page
          .getByRole('button', { name: /revoke|delete|confirm/i })
          .last()
          .click()
        await expect
          .poll(async () => (await storedHashFor(executeQuery, 'Monthly report reader')) ?? null)
          .toBeNull()
        await expect(page.getByText('Monthly report reader')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-API-KEYS-012: a reader in another time zone reads when a key was created on the operator’s clock', async () => {
        // Reboot: the operator zone is an environment setting
        await startServerWithSchema(API_KEYS_APP, {
          adminBootstrap: ADMIN,
          env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/auth/api-key/create', {
          data: { name: 'Payroll export' },
        })
        expect(created.status()).toBe(200)
        await executeQuery(
          `UPDATE auth.api_key SET created_at = '2025-12-30T09:15:00Z' WHERE name = 'Payroll export'`
        )
        const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
          ?.baseURL
        const context = await page
          .context()
          .browser()!
          .newContext({
            timezoneId: 'America/New_York',
            ...(baseURL === undefined ? {} : { baseURL }),
          })
        await context.addCookies(await page.context().cookies())
        const reader = await context.newPage()
        expect((await reader.goto(SURFACE_PATH))?.status()).toBe(200)
        const row = reader.getByRole('row').filter({ hasText: 'Payroll export' })
        await expect(row).toContainText('Dec 30, 2025, 10:15')
        await expect(row).not.toContainText('04:15')
        await expect(row).not.toContainText(/\b(AM|PM)\b/)
        await context.close()
      })
    }
  )
})
