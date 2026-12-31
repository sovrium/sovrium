/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the docs layout's own measurements and parts: `markdown.frame`,
 * `markdown.toc.minDepth` and `markdown.classes`.
 *
 * Source story: docs/user-stories/as-developer/pages/layout/markdown-pages.md
 *   → US-PAGES-LAYOUT-MARKDOWN-PAGES-019
 *
 * The collection lives in `specs/fixtures/content/docs-frame/`: two articles in
 * two groups, `install` carrying an h1 title, two h2 sections, a note callout
 * and a link. Sizes are read off bounding boxes and the computed lengths the
 * authored classes set; colours are read as the roles the parts paint.
 */

const box = async (locator: Locator) => {
  const measured = await locator.boundingBox()
  expect(measured, 'the element is laid out').not.toBeNull()
  return measured!
}

/** The accent's quiet ground the authored `bg-primary-subtle` paints. */
const PRIMARY_SUBTLE_TOKENS = ['--color-primary-subtle', '--sv-primary-subtle'] as const
/** The ink the authored `text-primary-subtle-fg` paints on it. */
const PRIMARY_SUBTLE_INK_TOKENS = ['--color-primary-subtle-fg', '--sv-primary-subtle-fg'] as const
/** The accent the authored `text-primary` / `border-primary` paint. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

const docsApp = (markdown: Readonly<Record<string, unknown>>, below: readonly unknown[] = []) => ({
  name: 'docs-frame',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      contentDir: {
        directory: 'specs/fixtures/content/docs-frame',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, labelFrom: 'title', groupBy: 'category' },
      },
      markdown: { layout: 'docs' as const, toc: { position: 'sidebar' as const }, ...markdown },
      components: [
        {
          type: 'container' as const,
          element: 'header' as const,
          props: {
            'data-testid': 'docs-header',
            className: 'sticky top-0 z-30 h-14 border-b border-border bg-background',
          },
          children: [{ type: 'text' as const, element: 'span' as const, content: 'Acme Docs' }],
        },
        ...below,
      ],
    },
  ],
})

const sidebarNav = (page: Page) => page.locator('nav[data-component="docs-sidebar-nav"]')
const outline = (page: Page) => page.locator('[data-component="markdown-toc"]')
/**
 * The phone's "On this page" disclosure: a native `<details>`, so its open
 * state is the element's own and its `<summary>` is the control a reader
 * operates. Located by structure, not by an authored role.
 */
const phoneOutline = (page: Page) =>
  page.locator('article details[data-component="docs-toc-disclosure"]')

/** {@link docsApp} with sidebar groups that fold, the current page's group open. */
const collapsedDocsApp = (markdown: Readonly<Record<string, unknown>>) => {
  const app = docsApp(markdown)
  const [docsPage] = app.pages
  return {
    ...app,
    pages: [
      {
        ...docsPage!,
        contentDir: {
          ...docsPage!.contentDir,
          nav: { ...docsPage!.contentDir.nav, collapsed: true },
        },
      },
    ],
  }
}

/**
 * How far a group's disclosure chevron is turned, in whole degrees: 0 for the
 * icon as drawn (pointing down), -90 for a quarter turn back (pointing right).
 * Read from the computed `rotate` property first, then the transform matrix.
 */
