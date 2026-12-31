/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { writeWebflowSiteExport } from '@/specs/cli/import/_page-exports'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Cookie, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the website template (the Kestrel & Finch demo)
 *
 * Source: docs/user-stories/template-apps/website/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`
 * with `--today 2026-11-09`, and sign in with the accounts that seed creates.
 * They assert the template's CONFIGURATION — its public pages, the collection
 * pages that draw one post or one case study per address, the Published-only
 * rule on the posts, its contact form, the team's grids and its two roles —
 * never a platform primitive on its own: that a gallery lists a table, a
 * collection page resolves a slug or a row-level rule narrows a read is proven
 * by the platform's own specs; here it is proven that this template wires them
 * where its storyline needs them.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`sovrium init --template website --no-demo`) and the "my site
 * lands" proof, which fetches a Webflow site's CMS from the fake vendor server
 * and imports a Webflow code export into that empty scaffold. No spec calls a
 * real vendor API.
 */

const CONFIG_PATH = templateConfig('website')

/** The seed's "today": every post date in `seed/` is counted from it. */
const SEED_DAY = '2026-11-09'

const SEED_PASSWORD = 'Kestrel-Finch-Demo-Password-2026'
const MINA = 'mina.sato@kestrel-finch.example'
const JONAH = 'jonah.reyes@kestrel-finch.example'

/** Any Webflow site id: the fake vendor server answers the sandbox capture for all of them. */
const WEBFLOW_SITE_ID = '580e63e98c9a982ac9b8b741'

/** The four posts a visitor reads, newest first. */
const PUBLISHED = [
  'Shipping a calmer onboarding',
  'User research in one week, without cutting corners',
  'A handover developers can actually use',
  'Empty states are onboarding',
] as const
const SCHEDULED = 'The accessibility audit we run on every project'
const DRAFT = 'What we learned redesigning a pricing page'

const TEAM_PAGES = ['/admin/posts', '/admin/case-studies', '/admin/team', '/admin/messages']

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data, Mina as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'website-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: MINA,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Mina Sato',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
})

/**
 * Seed a private copy of the template's database, then boot the template on it.
 * The template closes sign-up, so its first administrator comes from
 * `AUTH_ADMIN_*`, exactly as the scaffolded `.env.example` says.
 */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-website-'))
  const env = serverEnv(dataDir)
  const seeded = await captureCliCommand('seed', [CONFIG_PATH, '--today', SEED_DAY], {
    env,
    timeout: 90_000,
  })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(CONFIG_PATH, { port: 0, dataDir, env })
  return { server, url: server.url, dataDir }
}

async function shutdown(app: BootedApp | undefined): Promise<void> {
  if (app === undefined) return
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
}

/**
 * The session cookies of each account on each booted copy, signed in once. The
 * engine allows 20 sign-ins a minute from one address, which a regression signing
 * in at every step would pass on a quiet machine; a criterion that is not about
 * signing in reuses the session instead of opening a new one.
 */
const sessions = new Map<string, readonly Cookie[]>()

/** The cookies a sign-in left that carry the session. */
const sessionCookiesOf = (cookies: readonly Cookie[]): readonly Cookie[] =>
  cookies.filter((cookie) => cookie.name.includes('session'))

/**
 * Whether kept cookies still open `email`'s session: a criterion may have ended
 * it (two-step sign-in turned on or off, a session revoked). Reading the session
 * is no sign-in, so it spends none of the budget.
 */
async function stillSignedIn(
  url: string,
  email: string,
  cookies: readonly Cookie[]
): Promise<boolean> {
  const api = await request.newContext({
    baseURL: url,
    storageState: { cookies: [...cookies], origins: [] },
  })
  try {
    const response = await api.get('/api/auth/get-session')
    if (!response.ok()) return false
    const body = (await response.json().catch(() => null)) as {
      user?: { email?: string }
    } | null
    return body?.user?.email === email
  } finally {
    await api.dispose()
  }
}

/** Sign `email` in once through the API, and keep its session cookies while they hold. */
async function sessionOf(url: string, email: string): Promise<readonly Cookie[]> {
  const key = `${url} ${email}`
  const cached = sessions.get(key)
  if (cached !== undefined && (await stillSignedIn(url, email, cached))) return cached
  const api = await request.newContext({ baseURL: url })
  try {
    const response = await api.post('/api/auth/sign-in/email', {
      data: { email, password: SEED_PASSWORD },
    })
    if (!response.ok()) {
      throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
    }
    const cookies = sessionCookiesOf((await api.storageState()).cookies)
    sessions.set(key, cookies)
    return cookies
  } finally {
    await api.dispose()
  }
}

/** Open a session for `email` in the page's cookie jar, signed in once per copy. */
async function signIn(page: Page, url: string, email: string): Promise<void> {
  await page.context().addCookies([...(await sessionOf(url, email))])
}

/** A standalone API client signed in as `email`, on the session opened once per copy. */
async function apiAs(url: string, email: string): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: url,
    storageState: { cookies: [...(await sessionOf(url, email))], origins: [] },
  })
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

async function listRecords(
  api: APIRequestContext,
  base: string,
  table: string
): Promise<readonly RecordRow[]> {
  const response = await api.get(`${base}/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function recordBy(
  api: APIRequestContext,
  base: string,
  table: string,
  [field, value]: readonly [string, string]
): Promise<RecordRow> {
  const row = (await listRecords(api, base, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${value}`)
  return row
}

/** The grid's record rows, without the trailing "+ New row" a writable grid adds. */
const recordRows = (grid: Locator): Locator =>
  grid.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The cards a gallery has drawn, once its island has loaded the table. */
const galleryCards = (gallery: Locator): Locator => gallery.locator('[data-slot="card"]')

/**
 * The titles of every card the blog lists, page by page through its numbered
 * pager (six posts a page), in the order a visitor reads them.
 */
async function blogCardTitles(page: Page): Promise<string[]> {
  const gallery = page.locator('[data-component-type="gallery"]').first()
  // The island draws skeleton cards first: wait for the titles of the loaded ones
  await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
  const pager = page.getByRole('navigation', { name: /pagination/i })
  const pages =
    (await pager.count()) === 0 ? 1 : await pager.getByRole('button', { name: /^\d+$/ }).count()
  const titles: string[] = []
  for (let n = 1; n <= pages; n += 1) {
    if (n > 1) {
      await pager.getByRole('button', { name: String(n), exact: true }).click()
      await expect(pager.locator('[aria-current="page"]')).toHaveText(String(n))
      await expect(galleryCards(gallery).locator('h2').first()).toBeVisible()
    }
    titles.push(...(await galleryCards(gallery).locator('h2').allInnerTexts()).map((t) => t.trim()))
  }
  return titles
}

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-website-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'website', '--no-demo', dir], {
    timeout: 60_000,
  })
  if (result.exitCode !== 0) {
    throw new Error(`sovrium init exited ${result.exitCode}:\n${result.stderr}\n${result.stdout}`)
  }
  return {
    dir,
    configPath: join(dir, 'app.yaml'),
    dataDir: join(parent, 'data'),
    cleanup: () => rm(parent, { recursive: true, force: true }),
  }
}

// ── The criteria, shared by the @spec tests and the @regression steps ─────────

/** APP-TEMPLATE-WEBSITE-001 */
async function expectValidatesAndOpensThePublicSite(page: Page, url: string): Promise<void> {
  // The template validates as shipped
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The sign-in page names the studio
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  await expect(page.getByText('Kestrel & Finch').first()).toBeVisible()

  // Every public page answers a visitor with no account
  for (const path of ['/', '/work', '/blog', '/team', '/contact', '/forms/contact', '/feed.xml']) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBe(200)
  }

  // An address the site does not have answers 404
  expect((await fetch(`${url}/no-such-page`)).status).toBe(404)

  // Every team page sends an anonymous visitor to sign in
  for (const path of TEAM_PAGES) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }

  // The contact messages are never listed to an anonymous caller
  const messages = await fetch(`${url}/api/tables/messages/records`)
  expect(messages.status).toBe(401)
  expect(await messages.text()).not.toContain('ola@tidewell.example')
}

/** APP-TEMPLATE-WEBSITE-002 */
async function expectSignsInToThePosts(page: Page, url: string, email: string): Promise<void> {
  await page.goto(`${url}/sign-in`)
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(email)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/admin/posts`)
  await expect(page.getByRole('heading', { level: 1, name: 'Posts' })).toBeVisible()

  // The sidebar leads to the three content tables, the messages and back to the site
  const nav = page
    .getByRole('navigation')
    .filter({ has: page.getByRole('link', { name: /^Posts/ }) })
  for (const [label, href] of [
    ['Posts', '/admin/posts'],
    ['Case studies', '/admin/case-studies'],
    ['Team', '/admin/team'],
    ['Messages', '/admin/messages'],
    ['View the site', '/'],
  ] as const) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) }).first()).toHaveAttribute(
      'href',
      href
    )
  }
}

