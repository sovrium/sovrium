/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { test, expect } from '@/specs/fixtures'
import {
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import type { Browser, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the installable app's offline shell
 *
 * User Story: US-PAGES-META-INSTALL
 * Source: src/domain/models/app/install/install.ts
 *
 * `install: { offline: true }` registers a service worker that caches the
 * built static assets and one offline page — never an API answer and never a
 * page's HTML, so nothing a signed-in reader saw stays on a shared device. Its
 * cache is named after the release, so a new release replaces it; removing
 * `offline` unregisters it. The manifest half of the key is specced beside the
 * favicons (`favicons.spec.ts`, APP-PAGES-FAVICONSET-010..012).
 *
 * Two criteria restart the app on the SAME address — a service worker belongs to one origin, so a
 * server on a new port would be a new site — which the CLI server's fixed `port` gives; every other
 * criterion boots in process.
 */

const PASSWORD = 'RiversideOffline2026!'
const MEMBER = { email: 'lea.garnier@riverside.example', password: PASSWORD, name: 'Léa Garnier' }

/**
 * The Riverside studio, installable, with a bookings table a signed-in member
 * reads. `version: false` leaves the app's own version undeclared.
 */
const studio = (install: Record<string, unknown>, version: string | false = '1.4.0') => ({
  name: 'riverside-studio',
  ...(version === false ? {} : { version }),
  install,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'bookings',
      fields: [{ id: 1, name: 'band', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin', 'member'] as const, create: ['admin', 'member'] as const },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Riverside Studio', description: 'The studio home' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Riverside Studio' }],
    },
    {
      name: 'bookings',
      path: '/bookings',
      meta: { lang: 'en-US', title: 'Bookings', description: 'The bookings of the studio' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Bookings' },
        {
          type: 'table' as const,
          dataSource: { table: 'bookings' },
          columns: [{ field: 'band', label: 'Band' }],
        },
      ],
    },
  ],
})

/** The page's service-worker registrations, as script address and scope. */
const registrations = (page: Page) =>
  page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
      script: new URL(
        (registration.active ?? registration.waiting ?? registration.installing)?.scriptURL ?? '',
        location.href
      ).pathname,
      scope: new URL(registration.scope).pathname,
    }))
  )

/**
 * Wait until a service worker controls the page — first that one registers at
 * all, which is the failure a page with no offline shell shows, then that it
 * has taken the page over (a first visit is controlled from its first reload).
 */
const waitForController = async (page: Page) => {
  await expect
    .poll(() => registrations(page), { message: 'a service worker registers' })
    .toHaveLength(1)
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    await page.reload()
  }
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true)
}

/** Every request URL the page's caches hold, by cache name. */
const cachedUrls = (page: Page) =>
  page.evaluate(async () => {
    const names = await caches.keys()
    return Object.fromEntries(
      await Promise.all(
        names.map(async (name) => {
          const keys = await (await caches.open(name)).keys()
          return [name, keys.map((request) => new URL(request.url).pathname)] as const
        })
      )
    ) as Record<string, readonly string[]>
  })

/**
 * The body of APP-INSTALL-004, walked by its @spec and the regression: three
 * releases served one after another on one address. Answers what the page
 * holds once the offline shell is turned off.
 */
const releaseCycle = async (browser: Browser) => {
  // GIVEN: release 1.4.0 of the studio is served on one address and opened once
  const first = await createTempConfigFile(
    JSON.stringify(studio({ offline: true }, '1.4.0')),
    'json'
  )
  const second = await createTempConfigFile(
    JSON.stringify(studio({ offline: true }, '1.5.0')),
    'json'
  )
  const third = await createTempConfigFile(JSON.stringify(studio({}, '1.5.0')), 'json')
  const context = await browser.newContext()
  // `development`, as the in-process servers run: a CLI started with no
  // NODE_ENV is a local-dev server whose live reload re-opens the page when
  // the server behind it restarts, racing every reload below.
  const env = { NODE_ENV: 'development' }
  try {
    const release14 = await startCliWithConfigFile(first, { port: 0, env })
    const port = release14.port
    const page = await context.newPage()
    await page.goto(`${release14.url}/`)
    await waitForController(page)
    const before = Object.keys(await cachedUrls(page))
    expect(before.length).toBeGreaterThan(0)
    await release14.cleanup()

    // WHEN: release 1.5.0 is served on the same address and the app is opened again
    const release15 = await startCliWithConfigFile(second, { port, env })
    try {
      await page.reload()
      await page.reload()

      // THEN: the caches of 1.4.0 are gone and the new release's are in place
      await expect
        .poll(async () => Object.keys(await cachedUrls(page)), { timeout: 15_000 })
        .not.toEqual(before)
      const after = Object.keys(await cachedUrls(page))
      expect(after.filter((name) => before.includes(name))).toEqual([])
      expect(after.length).toBeGreaterThan(0)
    } finally {
      await release15.cleanup()
    }

    // WHEN: the next release turns the offline shell off
    const release15Off = await startCliWithConfigFile(third, { port, env })
    try {
      await page.reload()
      await page.reload()

      // THEN: the worker is unregistered on that visit, and its caches with it
      await expect.poll(() => registrations(page), { timeout: 15_000 }).toEqual([])
      await expect.poll(async () => Object.keys(await cachedUrls(page))).toEqual([])
      return { registrations: await registrations(page), caches: await cachedUrls(page) }
    } finally {
      await release15Off.cleanup()
    }
  } finally {
    await context.close()
    await Promise.all([first, second, third].map((path) => cleanupTempConfigFile(path)))
  }
}