const chevronTurn = (group: Locator): Promise<number> =>
  group.locator('summary svg').evaluate((icon) => {
    const style = getComputedStyle(icon)
    const rotate = style.rotate
    if (rotate !== '' && rotate !== 'none') {
      const degrees = Number.parseFloat(rotate)
      return Math.round(degrees > 180 ? degrees - 360 : degrees)
    }
    if (style.transform === 'none') return 0
    const [a, b] = style.transform
      .replace(/^matrix\(|\)$/g, '')
      .split(',')
      .map(Number)
    return Math.round((Math.atan2(b ?? 0, a ?? 1) * 180) / Math.PI)
  })

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-019: docs frame', () => {
  test(
    'APP-MARKDOWN-DOCS-FRAME-001: from lg up the sidebar and the outline take their declared widths and the article text keeps its reading measure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with a 248px sidebar, a 220px outline and a 653px measure
      await startServerWithSchema(
        docsApp({ frame: { sidebarWidth: '248px', tocWidth: '220px', contentMaxWidth: '653px' } })
      )

      // WHEN: the install article is read on a 1440px-wide screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      await expect(page.getByRole('heading', { level: 1, name: 'Install' })).toBeVisible()

      // THEN: the sidebar is 248px wide and the outline 220px
      expect((await box(sidebarNav(page))).width).toBeCloseTo(248, 0)
      expect((await box(outline(page))).width).toBeCloseTo(220, 0)

      // AND: the article's first paragraph runs no wider than 653px
      const paragraph = page.getByText('Download the binary for your platform', { exact: false })
      expect((await box(paragraph)).width).toBeLessThanOrEqual(653)
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-002: the sidebar and the outline stick below a header of the declared height and fill the rest of the viewport',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection under a 3.5rem (56px) sticky header
      await startServerWithSchema(docsApp({ frame: { stickyOffset: '3.5rem' } }))

      // WHEN: the install article is read on a 1440x900 screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      await expect(sidebarNav(page)).toBeVisible()

      // THEN: both rails stick 56px from the top
      await expect(sidebarNav(page)).toHaveCSS('top', '56px')
      await expect(outline(page)).toHaveCSS('top', '56px')

      // AND: the sidebar is as tall as the viewport below the header (900 - 56)
      expect((await box(sidebarNav(page))).height).toBeCloseTo(844, 0)
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-003: toc.minDepth 2 starts the outline at the sections, leaving the page title out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose outline starts at depth 2
      await startServerWithSchema(
        docsApp({ toc: { position: 'sidebar', minDepth: 2, maxDepth: 3 } })
      )

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')

      // THEN: the outline lists both sections
      await expect(outline(page).getByRole('link', { name: 'Download the binary' })).toBeVisible()
      await expect(outline(page).getByRole('link', { name: 'Start your first app' })).toBeVisible()

      // AND: it does not repeat the page title
      await expect(outline(page).getByRole('link', { name: 'Install', exact: true })).toHaveCount(0)
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-004: menuButton header lifts the phone's Menu button into the page's first component",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose phone menu button belongs in the header
      await startServerWithSchema(docsApp({ frame: { menuButton: 'header' } }))

      // WHEN: the install article is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')

      // THEN: there is one Menu button, and it sits inside the header, left of the site name
      const menu = page.getByRole('button', { name: 'Menu', exact: true })
      await expect(menu).toHaveCount(1)
      const header = await box(page.getByTestId('docs-header'))
      const button = await box(menu)
      expect(button.y).toBeGreaterThanOrEqual(header.y)
      expect(button.y + button.height).toBeLessThanOrEqual(header.y + header.height + 1)
      const siteName = await box(page.getByTestId('docs-header').getByText('Acme Docs'))
      expect(button.x + button.width).toBeLessThanOrEqual(siteName.x)

      // AND: it still opens the sections
      await menu.click()
      await expect(page.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-005: articleActions false drops the copy and view actions beside the title and keeps the breadcrumb',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with the article actions off
      await startServerWithSchema(docsApp({ frame: { articleActions: false } }))

      // WHEN: the install article is read
      await page.goto('/docs/install')
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()

      // THEN: neither page action is drawn
      await expect(header.getByRole('button', { name: /copy as markdown/i })).toHaveCount(0)
      await expect(header.getByRole('link', { name: /view as markdown/i })).toHaveCount(0)

      // AND: the breadcrumb is still there
      await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-006: markdown.classes restyles the sidebar's current link, the article's sections and a note callout by part",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose current sidebar link is on the accent ground,
      // whose h2 sections are 24px, and whose note callouts are on the accent's quiet ground
      await startServerWithSchema(
        docsApp({
          classes: {
            parts: { heading2: 'text-[24px]', calloutNote: 'bg-primary-subtle' },
            states: { current: { navLink: 'bg-primary-subtle text-primary-subtle-fg' } },
          },
        })
      )

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')

      // THEN: the Install link in the sidebar is the current one, on the accent ground
      const current = sidebarNav(page).getByRole('link', { name: 'Install' })
      await expect(current).toHaveAttribute('aria-current', 'page')
      await expectTokenBound(current, 'background-color', PRIMARY_SUBTLE_TOKENS)
      await expectTokenBound(current, 'color', PRIMARY_SUBTLE_INK_TOKENS)

      // AND: the other link is not
      await expectTokenNotBound(
        sidebarNav(page).getByRole('link', { name: 'Deploy' }),
        'background-color',
        PRIMARY_SUBTLE_TOKENS
      )

      // AND: the article's sections are 24px
      await expect(page.getByRole('heading', { level: 2, name: 'Download the binary' })).toHaveCSS(
        'font-size',
        '24px'
      )

      // AND: the note callout sits on the accent's quiet ground
      await expectTokenBound(
        page.locator('[data-component="alert"][data-type="note"]', { hasText: 'System Settings' }),
        'background-color',
        PRIMARY_SUBTLE_TOKENS
      )
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-007: markdown.classes reaches the row of the frame, the sections of its sidebar and the phone menu button by part',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose three columns sit 52px apart, whose
      // sidebar sections after the first open 24px below the previous one, and
      // whose phone menu button, carried in the header, has no frame of its own
      await startServerWithSchema(
        docsApp({
          frame: { menuButton: 'header' },
          classes: {
            parts: {
              frame: 'lg:gap-x-[52px]',
              navGroup: 'pt-6 first:pt-0',
              menuButton: 'border-0 bg-transparent',
            },
          },
        })
      )

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      await expect(sidebarNav(page)).toBeVisible()

      // THEN: the row holding the sidebar and the article spaces its columns 52px apart
      const row = sidebarNav(page).locator('xpath=ancestor::div[.//article][1]')
      await expect(row).toHaveCSS('column-gap', '52px')

      // AND: the second sidebar section opens 24px down, and the first does not
      await expect(sidebarNav(page).locator('[data-nav-group="Guides"]')).toHaveCSS(
        'padding-top',
        '24px'
      )
      await expect(sidebarNav(page).locator('[data-nav-group="Getting started"]')).toHaveCSS(
        'padding-top',
        '0px'
      )

      // WHEN: the same article is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')

      // THEN: the Menu button draws no border and no ground
      const menu = page.getByRole('button', { name: 'Menu', exact: true })
      await expect(menu).toBeVisible()
      await expect(menu).toHaveCSS('border-top-width', '0px')
      await expect(menu).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-008: the lists and tables of the article and its last-updated line take their classes by part',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose lists and tables are spaced 28px and
      // 36px from the blocks around them, and whose "Last updated" line opens
      // 56px below the text
      await startServerWithSchema(
        docsApp({
          classes: {
            parts: {
              list: 'mt-[28px] mb-[28px]',
              table: 'mt-[36px] mb-[36px]',
              lastUpdated: 'mt-[56px]',
            },
          },
        })
      )

      // WHEN: the deploy article is read
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/deploy')
      const article = page.locator('article')
      await expect(article.getByRole('heading', { level: 2, name: 'What to copy' })).toBeVisible()

      // THEN: the list of what to copy is 28px from its neighbours
      const list = article.getByRole('list').filter({ hasText: 'The binary for the server' })
      await expect(list).toHaveCSS('margin-top', '28px')
      await expect(list).toHaveCSS('margin-bottom', '28px')

      // AND: the table of variables is 36px from its neighbours
      const table = article.getByRole('table').filter({ hasText: 'DATABASE_URL' })
      await expect(table).toHaveCSS('margin-top', '36px')

      // AND: the "Last updated" line opens 56px below the text
      await expect(page.getByText(/^Last updated/)).toHaveCSS('margin-top', '56px')
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-009: contentMaxWidth bounds the whole article column — its header and its last-updated line as well as its text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with a 560px reading measure
      await startServerWithSchema(docsApp({ frame: { contentMaxWidth: '560px' } }))

      // WHEN: the install article is read on a 1440px-wide screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()

      // THEN: the article header — breadcrumb, title and page actions — runs no wider than 560px
      expect((await box(header)).width).toBeLessThanOrEqual(560)

      // AND: neither does the "Last updated" line
      expect((await box(page.getByText(/^Last updated/))).width).toBeLessThanOrEqual(560)

      // AND: the text keeps the measure too
      const paragraph = page.getByText('Download the binary for your platform', { exact: false })
      expect((await box(paragraph)).width).toBeLessThanOrEqual(560)
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-010: the articleActions and articleLinks parts hide the page actions per piece and per breakpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a handbook that keeps the copy action but drops the "view as
      // markdown" link, and shows no page action at all below lg
      await startServerWithSchema(
        docsApp({ classes: { parts: { articleLinks: 'hidden', articleActions: 'max-lg:hidden' } } })
      )

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()

      // THEN: the copy action is shown and the view link is not
      await expect(header.getByRole('button', { name: /copy as markdown/i })).toBeVisible()
      await expect(header.getByRole('link', { name: /view as markdown/i })).toBeHidden()

      // WHEN: the same article is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')

      // THEN: no page action is shown, and the breadcrumb still is
      await expect(header.getByRole('button', { name: /copy as markdown/i })).toBeHidden()
      await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-011: a table wider than the phone column scrolls inside a focusable, named region and the page stays as wide as the screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the docs collection, whose deploy article carries a three-column
      // table of environment variables (Variable, Default, Purpose)
      await startServerWithSchema(docsApp({}))

      // WHEN: the deploy article is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/deploy')
      const article = page.locator('article')
      const table = article.getByRole('table').filter({ hasText: 'DATABASE_URL' })
      await expect(table).toBeVisible()

      // THEN: the page itself never scrolls sideways
      const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(pageWidth).toBeLessThanOrEqual(390)

      // AND: the table sits in a region named after its columns, which the
      // keyboard can reach and which scrolls instead of squeezing the cells
      const region = article.getByRole('region', { name: /Variable, Default, Purpose/ })
      await expect(region).toBeVisible()
      await expect(region).toHaveAttribute('tabindex', '0')
      await expect(region.getByRole('table')).toHaveCount(1)
      const overflow = await region.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeGreaterThan(0)

      // AND: the region says the table goes on past its edge
      await expect(region).toHaveAttribute('data-scrollable', 'true')

      // WHEN: a keyboard reader focuses the region and presses the right arrow
      await region.focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the table scrolls inside the region
      await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)

      // WHEN: the same article is read on a desktop, where the table fits
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/deploy')

      // THEN: the table is drawn with no extra tab stop and no region around it
      await expect(article.getByRole('table').filter({ hasText: 'DATABASE_URL' })).toBeVisible()
      await expect(article.getByRole('region', { name: /Variable, Default, Purpose/ })).toHaveCount(
        0
      )
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-012: the article's title, sections and paragraphs read the app's type scale, and a phone title is never larger than the desktop one",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN (control): the docs collection in an app with no type ladder
      await startServerWithSchema(docsApp({}))

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      const article = page.locator('article')
      const title = article.getByRole('heading', { level: 1, name: 'Install' })
      const section = article.getByRole('heading', { level: 2, name: 'Download the binary' })
      const paragraph = article.getByText(/^Pick the archive that matches your machine/)
      await expect(title).toBeVisible()

      // THEN: it keeps the docs layout's own sizes and leadings (26.25 / 34.125, 18.75 / 26.25, 15 /
      // 26.25)
      await expect(title).toHaveCSS('font-size', '26.25px')
      await expect(title).toHaveCSS('line-height', '34.125px')
      await expect(section).toHaveCSS('font-size', '18.75px')
      await expect(section).toHaveCSS('line-height', '26.25px')
      await expect(paragraph).toHaveCSS('font-size', '15px')
      await expect(paragraph).toHaveCSS('line-height', '26.25px')

      // GIVEN: the same collection in an app whose type ladder sets the page
      // title at 48px, a section heading at 36px and running text at 17px
      await startServerWithSchema(
        {
          ...docsApp({}),
          design: {
            typeScale: {
              steps: {
                h1: { size: '48px', lineHeight: 1.2 },
                h2: { size: '36px', lineHeight: 1.25 },
                body: { size: '17px', lineHeight: 1.6 },
              },
            },
          },
        },
        { freshDatabase: true }
      )

      // WHEN: the install article is read on a desktop
      await page.goto('/docs/install')
      await expect(title).toBeVisible()

      // THEN: the title, a section heading and a paragraph take their rungs,
      // size and leading alike
      await expect(title).toHaveCSS('font-size', '48px')
      await expect(title).toHaveCSS('line-height', '57.6px')
      await expect(section).toHaveCSS('font-size', '36px')
      await expect(section).toHaveCSS('line-height', '45px')
      await expect(paragraph).toHaveCSS('font-size', '17px')
      await expect(paragraph).toHaveCSS('line-height', '27.2px')

      // WHEN: the same article is read on a phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')
      await expect(title).toBeVisible()

      // THEN: the title is no larger than it was on the desktop
      const phoneTitleSize = await title.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).fontSize)
      )
      expect(phoneTitleSize).toBeLessThanOrEqual(48)
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-013: below xl the outline the side rail hides is reachable from a collapsed "On this page" control above the text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the docs collection, whose outline sits in the side rail
      await startServerWithSchema(docsApp({}))

      // WHEN: the install article is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')
      const article = page.locator('article')

      // THEN: a collapsed "On this page" control sits above the text, named by
      // its own text and stating its state through the native element only
      const disclosure = phoneOutline(page)
      const toggle = disclosure.locator('summary')
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAccessibleName(/on this page/i)
      await expect(toggle).not.toHaveAttribute('role')
      await expect(toggle).not.toHaveAttribute('aria-expanded')
      await expect(disclosure).toHaveJSProperty('open', false)
      await expect(article.getByRole('link', { name: 'Start your first app' })).toBeHidden()

      // WHEN: the reader opens it
      await toggle.click()

      // THEN: the sections are listed, and following one moves to it
      await expect(disclosure).toHaveJSProperty('open', true)
      const section = article.getByRole('link', { name: 'Start your first app' })
      await expect(section).toBeVisible()
      await section.click()
      await expect(page).toHaveURL(/#start-your-first-app$/)

      // WHEN: the article is read on a wide screen, where the rail shows
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')

      // THEN: the control is not drawn, and the rail carries the outline
      await expect(phoneOutline(page)).toBeHidden()
      await expect(outline(page).getByRole('link', { name: 'Start your first app' })).toBeVisible()
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-014: the tocLinkActive part restyles the outline's link to the section being read, and wins over the layout's own active style",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose outline marks the section being read with
      // the accent, ink and left border alike. Every paragraph is followed by
      // 1200px, so each section can be scrolled under the header on its own.
      await startServerWithSchema(
        docsApp({
          classes: {
            parts: {
              paragraph: 'mb-[1200px]',
              tocLinkActive: 'border-primary text-primary',
            },
          },
        })
      )

      // WHEN: the reader scrolls the "Start your first app" section to the top of a desktop screen
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      await expect(outline(page)).toBeVisible()
      await page
        .getByRole('heading', { level: 2, name: 'Start your first app' })
        .evaluate((heading) =>
          window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - 200)
        )

      // THEN: the outline marks that section's link as the active one
      const active = outline(page).getByRole('link', { name: 'Start your first app' })
      await expect(active).toHaveAttribute('data-active', 'true')

      // AND: the author's part paints it, ink and left border
      await expectTokenBound(active, 'color', PRIMARY_TOKENS)
      await expectTokenBound(active, 'border-left-color', PRIMARY_TOKENS)

      // AND: the section scrolled past is neither marked nor painted
      const passed = outline(page).getByRole('link', { name: 'Download the binary' })
      await expect(passed).not.toHaveAttribute('data-active', 'true')
      await expectTokenNotBound(passed, 'color', PRIMARY_TOKENS)
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-015: the phone's sections button and the drawer it opens are named by the `sovrium.docs.menu` interface string, so an app renames them per language",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a two-language docs site whose header already has a "Menu" of its
      // own, so its French pages call the docs sections « Sommaire »
      await startServerWithSchema({
        ...docsApp({}),
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: { fr: { 'sovrium.docs.menu': 'Sommaire' } },
        },
      })

      // WHEN: the French install article is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/fr/docs/install')

      // THEN: exactly one button reads « Sommaire », and none reads "Menu"
      const sommaire = page.getByRole('button', { name: 'Sommaire', exact: true })
      await expect(sommaire).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0)

      // AND: the drawer it opens is named « Sommaire » too
      await sommaire.click()
      await expect(page.getByRole('dialog', { name: 'Sommaire' })).toBeVisible()

      // WHEN: the English article is read, where the app renamed nothing
      await page.goto('/en/docs/install')

      // THEN: the button keeps the engine's word
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(1)
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-016: the `drawer` part restyles the phone's navigation panel, replacing the layout's own shadow and border",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose phone drawer has no shadow and a 2px accent edge
      await startServerWithSchema(
        docsApp({ classes: { parts: { drawer: 'shadow-none border-r-2 border-primary' } } })
      )

      // WHEN: the reader opens the sections on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/docs/install')
      await page.getByRole('button', { name: 'Menu', exact: true }).click()

      // THEN: the panel carries the part's classes: no shadow, a 2px accent edge
      const panel = page.locator('dialog[data-sidebar-drawer-panel]')
      await expect(panel).toBeVisible()
      // (`shadow-none` leaves transparent zero-size layers, so every layer is read)
      const shadow = await panel.evaluate((el) => getComputedStyle(el).boxShadow)
      const layers = shadow === 'none' ? [] : shadow.split(/,(?![^(]*\))/)
      expect(
        layers.every((layer) => /rgba\([^)]*,\s*0\)/.test(layer)),
        `no visible shadow layer in "${shadow}"`
      ).toBe(true)
      await expect(panel).toHaveCSS('border-right-width', '2px')
      await expectTokenBound(panel, 'border-right-color', PRIMARY_TOKENS)

      // AND: it still holds the sections
      await expect(panel.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-017: the phone's sections button is pressable before the page's scripts have run, and a press made then opens the drawer",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection read on a 390px phone over a slow connection:
      // every script the page loads is held until the test lets it through
      await startServerWithSchema(docsApp({}))
      await page.setViewportSize({ width: 390, height: 844 })
      const held: Array<() => Promise<void>> = []
      let holding = true
      await page.route(/\.m?js(\?.*)?$/, async (route) => {
        if (holding) held.push(() => route.continue())
        else await route.continue()
      })

      // WHEN: the article's markup has arrived and its scripts have not
      await page.goto('/docs/install', { waitUntil: 'commit' })
      const menu = page.getByRole('button', { name: 'Menu', exact: true })
      await menu.waitFor({ state: 'visible' })

      // THEN: the button is not disabled
      await expect(menu).toBeEnabled()
      await expect(menu).not.toHaveAttribute('disabled')

      // WHEN: the reader presses it at once, and the scripts then arrive
      await menu.click()
      holding = false
      for (const release of held.splice(0)) await release()

      // THEN: the drawer is open on the sections, without a second press
      await expect(page.locator('dialog[data-sidebar-drawer-panel]')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-018: a collapsible sidebar group's disclosure chevron is an icon, pointing down when the group is open and right when it is closed",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose sidebar groups fold
      await startServerWithSchema(collapsedDocsApp({}))

      // WHEN: the install article is read on a desktop: its group is open, the other closed
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')
      const open = sidebarNav(page).locator('[data-nav-group="Getting started"]')
      const closed = sidebarNav(page).locator('[data-nav-group="Guides"]')
      await expect(open).toHaveAttribute('open', '')
      await expect(closed).not.toHaveAttribute('open', '')

      // THEN: each group's summary ends with an SVG icon, and no text glyph is left
      await expect(open.locator('summary svg')).toHaveCount(1)
      await expect(closed.locator('summary svg')).toHaveCount(1)
      expect(await sidebarNav(page).innerHTML()).not.toContain('▾')

      // AND: the open group's chevron points down and the closed one's right
      await expect.poll(() => chevronTurn(open)).toBe(0)
      await expect.poll(() => chevronTurn(closed)).toBe(-90)

      // WHEN: the reader opens the closed group
      await closed.locator('summary').click()

      // THEN: its chevron turns to point down
      await expect.poll(() => chevronTurn(closed)).toBe(0)
    }
  )

  test(
    "APP-MARKDOWN-DOCS-FRAME-019: the `navGroupChevron` part restyles each collapsible group's chevron",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a folding sidebar whose chevrons are 20px and drawn in the accent
      await startServerWithSchema(
        collapsedDocsApp({ classes: { parts: { navGroupChevron: 'size-5 text-primary' } } })
      )

      // WHEN: the install article is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/docs/install')

      // THEN: both chevrons carry the part's classes: 20px, in the accent
      for (const group of ['Getting started', 'Guides']) {
        const chevron = sidebarNav(page).locator(`[data-nav-group="${group}"] summary svg`)
        await expect(chevron, group).toHaveCSS('width', '20px')
        await expectTokenBound(chevron, 'color', PRIMARY_TOKENS)
      }
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-020: the phone "On this page" control opens from the keyboard, is named in the page\'s language, and an article with no headings draws none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a two-language docs site, plus a one-paragraph note page on the
      // docs layout that carries no heading at all
      const app = docsApp({})
      await startServerWithSchema({
        ...app,
        pages: [
          ...app.pages,
          {
            id: '2',
            name: 'release-note',
            path: '/release-note',
            markdown: {
              layout: 'docs' as const,
              content:
                'Version 2.4 moves the export button into the toolbar; nothing else changes for readers.',
            },
            components: [],
          },
        ],
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
        },
      })

      // WHEN: the French install article is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/fr/docs/install')
      const article = page.locator('article')

      // THEN: the collapsed control is named in French, with no authored role
      // or state on top of the native disclosure
      const disclosure = phoneOutline(page)
      const toggle = disclosure.locator('summary')
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAccessibleName('Sur cette page')
      await expect(toggle).not.toHaveAttribute('role')
      await expect(toggle).not.toHaveAttribute('aria-expanded')
      await expect(disclosure).toHaveJSProperty('open', false)

      // WHEN: a keyboard reader focuses it and presses Enter
      await toggle.focus()
      await page.keyboard.press('Enter')

      // THEN: it opens and lists the sections
      await expect(disclosure).toHaveJSProperty('open', true)
      await expect(article.getByRole('link', { name: 'Start your first app' })).toBeVisible()

      // WHEN: Enter is pressed again
      await page.keyboard.press('Enter')

      // THEN: it closes
      await expect(disclosure).toHaveJSProperty('open', false)
      await expect(article.getByRole('link', { name: 'Start your first app' })).toBeHidden()

      // WHEN: the note with no heading is read on the same phone
      await page.goto('/en/release-note')

      // THEN: its text is shown and no outline control is drawn
      await expect(page.getByText(/^Version 2\.4 moves the export button/)).toBeVisible()
      await expect(phoneOutline(page)).toHaveCount(0)
    }
  )

  test(
    'APP-MARKDOWN-DOCS-FRAME-REGRESSION: a docs site measures its frame, sticks it under its header, carries its phone menu in the header and restyles its parts by name',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-MARKDOWN-DOCS-FRAME-001: from lg up the sidebar and the outline take their declared widths and the article text keeps its reading measure', async () => {
        // GIVEN: a docs collection with a 248px sidebar, a 220px outline and a 653px measure
        await startServerWithSchema(
          docsApp({ frame: { sidebarWidth: '248px', tocWidth: '220px', contentMaxWidth: '653px' } })
        )

        // WHEN: the install article is read on a 1440px-wide screen
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        await expect(page.getByRole('heading', { level: 1, name: 'Install' })).toBeVisible()

        // THEN: the sidebar is 248px wide and the outline 220px
        expect((await box(sidebarNav(page))).width).toBeCloseTo(248, 0)
        expect((await box(outline(page))).width).toBeCloseTo(220, 0)

        // AND: the article's first paragraph runs no wider than 653px
        const paragraph = page.getByText('Download the binary for your platform', { exact: false })
        expect((await box(paragraph)).width).toBeLessThanOrEqual(653)
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-002: the sidebar and the outline stick below a header of the declared height and fill the rest of the viewport', async () => {
        // GIVEN: a docs collection under a 3.5rem (56px) sticky header
        await startServerWithSchema(docsApp({ frame: { stickyOffset: '3.5rem' } }))

        // WHEN: the install article is read on a 1440x900 screen
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        await expect(sidebarNav(page)).toBeVisible()

        // THEN: both rails stick 56px from the top
        await expect(sidebarNav(page)).toHaveCSS('top', '56px')
        await expect(outline(page)).toHaveCSS('top', '56px')

        // AND: the sidebar is as tall as the viewport below the header (900 - 56)
        expect((await box(sidebarNav(page))).height).toBeCloseTo(844, 0)
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-003: toc.minDepth 2 starts the outline at the sections, leaving the page title out', async () => {
        // GIVEN: a docs collection whose outline starts at depth 2
        await startServerWithSchema(
          docsApp({ toc: { position: 'sidebar', minDepth: 2, maxDepth: 3 } })
        )

        // WHEN: the install article is read on a desktop
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')

        // THEN: the outline lists both sections
        await expect(outline(page).getByRole('link', { name: 'Download the binary' })).toBeVisible()
        await expect(
          outline(page).getByRole('link', { name: 'Start your first app' })
        ).toBeVisible()

        // AND: it does not repeat the page title
        await expect(outline(page).getByRole('link', { name: 'Install', exact: true })).toHaveCount(
          0
        )
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-004: menuButton header lifts the phone's Menu button into the page's first component", async () => {
        // GIVEN: a docs collection whose phone menu button belongs in the header
        await startServerWithSchema(docsApp({ frame: { menuButton: 'header' } }))

        // WHEN: the install article is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/install')

        // THEN: there is one Menu button, and it sits inside the header, left of the site name
        const menu = page.getByRole('button', { name: 'Menu', exact: true })
        await expect(menu).toHaveCount(1)
        const header = await box(page.getByTestId('docs-header'))
        const button = await box(menu)
        expect(button.y).toBeGreaterThanOrEqual(header.y)
        expect(button.y + button.height).toBeLessThanOrEqual(header.y + header.height + 1)
        const siteName = await box(page.getByTestId('docs-header').getByText('Acme Docs'))
        expect(button.x + button.width).toBeLessThanOrEqual(siteName.x)

        // AND: it still opens the sections
        await menu.click()
        await expect(page.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-005: articleActions false drops the copy and view actions beside the title and keeps the breadcrumb', async () => {
        // GIVEN: a docs collection with the article actions off
        await startServerWithSchema(docsApp({ frame: { articleActions: false } }))

        // WHEN: the install article is read
        await page.goto('/docs/install')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header).toBeVisible()

        // THEN: neither page action is drawn
        await expect(header.getByRole('button', { name: /copy as markdown/i })).toHaveCount(0)
        await expect(header.getByRole('link', { name: /view as markdown/i })).toHaveCount(0)

        // AND: the breadcrumb is still there
        await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-006: markdown.classes restyles the sidebar's current link, the article's sections and a note callout by part", async () => {
        // GIVEN: a docs collection whose current sidebar link is on the accent ground,
        // whose h2 sections are 24px, and whose note callouts are on the accent's quiet ground
        await startServerWithSchema(
          docsApp({
            classes: {
              parts: { heading2: 'text-[24px]', calloutNote: 'bg-primary-subtle' },
              states: {
                current: { navLink: 'bg-primary-subtle text-primary-subtle-fg' },
              },
            },
          })
        )

        // WHEN: the install article is read on a desktop
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')

        // THEN: the Install link in the sidebar is the current one, on the accent ground
        const current = sidebarNav(page).getByRole('link', { name: 'Install' })
        await expect(current).toHaveAttribute('aria-current', 'page')
        await expectTokenBound(current, 'background-color', PRIMARY_SUBTLE_TOKENS)
        await expectTokenBound(current, 'color', PRIMARY_SUBTLE_INK_TOKENS)

        // AND: the other link is not
        await expectTokenNotBound(
          sidebarNav(page).getByRole('link', { name: 'Deploy' }),
          'background-color',
          PRIMARY_SUBTLE_TOKENS
        )

        // AND: the article's sections are 24px
        await expect(
          page.getByRole('heading', { level: 2, name: 'Download the binary' })
        ).toHaveCSS('font-size', '24px')

        // AND: the note callout sits on the accent's quiet ground
        await expectTokenBound(
          page.locator('[data-component="alert"][data-type="note"]', {
            hasText: 'System Settings',
          }),
          'background-color',
          PRIMARY_SUBTLE_TOKENS
        )
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-007: markdown.classes reaches the row of the frame, the sections of its sidebar and the phone menu button by part', async () => {
        // GIVEN: a docs collection whose three columns sit 52px apart, whose
        // sidebar sections after the first open 24px below the previous one, and
        // whose phone menu button, carried in the header, has no frame of its own
        await startServerWithSchema(
          docsApp({
            frame: { menuButton: 'header' },
            classes: {
              parts: {
                frame: 'lg:gap-x-[52px]',
                navGroup: 'pt-6 first:pt-0',
                menuButton: 'border-0 bg-transparent',
              },
            },
          })
        )

        // WHEN: the install article is read on a desktop
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        await expect(sidebarNav(page)).toBeVisible()

        // THEN: the row holding the sidebar and the article spaces its columns 52px apart
        const row = sidebarNav(page).locator('xpath=ancestor::div[.//article][1]')
        await expect(row).toHaveCSS('column-gap', '52px')

        // AND: the second sidebar section opens 24px down, and the first does not
        await expect(sidebarNav(page).locator('[data-nav-group="Guides"]')).toHaveCSS(
          'padding-top',
          '24px'
        )
        await expect(sidebarNav(page).locator('[data-nav-group="Getting started"]')).toHaveCSS(
          'padding-top',
          '0px'
        )

        // WHEN: the same article is read on a phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/install')

        // THEN: the Menu button draws no border and no ground
        const menu = page.getByRole('button', { name: 'Menu', exact: true })
        await expect(menu).toBeVisible()
        await expect(menu).toHaveCSS('border-top-width', '0px')
        await expect(menu).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-008: the lists and tables of the article and its last-updated line take their classes by part', async () => {
        // GIVEN: a docs collection whose lists and tables are spaced 28px and
        // 36px from the blocks around them, and whose "Last updated" line opens
        // 56px below the text
        await startServerWithSchema(
          docsApp({
            classes: {
              parts: {
                list: 'mt-[28px] mb-[28px]',
                table: 'mt-[36px] mb-[36px]',
                lastUpdated: 'mt-[56px]',
              },
            },
          })
        )

        // WHEN: the deploy article is read
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/deploy')
        const article = page.locator('article')
        await expect(article.getByRole('heading', { level: 2, name: 'What to copy' })).toBeVisible()

        // THEN: the list of what to copy is 28px from its neighbours
        const list = article.getByRole('list').filter({ hasText: 'The binary for the server' })
        await expect(list).toHaveCSS('margin-top', '28px')
        await expect(list).toHaveCSS('margin-bottom', '28px')

        // AND: the table of variables is 36px from its neighbours
        const table = article.getByRole('table').filter({ hasText: 'DATABASE_URL' })
        await expect(table).toHaveCSS('margin-top', '36px')

        // AND: the "Last updated" line opens 56px below the text
        await expect(page.getByText(/^Last updated/)).toHaveCSS('margin-top', '56px')
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-009: contentMaxWidth bounds the whole article column — its header and its last-updated line as well as its text', async () => {
        // GIVEN: a docs collection with a 560px reading measure
        await startServerWithSchema(docsApp({ frame: { contentMaxWidth: '560px' } }))

        // WHEN: the install article is read on a 1440px-wide screen
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header).toBeVisible()

        // THEN: the article header — breadcrumb, title and page actions — runs no wider than 560px
        expect((await box(header)).width).toBeLessThanOrEqual(560)

        // AND: neither does the "Last updated" line
        expect((await box(page.getByText(/^Last updated/))).width).toBeLessThanOrEqual(560)

        // AND: the text keeps the measure too
        const paragraph = page.getByText('Download the binary for your platform', { exact: false })
        expect((await box(paragraph)).width).toBeLessThanOrEqual(560)
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-010: the articleActions and articleLinks parts hide the page actions per piece and per breakpoint', async () => {
        // GIVEN: a handbook that keeps the copy action but drops the "view as
        // markdown" link, and shows no page action at all below lg
        await startServerWithSchema(
          docsApp({
            classes: { parts: { articleLinks: 'hidden', articleActions: 'max-lg:hidden' } },
          })
        )

        // WHEN: the install article is read on a desktop
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header).toBeVisible()

        // THEN: the copy action is shown and the view link is not
        await expect(header.getByRole('button', { name: /copy as markdown/i })).toBeVisible()
        await expect(header.getByRole('link', { name: /view as markdown/i })).toBeHidden()

        // WHEN: the same article is read on a phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/install')

        // THEN: no page action is shown, and the breadcrumb still is
        await expect(header.getByRole('button', { name: /copy as markdown/i })).toBeHidden()
        await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-011: a table wider than the phone column scrolls inside a focusable, named region and the page stays as wide as the screen', async () => {
        // GIVEN: the docs collection, whose deploy article carries a three-column
        // table of environment variables (Variable, Default, Purpose)
        await startServerWithSchema(docsApp({}))

        // WHEN: the deploy article is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/deploy')
        const article = page.locator('article')
        const table = article.getByRole('table').filter({ hasText: 'DATABASE_URL' })
        await expect(table).toBeVisible()

        // THEN: the page itself never scrolls sideways
        const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth)
        expect(pageWidth).toBeLessThanOrEqual(390)

        // AND: the table sits in a region named after its columns, which the
        // keyboard can reach and which scrolls instead of squeezing the cells
        const region = article.getByRole('region', { name: /Variable, Default, Purpose/ })
        await expect(region).toBeVisible()
        await expect(region).toHaveAttribute('tabindex', '0')
        await expect(region.getByRole('table')).toHaveCount(1)
        const overflow = await region.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        // AND: the region says the table goes on past its edge
        await expect(region).toHaveAttribute('data-scrollable', 'true')

        // WHEN: a keyboard reader focuses the region and presses the right arrow
        await region.focus()
        await page.keyboard.press('ArrowRight')

        // THEN: the table scrolls inside the region
        await expect.poll(() => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)

        // WHEN: the same article is read on a desktop, where the table fits
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/deploy')

        // THEN: the table is drawn with no extra tab stop and no region around it
        await expect(article.getByRole('table').filter({ hasText: 'DATABASE_URL' })).toBeVisible()
        await expect(
          article.getByRole('region', { name: /Variable, Default, Purpose/ })
        ).toHaveCount(0)
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-013: below xl the outline the side rail hides is reachable from a collapsed "On this page" control above the text', async () => {
        // WHEN: the install article of the same app is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/install')
        const article = page.locator('article')

        // THEN: a collapsed "On this page" control sits above the text, named by
        // its own text and stating its state through the native element only
        const disclosure = phoneOutline(page)
        const toggle = disclosure.locator('summary')
        await expect(toggle).toBeVisible()
        await expect(toggle).toHaveAccessibleName(/on this page/i)
        await expect(toggle).not.toHaveAttribute('role')
        await expect(toggle).not.toHaveAttribute('aria-expanded')
        await expect(disclosure).toHaveJSProperty('open', false)
        await expect(article.getByRole('link', { name: 'Start your first app' })).toBeHidden()

        // WHEN: the reader opens it
        await toggle.click()

        // THEN: the sections are listed, and following one moves to it
        await expect(disclosure).toHaveJSProperty('open', true)
        const section = article.getByRole('link', { name: 'Start your first app' })
        await expect(section).toBeVisible()
        await section.click()
        await expect(page).toHaveURL(/#start-your-first-app$/)

        // WHEN: the article is read on a wide screen, where the rail shows
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')

        // THEN: the control is not drawn, and the rail carries the outline
        await expect(phoneOutline(page)).toBeHidden()
        await expect(
          outline(page).getByRole('link', { name: 'Start your first app' })
        ).toBeVisible()
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-012: the article's title, sections and paragraphs read the app's type scale, and a phone title is never larger than the desktop one", async () => {
        // GIVEN (control): the same app, with no type ladder, read on a desktop
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        const article = page.locator('article')
        const title = article.getByRole('heading', { level: 1, name: 'Install' })
        const section = article.getByRole('heading', { level: 2, name: 'Download the binary' })
        const paragraph = article.getByText(/^Pick the archive that matches your machine/)
        await expect(title).toBeVisible()

        // THEN: it keeps the docs layout's own sizes and leadings
        await expect(title).toHaveCSS('font-size', '26.25px')
        await expect(title).toHaveCSS('line-height', '34.125px')
        await expect(section).toHaveCSS('font-size', '18.75px')
        await expect(section).toHaveCSS('line-height', '26.25px')
        await expect(paragraph).toHaveCSS('font-size', '15px')
        await expect(paragraph).toHaveCSS('line-height', '26.25px')

        // GIVEN: the same collection in an app whose type ladder sets the page
        // title at 48px, a section heading at 36px and running text at 17px
        await startServerWithSchema(
          {
            ...docsApp({}),
            design: {
              typeScale: {
                steps: {
                  h1: { size: '48px', lineHeight: 1.2 },
                  h2: { size: '36px', lineHeight: 1.25 },
                  body: { size: '17px', lineHeight: 1.6 },
                },
              },
            },
          },
          { freshDatabase: true }
        )

        // WHEN: the install article is read on a desktop
        await page.goto('/docs/install')
        await expect(title).toBeVisible()

        // THEN: the title, a section heading and a paragraph take their rungs
        await expect(title).toHaveCSS('font-size', '48px')
        await expect(title).toHaveCSS('line-height', '57.6px')
        await expect(section).toHaveCSS('font-size', '36px')
        await expect(section).toHaveCSS('line-height', '45px')
        await expect(paragraph).toHaveCSS('font-size', '17px')
        await expect(paragraph).toHaveCSS('line-height', '27.2px')

        // WHEN: the same article is read on a phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/docs/install')
        await expect(title).toBeVisible()

        // THEN: the title is no larger than it was on the desktop
        const phoneTitleSize = await title.evaluate((el) =>
          Number.parseFloat(getComputedStyle(el).fontSize)
        )
        expect(phoneTitleSize).toBeLessThanOrEqual(48)
      })

      await test.step('APP-MARKDOWN-DOCS-FRAME-020: the phone "On this page" control opens from the keyboard, is named in the page\'s language, and an article with no headings draws none', async () => {
        // GIVEN: a two-language docs site, plus a one-paragraph note page on the
        // docs layout that carries no heading at all
        const app = docsApp({})
        await startServerWithSchema({
          ...app,
          pages: [
            ...app.pages,
            {
              id: '2',
              name: 'release-note',
              path: '/release-note',
              markdown: {
                layout: 'docs' as const,
                content:
                  'Version 2.4 moves the export button into the toolbar; nothing else changes for readers.',
              },
              components: [],
            },
          ],
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        })

        // WHEN: the French install article is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/fr/docs/install')
        const article = page.locator('article')

        // THEN: the collapsed control is named in French, with no authored role
        // or state on top of the native disclosure
        const disclosure = phoneOutline(page)
        const toggle = disclosure.locator('summary')
        await expect(toggle).toBeVisible()
        await expect(toggle).toHaveAccessibleName('Sur cette page')
        await expect(toggle).not.toHaveAttribute('role')
        await expect(toggle).not.toHaveAttribute('aria-expanded')
        await expect(disclosure).toHaveJSProperty('open', false)

        // WHEN: a keyboard reader focuses it and presses Enter
        await toggle.focus()
        await page.keyboard.press('Enter')

        // THEN: it opens and lists the sections
        await expect(disclosure).toHaveJSProperty('open', true)
        await expect(article.getByRole('link', { name: 'Start your first app' })).toBeVisible()

        // WHEN: Enter is pressed again
        await page.keyboard.press('Enter')

        // THEN: it closes
        await expect(disclosure).toHaveJSProperty('open', false)
        await expect(article.getByRole('link', { name: 'Start your first app' })).toBeHidden()

        // WHEN: the note with no heading is read on the same phone
        await page.goto('/en/release-note')

        // THEN: its text is shown and no outline control is drawn
        await expect(page.getByText(/^Version 2\.4 moves the export button/)).toBeVisible()
        await expect(phoneOutline(page)).toHaveCount(0)
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-014: the tocLinkActive part restyles the outline's link to the section being read", async () => {
        // GIVEN: a docs collection whose outline marks the section being read in the accent
        await startServerWithSchema(
          docsApp({
            classes: {
              parts: {
                paragraph: 'mb-[1200px]',
                tocLinkActive: 'border-primary text-primary',
              },
            },
          })
        )

        // WHEN: the "Start your first app" section is scrolled near the top of a desktop screen
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        await expect(outline(page)).toBeVisible()
        await page
          .getByRole('heading', { level: 2, name: 'Start your first app' })
          .evaluate((heading) =>
            window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - 200)
          )

        // THEN: its outline link is the active one, painted by the part
        const active = outline(page).getByRole('link', { name: 'Start your first app' })
        await expect(active).toHaveAttribute('data-active', 'true')
        await expectTokenBound(active, 'color', PRIMARY_TOKENS)
        await expectTokenBound(active, 'border-left-color', PRIMARY_TOKENS)

        // AND: the section scrolled past is neither marked nor painted
        const passed = outline(page).getByRole('link', { name: 'Download the binary' })
        await expect(passed).not.toHaveAttribute('data-active', 'true')
        await expectTokenNotBound(passed, 'color', PRIMARY_TOKENS)
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-015: the phone's sections button and its drawer are named by the `sovrium.docs.menu` interface string, per language", async () => {
        // GIVEN: a two-language docs site whose French pages call the sections
        // « Sommaire », and whose phone drawer has no shadow and a 2px accent edge
        // (the same boot serves the drawer and early-press steps below)
        await startServerWithSchema({
          ...docsApp({ classes: { parts: { drawer: 'shadow-none border-r-2 border-primary' } } }),
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            translations: { fr: { 'sovrium.docs.menu': 'Sommaire' } },
          },
        })

        // WHEN: the French install article is read on a 390px phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/fr/docs/install')

        // THEN: exactly one button reads « Sommaire », none reads "Menu", and its drawer is « Sommaire » too
        const sommaire = page.getByRole('button', { name: 'Sommaire', exact: true })
        await expect(sommaire).toHaveCount(1)
        await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(0)
        await sommaire.click()
        await expect(page.getByRole('dialog', { name: 'Sommaire' })).toBeVisible()

        // WHEN: the English article is read, where the app renamed nothing
        await page.goto('/en/docs/install')

        // THEN: the button keeps the engine's word
        await expect(page.getByRole('button', { name: 'Menu', exact: true })).toHaveCount(1)
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-016: the `drawer` part restyles the phone's navigation panel, replacing the layout's own shadow and border", async () => {
        // WHEN: the reader opens the sections on the phone
        await page.getByRole('button', { name: 'Menu', exact: true }).click()

        // THEN: the panel carries the part's classes: no shadow, a 2px accent edge
        const panel = page.locator('dialog[data-sidebar-drawer-panel]')
        await expect(panel).toBeVisible()
        const shadow = await panel.evaluate((el) => getComputedStyle(el).boxShadow)
        const layers = shadow === 'none' ? [] : shadow.split(/,(?![^(]*\))/)
        expect(
          layers.every((layer) => /rgba\([^)]*,\s*0\)/.test(layer)),
          `no visible shadow layer in "${shadow}"`
        ).toBe(true)
        await expect(panel).toHaveCSS('border-right-width', '2px')
        await expectTokenBound(panel, 'border-right-color', PRIMARY_TOKENS)

        // AND: it still holds the sections
        await expect(panel.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-017: the phone's sections button is pressable before the page's scripts have run, and a press made then opens the drawer", async () => {
        // GIVEN: every script the page loads is held until the test lets it through
        const held: Array<() => Promise<void>> = []
        let holding = true
        const hold = /\.m?js(\?.*)?$/
        await page.route(hold, async (route) => {
          if (holding) held.push(() => route.continue())
          else await route.continue()
        })

        // WHEN: the article's markup has arrived and its scripts have not
        await page.goto('/en/docs/install', { waitUntil: 'commit' })
        const menu = page.getByRole('button', { name: 'Menu', exact: true })
        await menu.waitFor({ state: 'visible' })

        // THEN: the button is not disabled
        await expect(menu).toBeEnabled()
        await expect(menu).not.toHaveAttribute('disabled')

        // WHEN: the reader presses it at once, and the scripts then arrive
        await menu.click()
        holding = false
        for (const release of held.splice(0)) await release()

        // THEN: the drawer is open on the sections, without a second press
        await expect(page.locator('dialog[data-sidebar-drawer-panel]')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Deploy', exact: true })).toBeVisible()
        await page.unroute(hold)
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-018: a collapsible sidebar group's disclosure chevron is an icon, pointing down when open and right when closed", async () => {
        // GIVEN: a folding sidebar whose chevrons are 20px and drawn in the accent
        // (the same boot serves the navGroupChevron step below)
        await startServerWithSchema(
          collapsedDocsApp({ classes: { parts: { navGroupChevron: 'size-5 text-primary' } } })
        )

        // WHEN: the install article is read on a desktop: its group is open, the other closed
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/docs/install')
        const open = sidebarNav(page).locator('[data-nav-group="Getting started"]')
        const closed = sidebarNav(page).locator('[data-nav-group="Guides"]')
        await expect(open).toHaveAttribute('open', '')
        await expect(closed).not.toHaveAttribute('open', '')

        // THEN: each group's summary ends with an SVG icon, and no text glyph is left
        await expect(open.locator('summary svg')).toHaveCount(1)
        await expect(closed.locator('summary svg')).toHaveCount(1)
        expect(await sidebarNav(page).innerHTML()).not.toContain('▾')

        // AND: the open group's chevron points down and the closed one's right
        await expect.poll(() => chevronTurn(open)).toBe(0)
        await expect.poll(() => chevronTurn(closed)).toBe(-90)
      })

      await test.step("APP-MARKDOWN-DOCS-FRAME-019: the `navGroupChevron` part restyles each collapsible group's chevron", async () => {
        // THEN: both chevrons carry the part's classes: 20px, in the accent
        for (const group of ['Getting started', 'Guides']) {
          const chevron = sidebarNav(page).locator(`[data-nav-group="${group}"] summary svg`)
          await expect(chevron, group).toHaveCSS('width', '20px')
          await expectTokenBound(chevron, 'color', PRIMARY_TOKENS)
        }

        // WHEN: the reader opens the closed group
        const closed = sidebarNav(page).locator('[data-nav-group="Guides"]')
        await closed.locator('summary').click()

        // THEN: its chevron turns to point down
        await expect.poll(() => chevronTurn(closed)).toBe(0)
      })
    }
  )
})
