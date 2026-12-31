/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  MINA,
  PUBLISHED,
  blogCardTitles,
  dataGrid,
  expectDrawerToShow,
  galleryCardTexts,
  galleryCards,
  listRecords,
  openedDrawer,
  recordBy,
  removeMessages,
  rowOpener,
  scaffoldFile,
  scaffoldNotes,
  scaffoldTemplate,
  sendContact,
  signIn,
  useSeededTemplate,
} from './kestrel'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the website template: pages, design and the site (area APP)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-007)
 * Rows: docs/user-stories/template-apps/website/stories.md, APP-01 to APP-35
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others. The public pages are read as a visitor with no
 * session.
 *
 * The app boots against the E2E AI mock and with mail pointed at the shared mail catcher, for the
 * translation and confirmation criteria.
 */

const ai = new AiTestHelper()
const mailpit = new MailpitHelper()

/** The featured post's summary, in the two languages the seed writes it in. */
const CALMER_SUMMARY_EN =
  "Three changes that halved the drop-off on a ferry operator's sign-up, and the one we tried first that made it worse."
const CALMER_SUMMARY_FR =
  "Trois changements qui ont divisé par deux les abandons à l'inscription d'un armateur de ferries, et celui que nous avions d'abord essayé, qui a tout aggravé."

/** The featured post's French title, from its `title_fr` field. */
const CALMER_TITLE_FR = 'Une inscription plus calme'

/** The password the studio gives a client for /preview (CLIENT_PREVIEW_PASSWORD). */
const PREVIEW_PASSWORD = 'tidewell-preview-2026'

/** The library blocks the template places on its public pages. */
const PAGE_BLOCKS = ['hero-split-image', 'cta-banner', 'not-found-centered'] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-031 — APP-01 */
async function expectNotFoundPage(page: Page, url: string): Promise<void> {
  const response = await page.goto(`${url}/blog/no-such-post`)
  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('This page is not here')
  await expect(page.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute(
    'href',
    '/'
  )
  await expect(page.getByRole('link', { name: 'Read the blog' })).toHaveAttribute('href', '/blog')
}

/** APP-TEMPLATE-WEBSITE-032 — APP-02 */
async function expectAPagePerRecord(page: Page, url: string): Promise<void> {
  // A case study has a page of its own at its slug
  await page.goto(`${url}/work/northgate-clinic`)
  await expect(page.getByRole('heading', { level: 1, name: 'Northgate Clinic' })).toBeVisible()

  // A post page links to the post published before it
  await page.goto(`${url}/blog/research-in-a-week`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PUBLISHED[1])
  const previous = page.getByRole('navigation', { name: 'Previous post' }).getByRole('link')
  await expect(previous).toHaveAttribute('href', '/blog/handover')
  await expect(previous).toContainText(PUBLISHED[2])
  // And the oldest post, with nothing published before it, has no such link
  await page.goto(`${url}/blog/empty-states`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PUBLISHED[3])
  await expect(
    page.getByRole('navigation', { name: 'Previous post' }).getByRole('link')
  ).toHaveCount(0)
}

/** APP-TEMPLATE-WEBSITE-033 — APP-03 */
async function expectNoBadgeAndAnAddress(page: Page, url: string): Promise<void> {
  // The site carries no floating vendor badge
  await page.goto(`${url}/`)
  await expect(page.getByTestId('sovrium-badge')).toHaveCount(0)
  // And the scaffold names the address the site is published on
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('BASE_URL=')
  expect(env).toContain('the RSS feed, the sitemap')
}

/** APP-TEMPLATE-WEBSITE-034 — APP-13 */
async function expectLibraryBlocksPlaced(page: Page, url: string): Promise<void> {
  // The sections are blocks of the app library, kept as files of their own
  const scaffold = await scaffoldTemplate({ demo: false })
  try {
    for (const block of PAGE_BLOCKS) {
      const file = await readFile(join(scaffold.dir, 'library', 'block', `${block}.yaml`), 'utf8')
      expect(file, block).toContain(`# sovrium-library: block/${block}@`)
    }
  } finally {
    await scaffold.cleanup()
  }
  // Each one is placed on its page
  await page.goto(`${url}/`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'We design the screens people finish' })
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'From the blog' })).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Have a product people give up on?' })
  ).toBeVisible()
  await page.goto(`${url}/blog/no-such-post`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('This page is not here')
}

