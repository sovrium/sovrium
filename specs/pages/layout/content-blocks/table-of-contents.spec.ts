/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for table of contents
 *
 */

/**
 * APP-PAGES-CONTENT-050/051 — the TOC and the headings it lists, placed through
 * reusable components (`app.components` + `{ component: name }`), which is how
 * an installed library block reaches a page. Each spec carries the identical page written inline as
 * its control.
 */
const GUIDE_HEADINGS = [
  { type: 'text', element: 'h2', content: 'App Schema' },
  { type: 'text', element: 'p', content: 'The app schema defines your application.' },
  { type: 'text', element: 'h2', content: 'Authentication' },
  { type: 'text', element: 'p', content: 'Configure authentication strategies.' },
] as const

const referencedTocApp = {
  name: 'test-app',
  components: [
    { name: 'guide-toc', type: 'toc', props: { id: 'referenced-toc' } },
    { name: 'guide-body', type: 'container', children: [...GUIDE_HEADINGS] },
    {
      name: 'guide-article',
      type: 'container',
      children: [{ type: 'toc', props: { id: 'article-toc' } }, ...GUIDE_HEADINGS],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'inline',
      path: '/inline',
      components: [{ type: 'toc', props: { id: 'inline-toc' } }, ...GUIDE_HEADINGS],
    },
    {
      id: '2',
      name: 'toc-by-reference',
      path: '/toc-by-reference',
      components: [{ component: 'guide-toc' }, ...GUIDE_HEADINGS],
    },
    {
      id: '3',
      name: 'headings-by-reference',
      path: '/headings-by-reference',
      components: [{ type: 'toc', props: { id: 'page-toc' } }, { component: 'guide-body' }],
    },
    {
      id: '4',
      name: 'article-by-reference',
      path: '/article-by-reference',
      components: [{ component: 'guide-article' }],
    },
  ],
} as const

/**
 * APP-PAGES-CONTENT-058 — a deployment guide with two sections, the second
 * holding two sub-sections, so the TOC lists links at two depths.
 */
const DEPLOY_GUIDE_APP = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'deploy',
      path: '/deploy',
      components: [
        { type: 'toc', props: { 'data-testid': 'deploy-toc' } },
        { type: 'text', element: 'h1', content: 'Deploying your app' },
        { type: 'text', element: 'h2', content: 'Before you start' },
        { type: 'text', element: 'p', content: 'You need a server with 1 GB of memory.' },
        { type: 'text', element: 'h2', content: 'Running the binary' },
        { type: 'text', element: 'h3', content: 'As a service' },
        { type: 'text', element: 'p', content: 'Install the unit file and enable it.' },
        { type: 'text', element: 'h3', content: 'Behind a proxy' },
        { type: 'text', element: 'p', content: 'Forward port 443 to the app port.' },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-CONTENT-027/073 — an ordinary page (no markdown, no docs layout)
 * with a sticky TOC over two sections, each followed by more than a screen of
 * content, so either one can be scrolled to the top of the screen on its own.
 * `tocClasses` is the TOC instance's own `classes`.
 */
const scrolledGuideApp = (tocClasses?: { readonly parts: Readonly<Record<string, string>> }) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'guide',
      path: '/guide',
      components: [
        {
          type: 'toc' as const,
          props: { sticky: true, 'data-testid': 'guide-toc' },
          ...(tocClasses ? { classes: tocClasses } : {}),
        },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { className: 'h-[60vh]' },
          children: [{ type: 'text' as const, element: 'p' as const, content: 'Introduction.' }],
        },
        { type: 'text' as const, element: 'h2' as const, content: 'Section A' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { className: 'h-[150vh]' },
          children: [{ type: 'text' as const, element: 'p' as const, content: 'Content A.' }],
        },
        { type: 'text' as const, element: 'h2' as const, content: 'Section B' },
        {
          type: 'container' as const,
          element: 'section' as const,
          props: { className: 'h-[150vh]' },
          children: [{ type: 'text' as const, element: 'p' as const, content: 'Content B.' }],
        },
      ],
    },
  ],
})

const SCROLLED_GUIDE_APP = scrolledGuideApp()

/** Scroll the page so the named section heading sits 150px below the top of the screen. */
async function scrollSectionToTop(page: Page, name: string): Promise<void> {
  await page
    .getByRole('heading', { level: 2, name })
    .evaluate((heading) =>
      window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - 150)
    )
}