/** APP-TEMPLATE-WEBSITE-003 */
async function expectHomePage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'We design the screens people finish' })
  ).toBeVisible()

  // Selected work: the three featured case studies, each opening its own page
  const work = page.getByRole('region', { name: 'Selected work' })
  const workCards = galleryCards(work.locator('[data-component-type="gallery"]'))
  await expect(workCards).toHaveCount(3)
  for (const client of ['Tidewell Ferries', 'Northgate Clinic', 'Larder & Co']) {
    await expect(work, client).toContainText(client)
  }
  await expect(work).not.toContainText('Railhop')

  // From the blog: the three latest posts a visitor may read
  const blog = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { level: 2, name: 'From the blog' }) })
  await expect(galleryCards(blog.locator('[data-component-type="gallery"]'))).toHaveCount(3)
  for (const title of PUBLISHED.slice(0, 3)) await expect(blog, title).toContainText(title)
  await expect(blog).not.toContainText(SCHEDULED)
  await expect(blog).not.toContainText(DRAFT)

  // And one invitation to get in touch
  await expect(
    page.getByRole('heading', { name: 'Have a product people give up on?' })
  ).toBeVisible()
}

/** APP-TEMPLATE-WEBSITE-004 */
async function expectWorkAndACaseStudy(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/work`)
  await expect(page.getByRole('heading', { level: 1, name: 'Work' })).toBeVisible()
  const gallery = page.locator('[data-component-type="gallery"]')
  await expect(galleryCards(gallery)).toHaveCount(6)

  // A card opens the case study's own page, drawn from its record
  await gallery.getByText('Tidewell Ferries', { exact: true }).click()
  await expect(page).toHaveURL(`${url}/work/tidewell-ferries`)
  await expect(page.getByRole('heading', { level: 1, name: 'Tidewell Ferries' })).toBeVisible()
  await expect(page.getByText('Online bookings up 34 % in the first quarter').first()).toBeVisible()

  // A slug no case study holds answers 404
  expect((await fetch(`${url}/work/no-such-client`)).status).toBe(404)
}

/** APP-TEMPLATE-WEBSITE-005 */
async function expectBlogShowsPublishedOnly(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/blog`)
  await expect(page.getByRole('heading', { level: 1, name: 'Blog' })).toBeVisible()
  // Six posts a page: across its pages the blog lists the four Published posts, nothing else
  const listed = await blogCardTitles(page)
  expect([...listed].sort()).toEqual([...PUBLISHED].sort())
  expect(listed).not.toContain(SCHEDULED)
  expect(listed).not.toContain(DRAFT)

  // A post's own page: its title, its date as a visitor reads it, and its author's card
  const post = await page.goto(`${url}/blog/calmer-onboarding`)
  expect(post?.status()).toBe(200)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Shipping a calmer onboarding' })
  ).toBeVisible()
  await expect(page.getByText('6 November 2026').first()).toBeVisible()
  const author = page.getByRole('complementary', { name: 'About the author' })
  await expect(author).toContainText('Mina Sato')
  await expect(author).toContainText('Studio lead at Kestrel & Finch')

  // The scheduled post and the draft have no public address
  for (const slug of ['accessibility-audit', 'pricing-page']) {
    expect((await fetch(`${url}/blog/${slug}`)).status, slug).toBe(404)
  }

  // The records API reads the same rule: an anonymous caller lists the four Published posts
  const api = await fetch(`${url}/api/tables/posts/records?limit=100`)
  expect(api.status).toBe(200)
  const records = ((await api.json()) as { records: readonly RecordRow[] }).records
  expect(records).toHaveLength(4)
  expect(records.every((r) => r.fields['status'] === 'Published')).toBe(true)

  // And so does the feed
  const feed = await (await fetch(`${url}/feed.xml`)).text()
  expect(feed).toContain('Shipping a calmer onboarding')
  expect(feed).not.toContain(SCHEDULED)
  expect(feed).not.toContain(DRAFT)
}