/** APP-TEMPLATE-WEBSITE-035 — APP-14 */
async function expectStudioColours(page: Page, url: string): Promise<void> {
  const primary = (): Promise<string> =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
    )
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}/`)
  const light = await primary()
  expect(light).toContain('0.45 0.12 40')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  const dark = await primary()
  expect(dark).toContain('0.76 0.12 45')
  await page.emulateMedia({ colorScheme: 'light' })
}

/** APP-TEMPLATE-WEBSITE-036 — APP-15 */
async function expectPhoneLayout(page: Page, url: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    await page.goto(`${url}/work`)
    const gallery = page.locator('[data-component-type="gallery"]').first()
    const cards = galleryCards(gallery)
    await expect(cards).toHaveCount(6)
    // The cards hold their case studies, each with its cover, before anything is measured
    const covers = gallery.locator('[data-slot="gallery-cover"] img')
    await expect(covers).toHaveCount(6)
    // One case study per row on a phone
    const first = await cards.nth(0).boundingBox()
    const second = await cards.nth(1).boundingBox()
    expect(second?.x).toBe(first?.x)
    expect(Number(second?.y)).toBeGreaterThan(Number(first?.y))
    // The covers below the first screen wait until they are needed
    const lazy = gallery.locator('[data-slot="gallery-cover"] img[loading="lazy"]')
    expect(await lazy.count()).toBeGreaterThan(0)
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 })
  }
}

/** APP-TEMPLATE-WEBSITE-037 — APP-16 */
async function expectSelfHostedFaces(page: Page, url: string): Promise<void> {
  const fontHosts: string[] = []
  page.on('request', (request) => {
    if (/fonts\.(googleapis|gstatic)\.com|use\.typekit|fonts\.bunny/.test(request.url())) {
      fontHosts.push(request.url())
    }
  })
  await page.goto(`${url}/blog`)
  await expect(
    galleryCards(page.locator('[data-component-type="gallery"]').first()).first()
  ).toBeVisible()
  const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
  expect(family).toMatch(/Geist/i)
  expect(fontHosts).toEqual([])
}

/** APP-TEMPLATE-WEBSITE-038 — APP-17 */
async function expectDensityPerZone(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
  await signIn(page, url, MINA)
  await page.goto(`${url}/admin/posts`)
  await expect(page.locator('html')).toHaveAttribute('data-density', 'cozy')
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-039 — APP-19 */
async function expectNavigationAndBreadcrumb(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const sections = page.getByRole('navigation', { name: 'Sections' })
  for (const [name, href] of [
    ['Work', '/work'],
    ['Blog', '/blog'],
    ['Team', '/team'],
    ['Contact', '/contact'],
  ] as const) {
    await expect(sections.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
  }
  await page.goto(`${url}/blog/handover`)
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' })
  await crumbs.getByRole('link', { name: 'Blog' }).click()
  await expect(page).toHaveURL(`${url}/blog`)
}

/** APP-TEMPLATE-WEBSITE-040 — APP-20 */
async function expectPostMetadata(page: Page, url: string): Promise<void> {
  const post = await recordBy(page.request, url, 'posts', ['slug', 'empty-states'])
  await page.goto(`${url}/blog/empty-states`)
  await expect(page).toHaveTitle(`${String(post.fields['title'])} · Kestrel & Finch`)
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    String(post.fields['summary'])
  )
}

/** APP-TEMPLATE-WEBSITE-041 — APP-21 */
async function expectSitemapAndRobots(url: string): Promise<void> {
  const sitemap = await (await fetch(`${url}/sitemap.xml`)).text()
  // The published posts and every case study are listed, the unpublished ones are not
  for (const slug of ['calmer-onboarding', 'empty-states']) {
    expect(sitemap).toContain(`/blog/${slug}</loc>`)
  }
  expect(sitemap).toContain('/work/tidewell-ferries</loc>')
  expect(sitemap).not.toContain('/blog/pricing-page')
  expect(sitemap).not.toContain('/blog/accessibility-audit')
  // Nor are the utility pages: not found, sign-in and the two-step check
  for (const path of ['/404</loc>', '/sign-in</loc>', '/two-step</loc>']) {
    expect(sitemap).not.toContain(path)
  }
  // And robots.txt points crawlers to it
  expect(await (await fetch(`${url}/robots.txt`)).text()).toMatch(/Sitemap: \S+\/sitemap\.xml/)
}

/** APP-TEMPLATE-WEBSITE-042 — APP-24 */
async function expectFeedListsPublished(page: Page, url: string): Promise<void> {
  const feed = await (await fetch(`${url}/feed.xml`)).text()
  const titles = [...feed.matchAll(/<item>\s*<title>([^<]*)<\/title>/g)].map((m) =>
    m[1]!.replaceAll('&amp;', '&')
  )
  expect(titles).toHaveLength(PUBLISHED.length)
  expect([...titles].sort()).toEqual([...PUBLISHED].sort())
  // A post page tells a feed reader where the feed is
  await page.goto(`${url}/blog/handover`)
  await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveAttribute(
    'href',
    '/feed.xml'
  )
}

/** APP-TEMPLATE-WEBSITE-082 — APP-04 */
async function expectSiteSentWithSecurityHeaders(url: string): Promise<void> {
  // The home page and a post page, as a visitor with no session reads them
  for (const path of ['/', '/blog/handover']) {
    const response = await fetch(`${url}${path}`)
    expect(response.status, path).toBe(200)
    // Browsers are told to keep to HTTPS for a year
    expect(response.headers.get('strict-transport-security') ?? '', path).toMatch(
      /max-age=31536000/
    )
    // A policy the browser enforces, and no framing by another site
    expect(response.headers.get('content-security-policy') ?? '', path).toContain(
      "frame-ancestors 'none'"
    )
    expect(response.headers.get('x-content-type-options'), path).toBe('nosniff')
  }
}

/** APP-TEMPLATE-WEBSITE-044 — APP-05 */
async function expectClientPreviewBehindPassword(page: Page, url: string): Promise<void> {
  // A visitor reaches a password prompt, and nothing of the page behind it
  await page.context().clearCookies()
  await page.goto(`${url}/preview`)
  await expect(page.getByLabel('Password')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Client preview' })).toHaveCount(0)

  // A wrong password is refused, and the prompt stays
  await page.getByLabel('Password').fill('tidewell-guess-1')
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('alert')).toContainText(/not right/i)
  await expect(page.getByRole('heading', { level: 1, name: 'Client preview' })).toHaveCount(0)

  // The one the studio gave the client opens it, with no account
  await page.getByLabel('Password').fill(PREVIEW_PASSWORD)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page).toHaveURL(/\/preview$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Client preview' })).toBeVisible()
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-045 — APP-06 */
async function expectSiteScriptFillsTheYear(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  const year = String(new Date().getFullYear())
  // On the home page and on a post, the footer reads the current year
  for (const path of ['/', '/blog/handover']) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('contentinfo')).toContainText(`© ${year} Kestrel & Finch`)
    // The site's own script is on the page, inline: no file of its own to fetch
    const ownScript = await page.evaluate(() =>
      [...document.scripts].some((s) => s.src === '' && s.textContent?.includes('site-year'))
    )
    expect(ownScript, path).toBe(true)
  }

  // The year is the script's work: with JavaScript off, the footer carries none
  const plain = await browser.newContext({ javaScriptEnabled: false })
  try {
    const page2 = await plain.newPage()
    await page2.goto(`${url}/`)
    await expect(page2.getByRole('contentinfo')).toContainText('Kestrel & Finch')
    await expect(page2.getByRole('contentinfo')).not.toContainText(`© ${year}`)
  } finally {
    await plain.close()
  }
}

/** APP-TEMPLATE-WEBSITE-046 — APP-07 */
async function expectProjectEstimator(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/contact`)
  await expect(page.getByRole('region', { name: 'Project estimator' })).toBeVisible()
}