/**
 * The TOC named as the "On this page" column of shadcn/ui's documentation:
 * `toc` on the navigation (keeping its name), `toc-list` on its list, and
 * `toc-link` on each link, stating the level of its heading on `data-depth`,
 * drawn in the muted foreground, a deeper heading's link indented under the one
 * above it.
 */
async function expectTocAnatomy(page: Page): Promise<void> {
  const toc = page.getByTestId('deploy-toc')
  await expect(toc).toHaveAttribute('data-slot', 'toc')
  await expect(page.getByRole('navigation', { name: 'Table of contents' })).toHaveAttribute(
    'data-slot',
    'toc'
  )
  await expect(toc.locator('[data-slot="toc-list"]')).toHaveCount(1)

  const section = toc.getByRole('link', { name: 'Running the binary' })
  const subSection = toc.getByRole('link', { name: 'As a service' })
  for (const link of [section, subSection]) {
    await expect(link).toHaveAttribute('data-slot', 'toc-link')
  }
  await expect(section).toHaveAttribute('data-depth', '2')
  await expect(subSection).toHaveAttribute('data-depth', '3')
  await expect(toc.getByRole('link', { name: 'Behind a proxy' })).toHaveAttribute('data-depth', '3')
  await expectTokenBound(section, 'color', ['--color-muted-foreground', '--muted-foreground'], {
    message: 'a toc link reads in the muted foreground',
  })

  const sectionBox = await section.boundingBox()
  const subSectionBox = await subSection.boundingBox()
  expect(sectionBox !== null && subSectionBox !== null && subSectionBox.x > sectionBox.x).toBe(true)
}

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-007: table of contents', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-025: type: toc auto-generates links from heading hierarchy on the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a documentation page with headings and a TOC component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'toc' },
              { type: 'text', element: 'h1', content: 'Configuration Guide' },
              { type: 'text', element: 'h2', content: 'App Schema' },
              { type: 'text', element: 'p', content: 'The app schema defines your application.' },
              { type: 'text', element: 'h2', content: 'Authentication' },
              { type: 'text', element: 'p', content: 'Configure authentication strategies.' },
              { type: 'text', element: 'h2', content: 'Pages' },
              { type: 'text', element: 'p', content: 'Build pages with declarative components.' },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: TOC contains links matching the page headings
      const toc = page.locator('nav, [role="navigation"]').first()
      await expect(toc).toBeVisible()
      await expect(toc.getByRole('link', { name: 'App Schema' })).toBeVisible()
      await expect(toc.getByRole('link', { name: 'Authentication' })).toBeVisible()
      await expect(toc.getByRole('link', { name: 'Pages' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-026: clicking a TOC link smooth-scrolls to the corresponding heading anchor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a long page with TOC and headings at different scroll positions
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'toc' },
              { type: 'text', element: 'h1', content: 'Guide' },
              {
                type: 'container',
                element: 'section',
                props: { className: 'h-[100vh]' },
                children: [{ type: 'text', element: 'p', content: 'Long content above.' }],
              },
              { type: 'text', element: 'h2', content: 'Target Section' },
              { type: 'text', element: 'p', content: 'This is the target section content.' },
            ],
          },
        ],
      })

      // WHEN: user clicks the TOC link for "Target Section"
      await page.goto('/docs')
      await page.getByRole('link', { name: 'Target Section' }).first().click()

      // THEN: the page scrolls to the target heading
      await expect(page.getByRole('heading', { name: 'Target Section' })).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-CONTENT-027: the TOC marks the link to the section being read as the reader scrolls, on any page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an ordinary page — no markdown, no docs layout — with a sticky TOC
      // and two sections far enough apart to be read one at a time
      await startServerWithSchema(SCROLLED_GUIDE_APP)

      // WHEN: the reader scrolls Section B to the top of the screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/guide')
      const toc = page.getByTestId('guide-toc')
      await expect(toc.getByRole('link', { name: 'Section B' })).toBeVisible()
      await scrollSectionToTop(page, 'Section B')

      // THEN: the TOC marks Section B's link as the active one…
      await expect(toc.getByRole('link', { name: 'Section B' })).toHaveAttribute(
        'data-active',
        'true'
      )
      // …and only that one
      await expect(toc.getByRole('link', { name: 'Section A' })).not.toHaveAttribute(
        'data-active',
        'true'
      )

      // WHEN: the reader scrolls back up to Section A
      await scrollSectionToTop(page, 'Section A')

      // THEN: the mark follows the reader back
      await expect(toc.getByRole('link', { name: 'Section A' })).toHaveAttribute(
        'data-active',
        'true'
      )
      await expect(toc.getByRole('link', { name: 'Section B' })).not.toHaveAttribute(
        'data-active',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-CONTENT-028: props.sticky: true makes the TOC stick to the viewport on scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a sticky TOC sidebar
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              {
                type: 'flex',
                props: { className: 'gap-8' },
                children: [
                  {
                    type: 'container',
                    element: 'aside',
                    props: { className: 'w-64 shrink-0' },
                    children: [{ type: 'toc', props: { sticky: true } }],
                  },
                  {
                    type: 'container',
                    element: 'article',
                    props: { className: 'flex-1' },
                    children: [
                      { type: 'text', element: 'h1', content: 'Configuration Guide' },
                      {
                        type: 'container',
                        element: 'section',
                        props: { className: 'h-[200vh]' },
                        children: [{ type: 'text', element: 'p', content: 'Very long content...' }],
                      },
                      { type: 'text', element: 'h2', content: 'Advanced Topics' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user scrolls down the page
      await page.goto('/docs')
      await page.evaluate(() => window.scrollTo(0, 500))

      // THEN: the TOC remains visible (sticky position)
      const toc = page.locator('nav, [role="navigation"]').first()
      await expect(toc).toBeVisible()
      await expect(toc).toBeInViewport()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-058: a table of contents names its navigation, list and links as shadcn/ui documentation does, each link stating the depth of its heading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a deployment guide with sections and sub-sections, and a TOC above them
      await startServerWithSchema(DEPLOY_GUIDE_APP)

      // WHEN: a reader opens the guide
      await page.goto('/deploy')

      // THEN: the TOC is drawn as the "On this page" column of shadcn/ui's
      // documentation, each link stating how deep its heading sits
      await expectTocAnatomy(page)
    }
  )

  test(
    'APP-PAGES-CONTENT-TOC-REGRESSION: user can navigate documentation via table of contents',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a documentation page with TOC and headings
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'toc', props: { sticky: true } },
              { type: 'text', element: 'h1', content: 'Guide' },
              { type: 'text', element: 'h2', content: 'Getting Started' },
              { type: 'text', element: 'p', content: 'Introduction to the platform.' },
              { type: 'text', element: 'h2', content: 'Configuration' },
              { type: 'text', element: 'p', content: 'How to configure your app.' },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-CONTENT-025: TOC auto-generates heading links', async () => {
        await page.goto('/docs')
        const toc = page.locator('nav, [role="navigation"]').first()
        await expect(toc).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-026: TOC link scrolls to heading', async () => {
        await page.getByRole('link', { name: 'Configuration' }).first().click()
        await expect(page.getByRole('heading', { name: 'Configuration' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-028: sticky TOC stays in viewport', async () => {
        await page.evaluate(() => window.scrollTo(0, 500))
        const toc = page.locator('nav, [role="navigation"]').first()
        await expect(toc).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-027: the TOC marks the link to the section being read as the reader scrolls', async () => {
        await startServerWithSchema(scrolledGuideApp({ parts: { linkActive: 'text-primary' } }), {
          freshDatabase: true,
        })
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/guide')
        const toc = page.getByTestId('guide-toc')
        await expect(toc.getByRole('link', { name: 'Section B' })).toBeVisible()
        await scrollSectionToTop(page, 'Section B')
        await expect(toc.getByRole('link', { name: 'Section B' })).toHaveAttribute(
          'data-active',
          'true'
        )
        await expect(toc.getByRole('link', { name: 'Section A' })).not.toHaveAttribute(
          'data-active',
          'true'
        )
        await scrollSectionToTop(page, 'Section A')
        await expect(toc.getByRole('link', { name: 'Section A' })).toHaveAttribute(
          'data-active',
          'true'
        )
      })

      await test.step('APP-PAGES-CONTENT-073: the linkActive part restyles the link to the section being read', async () => {
        const toc = page.getByTestId('guide-toc')
        await scrollSectionToTop(page, 'Section B')
        const active = toc.getByRole('link', { name: 'Section B' })
        await expect(active).toHaveAttribute('data-active', 'true')
        await expectTokenBound(active, 'color', ['--color-primary', '--primary'], {
          message: 'the linkActive part paints the active toc link',
        })
        await expectTokenBound(
          toc.getByRole('link', { name: 'Section A' }),
          'color',
          ['--color-muted-foreground', '--muted-foreground'],
          { message: 'an inactive toc link stays in the muted foreground' }
        )
      })

      await test.step('APP-PAGES-CONTENT-058: the TOC wears the shadcn documentation names and states each heading depth', async () => {
        await startServerWithSchema(DEPLOY_GUIDE_APP, { freshDatabase: true })
        await page.goto('/deploy')
        await expectTocAnatomy(page)
      })

      {
        await test.step('APP-PAGES-CONTENT-TOC-REGRESSION-2: a reader navigates a guide assembled from reusable components by its table of contents', async () => {
          await startServerWithSchema(referencedTocApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-CONTENT-050: a toc placed through a component reference lists the headings of the page', async () => {
          await page.goto('/toc-by-reference')
          await expect(
            page.locator('#referenced-toc').getByRole('link', { name: 'Authentication' })
          ).toBeVisible()
        })

        await test.step('APP-PAGES-CONTENT-051: a toc lists the headings of a referenced component, whether the toc sits beside it or inside it', async () => {
          await page.goto('/headings-by-reference')
          await expect(
            page.locator('#page-toc').getByRole('link', { name: 'App Schema' })
          ).toBeVisible()
          await page.goto('/article-by-reference')
          await expect(
            page.locator('#article-toc').getByRole('link', { name: 'Authentication' })
          ).toBeVisible()
        })
      }
    }
  )

  test(
    'APP-PAGES-CONTENT-050: a toc placed through a component reference lists the headings of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a guide whose TOC is a reusable component placed by reference,
      // above two headings written on the page, and the same page inline
      await startServerWithSchema(referencedTocApp)

      // THEN (control): the inline TOC lists both headings
      await page.goto('/inline')
      await expect(
        page.locator('#inline-toc').getByRole('link', { name: 'App Schema' })
      ).toBeVisible()

      // WHEN: the reader opens the guide whose TOC is referenced
      await page.goto('/toc-by-reference')

      // THEN: the referenced TOC lists the same headings, each a link
      const toc = page.locator('#referenced-toc')
      await expect(toc.getByRole('link', { name: 'App Schema' })).toBeVisible()
      await expect(toc.getByRole('link', { name: 'Authentication' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-051: a toc lists the headings of a referenced component, whether the toc sits beside it or inside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two guides — one whose headings come from a referenced body
      // below an inline TOC, one whose TOC and headings both sit inside one
      // referenced article
      await startServerWithSchema(referencedTocApp)

      // WHEN: the reader opens the guide with the referenced body
      await page.goto('/headings-by-reference')

      // THEN: the page TOC links to the headings the body brought
      await expect(
        page.locator('#page-toc').getByRole('link', { name: 'App Schema' })
      ).toBeVisible()
      await expect(
        page.locator('#page-toc').getByRole('link', { name: 'Authentication' })
      ).toBeVisible()

      // WHEN: the reader opens the fully referenced article
      await page.goto('/article-by-reference')

      // THEN: its own TOC links to its own headings, and the link leads there
      const toc = page.locator('#article-toc')
      await expect(toc.getByRole('link', { name: 'Authentication' })).toBeVisible()
      await toc.getByRole('link', { name: 'Authentication' }).click()
      await expect(page.getByRole('heading', { name: 'Authentication' })).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-CONTENT-073: the linkActive part restyles the link to the section being read, and leaves the other links in the muted foreground',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same ordinary page, whose TOC paints the section being read in
      // the accent through its own `classes`
      await startServerWithSchema(scrolledGuideApp({ parts: { linkActive: 'text-primary' } }))

      // WHEN: the reader scrolls Section B to the top of the screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/guide')
      const toc = page.getByTestId('guide-toc')
      await expect(toc.getByRole('link', { name: 'Section B' })).toBeVisible()
      await scrollSectionToTop(page, 'Section B')

      // THEN: Section B's link is the active one, and the part paints it in the accent
      const active = toc.getByRole('link', { name: 'Section B' })
      await expect(active).toHaveAttribute('data-active', 'true')
      await expectTokenBound(active, 'color', ['--color-primary', '--primary'], {
        message: 'the linkActive part paints the active toc link',
      })

      // AND: Section A's link keeps the muted foreground every toc link starts in
      await expectTokenBound(
        toc.getByRole('link', { name: 'Section A' }),
        'color',
        ['--color-muted-foreground', '--muted-foreground'],
        { message: 'an inactive toc link stays in the muted foreground' }
      )
    }
  )
})