/**
 * The body of APP-INSTALL-005, walked by its @spec and the regression, on a
 * versionless studio already served: a device keeps the cache an earlier
 * engine release left, and the app is opened again on this engine release.
 * Answers how many caches remain, whether they carry the engine release, and
 * whether the earlier release's script copy is still the one served.
 */
const engineUpgradeVisit = async (page: Page) => {
  const engine = (
    JSON.parse(await readFile('package.json', 'utf-8')) as { readonly version: string }
  ).version
  await page.goto('/')
  await waitForController(page)

  // GIVEN: a reader's device still holding the cache an earlier engine release
  // left for this versionless app: the name it used, `sovrium-shell-` with an
  // empty app version, and a script copy that release served
  await page.evaluate(async () => {
    const previous = await caches.open('sovrium-shell-')
    await previous.put(
      '/assets/scroll-animation.js',
      new Response('/* served by the previous engine release */', {
        headers: { 'Content-Type': 'text/javascript' },
      })
    )
  })

  // WHEN: she opens the app again, on this engine release
  await page.reload()
  await waitForController(page)

  // THEN: the earlier release's cache is gone, and the one cache in place is
  // named after this engine release, though the app declares no version
  await expect
    .poll(async () => Object.keys(await cachedUrls(page)), { timeout: 15_000 })
    .not.toContain('sovrium-shell-')
  const names = Object.keys(await cachedUrls(page))

  // …so the previous release's copy of the script is no longer served offline
  const stale = await page.evaluate(async () => {
    const match = await caches.match('/assets/scroll-animation.js')
    return match === undefined ? undefined : await match.text()
  })
  return {
    caches: names.length,
    namedAfterEngine: names.every((name) => name.includes(engine)),
    previousCopyServed: stale === '/* served by the previous engine release */',
  }
}