/** APP-TEMPLATE-WEBSITE-047 — APP-09 */
async function expectLlmsTxt(url: string): Promise<void> {
  const response = await fetch(`${url}/llms.txt`)
  expect(response.status).toBe(200)
  const text = await response.text()
  expect(text).toContain('Kestrel & Finch')
  expect(text).toContain('/blog')
}

/** APP-TEMPLATE-WEBSITE-048 — APP-10 */
async function expectPreviewExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('sovrium preview')
}

/** APP-TEMPLATE-WEBSITE-049 — APP-11 */
async function expectReviewExplained(): Promise<void> {
  expect(await scaffoldNotes()).toContain('pull request')
}

/** APP-TEMPLATE-WEBSITE-050 — APP-12 */
async function expectSharedBlocksExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('another site')
  expect(notes).toContain('library/block/')
}

/** APP-TEMPLATE-WEBSITE-051 — APP-18 */
async function expectCardsAnimated(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/work`)
  expect(await page.locator('[data-scroll-animation]').count()).toBeGreaterThan(0)
}

/** APP-TEMPLATE-WEBSITE-052 — APP-22 */
async function expectArticleStructuredData(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/blog/handover`)
  const data = await page.locator('script[type="application/ld+json"]').allTextContents()
  expect(data.join('\n')).toContain('"Article"')
  expect(data.join('\n')).toContain('A handover developers can actually use')
}

/** APP-TEMPLATE-WEBSITE-053 — APP-23 */
async function expectOldAddressRedirected(url: string): Promise<void> {
  const response = await fetch(`${url}/posts/handover`, { redirect: 'manual' })
  expect(response.status).toBe(301)
  expect(response.headers.get('location')).toMatch(/\/blog\/handover$/)
}