/** APP-TEMPLATE-WEBSITE-006 */
async function expectTeamPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/team`)
  await expect(page.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible()
  const gallery = page.locator('[data-component-type="gallery"]')
  await expect(galleryCards(gallery)).toHaveCount(5)
  for (const name of ['Mina Sato', 'Jonah Reyes', 'Inès Morel', 'Tobi Adeyemi', 'Ruth Lindqvist']) {
    await expect(gallery, name).toContainText(name)
  }
}

const VISITOR = {
  name: 'Sofia Lindgren',
  email: 'sofia@quaylight.example',
  message: 'Our booking flow loses half the people at the payment step.',
} as const

/** APP-TEMPLATE-WEBSITE-007 */
async function expectContactMessageLands(page: Page, visitor: Page, url: string): Promise<void> {
  // A visitor, signed out, sends the contact form
  await visitor.goto(`${url}/contact`)
  await expect(visitor.getByRole('heading', { name: 'Talk to the studio' })).toBeVisible()
  const form = visitor
    .locator('form')
    .filter({ has: visitor.getByRole('button', { name: 'Send message' }) })
  await form.getByLabel('Name', { exact: false }).first().fill(VISITOR.name)
  await form.getByLabel('Email', { exact: false }).first().fill(VISITOR.email)
  await form.getByLabel('What are you working on?', { exact: false }).first().fill(VISITOR.message)
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(visitor.getByText('Message sent').first()).toBeVisible()

  // The message lands in the team's messages as New
  await signIn(page, url, MINA)
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'messages')).find(
            (r) => r.fields['email'] === VISITOR.email
          )?.fields['status'] ?? null,
        { timeout: 20_000 }
      )
      .toBe('New')
    const stored = await recordBy(page.request, url, 'messages', ['email', VISITOR.email])
    expect(stored.fields['name']).toBe(VISITOR.name)
    expect(stored.fields['message']).toBe(VISITOR.message)
  } finally {
    // Cleanup as the admin, so the other criteria sharing this app read the seed
    for (const row of await listRecords(page.request, url, 'messages')) {
      if (row.fields['email'] === VISITOR.email) {
        await page.request.delete(`${url}/api/tables/messages/records/${row.id}`)
      }
    }
  }
}

/** APP-TEMPLATE-WEBSITE-008 */
async function expectPostsGridAndViews(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/admin/posts`)
  await expect(page.getByRole('heading', { level: 1, name: 'Posts' })).toBeVisible()
  const grid = page.locator('[data-component-type="data-table"]')

  // The admin reads every post, drafts included, counted under the first column
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid.locator('tfoot')).toContainText('Posts: 6')

  // The toolbar searches, filters by status, exports, imports and adds
  const toolbar = page.getByRole('group', { name: 'Post controls' })
  await expect(toolbar.getByRole('searchbox', { name: 'Search posts' })).toBeVisible()
  await expect(toolbar.getByRole('combobox', { name: 'Status' })).toBeVisible()
  for (const label of ['Export CSV', 'Import CSV', 'New post']) {
    await expect(toolbar.getByRole('button', { name: label })).toBeVisible()
  }

  // The Views switcher: All posts by default, Not published yet keeps the two unpublished
  const views = page.getByRole('group', { name: 'Views' })
  await expect(views.getByRole('button', { name: 'All posts', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await views.getByRole('button', { name: 'Not published yet', exact: true }).click()
  await expect(recordRows(grid)).toHaveCount(2)
  await expect(grid).toContainText(SCHEDULED)
  await expect(grid).toContainText(DRAFT)

  // By author groups the posts under each author
  await views.getByRole('button', { name: 'By author', exact: true }).click()
  await expect(views.getByRole('button', { name: 'By author', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(recordRows(grid)).toHaveCount(6)
  await expect(grid).toContainText('Jonah Reyes (2)')

  // A row opens the post in place
  await views.getByRole('button', { name: 'All posts', exact: true }).click()
  await recordRows(grid).filter({ hasText: DRAFT }).locator('td[data-field="title"]').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByLabel('Slug', { exact: true })).toHaveValue('pricing-page')
}

/** APP-TEMPLATE-WEBSITE-009 */
async function expectPublishingADraft(page: Page, url: string): Promise<void> {
  const mina = await apiAs(url, MINA)
  try {
    const draft = await recordBy(mina, url, 'posts', ['slug', 'pricing-page'])
    expect(draft.fields['status']).toBe('Draft')
    expect((await fetch(`${url}/blog/pricing-page`)).status).toBe(404)

    // Mina publishes the draft, dated today
    const published = await mina.patch(`/api/tables/posts/records/${draft.id}`, {
      data: { fields: { status: 'Published', published_at: SEED_DAY } },
    })
    expect(published.status()).toBe(200)
    try {
      // Its page answers, and the blog lists it with the others
      await page.goto(`${url}/blog/pricing-page`)
      await expect(page.getByRole('heading', { level: 1, name: DRAFT })).toBeVisible()
      await page.goto(`${url}/blog`)
      const listed = await blogCardTitles(page)
      expect(listed).toHaveLength(5)
      expect(listed).toContain(DRAFT)
    } finally {
      // Put the draft back, so the other criteria sharing this app read the seed
      await mina.patch(`/api/tables/posts/records/${draft.id}`, {
        data: { fields: { status: 'Draft', published_at: null } },
      })
    }
  } finally {
    await mina.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-010 */
async function expectEditorRole(page: Page, url: string): Promise<void> {
  const jonah = await apiAs(url, JONAH)
  try {
    // An editor reads every post, the draft and the scheduled one included
    const posts = await listRecords(jonah, url, 'posts')
    expect(posts).toHaveLength(6)
    expect(posts.some((r) => r.fields['slug'] === 'pricing-page')).toBe(true)

    // …and adds one, which is filed as a Draft whatever he asked
    const created = await jonah.post('/api/tables/posts/records', {
      data: {
        fields: {
          title: 'Notes from a design sprint',
          slug: 'design-sprint-notes',
          summary: 'Five days, one prototype.',
          body: '<p>Five days, one prototype.</p>',
        },
      },
    })
    expect(created.status()).toBe(201)
    const draft = await recordBy(jonah, url, 'posts', ['slug', 'design-sprint-notes'])
    try {
      expect(draft.fields['status']).toBe('Draft')
      // Setting it Published answers 404, never 403, and it stays a Draft
      const publish = await jonah.patch(`/api/tables/posts/records/${draft.id}`, {
        data: { fields: { status: 'Published', published_at: SEED_DAY } },
      })
      expect(publish.status()).toBe(404)
      expect(
        (await recordBy(jonah, url, 'posts', ['slug', 'design-sprint-notes'])).fields['status']
      ).toBe('Draft')
      expect((await fetch(`${url}/blog/design-sprint-notes`)).status).toBe(404)
    } finally {
      // Mina removes it, so the other criteria read the seed
      const mina = await apiAs(url, MINA)
      await mina.delete(`/api/tables/posts/records/${draft.id}`)
      await mina.dispose()
    }

    // An editor answers a message…
    const message = await recordBy(jonah, url, 'messages', ['email', 'ola@tidewell.example'])
    const answered = await jonah.patch(`/api/tables/messages/records/${message.id}`, {
      data: { fields: { status: 'Answered' } },
    })
    expect(answered.status()).toBe(200)
    // …but deleting it answers 404, never 403, and it stays
    expect((await jonah.delete(`/api/tables/messages/records/${message.id}`)).status()).toBe(404)
    expect((await listRecords(jonah, url, 'messages')).some((r) => r.id === message.id)).toBe(true)

    // Put it back to New, then read the inbox as Jonah: To answer holds the three New
    await jonah.patch(`/api/tables/messages/records/${message.id}`, {
      data: { fields: { status: 'New' } },
    })
    await signIn(page, url, JONAH)
    await page.goto(`${url}/admin/messages`)
    await expect(page.getByRole('heading', { level: 1, name: 'Messages' })).toBeVisible()
    const views = page.getByRole('group', { name: 'Views' })
    await expect(views.getByRole('button', { name: 'To answer', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    const grid = page.locator('[data-component-type="data-table"]')
    await expect(recordRows(grid)).toHaveCount(3)
    await expect(grid).toContainText('Ola Berg')
    await expect(grid).not.toContainText('Hana Kobayashi')
  } finally {
    await jonah.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-011 */
async function expectEmptyScaffoldGuides(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    // The scaffold carries no demo data and validates as it is
    expect(existsSync(join(ws.dir, 'seed')), 'the demo seed was scaffolded').toBe(false)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      // Each public list says it is empty and where its content comes from
      await page.goto(`${server.url}/blog`)
      await expect(
        page
          .getByText(
            'No posts yet. Write the first one behind the team sign-in, or bring your existing posts across with sovrium import.'
          )
          .first()
      ).toBeVisible()
      await page.goto(`${server.url}/work`)
      await expect(page.getByText('No case study yet.', { exact: false }).first()).toBeVisible()
      await page.goto(`${server.url}/team`)
      await expect(
        page.getByText('No one on the team page yet.', { exact: false }).first()
      ).toBeVisible()

      // The home page says what each section waits for, rather than failing
      await page.goto(`${server.url}/`)
      await expect(
        page
          .getByText('No featured case study yet. Tick Featured on a case study to show it here.')
          .first()
      ).toBeVisible()
      await expect(
        page.getByText('No post published yet. The first one appears here.').first()
      ).toBeVisible()

      // The first admin from the environment signs in to an empty Posts grid
      await signIn(page, server.url, MINA)
      await page.goto(`${server.url}/admin/posts`)
      await expect(page.getByText('No posts in this view.').first()).toBeVisible()
      await expect(recordRows(page.locator('[data-component-type="data-table"]'))).toHaveCount(0)

      // And the contact form answers, ready for its first message
      expect((await fetch(`${server.url}/forms/contact`)).status).toBe(200)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-WEBSITE-012 */
async function expectWebflowSiteLands(page: Page): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await scaffoldWithoutDemo()
  try {
    // The site's CMS and forms are fetched from the (fake) vendor into a snapshot
    const snapshot = join(ws.dir, '.sovrium-imports', 'webflow')
    const fetched = await captureCliCommand(
      'import',
      ['fetch', `webflow:${WEBFLOW_SITE_ID}`, '--out', snapshot],
      { cwd: ws.dir, env: { ...vendor.env, WEBFLOW_TOKEN: 'x' }, timeout: 90_000 }
    )
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    // The dry run says what it would add: a table per collection, the forms, a page each
    const env = serverEnv(ws.dataDir)
    const dryRun = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--pages'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(dryRun.exitCode, dryRun.stderr).toBe(0)
    for (const name of ['guide_entries', 'encyclopedia_entries', 'quote-request']) {
      expect(dryRun.stdout, name).toContain(name)
    }

    // Written and applied, with a page to browse each collection
    const imported = await captureCliCommand(
      'import',
      [snapshot, '--config', ws.configPath, '--write', '--apply', '--pages'],
      { cwd: ws.dir, env, timeout: 90_000 }
    )
    expect(imported.exitCode, imported.stderr).toBe(0)
    expect(imported.stdout).toContain('guide_entries: 3 inserted')

    // The site export's pages stop on this app's own home and contact pages…
    const zip = await writeWebflowSiteExport(ws.dir)
    const beforePages = await readFile(ws.configPath, 'utf8')
    const refused = await captureCliCommand('import', [zip, '--config', ws.configPath, '--write'], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(refused.exitCode).not.toBe(0)
    const refusal = `${refused.stdout}\n${refused.stderr}`
    expect(refusal).toContain('changed nothing')
    for (const name of ['home', 'contact']) {
      expect(refusal, name).toContain(`The config already has a page named "${name}"`)
    }
    const appYaml = await readFile(ws.configPath, 'utf8')
    expect(appYaml, 'the refused run wrote app.yaml').toBe(beforePages)

    // …and land once those two are removed from app.yaml, as the migrate step says
    const trimmed = appYaml
      .split('\n')
      .filter((line) => !/\$ref: \.\/config\/pages\/(home|contact)\.yaml\s*$/.test(line))
      .join('\n')
    expect(trimmed).not.toBe(appYaml)
    await writeFile(ws.configPath, trimmed)
    const pages = await captureCliCommand('import', [zip, '--config', ws.configPath, '--write'], {
      cwd: ws.dir,
      env,
      timeout: 90_000,
    })
    expect(pages.exitCode, `${pages.stdout}\n${pages.stderr}`).toBe(0)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env,
    })
    try {
      // The exported page answers at its own address, beside the template's pages
      await page.goto(`${server.url}/about`)
      await expect(page.getByRole('heading', { level: 1, name: 'Since 1987' })).toBeVisible()
      expect((await fetch(`${server.url}/blog`)).status).toBe(200)

      // The site's forms answer, the CMS one and the export's own
      expect((await fetch(`${server.url}/forms/quote-request`)).status).toBe(200)
      expect((await fetch(`${server.url}/forms/mooring-request`)).status).toBe(200)

      // The collection's items are in their table, behind the sign-in
      expect((await fetch(`${server.url}/api/tables/guide_entries/records`)).status).toBe(401)
      await signIn(page, server.url, MINA)
      await page.goto(`${server.url}/guide_entries`)
      const grid = page.locator('[data-component-type="data-table"]')
      await expect(recordRows(grid)).toHaveCount(3)
      for (const name of ['Canoe', 'Signal Horn', 'Roll-Up Tow-Line']) {
        await expect(grid, name).toContainText(name)
      }
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

test.describe('US-TEMPLATE-WEBSITE-001: The Kestrel & Finch studio site demo', () => {
  let app: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    app = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(app)
  })

  const url = (): string => {
    if (app === undefined) throw new Error('the template did not boot')
    return app.url
  }

  test(
    'APP-TEMPLATE-WEBSITE-001: validates, boots, names the studio on sign-in, opens every public page to anyone and guards the team pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and its pages are requested without a session
      // THEN: it validates, the sign-in page names the studio, the public pages answer 200,
      // an unknown address 404, every team page redirects to sign-in, and the messages API 401
      await expectValidatesAndOpensThePublicSite(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-002: both seeded accounts sign in and land on Posts, whose sidebar leads to the case studies, the team, the messages and the site',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      for (const email of [MINA, JONAH]) {
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          // GIVEN: the sign-in page
          // WHEN: a seeded account signs in with the seed password
          // THEN: it lands on Posts, with the five sidebar entries
          await expectSignsInToThePosts(page, url(), email)
        } finally {
          await context.close()
        }
      }
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-003: the home page shows the hero, the three featured case studies, the three latest published posts and the call to action',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no account
      // WHEN: they open the home page
      // THEN: the hero, Selected work with the three featured clients, From the blog with the
      // three latest Published posts, and the closing call to action
      await expectHomePage(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-004: Work lists the six case studies and a card opens the case study at its own address; an unknown slug answers 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor on /work
      // WHEN: they open the Tidewell Ferries card
      // THEN: six cards; /work/tidewell-ferries shows the client and its result; a made-up slug 404s
      await expectWorkAndACaseStudy(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-005: the blog, a post page, the records API and the feed show the four Published posts only; the scheduled post and the draft answer 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no account
      // WHEN: they open /blog, a post, the two unpublished addresses, the records API and the feed
      // THEN: four posts listed, the post with its date and author card, two 404s,
      // four records, and a feed without the unpublished titles
      await expectBlogShowsPublishedOnly(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-006: the team page lists the five people of the studio',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no account
      // WHEN: they open /team
      // THEN: five cards, one per person in the team table
      await expectTeamPage(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-007: a visitor sends the contact form, sees Message sent, and the message lands in the team messages as New',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      const context = await browser.newContext()
      const visitor = await context.newPage()
      try {
        // GIVEN: a signed-out visitor on /contact
        // WHEN: they fill name, email and message and send
        // THEN: Message sent shows, and a messages record with that email is New
        await expectContactMessageLands(page, visitor, url())
      } finally {
        await context.close()
      }
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-008: the Posts grid lists all six posts to the admin with a toolbar, its views keep the two unpublished or group by author, and a row opens the post in place',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Mina, the admin, signed in
      await signIn(page, url(), MINA)
      // WHEN: she opens Posts, its Not published yet and By author views, then a row
      // THEN: six rows counted under the grid, two unpublished, grouped by author, a sheet
      await expectPostsGridAndViews(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-009: the admin publishes the draft; its address answers and the blog lists it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Mina, the admin, and the pricing-page draft whose address answers 404
      // WHEN: she sets its status to Published, dated today
      // THEN: /blog/pricing-page shows the post, and /blog lists five posts
      await expectPublishingADraft(page, url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-010: an editor reads all six posts, drafts included, adds a post that is filed as a Draft and cannot set it Published, answers a message but cannot delete it, and finds the three new messages under To answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah, an editor
      // WHEN: he lists the posts, adds one and asks to publish it, answers then tries to delete
      // a message, then opens Messages
      // THEN: six posts, a Draft that a 404 leaves a Draft, 200 on the edit, 404 on the delete,
      // and three rows under To answer
      await expectEditorRole(page, url())
    }
  )
})

test.describe('US-TEMPLATE-WEBSITE-001: starting empty, and bringing a Webflow site', () => {
  test(
    'APP-TEMPLATE-WEBSITE-011: the --no-demo scaffold validates, boots, and each public list and the Posts grid say they are empty and where content comes from',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template website --no-demo
      // WHEN: it is validated and started, and the blog, work, team, home and Posts pages open
      // THEN: no seed was scaffolded, it validates, each list shows its empty message,
      // and /forms/contact answers 200
      await expectEmptyScaffoldGuides(page)
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-012: a Webflow site fetched and imported into the empty scaffold brings its collections, forms and, once the clashing pages are removed, its exported pages',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      // GIVEN: the --no-demo scaffold, the sandbox site served by the fake vendor, and a code export
      // WHEN: sovrium import fetch webflow:<siteId>, a dry run, --write --apply --pages, then the
      // export, refused, then imported once home and contact are removed from app.yaml, then start
      // THEN: 3 guide entries are inserted, /about shows the exported page, both forms answer,
      // the admin reads the three entries and an anonymous caller is refused
      await expectWebflowSiteLands(page)
    }
  )
})

test.describe('the storyline', () => {
  let storyApp: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    storyApp = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(storyApp)
  })

  const url = (): string => {
    if (storyApp === undefined) throw new Error('the template did not boot')
    return storyApp.url
  }

  test(
    'APP-TEMPLATE-WEBSITE-REGRESSION: the Kestrel & Finch storyline runs end to end, then starts empty and imports a Webflow site',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(720_000)

      await test.step('APP-TEMPLATE-WEBSITE-001: validates, opens the public site, guards the team pages', async () => {
        await expectValidatesAndOpensThePublicSite(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-003: the home page', async () => {
        await expectHomePage(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-004: the work page and a case study', async () => {
        await expectWorkAndACaseStudy(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-005: the blog shows Published posts only', async () => {
        await expectBlogShowsPublishedOnly(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-006: the team page', async () => {
        await expectTeamPage(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-007: a visitor sends the contact form', async () => {
        const context = await browser.newContext()
        try {
          await expectContactMessageLands(page, await context.newPage(), url())
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-WEBSITE-002: Mina signs in to Posts', async () => {
        const context = await browser.newContext()
        try {
          await expectSignsInToThePosts(await context.newPage(), url(), MINA)
        } finally {
          await context.close()
        }
      })

      await test.step('APP-TEMPLATE-WEBSITE-008: the Posts grid and its views', async () => {
        await signIn(page, url(), MINA)
        await expectPostsGridAndViews(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-009: Mina publishes the draft', async () => {
        await expectPublishingADraft(page, url())
      })

      await test.step('APP-TEMPLATE-WEBSITE-010: Jonah, an editor', async () => {
        await expectEditorRole(page, url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-WEBSITE-011: the --no-demo scaffold starts empty, with guidance', async () => {
        await expectEmptyScaffoldGuides(page)
      })

      // Reboot: the empty scaffold again, with a Webflow site imported into it
      await test.step('APP-TEMPLATE-WEBSITE-012: a Webflow site lands', async () => {
        await expectWebflowSiteLands(page)
      })
    }
  )
})