test.describe('US-PAGES-META-INSTALL: an installable app with an offline shell', () => {
  test(
    'APP-INSTALL-001: with offline on, the app registers one service worker over its whole origin; with install alone, it registers none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the studio installable with its offline shell
      await startServerWithSchema(studio({ offline: true }))

      // WHEN: a reader opens it
      await page.goto('/')

      // THEN: one service worker is registered, from the engine's script, over the whole site
      await expect
        .poll(() => registrations(page))
        .toEqual([{ script: '/service-worker.js', scope: '/' }])

      // GIVEN: the same studio installable without the offline shell
      await startServerWithSchema(studio({}), { freshDatabase: true })

      // WHEN: a reader opens it
      await page.goto('/')
      await expect(page.getByRole('heading', { name: 'Riverside Studio' })).toBeVisible()

      // THEN: no worker is registered and none is served
      expect(await registrations(page)).toEqual([])
      expect((await page.request.get('/service-worker.js')).status()).toBe(404)
    }
  )

  test(
    "APP-INSTALL-002: the offline shell caches the built assets and its offline page, never an API answer nor a page's HTML, even for a signed-in member",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa, a member, browses the bookings of an installable studio
      await startServerWithSchema(studio({ offline: true }))
      await createAuthenticatedMember(MEMBER)
      const booked = await request.post('/api/tables/bookings/records', {
        data: { fields: { band: 'The Lumberjacks' } },
      })
      expect(booked.status(), await booked.text()).toBe(201)
      await page.goto('/')
      await waitForController(page)
      const apiAnswers: string[] = []
      page.on('response', (response) => {
        if (new URL(response.url()).pathname.startsWith('/api/')) apiAnswers.push(response.url())
      })
      await page.goto('/bookings')
      await expect(page.getByRole('cell', { name: 'The Lumberjacks' })).toBeVisible()
      await page.goto('/')

      // WHEN: the caches the worker keeps are read
      const cached = Object.values(await cachedUrls(page)).flat()

      // THEN: it holds built static assets (the positive control)…
      expect(cached.some((path) => /\.(js|css)$/.test(path))).toBe(true)

      // …and nothing else a member saw: no API answer, though the bookings were
      // read through the API, and no page's HTML
      expect(apiAnswers.length).toBeGreaterThan(0)
      expect(cached.filter((path) => path.startsWith('/api/'))).toEqual([])
      expect(cached.filter((path) => path === '/' || path === '/bookings')).toEqual([])
      expect(cached.filter((path) => path.startsWith('/_admin'))).toEqual([])
    }
  )

  test(
    'APP-INSTALL-003: with the network gone, the installed app opens its offline page saying it is offline',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a reader has opened the installable studio once, so its worker is in place
      await startServerWithSchema(studio({ offline: true }))
      await page.goto('/')
      await waitForController(page)

      // WHEN: the device goes offline and she opens the bookings
      await page.context().setOffline(true)
      await page.goto('/bookings').catch(() => undefined)

      // THEN: the app's offline page answers, saying she is offline, styled by
      // the cached assets rather than the browser's own error page
      await expect(page.getByRole('heading', { name: /offline/i })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Bookings' })).toHaveCount(0)
      await page.context().setOffline(false)
    }
  )

  test(
    'APP-INSTALL-004: a new release replaces the cache of the previous one, and removing offline unregisters the worker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ browser }) => {
      // GIVEN: release 1.4.0, then 1.5.0, then 1.5.0 without offline, on one address
      // WHEN: the app is opened again after each
      // THEN: each release replaces the last one's caches, and the last unregisters the worker
      const left = await releaseCycle(browser)
      expect(left).toEqual({ registrations: [], caches: {} })
    }
  )

  test(
    "APP-INSTALL-005: an app that declares no version still drops the previous engine release's shell cache on the next visit, its cache named after the engine release",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the studio installable with its offline shell and NO version of its own
      await startServerWithSchema(studio({ offline: true }, false))
      // WHEN: a device holding an earlier engine release's cache opens it again
      // THEN: that cache is gone, and the one in place is named after this engine release
      expect(await engineUpgradeVisit(page)).toEqual({
        caches: 1,
        namedAfterEngine: true,
        previousCopyServed: false,
      })
    }
  )

  test(
    'APP-INSTALL-REGRESSION: a member installs the studio, browses it, loses the network and finds the offline page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedMember }) => {
      await startServerWithSchema(studio({ offline: true }))
      await createAuthenticatedMember(MEMBER)

      await test.step('APP-INSTALL-001: one service worker over the whole origin', async () => {
        await page.goto('/')
        await expect
          .poll(() => registrations(page))
          .toEqual([{ script: '/service-worker.js', scope: '/' }])
      })

      await test.step("APP-INSTALL-002: no API answer and no page's HTML in the cache", async () => {
        await waitForController(page)
        const booked = await request.post('/api/tables/bookings/records', {
          data: { fields: { band: 'The Lumberjacks' } },
        })
        expect(booked.status()).toBe(201)
        await page.goto('/bookings')
        await expect(page.getByRole('cell', { name: 'The Lumberjacks' })).toBeVisible()
        const cached = Object.values(await cachedUrls(page)).flat()
        expect(cached.some((path) => /\.(js|css)$/.test(path))).toBe(true)
        expect(cached.filter((path) => path.startsWith('/api/') || path === '/bookings')).toEqual(
          []
        )
      })

      await test.step('APP-INSTALL-003: offline, the offline page answers', async () => {
        await page.context().setOffline(true)
        await page.goto('/bookings').catch(() => undefined)
        await expect(page.getByRole('heading', { name: /offline/i })).toBeVisible()
        await page.context().setOffline(false)
      })

      await test.step('APP-INSTALL-004: a new release replaces the cache, and turning offline off unregisters the worker', async () => {
        expect(await releaseCycle(browser)).toEqual({ registrations: [], caches: {} })
      })

      await test.step("APP-INSTALL-005: a versionless app drops an earlier engine release's cache", async () => {
        await startServerWithSchema(studio({ offline: true }, false), { freshDatabase: true })
        expect(await engineUpgradeVisit(page)).toEqual({
          caches: 1,
          namedAfterEngine: true,
          previousCopyServed: false,
        })
      })
    }
  )
})