/** APP-TEMPLATE-WEBSITE-054 — APP-25 */
async function expectFrenchSite(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  const response = await page.goto(`${url}/fr/blog`)
  expect(response?.status()).toBe(200)
  // The page is in French: its language, its header and its words
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Équipe' })).toBeVisible()
  await expect(page.locator('main')).toContainText(
    'Ce que nous apprenons sur nos projets, écrit tant que c’est frais.'
  )
  // A card carries the French words only: its French title and summary, not the English ones
  const blog = page.locator('main [data-component-type="gallery"]').first()
  await expect(blog).toContainText(CALMER_TITLE_FR)
  await expect(blog).toContainText(CALMER_SUMMARY_FR)
  await expect(blog).not.toContainText(PUBLISHED[0])
  await expect(blog).not.toContainText(CALMER_SUMMARY_EN)
  // The card is one link to the post in English, and its name says the post is in English
  await expect(
    blog.getByRole('link', { name: /Lire l[’']article \(en anglais\)/ }).first()
  ).toHaveAttribute('href', /\/en\/blog\/calmer-onboarding$/)

  // A post is published in English only: it has no French page, and its English one says English
  expect((await fetch(`${url}/fr/blog/calmer-onboarding`)).status).toBe(404)
  await page.goto(`${url}/en/blog/calmer-onboarding`)
  await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PUBLISHED[0])

  // The French work page draws no English option value: no industry in English
  await page.goto(`${url}/fr/work`)
  const work = page.locator('main [data-component-type="gallery"]').first()
  await expect(galleryCards(work).locator('h2').first()).toBeVisible()
  for (const industry of ['Transport', 'Health', 'Retail']) {
    await expect(work, industry).not.toContainText(industry)
  }
  expect((await fetch(`${url}/fr/work/tidewell-ferries`)).status).toBe(404)

  // A French address that leads nowhere answers in French, with its ways back staying French
  const missing = await page.goto(`${url}/fr/blog/no-such-post`)
  expect(missing?.status()).toBe(404)
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  await expect(page.locator('main a[href="/fr/"], main a[href="/fr"]').first()).toBeVisible()
  await expect(page.locator('main a[href="/fr/blog"]').first()).toBeVisible()
}

/** APP-TEMPLATE-WEBSITE-055 — APP-26 */
async function expectSummaryTranslatedOnPublish(page: Page, url: string): Promise<void> {
  const french =
    "Trois versions, deux semaines d'appels, et le seul changement qui a fait monter les inscriptions : dire à qui s'adresse chaque formule."
  const frenchTitle = 'Ce que nous avons appris en refaisant une page de tarifs'
  // The step writes both French fields, the summary and the title, before the post is shown in French
  await ai.seedResponse('saying who each plan is for', french)
  await ai.seedResponse('redesigning a pricing page', frenchTitle)
  await signIn(page, url, MINA)
  const draft = await recordBy(page.request, url, 'posts', ['slug', 'pricing-page'])
  await page.request.patch(`${url}/api/tables/posts/records/${draft.id}`, {
    data: { fields: { status: 'Published', published_at: '2026-11-09' } },
  })
  try {
    // translate-on-publish writes the French summary, which the French blog lists
    await expect
      .poll(
        async () => {
          await page.goto(`${url}/fr/blog`)
          return (await galleryCardTexts(page)).join('\n')
        },
        { timeout: 30_000 }
      )
      .toContain(french)
    await page.goto(`${url}/fr/blog`)
    expect((await galleryCardTexts(page)).join('\n')).toContain(frenchTitle)
    // The English blog keeps the summary it was written with
    await page.goto(`${url}/blog`)
    const english = (await galleryCardTexts(page)).join('\n')
    expect(english).toContain(
      'Three versions, two weeks of calls, and the one change that moved sign-ups: saying who each plan is for.'
    )
    expect(english).not.toContain(french)
  } finally {
    await page.request.patch(`${url}/api/tables/posts/records/${draft.id}`, {
      data: { fields: { status: 'Draft', published_at: draft.fields['published_at'] ?? null } },
    })
    await page.context().clearCookies()
  }
}

/** APP-TEMPLATE-WEBSITE-056 — APP-27 */
async function expectLanguageSwitcher(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  // The French blog has an address of its own, under /fr
  const french = await page.goto(`${url}/fr/blog`)
  expect(french?.status()).toBe(200)
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)

  // From the English blog, the switcher in the header redraws it in French
  await page.context().clearCookies()
  await page.goto(`${url}/blog`)
  await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  await page.getByRole('banner').locator('[data-testid="language-switcher"]').click()
  await page.locator('[data-testid="language-option-fr-FR"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Équipe' })).toBeVisible()
  await expect(page.locator('main')).toContainText(CALMER_TITLE_FR)

  // A post published in English only stays English with that choice, and offers no French
  await page.goto(`${url}/blog/handover`)
  await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
  await page.getByRole('banner').locator('[data-testid="language-switcher"]').click()
  await expect(page.locator('[data-testid="language-option-fr-FR"]')).toHaveCount(0)
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-057 — APP-28 */
async function expectServicesPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/services`)
  await expect(page.getByRole('heading', { level: 1, name: 'Services' })).toBeVisible()
  await signIn(page, url, MINA)
  const services = await listRecords(page.request, url, 'services')
  expect(services.length).toBeGreaterThan(0)
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-058 — APP-30 */
async function expectStripeConnection(page: Page, url: string): Promise<void> {
  await signIn(page, url, MINA)
  const body = (await (await page.request.get(`${url}/api/admin/connections`)).json()) as {
    connections: readonly { name: string }[]
  }
  expect(body.connections.map((c) => c.name)).toContain('stripe')
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-059 — APP-32 */
async function expectVisitorConfirmation(page: Page, url: string): Promise<void> {
  const address = mailpit.email('kestrel-visitor')
  const sent = await sendContact(url, {
    name: 'Ines Duarte',
    email: address,
    message: 'We would like a research week in January.',
  })
  expect(sent.status).toBe(201)
  try {
    const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
    // The confirmation says the message arrived, sent in the studio's name
    expect(mail.Subject).toBe('We have your message')
    expect(mail.From.Name).toBe('Kestrel & Finch')
  } finally {
    await signIn(page, url, MINA)
    await removeMessages(page.request, url, address)
    await page.context().clearCookies()
  }
}

/** APP-TEMPLATE-WEBSITE-060 — APP-33 */
async function expectPageAnalytics(page: Page, browser: Browser, url: string): Promise<void> {
  // A visitor accepts analytics on the banner, then reads the blog
  const context = await browser.newContext()
  try {
    const visitor = await context.newPage()
    await visitor.goto(`${url}/`)
    await visitor.getByRole('button', { name: 'Accept all' }).click()
    const counted = visitor.waitForRequest((r) => r.url().includes('/api/analytics/collect'))
    await visitor.goto(`${url}/blog`)
    await counted
  } finally {
    await context.close()
  }

  // Mina reads /blog among the pages counted
  await signIn(page, url, MINA)
  const window = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`
  await expect
    .poll(async () => {
      const response = await page.request.get(`${url}/api/analytics/pages?${window}`)
      return response.ok() ? JSON.stringify(await response.json()) : ''
    })
    .toContain('/blog')
  await page.context().clearCookies()
}

