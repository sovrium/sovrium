/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for per-language publishing and drafts
 *
 * User Story: US-I18N-PER-LANGUAGE-PUBLISHING
 * Source: src/domain/models/app/pages/page-languages.ts (a page's `languages`)
 *
 * A page that lists `languages` is published in those alone; every other
 * declared language is a draft, which answers as an address that does not
 * exist, until an instance is started to preview drafts.
 */

test.use({ serverMode: 'inprocess' })

/** The public origin the sitemap and `hreflang` criteria declare. */
const ORIGIN = 'https://atelier-lumen.example'

/**
 * A two-language studio site: its about page is published in English only
 * (French is a draft under review), its contact page in every language, and
 * its product pages, drawn from a table, in English only.
 */
const studioApp = () => ({
  name: 'atelier-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'about.title': 'About the studio', 'contact.title': 'Contact us' },
      fr: { 'about.title': "À propos de l'atelier", 'contact.title': 'Nous écrire' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'about',
      path: '/about',
      languages: ['en'],
      meta: { title: '$t:about.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:about.title' }],
    },
    {
      name: 'contact',
      path: '/contact',
      meta: { title: '$t:contact.title' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:contact.title' }],
    },
    {
      name: 'product',
      path: '/products/:slug',
      languages: ['en'],
      collection: { table: 'products', slugField: 'slug' },
      meta: { title: '$record.name' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
})

/**
 * The studio once it adds German: its about page has a path per language, the
 * German one still a draft slug under review, and is published in English and
 * French. Its contact page has one path and is published everywhere. Both
 * carry share tags, so their `og:locale:alternate` lists can be read.
 */
const draftSlugStudioApp = () => ({
  name: 'atelier-lumen',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
      { code: 'de', locale: 'de-DE', label: 'Deutsch' },
    ],
    translations: {
      en: { 'about.title': 'About the studio', 'contact.title': 'Contact us' },
      fr: { 'about.title': "À propos de l'atelier", 'contact.title': 'Nous écrire' },
      de: { 'about.title': 'Über das Atelier', 'contact.title': 'Schreiben Sie uns' },
    },
  },
  pages: [
    {
      name: 'about',
      path: { en: '/about', fr: '/a-propos', de: '/ueber-draftslug' },
      languages: ['en', 'fr'],
      meta: {
        title: '$t:about.title',
        openGraph: { title: '$t:about.title' },
        // The German share title the translator is still working on
        i18n: { de: { title: 'Über das Atelier (Entwurf)' } },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:about.title' }],
    },
    {
      name: 'contact',
      path: '/contact',
      meta: {
        title: '$t:contact.title',
        openGraph: { title: '$t:contact.title' },
        i18n: { de: { title: 'Schreiben Sie uns, bitte' } },
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$t:contact.title' }],
    },
  ],
})

/** Every relative file path under `dir`, `/`-separated. */
async function filesUnder(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-006: the German draft slug of the about
 * page is in neither sitemap, and the build writes no file at it, while the
 * French slug is in both.
 */
async function expectDraftSlugOutOfSitemapsAndBuild(request: APIRequestContext): Promise<void> {
  // WHEN: a crawler reads the sitemap the running site answers
  const served = await (await request.get('/sitemap.xml')).text()

  // THEN: the published slugs are listed (control), the draft slug is not
  expect(served).toContain(`<loc>${ORIGIN}/en/about</loc>`)
  expect(served).toContain(`<loc>${ORIGIN}/fr/a-propos</loc>`)
  expect(served).not.toContain('ueber-draftslug')

  // WHEN: the same site is built as static files, with its sitemap
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-draft-slug-build-'))
  const configPath = await createTempConfigFile(JSON.stringify(draftSlugStudioApp()), 'json')
  try {
    const built = await captureCliCommand('build', [configPath], {
      env: {
        SOVRIUM_OUTPUT_DIR: join(workspace, 'dist'),
        SOVRIUM_DATA_DIR: join(workspace, '.sovrium'),
        SOVRIUM_BASE_URL: ORIGIN,
        SOVRIUM_GENERATE_SITEMAP: 'true',
      },
      cwd: workspace,
      timeout: 110_000,
    })
    expect(built.exitCode, `${built.stdout}\n${built.stderr}`).toBe(0)

    // THEN: the built sitemap lists the French slug and not the German draft
    const sitemap = await readFile(join(workspace, 'dist', 'sitemap.xml'), 'utf8')
    expect(sitemap).toContain(`<loc>${ORIGIN}/fr/a-propos</loc>`)
    expect(sitemap).not.toContain('ueber-draftslug')

    // AND: a file is written at the French slug (control), none at the draft slug
    const files = await filesUnder(join(workspace, 'dist'))
    expect(files.some((file) => file.includes('a-propos'))).toBe(true)
    expect(files.filter((file) => file.includes('ueber-draftslug'))).toEqual([])
  } finally {
    await cleanupTempConfigFile(configPath)
    await rm(workspace, { recursive: true, force: true })
  }
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-007: the German draft slug answers as an
 * address that does not exist, and no redirect leads to it or from it, while
 * the French slug keeps its redirect.
 */
async function expectDraftSlugBehavesAsMissing(request: APIRequestContext): Promise<void> {
  const answer = (path: string) => request.get(path, { maxRedirects: 0 })

  // WHEN: a reader follows an old link to the English slug under French (control)
  const french = await answer('/fr/about')

  // THEN: it is redirected to the French slug, which is published
  expect(french.status()).toBe(301)
  expect(french.headers()['location']).toBe('/fr/a-propos')

  // WHEN: the English slug is asked for under German, the draft language
  const german = await answer('/de/about')
  const missing = await answer('/de/nulle-part')

  // THEN: it answers as an address that does not exist, naming no draft address
  expect(missing.status()).toBe(404)
  expect(german.status()).toBe(404)
  expect(german.headers()['location']).toBeUndefined()

  // WHEN: the German draft slug is asked for under English, and with no language
  const wrongLanguage = await answer('/en/ueber-draftslug')
  const bare = await answer('/ueber-draftslug')
  const bareMissing = await answer('/nulle-part')

  // THEN: neither leads anywhere: each answers as a missing address does
  expect(wrongLanguage.status()).toBe(404)
  expect(wrongLanguage.headers()['location']).toBeUndefined()
  expect(bare.status()).toBe(bareMissing.status())
  expect(bare.headers()['location'] ?? '').not.toContain('ueber-draftslug')

  // AND: the draft slug under its own language still answers 404, with no redirect
  const draft = await answer('/de/ueber-draftslug')
  expect(draft.status()).toBe(404)
  expect(draft.headers()['location']).toBeUndefined()
}

/** What the published page at `path` carries for the browser: its switching data and share tags. */
async function carriedLanguages(
  page: Page,
  path: string
): Promise<{
  readonly pageMeta: string
  readonly metaLanguages: readonly string[]
  readonly clientLanguages: readonly string[]
  readonly ogAlternates: readonly string[]
}> {
  await page.goto(path)
  const pageMeta = (await page.locator('[data-page-meta]').getAttribute('data-page-meta')) ?? ''
  const metaLanguages = Object.keys(
    (JSON.parse(pageMeta) as { i18n?: Readonly<Record<string, unknown>> }).i18n ?? {}
  )
  const clientLanguages = await page.evaluate(() =>
    (
      (window as unknown as { APP_LANGUAGES?: { supported?: { code: string }[] } }).APP_LANGUAGES
        ?.supported ?? []
    ).map((language) => language.code)
  )
  const ogAlternates = await page
    .locator('meta[property="og:locale:alternate"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('content') ?? ''))
  return { pageMeta, metaLanguages, clientLanguages, ogAlternates }
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-008: the English about page carries nothing
 * of its German draft, where the contact page, published everywhere, carries
 * German; and a reader who chose German before is not shown the draft.
 */
async function expectPublishedPageCarriesNoDraft(page: Page): Promise<void> {
  // WHEN: a reader opens the contact page, published in every language (control)
  const contact = await carriedLanguages(page, '/en/contact')

  // THEN: it carries German: its titles, its language and its share locale
  expect(contact.pageMeta).toContain('Schreiben Sie uns, bitte')
  expect(contact.metaLanguages).toEqual(['en', 'fr', 'de'])
  expect(contact.clientLanguages).toEqual(['en', 'fr', 'de'])
  expect(contact.ogAlternates).toEqual(expect.arrayContaining(['fr_FR', 'de_DE']))

  // WHEN: the reader opens the about page, whose German is a draft
  const about = await carriedLanguages(page, '/en/about')

  // THEN: no German travels: not its draft title, not as a language, not as a share locale
  expect(about.pageMeta).not.toContain('Über das Atelier')
  expect(about.pageMeta).toContain("À propos de l'atelier")
  expect(about.metaLanguages).toEqual(['en', 'fr'])
  expect(about.clientLanguages).toEqual(['en', 'fr'])
  expect(about.ogAlternates).toEqual(['fr_FR'])

  // WHEN: a reader whose browser remembers German opens the about page again
  await page.evaluate(() => localStorage.setItem('sovrium_language', 'de'))
  await page.goto('/en/about')

  // THEN: the page stays in English: the draft's title is never shown
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('About the studio')
  await expect(page).toHaveTitle(/About the studio/)
  expect(await page.content()).not.toContain('Über das Atelier')
}

/** What `sovrium validate` answers for `config`. */
async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly output: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Every `hreflang` the page at `path` advertises. */
async function hreflangsOf(page: Page, path: string): Promise<readonly string[]> {
  await page.goto(path)
  return page
    .locator('link[rel="alternate"][hreflang]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('hreflang') ?? ''))
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-001: the about page answers in English, and
 * in French exactly as an address that does not exist.
 */
async function expectUnpublishedLanguageAnswers404(page: Page): Promise<void> {
  // WHEN: a reader opens the about page in English
  const english = await page.goto('/en/about')

  // THEN: it is published there
  expect(english?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('About the studio')

  // AND: the contact page, which lists no languages, is published in French (control)
  const contact = await page.goto('/fr/contact')
  expect(contact?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nous écrire')

  // WHEN: a reader opens the about page in French, then an address that does not exist
  const draft = await page.goto('/fr/about')
  const draftTitle = await page.title()
  const draftHtml = (await draft?.text()) ?? ''
  const missing = await page.goto('/fr/nulle-part')
  const missingTitle = await page.title()

  // THEN: both answer 404 with the same page, and the draft's copy is nowhere in it
  expect(missing?.status()).toBe(404)
  expect(draft?.status()).toBe(404)
  expect(draftTitle).toBe(missingTitle)
  expect(draftHtml).not.toContain("À propos de l'atelier")
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-002: French leaves the about page's
 * alternates and the sitemap, while the contact page keeps both languages.
 */
async function expectUnpublishedLanguageLeavesAlternatesAndSitemap(
  page: Page,
  request: APIRequestContext
): Promise<void> {
  // WHEN: a crawler reads the contact page, which lists no languages (control)
  const contactLanguages = await hreflangsOf(page, '/en/contact')

  // THEN: it advertises both languages
  expect(contactLanguages).toEqual(expect.arrayContaining(['en-GB', 'fr-FR', 'x-default']))

  // WHEN: the crawler reads the about page in English
  const aboutLanguages = await hreflangsOf(page, '/en/about')

  // THEN: it advertises English and x-default, and no French version
  expect(aboutLanguages).toEqual(expect.arrayContaining(['en-GB', 'x-default']))
  expect(aboutLanguages).not.toContain('fr-FR')

  // WHEN: the crawler reads the sitemap
  const sitemap = await (await request.get('/sitemap.xml')).text()

  // THEN: it lists the English about page and both contact pages, and no French about page
  expect(sitemap).toContain(`<loc>${ORIGIN}/en/about</loc>`)
  expect(sitemap).toContain(`<loc>${ORIGIN}/fr/contact</loc>`)
  expect(sitemap).not.toContain(`${ORIGIN}/fr/about`)
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-003: the product pages a collection page
 * draws follow its languages.
 */
async function expectCollectionPageFollowsItsLanguages(
  page: Page,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  // GIVEN: one product in the table
  await executeQuery(
    `INSERT INTO "products" (name, slug) VALUES ('Linen shirt, natural white', 'linen-shirt')`
  )

  // WHEN: a reader opens the product page in English
  const english = await page.goto('/en/products/linen-shirt')

  // THEN: it is published
  expect(english?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Linen shirt, natural white')

  // WHEN: the same product is opened in French
  const french = await page.goto('/fr/products/linen-shirt')

  // THEN: it answers 404
  expect(french?.status()).toBe(404)
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-004: the three load-time refusals, each
 * beside a valid control.
 */
async function expectPageLanguagesRefusals(): Promise<void> {
  // GIVEN: the studio, valid as written (control)
  const valid = await validateConfig(studioApp())
  expect(valid.exitCode).toBe(0)

  // WHEN: the about page lists languages in an app that declares none
  const { languages: _declared, ...noLanguages } = studioApp()
  const undeclared = await validateConfig({
    ...noLanguages,
    pages: noLanguages.pages
      .filter((page) => page.name === 'about')
      .map((page) => ({ ...page, meta: { title: 'About' }, components: [] })),
  })

  // THEN: refused, naming the page and why
  expect(undeclared.exitCode).not.toBe(0)
  expect(undeclared.output).toContain(
    'Page "about" lists languages, but the app declares none: add a languages block, or remove the page\'s languages.'
  )

  // WHEN: the about page lists German, which the app does not declare
  const app = studioApp()
  const german = await validateConfig({
    ...app,
    pages: app.pages.map((page) =>
      page.name === 'about' ? { ...page, languages: ['en', 'de'] } : page
    ),
  })

  // THEN: refused, naming the language and the app's languages
  expect(german.exitCode).not.toBe(0)
  expect(german.output).toContain(
    'Page "about" lists "de", which is not one of the app\'s languages (en, fr): add it to languages.supported, or remove it from the page.'
  )

  // WHEN: the about page leaves out English, the default language
  const frenchOnly = await validateConfig({
    ...app,
    pages: app.pages.map((page) => (page.name === 'about' ? { ...page, languages: ['fr'] } : page)),
  })

  // THEN: refused, naming the default language
  expect(frenchOnly.exitCode).not.toBe(0)
  expect(frenchOnly.output).toContain(
    'Page "about" leaves out "en", the app\'s default language: a page is always published in its default language, so list en, or remove the page\'s languages to publish it in every language.'
  )
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-005: an instance started to preview drafts
 * serves the French about page, marked not to be indexed or kept, still out of
 * the sitemap, and says so once.
 */
async function expectDraftPreviewed(
  page: Page,
  request: APIRequestContext,
  serverOutput: () => string
): Promise<void> {
  // WHEN: the translator opens the French draft on the preview instance
  const draft = await page.goto('/fr/about')

  // THEN: it is served, marked not to be indexed and not to be kept
  expect(draft?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("À propos de l'atelier")
  const headers = draft?.headers() ?? {}
  expect(headers['x-robots-tag']).toBe('noindex, nofollow')
  expect(headers['cache-control']).toBe('private, no-store')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow')

  // AND: a published page carries no such marks (control)
  const published = await page.goto('/en/about')
  expect(published?.headers()['x-robots-tag']).toBeUndefined()

  // AND: the draft stays out of the sitemap
  const sitemap = await (await request.get('/sitemap.xml')).text()
  expect(sitemap).toContain(`<loc>${ORIGIN}/en/about</loc>`)
  expect(sitemap).not.toContain(`${ORIGIN}/fr/about`)

  // AND: the start said once that drafts are served
  const notices = serverOutput()
    .split('\n')
    .filter((line) =>
      line.includes(
        'Draft languages are served (PAGES_PREVIEW_DRAFT_LANGUAGES=true): this instance is a preview, never the published site.'
      )
    )
  expect(notices).toHaveLength(1)
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-009: a French browser asking for the about
 * page at its bare address is not sent to the French draft: the page is drawn
 * there in English, and the answer still tells caches the browser's language
 * decided it. The contact page, which lists no languages, is sent to French.
 */
async function expectBareAddressNotSentToDraft(request: APIRequestContext): Promise<void> {
  const asFrench = (path: string) =>
    request.get(path, { maxRedirects: 0, headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' } })

  // WHEN: a French browser asks for the contact page at its bare address (control)
  const contact = await asFrench('/contact')

  // THEN: it is sent to the French page, as a negotiated answer
  expect(contact.status()).toBe(302)
  expect(contact.headers()['location']).toBe('/fr/contact')
  expect(contact.headers()['vary'] ?? '').toContain('Accept-Language')

  // WHEN: the same browser asks for the about page, published in English only
  const about = await asFrench('/about')
  const html = await about.text()

  // THEN: it is answered where it was asked, in English, and not sent to the draft
  expect(about.status()).toBe(200)
  expect(about.headers()['location']).toBeUndefined()
  expect(html).toMatch(/<html[^>]*\slang="en-GB"/)
  expect(html).toContain('About the studio')
  expect(html).not.toContain("À propos de l'atelier")

  // AND: the answer still declares that the browser's language decided it
  expect(about.headers()['vary'] ?? '').toContain('Accept-Language')
}

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-009, on a preview instance: the French draft
 * is served there, so the bare address sends a French browser to it.
 */
async function expectPreviewBareAddressSentToDraft(request: APIRequestContext): Promise<void> {
  // WHEN: a French browser asks the preview instance for the about page at its bare address
  const about = await request.get('/about', {
    maxRedirects: 0,
    headers: { 'Accept-Language': 'fr-FR,fr;q=0.9' },
  })

  // THEN: it is sent to the French draft, which the preview serves
  expect(about.status()).toBe(302)
  expect(about.headers()['location']).toBe('/fr/about')
  expect(about.headers()['vary'] ?? '').toContain('Accept-Language')
}

/** The public origin of the one-language bakery site. */
const BAKERY_ORIGIN = 'https://boulangerie-martin.example'

/**
 * A bakery's site whose only language is French: each page names its
 * unprefixed address on the public origin as its canonical.
 */
const oneLanguageBakeryApp = () => ({
  name: 'boulangerie-martin',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'fr', title: 'Accueil', canonical: `${BAKERY_ORIGIN}/` },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Accueil' }],
    },
    {
      name: 'about',
      path: '/a-propos',
      meta: { lang: 'fr', title: 'À propos', canonical: `${BAKERY_ORIGIN}/a-propos` },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'À propos' }],
    },
  ],
})

/**
 * APP-I18N-PER-LANGUAGE-PUBLISHING-010: with one language there is no other
 * language to tell apart, so the sitemap lists each page once, at the
 * unprefixed address its canonical names, and never its `/fr/` alias.
 */
async function expectOneLanguageSitemapListsCanonicalAddresses(
  request: APIRequestContext
): Promise<void> {
  // WHEN: a crawler reads the sitemap
  const sitemap = await (await request.get('/sitemap.xml')).text()
  const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1] ?? '')

  // THEN: each page is listed once, at the address it is declared at, with no
  // language prefix and no language alternates
  expect(listed.toSorted()).toEqual([`${BAKERY_ORIGIN}/`, `${BAKERY_ORIGIN}/a-propos`])
  expect(sitemap).not.toContain('/fr/')
  expect(sitemap).not.toContain('hreflang=')

  // AND: every listed address is the one its page names as canonical, so the
  // sitemap and the page agree on which address to index
  for (const loc of listed) {
    const html = await (await request.get(new URL(loc).pathname)).text()
    expect(html).toContain(`<link rel="canonical" href="${loc}"/>`)
  }
}

test.describe('US-I18N-PER-LANGUAGE-PUBLISHING: per-language publishing and drafts', () => {
  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-001: a page not published in a language answers 404 there, as an address that does not exist, and answers in its published languages',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site whose about page is published in English only
      await startServerWithSchema(studioApp())

      // WHEN: a reader opens the about page in English, then in French
      // THEN: English answers, French answers as a missing address
      await expectUnpublishedLanguageAnswers404(page)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-002: a language a page is not published in leaves the sitemap and the hreflang links of its published versions, while a page with no list keeps every language',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the site, started with its public origin declared
      await startServerWithSchema(studioApp(), { mode: 'spawn', env: { BASE_URL: ORIGIN } })

      // WHEN: a crawler reads the alternates and the sitemap
      // THEN: the about page's French version is in neither list
      await expectUnpublishedLanguageLeavesAlternatesAndSitemap(page, request)
    }
  )

  test(
    "APP-I18N-PER-LANGUAGE-PUBLISHING-003: a collection page's languages apply to every item page it draws",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a site whose product pages are published in English only
      await startServerWithSchema(studioApp())

      // WHEN: a reader opens a product in English, then in French
      // THEN: it answers in English and 404 in French
      await expectCollectionPageFollowsItsLanguages(page, executeQuery)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-004: a page listing languages in an app that declares none, a language the app does not declare, or a list leaving out the default language is refused at load, naming why',
    { tag: ['@spec', '@domain:i18n'] },
    async () => {
      // GIVEN: the valid config, as a control
      // WHEN: each wrong list is validated beside the valid site
      // THEN: each is refused, naming why
      await expectPageLanguagesRefusals()
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-005: an instance started to preview drafts serves a draft language marked not to be indexed or kept, still out of the sitemap, and says so once at start',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, request, startServerWithSchema, serverOutput }) => {
      // GIVEN: the site, started as a preview instance
      await startServerWithSchema(studioApp(), {
        mode: 'spawn',
        env: { BASE_URL: ORIGIN, PAGES_PREVIEW_DRAFT_LANGUAGES: 'true' },
      })

      // WHEN: the translator opens the French draft, and a crawler reads the sitemap
      // THEN: the draft is served for review, and nowhere else
      await expectDraftPreviewed(page, request, serverOutput)
    }
  )

  test(
    "APP-I18N-PER-LANGUAGE-PUBLISHING-006: a page with a path per language leaves its draft language's address out of the sitemap a server answers and the one `sovrium build` writes, and the build writes no file there",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema }) => {
      test.setTimeout(150_000)
      // GIVEN: the studio with a German draft slug, started with its public origin
      await startServerWithSchema(draftSlugStudioApp(), {
        mode: 'spawn',
        env: { BASE_URL: ORIGIN },
      })

      // WHEN: a crawler reads the sitemap, and the site is built
      // THEN: the draft slug is in neither sitemap and has no file
      await expectDraftSlugOutOfSitemapsAndBuild(request)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-007: a draft address answers 404 as an address that does not exist, and no redirect leads to it or from it, while a published address keeps its redirects',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the studio with a German draft slug
      await startServerWithSchema(draftSlugStudioApp())

      // WHEN: readers follow links naming the draft slug, or naming German
      // THEN: each answers as a missing address, and the French redirect holds
      await expectDraftSlugBehavesAsMissing(request)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-008: a published page carries no draft language: not in its switching data, its client’s language list or its og:locale:alternate tags, and a remembered draft choice is not followed',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the studio with a German draft of its about page
      await startServerWithSchema(draftSlugStudioApp())

      // WHEN: a reader opens the contact page, then the about page, then returns remembering German
      // THEN: only the contact page carries German, and the draft is never shown
      await expectPublishedPageCarriesNoDraft(page)
    }
  )

  test(
    "APP-I18N-PER-LANGUAGE-PUBLISHING-009: a bare address the browser's language would send to a language the page is not published in keeps the reader there, drawn in the default language and still varying on Accept-Language, while a preview instance sends the reader to the draft",
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a site whose about page is published in English only
      await startServerWithSchema(studioApp())

      // WHEN: a French browser asks for the about page, and the contact page, at their bare addresses
      // THEN: only the contact page is sent to French; the about page answers in English
      await expectBareAddressNotSentToDraft(request)

      // GIVEN: the same site, started as a preview instance
      await startServerWithSchema(studioApp(), {
        mode: 'spawn',
        freshDatabase: true,
        env: { PAGES_PREVIEW_DRAFT_LANGUAGES: 'true' },
      })

      // WHEN: the French browser asks for the about page at its bare address again
      // THEN: it is sent to the French draft the preview serves
      await expectPreviewBareAddressSentToDraft(request)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-010: an app declaring one language lists each page in its sitemap once, at its unprefixed address, the address its canonical names, and never at its language-prefixed alias',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a bakery's site, French its only language, started with its
      // public origin declared
      await startServerWithSchema(oneLanguageBakeryApp(), {
        mode: 'spawn',
        env: { BASE_URL: BAKERY_ORIGIN },
      })

      // WHEN: a crawler reads the sitemap and the pages it lists
      // THEN: each page appears once, unprefixed, at its canonical address
      await expectOneLanguageSitemapListsCanonicalAddresses(request)
    }
  )

  test(
    'APP-I18N-PER-LANGUAGE-PUBLISHING-REGRESSION: a site publishes its about page in English, keeps French as a draft, previews it, and meets every refusal',
    { tag: ['@regression', '@domain:i18n'] },
    async ({ page, request, startServerWithSchema, serverOutput, executeQuery }) => {
      // Four boots and one static build
      test.setTimeout(300_000)
      // GIVEN: the published site, with its public origin, booted once for the reader's steps
      await startServerWithSchema(studioApp(), { mode: 'spawn', env: { BASE_URL: ORIGIN } })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-001: a draft language answers 404', async () => {
        await expectUnpublishedLanguageAnswers404(page)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-002: a draft leaves alternates and sitemap', async () => {
        await expectUnpublishedLanguageLeavesAlternatesAndSitemap(page, request)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-003: item pages follow their languages', async () => {
        await expectCollectionPageFollowsItsLanguages(page, executeQuery)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-004: wrong languages are refused at load', async () => {
        await expectPageLanguagesRefusals()
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-009: a bare address is not sent to a draft', async () => {
        await expectBareAddressNotSentToDraft(request)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-005: a preview instance serves the draft', async () => {
        // A reboot: the preview variable is read at start
        await startServerWithSchema(studioApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { BASE_URL: ORIGIN, PAGES_PREVIEW_DRAFT_LANGUAGES: 'true' },
        })
        await expectDraftPreviewed(page, request, serverOutput)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-009: a preview sends a bare address to the draft', async () => {
        await expectPreviewBareAddressSentToDraft(request)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-006: a draft slug leaves both sitemaps and the build', async () => {
        // A reboot: the studio with a German draft slug, published, not a preview
        await startServerWithSchema(draftSlugStudioApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { BASE_URL: ORIGIN },
        })
        await expectDraftSlugOutOfSitemapsAndBuild(request)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-007: a draft slug answers as a missing address', async () => {
        await expectDraftSlugBehavesAsMissing(request)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-008: a published page carries no draft language', async () => {
        await expectPublishedPageCarriesNoDraft(page)
      })

      await test.step('APP-I18N-PER-LANGUAGE-PUBLISHING-010: one language lists each page once, unprefixed', async () => {
        // A reboot: a bakery declaring French only, with its own public origin
        await startServerWithSchema(oneLanguageBakeryApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { BASE_URL: BAKERY_ORIGIN },
        })
        await expectOneLanguageSitemapListsCanonicalAddresses(request)
      })
    }
  )
})
