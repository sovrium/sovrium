/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for how the console Overview's counts read.
 *
 * Source story: docs/user-stories/as-business-admin/admin/dashboard/overview-counts.md
 *
 * The criteria share their ID family with `specs/admin/dashboard/overview.spec.ts`,
 * whose story is at the size one story may hold. `-036` and `-043` there name
 * the store in the same words as `-053` here.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Overview Admin' }

/** A real, side-effect-free action body reused by both automations. */
const NOOP_ACTION = {
  name: 'noop',
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() { return { ok: true } }' },
}

/**
 * An app whose Welcome counts land on each side of the plural rule, in both
 * console languages: ONE table of ONE field, ONE form, ONE bucket and ONE team
 * (singular in English and French), TWO automations (plural in both), and NO
 * page — 0 is plural in English and singular in French, which is what tells a
 * language's own plural rule from "1 is singular, the rest is plural". Nobody
 * is banned, so the users sub-line counts 0 too.
 */
const pluralsApp = {
  name: 'admin-dashboard-overview-counts-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    groups: [{ name: 'dispatch', label: 'Dispatch' }],
  },
  tables: [
    {
      id: 1,
      name: 'shipments',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'delivery-claim',
      title: 'Report a delivery problem',
      path: '/claim',
      submitTo: { storeSubmission: true as const },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'message',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'notify-carrier',
      label: 'Notify the carrier',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
    {
      name: 'nightly-stock-sync',
      label: 'Nightly stock sync',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [NOOP_ACTION],
    },
  ],
  buckets: [{ name: 'delivery-notes' }],
}

/**
 * A host whose files live on the local filesystem, in a fresh temp directory —
 * `useStorage: false` drops the MinIO block the fixture otherwise injects.
 */
const localStorageHost = async () => ({
  useStorage: false,
  env: {
    STORAGE_PROVIDER: 'local',
    STORAGE_LOCAL_DIRECTORY: await mkdtemp(join(tmpdir(), 'sovrium-overview-counts-')),
  },
})

/** The Welcome tile of one declared family. */
const tile = (page: Page, family: string): Locator =>
  page.getByTestId('welcome-counts').getByTestId(`welcome-tile-${family}`)

/** Switch the console to French through the remembered language preference. */
const readInFrench = async (page: Page) => {
  const origin = new URL(page.url()).origin
  await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
}

/**
 * Every word a Welcome tile shows, in document order, without the kpi's
 * screen-reader label: the count, its noun and the sub-line beneath them.
 * Text nodes are read one by one so adjacent spans never run together, and
 * split on spaces and on the sub-line's `·` and `+` separators.
 */
const tileWords = (target: Locator): Promise<readonly string[]> =>
  target.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement
    for (const label of copy.querySelectorAll('[data-role="kpi-label"]')) label.remove()
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
    const texts: string[] = []
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      texts.push(node.textContent ?? '')
    }
    return texts
      .join(' ')
      .split(/[\s·+]+/u)
      .filter((word) => word !== '')
  })

/**
 * A tile shows `noun` as a word, exactly as written (a lower-case noun, not a
 * capitalised heading), and the other form of the same noun nowhere.
 */
const expectWordsRead = async (target: Locator, noun: string, otherForm: string) => {
  await expect
    .poll(() => tileWords(target), { message: `the tile never reads « ${noun} »` })
    .toContain(noun)
  expect(
    (await tileWords(target)).map((word) => word.toLocaleLowerCase()),
    `the tile still reads « ${otherForm} »`
  ).not.toContain(otherForm.toLocaleLowerCase())
}

/** A tile reads `count`, then the noun the language gives that count. */
const expectTileReads = async (target: Locator, count: number, noun: string, otherForm: string) => {
  await expect(target.locator('[data-role="kpi-value"]')).toHaveText(String(count))
  await expectWordsRead(target, noun, otherForm)
}

/** How many roles the roles tile counts, read off the read behind it. */
const readRoleCount = async (page: Page): Promise<number> => {
  const response = await page.request.get('/api/admin/roles')
  expect(response.status()).toBe(200)
  const roles = ((await response.json()) as { readonly total: number }).total
  expect(roles, 'the app carries one role, so a plural roles count proves nothing').toBeGreaterThan(
    1
  )
  return roles
}