/** APP-TEMPLATE-WEBSITE-061 — APP-35 */
async function expectTagManagerAfterConsent(browser: Browser, url: string): Promise<void> {
  // The tag manager is answered locally: the spec never reaches Google
  const context = await browser.newContext()
  try {
    const visitor = await context.newPage()
    const requested: string[] = []
    await visitor.route('https://www.googletagmanager.com/**', (route) => {
      requested.push(route.request().url())
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
    })
    // Before any choice, the page asks nothing of it
    await visitor.goto(`${url}/`)
    await expect(visitor.getByRole('button', { name: 'Accept all' })).toBeVisible()
    expect(requested).toEqual([])

    // Once the visitor accepts all, the tag manager loads, on the same page
    await visitor.getByRole('button', { name: 'Accept all' }).click()
    await expect.poll(() => requested.some((u) => /\/gtm\.js\?id=GTM-/.test(u))).toBe(true)
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-WEBSITE-084 — APP-17 */
async function expectWorkGrid(page: Page, url: string): Promise<void> {
  const tops = async (): Promise<{ x: number; y: number }[]> => {
    const cards = galleryCards(page.locator('main [data-component-type="gallery"]').first())
    await expect(cards).toHaveCount(6)
    return Promise.all(
      (await cards.all()).map(async (card) => {
        const box = await card.boundingBox()
        return { x: Math.round(box?.x ?? -1), y: Math.round(box?.y ?? -1) }
      })
    )
  }
  // On a wide screen: three columns, so two rows of three
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${url}/work`)
  const wide = await tops()
  expect(new Set(wide.map((b) => b.x)).size).toBe(3)
  expect(new Set(wide.map((b) => b.y)).size).toBe(2)

  // On a phone: one column, one case study per row
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${url}/work`)
  const narrow = await tops()
  expect(new Set(narrow.map((b) => b.x)).size).toBe(1)
  expect(new Set(narrow.map((b) => b.y)).size).toBe(6)
}

/** APP-TEMPLATE-WEBSITE-085 — APP-20 */
async function expectPostSharingTags(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/blog/handover`)
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'A handover developers can actually use'
  )
  // The card image is the site's PNG social card: a network reads no AVIF cover
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    /\/social-card\.png$/
  )
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/blog\/handover$/)
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
    'content',
    /\/blog\/handover$/
  )
}

/** APP-TEMPLATE-WEBSITE-091 — APP-25 (guard: no English on a French page) */
async function expectUntranslatedPostOffTheFrenchPages(page: Page, url: string): Promise<void> {
  await signIn(page, url, MINA)
  // Mina publishes a post straight away, with no French title and Shown in French off
  const created = await page.request.post(`${url}/api/tables/posts/records`, {
    data: {
      fields: {
        title: 'Paying down design debt',
        slug: 'design-debt',
        summary: 'How a studio pays down design debt one screen at a time.',
        body: '<p>One screen at a time.</p>',
        status: 'Published',
        published_at: '2026-11-09',
      },
    },
  })
  expect(created.status()).toBe(201)
  const post = await recordBy(page.request, url, 'posts', ['slug', 'design-debt'])
  try {
    // Her sheet shows the French fields plainly, and says when the post appears in French
    await page.goto(`${url}/admin/posts`)
    await rowOpener(dataGrid(page), 'title', 'Paying down design debt').click()
    const sheet = openedDrawer(page)
    await expectDrawerToShow(sheet, 'Paying down design debt')
    await expect(sheet.getByText('French title').first()).toBeVisible()
    await expect(sheet.getByText('Shown in French').first()).toBeVisible()
    await expect(sheet).toContainText(
      'Ticked on its own once the French title and summary are written; until then the post stays off the French pages.'
    )

    // In English it is on the blog, and its page answers
    await page.context().clearCookies()
    await page.goto(`${url}/blog`)
    expect(await blogCardTitles(page)).toContain('Paying down design debt')
    expect((await fetch(`${url}/blog/design-debt`)).status).toBe(200)

    // In French it is on no list: neither the blog nor its search, in English or otherwise
    await page.goto(`${url}/fr/blog`)
    const french = (await galleryCardTexts(page)).join('\n')
    expect(french).not.toContain('Paying down design debt')
    expect(french).not.toContain('design debt')
    await page.goto(`${url}/fr/search`)
    const box = page.getByRole('searchbox', { name: 'Rechercher dans le blog' })
    await box.fill('design debt')
    await expect(page.locator('main')).not.toContainText('Paying down design debt')

    // And the French blog says its posts are written in English, leading to them
    await page.goto(`${url}/fr/blog`)
    await expect(page.locator('main')).toContainText(
      'Nos articles sont écrits en anglais ; ceux que nous avons traduits figurent ici.'
    )
    await expect(
      page.getByRole('link', { name: 'Lire tous les articles (en anglais)' })
    ).toHaveAttribute('href', /\/en\/blog$/)
  } finally {
    await signIn(page, url, MINA)
    await page.request.delete(`${url}/api/tables/posts/records/${post.id}`)
    await page.context().clearCookies()
  }
}

/** APP-TEMPLATE-WEBSITE-092 — APP-25 (guard: no English on a French page) */
async function expectHalfTranslatedItemsOffTheFrenchLists(page: Page, url: string): Promise<void> {
  await signIn(page, url, MINA)
  // One item per table, ticked Shown in French with one French field left empty
  const items = [
    {
      table: 'posts',
      english: '/blog',
      french: '/fr/blog',
      name: 'Notes from a design sprint',
      mark: 'Notes d’un sprint de design',
      fields: {
        title: 'Notes from a design sprint',
        slug: 'design-sprint-notes',
        summary: 'Five days, one prototype.',
        body: '<p>Five days, one prototype.</p>',
        status: 'Published',
        published_at: '2026-11-09',
        title_fr: 'Notes d’un sprint de design',
        in_french: true,
      },
    },
    {
      table: 'case_studies',
      english: '/work',
      french: '/fr/work',
      name: 'Harbour Lines',
      mark: 'Un parcours de réservation de ferry refait pour le téléphone.',
      fields: {
        client: 'Harbour Lines',
        slug: 'harbour-lines',
        industry: 'Transport',
        result: 'Bookings up a third',
        summary: 'A ferry booking flow rebuilt for phones.',
        body: '<p>A ferry booking flow rebuilt for phones.</p>',
        summary_fr: 'Un parcours de réservation de ferry refait pour le téléphone.',
        in_french: true,
      },
    },
    {
      table: 'services',
      english: '/services',
      french: '/fr/services',
      name: 'Accessibility audit',
      mark: 'Clavier, contraste et lecteur d’écran sur les écrans qui comptent.',
      fields: {
        name: 'Accessibility audit',
        summary: 'Keyboard, contrast and a screen reader on the screens that matter.',
        weeks: 1,
        price_from: 2400,
        phase: 'Deliver',
        summary_fr: 'Clavier, contraste et lecteur d’écran sur les écrans qui comptent.',
        in_french: true,
      },
    },
    {
      table: 'team',
      english: '/team',
      french: '/fr/team',
      name: 'Ada Brun',
      mark: 'Ada dessine les écrans que l’on termine.',
      fields: {
        name: 'Ada Brun',
        role: 'Designer',
        office: 'Lyon',
        bio: 'Ada draws the screens people finish.',
        bio_fr: 'Ada dessine les écrans que l’on termine.',
        in_french: true,
      },
    },
  ] as const
  const created: [string, string][] = []
  try {
    for (const item of items) {
      const response = await page.request.post(`${url}/api/tables/${item.table}/records`, {
        data: { fields: item.fields },
      })
      expect(response.status(), item.table).toBe(201)
      created.push([item.table, String(((await response.json()) as { id: string | number }).id)])
    }
    await page.context().clearCookies()
    // A list's cards are drawn in the browser: wait for one that holds text before reading
    const drawnList = async (): Promise<string> => {
      const gallery = page.locator('main [data-component-type="gallery"]').first()
      await expect(galleryCards(gallery).filter({ hasText: /\S/ }).first()).toBeVisible()
      return page.locator('main').innerText()
    }
    for (const item of items) {
      // In English the item is listed
      await page.goto(`${url}${item.english}`)
      const english =
        item.table === 'posts' ? (await blogCardTitles(page)).join('\n') : await drawnList()
      expect(english, item.english).toContain(item.name)
      // In French it is not: a French field is empty, so it would read in English. Its
      // filled French value is the mark it would carry there
      await page.goto(`${url}${item.french}`)
      const french =
        item.table === 'posts' ? (await galleryCardTexts(page)).join('\n') : await drawnList()
      expect(french, item.french).not.toContain(item.mark)
      expect(french, item.french).not.toContain(item.name)
    }
  } finally {
    await signIn(page, url, MINA)
    for (const [table, id] of created) {
      await page.request.delete(`${url}/api/tables/${table}/records/${id}`)
    }
    await page.context().clearCookies()
  }
}

/**
 * APP-TEMPLATE-WEBSITE-093 — APP-27 (a post or a case study read at its bare address by a French
 * browser). A bare address the browser's language would send to a language the page is not
 * published in keeps the reader there, drawn in English.
 */
async function expectEnglishOnlyPagesAtTheirBareAddress(url: string): Promise<void> {
  // Asked as a browser whose language is French, with no choice remembered in a cookie
  const french = { 'Accept-Language': 'fr-FR,fr;q=0.9' }
  const ask = (path: string) => fetch(`${url}${path}`, { headers: french, redirect: 'manual' })

  // The blog itself has a French address, so a French browser is sent to it
  const blog = await ask('/blog')
  expect(blog.status).toBe(302)
  expect(new URL(String(blog.headers.get('location')), url).pathname).toBe('/fr/blog')

  // A post and a case study published in English only are answered in English where asked,
  // never sent to a French address they do not have
  for (const [path, heading] of [
    ['/blog/calmer-onboarding', PUBLISHED[0]],
    ['/work/tidewell-ferries', 'Tidewell Ferries'],
  ] as const) {
    const answer = await ask(path)
    expect(answer.status, path).toBe(200)
    const html = await answer.text()
    expect(html, path).toMatch(/<html[^>]*\slang="en/)
    expect(html, path).toContain(heading)
  }
}

test.describe('US-TEMPLATE-WEBSITE-007: Pages, design and the site', () => {
  const app = useSeededTemplate(() => ({
    ...ai.getEnv(),
    ...mailpit.getSmtpEnv('hello@kestrel-finch.example', { fromName: 'Kestrel & Finch' }),
    CLIENT_PREVIEW_PASSWORD: PREVIEW_PASSWORD,
  }))

  test(
    'APP-TEMPLATE-WEBSITE-031: APP-01 · an unknown address shows the not-found page, with a way back home and to the blog',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open the address of a post that does not exist
      // THEN: the page answers 404 and offers the home page and the blog
      await expectNotFoundPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-032: APP-02 · each case study and post has a page of its own at its slug, and a post page links to the post published before it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded case studies and posts
      // WHEN: a visitor opens /work/northgate-clinic and /blog/research-in-a-week
      // THEN: each page draws its record, the post links to the handover post published before it, and the oldest post links to none
      await expectAPagePerRecord(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-033: APP-03 · the site carries no floating vendor badge, and the scaffold names BASE_URL, the address it is published on',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, its badge switched off
      // WHEN: a visitor opens the home page, then accepts all
      // THEN: no badge is drawn, and BASE_URL is listed with what it feeds
      await expectNoBadgeAndAnAddress(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-034: APP-13 · the hero, the call to action and the not-found page are blocks of the app library, each placed on its page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template scaffolded, and the seeded copy booted
      // WHEN: its library blocks are read and the home and contact pages opened
      // THEN: each block is a library file, and each draws its section
      await expectLibraryBlocksPlaced(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-035: APP-14 · the accent is the studio colour, and a dark system preference turns it to its dark variant',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the design of the template
      // WHEN: a visitor opens the home page with a light, then a dark preference
      // THEN: the primary colour is the studio orange, then its lighter dark variant
      await expectStudioColours(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-036: APP-15 · on a phone the work page shows one case study per row, and its images load lazily',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor on a phone-sized screen
      // WHEN: they open the work page
      // THEN: the six cards stack in one column, each with its cover, and the covers below the first screen are lazy
      await expectPhoneLayout(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-037: APP-16 · the pages set their text in the self-hosted Geist face and load no font from a font service',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open the blog
      // THEN: the text is in Geist, and no font service is asked for anything
      await expectSelfHostedFaces(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-038: APP-17 · the public pages run at the roomy density and the team pages at the cozy one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the density of each zone of the design
      // WHEN: the home page is opened, then Posts once signed in
      // THEN: the first is roomy, the second cozy
      await expectDensityPerZone(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-039: APP-19 · the site header leads to Work, Blog, Team and Contact, and a post page carries a breadcrumb back to the blog',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they read the header, then follow a post breadcrumb
      // THEN: the four sections are linked, and the breadcrumb leads to the blog
      await expectNavigationAndBreadcrumb(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-040: APP-20 · a post page is titled after its post and described by its summary',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the fewer questions post
      // WHEN: a visitor opens its page
      // THEN: the title names the post and the studio, and the description is its summary
      await expectPostMetadata(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-041: APP-21 · the sitemap lists the published posts and the case studies and leaves the unpublished posts and the utility pages out, and robots.txt points to it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: four published posts, a scheduled one and a draft
      // WHEN: a crawler reads robots.txt and the sitemap
      // THEN: the published posts and the case studies are listed; the other two posts, the not-found, sign-in and two-step pages are not
      await expectSitemapAndRobots(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-042: APP-24 · the RSS feed at /feed.xml lists the four published posts, and a post page tells a feed reader where it is',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the four published posts
      // WHEN: a feed reader reads /feed.xml and a post page
      // THEN: the feed holds those four, and the page links the feed
      await expectFeedListsPublished(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-082: APP-04 · the home page and a post page reach a visitor with Strict-Transport-Security, an enforced security policy that refuses framing, and no MIME sniffing',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded site, read by a visitor with no session
      // WHEN: the home page and the handover post are requested
      // THEN: each carries HSTS for a year, a policy refusing framing, and nosniff
      await expectSiteSentWithSecurityHeaders(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-044: APP-05 · /preview asks a password and shows nothing of itself; a wrong one is refused, and the one in CLIENT_PREVIEW_PASSWORD opens Client preview',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: /preview behind access.password, CLIENT_PREVIEW_PASSWORD set
      // WHEN: a visitor opens it, types a wrong password, then the right one
      // THEN: a prompt and nothing else, a refusal, then Client preview
      await expectClientPreviewBehindPassword(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-WEBSITE-045: APP-06 · the site's own script runs on the public pages and fills the footer with the current year",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the public pages, each running the site's own inline script
      // WHEN: a visitor opens the home page and a post, then the home page with JavaScript off
      // THEN: the footer reads © <year> Kestrel & Finch, and without the script no year
      await expectSiteScriptFillsTheYear(page, browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-046: APP-07 · the template adds a project estimator component of its own to the contact page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the estimator as a custom component
      // WHEN: a visitor opens the contact page
      // THEN: the Project estimator region is drawn
      await expectProjectEstimator(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-047: APP-09 · the template publishes an llms.txt that describes the studio and points to its blog',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares its llms.txt
      // WHEN: an AI crawler reads /llms.txt
      // THEN: it names Kestrel & Finch and the blog
      await expectLlmsTxt(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-048: APP-10 · the template tells, in the scaffold notes, how to put a change on a preview address with sovrium preview before it goes live',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the preview note
      // WHEN: its notes are read
      // THEN: it names sovrium preview
      await expectPreviewExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-049: APP-11 · the template tells, in the scaffold notes, how a change to the site is reviewed in a pull request before it goes live',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the review note
      // WHEN: its notes are read
      // THEN: it names a pull request
      await expectReviewExplained()
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-050: APP-12 · the template tells, in the scaffold notes, how to reuse its library blocks on another site',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the shared blocks note
      // WHEN: its notes are read
      // THEN: it names another site and library/block/
      await expectSharedBlocksExplained()
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-051: APP-18 · the template animates the case study cards into view as the visitor scrolls',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the work gallery declares a scroll animation
      // WHEN: a visitor opens the work page
      // THEN: the cards carry their scroll animation
      await expectCardsAnimated(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-052: APP-22 · the template marks each post page up as an Article in structured data',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the post page declares its structured data
      // WHEN: a crawler reads the handover post
      // THEN: an Article naming the post is in the page
      await expectArticleStructuredData(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-053: APP-23 · the template redirects the old /posts addresses of a Webflow site to /blog with a 301',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares the redirect
      // WHEN: a visitor follows /posts/handover
      // THEN: the answer is a 301 to /blog/handover
      await expectOldAddressRedirected(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-054: APP-25 · the French blog lists each post by its French title and summary and links to it in English, a post being published in English only, the French work page draws no English industry, and a missing French address leads back in French',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the site in English and French, posts and case studies published in English only
      // WHEN: a visitor opens /fr/blog, the featured post in French and in English, /fr/work,
      // and a French address that does not exist
      // THEN: French title and summary with a link to the English post, a 404 in French and
      // the English page in English, no English industry on the French work page, and a French
      // not-found page leading back to /fr/ and /fr/blog
      await expectFrenchSite(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-055: APP-26 · a post published in English gets its French summary from an AI step, read on the French blog',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: translate-on-publish on posts, the AI mock answering in French
      // WHEN: Mina publishes the pricing page draft
      // THEN: /fr/blog lists it with the French summary, /blog with the English one
      await expectSummaryTranslatedOnPublish(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-056: APP-27 · the blog has a French address under /fr, the language switcher in the site header redraws it in French, and offers no French on a post published in English only',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the blog, and the handover post published in English only
      // WHEN: a visitor opens /fr/blog, then /blog and picks Français, then opens the post
      // THEN: French at both blog addresses, and the post in English with no French choice
      await expectLanguageSwitcher(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-057: APP-28 · the template adds a Services table and a page listing the studio offers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares services and /services
      // WHEN: a visitor opens /services and Mina reads the table
      // THEN: the page is there and the table holds the offers
      await expectServicesPage(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-WEBSITE-058: APP-30 · the template declares a Stripe connection to take a deposit for a project',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the Stripe connection
      // WHEN: Mina lists the connections
      // THEN: stripe is one of them
      await expectStripeConnection(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-059: APP-32 · the template emails a visitor who writes in a confirmation from the studio',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where a form automation emails the sender, and SMTP set
      // WHEN: a visitor sends the contact form
      // THEN: they receive We have your message, from Kestrel & Finch
      await expectVisitorConfirmation(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-060: APP-33 · a visitor who accepts analytics opens the blog, and the admin reads /blog among the pages counted',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: page analytics on, held back by the analytics consent purpose
      // WHEN: a visitor accepts all and opens the blog, then Mina reads the top pages
      // THEN: the view is collected and /blog is among the pages counted
      await expectPageAnalytics(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-061: APP-35 · Google Tag Manager, its container set in the config, is not requested before consent and is once the visitor accepts all',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the tag manager provider on every public page, held by the analytics purpose
      // WHEN: a visitor opens the home page, then accepts all
      // THEN: no request to the tag manager before, gtm.js after
      await expectTagManagerAfterConsent(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-084: APP-17 · the work page lays the case studies out as a grid of three columns on a wide screen and one on a phone',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six case studies on /work
      // WHEN: a visitor opens it 1280 pixels wide, then 390
      // THEN: three columns over two rows, then one column of six
      await expectWorkGrid(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-085: APP-20 · a post page tells social networks its title and the site social card, and names its canonical address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the handover post
      // WHEN: a visitor opens /blog/handover
      // THEN: og:title is its title, og:image the PNG social card, and the canonical ends /blog/handover
      await expectPostSharingTags(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-091: APP-25 · a post with no French title and not shown in French is on the English blog and on no French list or search, and the French blog leads to the English one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Mina publishes Paying down design debt with no French title, Shown in French off
      // WHEN: she reads its sheet, then a visitor reads the English and the French blog and search
      // THEN: the sheet names the French fields and their hint; the post is in English only, and
      // the French blog says its posts are in English and links to them
      await expectUntranslatedPostOffTheFrenchPages(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-092: APP-25 · a post, a case study, a service or a team member ticked Shown in French with a French field left empty is on its English list and not on its French one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: one item per table, Shown in French ticked, one French field empty
      // WHEN: a visitor reads each English list and each French list
      // THEN: every item is on its English list and on none of the French ones
      await expectHalfTranslatedItemsOffTheFrenchLists(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-093: APP-27 · a visitor whose browser asks for French opens a post or a case study at its bare address and reads it in English, since it has no French page',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: posts and case studies published in English only, and a blog with a French address
      // WHEN: a browser asking for French opens /blog, then a post and a case study at their bare
      // addresses
      // THEN: /blog sends it to /fr/blog, and the post and the case study answer 200 in English
      // at the address it asked for
      await expectEnglishOnlyPagesAtTheirBareAddress(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-APP-REGRESSION: the site pages, its look and what it tells crawlers',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      // The steps that write, or read as the admin, run first

      await test.step('APP-TEMPLATE-WEBSITE-055: the French summary drafted on publishing', async () => {
        await expectSummaryTranslatedOnPublish(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-059: the confirmation to the visitor', async () => {
        await expectVisitorConfirmation(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-057: the services', async () => {
        await expectServicesPage(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-060: the visits counted', async () => {
        await expectPageAnalytics(page, browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-091: an untranslated post stays off the French pages', async () => {
        await expectUntranslatedPostOffTheFrenchPages(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-092: half-translated items stay off the French lists', async () => {
        await expectHalfTranslatedItemsOffTheFrenchLists(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-031: the not-found page', async () => {
        await expectNotFoundPage(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-032: a page per record', async () => {
        await expectAPagePerRecord(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-033: no badge, and the address', async () => {
        await expectNoBadgeAndAnAddress(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-034: library blocks on the pages', async () => {
        await expectLibraryBlocksPlaced(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-035: the studio colours', async () => {
        await expectStudioColours(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-036: the phone layout', async () => {
        await expectPhoneLayout(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-037: self-hosted faces', async () => {
        await expectSelfHostedFaces(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-038: density per zone', async () => {
        await expectDensityPerZone(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-039: navigation and breadcrumb', async () => {
        await expectNavigationAndBreadcrumb(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-040: post metadata', async () => {
        await signIn(page, url, MINA)
        await expectPostMetadata(page, url)
        await page.context().clearCookies()
      })

      await test.step('APP-TEMPLATE-WEBSITE-041: sitemap and robots', async () => {
        await expectSitemapAndRobots(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-042: the feed', async () => {
        await expectFeedListsPublished(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-061: the tag manager after consent', async () => {
        await expectTagManagerAfterConsent(browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-044: the client preview behind its password', async () => {
        await expectClientPreviewBehindPassword(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-045: the site script', async () => {
        await expectSiteScriptFillsTheYear(page, browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-047: llms.txt', async () => {
        await expectLlmsTxt(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-050: reusing the blocks on another site', async () => {
        await expectSharedBlocksExplained()
      })

      await test.step('APP-TEMPLATE-WEBSITE-052: Article structured data', async () => {
        await expectArticleStructuredData(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-053: the old addresses redirected', async () => {
        await expectOldAddressRedirected(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-054: the site in French', async () => {
        await expectFrenchSite(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-056: the French address and the switcher', async () => {
        await expectLanguageSwitcher(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-093: English-only pages at their bare address', async () => {
        await expectEnglishOnlyPagesAtTheirBareAddress(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-082: the security headers', async () => {
        await expectSiteSentWithSecurityHeaders(url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-085: the post sharing card', async () => {
        await expectPostSharingTags(page, url)
      })

      // Last: it leaves the page at phone width

      await test.step('APP-TEMPLATE-WEBSITE-084: the work grid', async () => {
        await expectWorkGrid(page, url)
      })
      // Not met yet: APP-TEMPLATE-WEBSITE-046, 051, 058; `host` rows, never folded: 048, 049
    }
  )
})