test.describe('US-ADMIN-DASHBOARD-OVERVIEW-COUNTS: every count on the overview reads as a number and its noun', () => {
  test(
    'ADMIN-DASHBOARD-OVERVIEW-052: every Welcome count reads its number and its noun in the operator’s language, singular or plural as that language’s plural rule picks — « 1 table », « 2 automations », « 0 pages » / « 0 page » — never a capitalised heading word',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring one table of one field, one form, one bucket,
      // one team, two automations and no page; nobody banned
      await startServerWithSchema(pluralsApp, {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const roles = await readRoleCount(page)

      // WHEN: the admin opens the console root in English
      await page.goto('/_admin')
      await expect(tile(page, 'tables')).toBeVisible()

      // THEN: each count reads a lower-case noun, 1 singular, 0 and 2 plural
      await expectTileReads(tile(page, 'tables'), 1, 'table', 'tables')
      await expectWordsRead(tile(page, 'tables'), 'field', 'fields')
      await expectTileReads(tile(page, 'automations'), 2, 'automations', 'automation')
      await expectTileReads(tile(page, 'forms'), 1, 'form', 'forms')
      await expectTileReads(tile(page, 'buckets'), 1, 'bucket', 'buckets')
      await expectTileReads(tile(page, 'pages'), 0, 'pages', 'page')
      await expectTileReads(tile(page, 'roles'), roles, 'roles', 'role')
      await expectWordsRead(tile(page, 'roles'), 'team', 'teams')

      // WHEN: the admin opens the same page in French
      await readInFrench(page)
      await page.goto('/_admin')
      await expect(tile(page, 'tables')).toBeVisible()

      // THEN: French nouns, 0 and 1 singular, 2 plural
      await expectTileReads(tile(page, 'tables'), 1, 'table', 'tables')
      await expectWordsRead(tile(page, 'tables'), 'champ', 'champs')
      await expectTileReads(tile(page, 'automations'), 2, 'automatisations', 'automatisation')
      await expectTileReads(tile(page, 'forms'), 1, 'formulaire', 'formulaires')
      await expectTileReads(tile(page, 'buckets'), 1, 'bucket', 'buckets')
      await expectTileReads(tile(page, 'pages'), 0, 'page', 'pages')
      await expectTileReads(tile(page, 'roles'), roles, 'rôles', 'rôle')
      await expectWordsRead(tile(page, 'roles'), 'équipe', 'équipes')
      await expectWordsRead(tile(page, 'users'), 'banni', 'bannis')
    }
  )

  test(
    'ADMIN-DASHBOARD-OVERVIEW-053: the overview names the store in words, never by its key — « 1 local · 0 on S3 · + 1 built-in » and « 1 en local · 0 sur S3 · + 1 par défaut »',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring one bucket, on a host storing files locally
      await startServerWithSchema(pluralsApp, {
        adminBootstrap: ADMIN,
        ...(await localStorageHost()),
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root in English
      await page.goto('/_admin')
      await expect(tile(page, 'buckets')).toBeVisible()

      // THEN: the Buckets tile and the Files stored figure name S3 in words
      await expect(tile(page, 'buckets')).toContainText('1 local · 0 on S3 · + 1 built-in')
      await expect(page.getByTestId('welcome-figure-storage')).toContainText('1 local · 0 on S3')
      await expect(page.getByRole('main')).not.toContainText(/\bs3\b/)

      // WHEN: the admin opens the same page in French
      await readInFrench(page)
      await page.goto('/_admin')
      await expect(tile(page, 'buckets')).toBeVisible()

      // THEN: the same figures, in French words
      await expect(tile(page, 'buckets')).toContainText('1 en local · 0 sur S3 · + 1 par défaut')
      await expect(page.getByTestId('welcome-figure-storage')).toContainText(
        '1 en local · 0 sur S3'
      )
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // Generated from 2 @spec tests
  // ============================================================================

  test(
    'ADMIN-DASHBOARD-OVERVIEW-COUNTS-REGRESSION: an operator reads every overview count as a number and its noun, and the store in words, in English then French',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      let roles = 0

      await test.step('Setup: boot the app whose counts land on each side of the plural rule', async () => {
        await startServerWithSchema(pluralsApp, {
          adminBootstrap: ADMIN,
          ...(await localStorageHost()),
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        roles = await readRoleCount(page)
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-052: counts read a number and its noun', async () => {
        await page.goto('/_admin')
        await expectTileReads(tile(page, 'tables'), 1, 'table', 'tables')
        await expectWordsRead(tile(page, 'tables'), 'field', 'fields')
        await expectTileReads(tile(page, 'automations'), 2, 'automations', 'automation')
        await expectTileReads(tile(page, 'pages'), 0, 'pages', 'page')
        await expectTileReads(tile(page, 'roles'), roles, 'roles', 'role')
        await expectWordsRead(tile(page, 'roles'), 'team', 'teams')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-053: the store is named in words', async () => {
        await expect(tile(page, 'buckets')).toContainText('1 local · 0 on S3 · + 1 built-in')
        await expect(page.getByTestId('welcome-figure-storage')).toContainText('1 local · 0 on S3')
      })

      await test.step('ADMIN-DASHBOARD-OVERVIEW-052 + ADMIN-DASHBOARD-OVERVIEW-053: in French', async () => {
        await readInFrench(page)
        await page.goto('/_admin')
        await expectTileReads(tile(page, 'pages'), 0, 'page', 'pages')
        await expectTileReads(tile(page, 'automations'), 2, 'automatisations', 'automatisation')
        await expectWordsRead(tile(page, 'roles'), 'équipe', 'équipes')
        await expectWordsRead(tile(page, 'users'), 'banni', 'bannis')
        await expect(tile(page, 'buckets')).toContainText('1 en local · 0 sur S3 · + 1 par défaut')
      })
    }
  )
})
