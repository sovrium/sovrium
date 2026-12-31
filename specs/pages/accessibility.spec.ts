/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for page-chrome accessibility (skip link)
 *
 * User Story: US-PAGES-ACCESSIBILITY
 * Source: src/presentation/render/page/dynamic-page.tsx (emits the skip link),
 *         src/presentation/render/page/page-main.tsx (its target)
 *
 * These tests lock the WCAG 2.4.1 "bypass blocks" contract — a skip link as the first focusable
 * element that moves focus to the main content region.
 *
 * APP-PAGES-ACCESSIBILITY-003..005: the skip link reads in the page's language (RGAA 8.7, a change
 * of language that is not declared) and is painted in the app's own colours. Its text comes from
 * the engine string catalogue under `page.skipToContent` (overridable as
 * `sovrium.page.skipToContent`), and its colours from the role tokens.
 */

const SKIP_LINK_APP = {
  name: 'accessibility-skip-link',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/** A page per language, so the skip link is read on an English page and a French one. */
const BILINGUAL_SKIP_LINK_APP = {
  name: 'accessibility-skip-link-languages',
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Opening hours', description: 'When the bakery is open' },
      components: [{ type: 'text', element: 'h1', content: 'Opening hours' }],
    },
    {
      id: '2',
      name: 'accueil',
      path: '/horaires',
      meta: { lang: 'fr-FR', title: 'Horaires', description: 'Quand la boulangerie est ouverte' },
      components: [{ type: 'text', element: 'h1', content: 'Horaires d’ouverture' }],
    },
  ],
} as const

/** A French app that renames the skip link through the reserved engine prefix. */
const OVERRIDDEN_SKIP_LINK_APP = {
  name: 'accessibility-skip-link-override',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: { 'sovrium.page.skipToContent': 'Aller aux horaires' } },
  },
  pages: [
    {
      id: '1',
      name: 'accueil',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Horaires', description: 'Quand la boulangerie est ouverte' },
      components: [{ type: 'text', element: 'h1', content: 'Horaires d’ouverture' }],
    },
  ],
} as const

/**
 * An app with its own colours. Every role the skip link could be painted with
 * is set to a colour no raw palette step shares, so a link still painted with
 * `neutral-900` / `neutral-50` matches none of them.
 */
const BRANDED_SKIP_LINK_APP = {
  name: 'accessibility-skip-link-tokens',
  design: {
    colors: {
      primary: '#7c2d12',
      'primary-foreground': '#fff7ed',
      foreground: '#1e3a8a',
      background: '#fefce8',
    },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Seasonal menu' }],
    },
  ],
} as const

/**
 * A French bakery page opening with its own header and navigation, then its
 * content: the page where a skip link has something to skip.
 */
const HEADER_FIRST_APP = {
  name: 'accessibility-skip-link-header',
  pages: [
    {
      id: '1',
      name: 'accueil',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Accueil', description: 'La boulangerie Arden' },
      components: [
        {
          type: 'container',
          element: 'header',
          children: [
            {
              type: 'container',
              element: 'nav',
              props: { 'aria-label': 'Principale' },
              children: [
                { type: 'link', props: { href: '/a' }, content: 'Un' },
                { type: 'link', props: { href: '/b' }, content: 'Deux' },
              ],
            },
          ],
        },
        {
          type: 'container',
          element: 'section',
          props: { id: 'contenu' },
          children: [
            { type: 'text', element: 'h1', content: 'Titre de la page' },
            { type: 'link', props: { href: '/c' }, content: 'Lien du contenu' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A docs collection whose page draws its own header before the article and its
 * own footer after it, where the site footer must not be read as part of the article, beside a
 * plain page drawn the same way.
 */
const DOCS_FOOTER_APP = {
  name: 'accessibility-docs-footer',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      contentDir: { directory: 'specs/fixtures/content/docs-index', slugFrom: 'filename' },
      markdown: { layout: 'docs' },
      components: [
        {
          type: 'container',
          element: 'header',
          children: [{ type: 'text', element: 'p', content: 'Arden documentation' }],
        },
        {
          type: 'container',
          element: 'footer',
          children: [{ type: 'text', element: 'p', content: '© Arden bakery' }],
        },
      ],
    },
    {
      id: '2',
      name: 'about',
      path: '/about',
      components: [
        {
          type: 'container',
          element: 'header',
          children: [{ type: 'text', element: 'p', content: 'Arden documentation' }],
        },
        {
          type: 'container',
          element: 'section',
          children: [{ type: 'text', element: 'h1', content: 'Installation' }],
        },
        {
          type: 'container',
          element: 'footer',
          children: [{ type: 'text', element: 'p', content: '© Arden bakery' }],
        },
      ],
    },
  ],
} as const

/**
 * Where the page's own header and footer sit around the one `main` landmark:
 * the header is expected before it and the footer after it, neither inside.
 */
async function expectChromeAroundMain(page: Page): Promise<void> {
  const main = page.getByRole('main')
  await expect(main).toHaveCount(1)
  await expect(main.getByRole('heading', { name: 'Installation', level: 1 })).toBeVisible()
  const contentinfo = page.getByRole('contentinfo')
  await expect(contentinfo).toHaveCount(1)
  await expect(contentinfo).toContainText('© Arden bakery')
  const placement = await page.evaluate(() => {
    const mainElement = document.querySelector('main')
    const footer = [...document.querySelectorAll('footer')].find((element) =>
      element.textContent?.includes('© Arden bakery')
    )
    const header = [...document.querySelectorAll('header')].find((element) =>
      element.textContent?.includes('Arden documentation')
    )
    if (!mainElement || !footer || !header) return undefined
    return {
      footerInsideMain: mainElement.contains(footer),
      footerAfterMain:
        (mainElement.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      headerInsideMain: mainElement.contains(header),
    }
  })
  expect(placement).toEqual({
    footerInsideMain: false,
    footerAfterMain: true,
    headerInsideMain: false,
  })
}

/** The skip link: the first element of the body, whatever its text. */
const SKIP_LINK = 'body > a[href="#main-content"]'

/**
 * The skip link's painted colours once it is focused, next to what each role
 * token resolves to on the same page. Each token is resolved by painting it on
 * a probe element, so the comparison is between two computed `rgb()` strings.
 */
async function readSkipLinkColours(page: Page): Promise<{
  readonly link: { readonly background: string; readonly text: string }
  readonly tokens: Readonly<Record<string, string>>
}> {
  return page.evaluate((selector) => {
    const link = document.querySelector(selector)
    if (!link) throw new Error('no skip link on the page')
    const resolve = (token: string): string => {
      const probe = document.createElement('div')
      probe.style.color = `var(${token})`
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    }
    const style = getComputedStyle(link)
    return {
      link: { background: style.backgroundColor, text: style.color },
      tokens: Object.fromEntries(
        ['--primary', '--primary-foreground', '--foreground', '--background'].map((token) => [
          token,
          resolve(token),
        ])
      ),
    }
  }, SKIP_LINK)
}

/** Whether the focused skip link is painted with one of the two sanctioned role pairs. */
function isPaintedWithRoleTokens(
  colours: Awaited<ReturnType<typeof readSkipLinkColours>>
): boolean {
  const { link, tokens } = colours
  const onPrimary =
    link.background === tokens['--primary'] && link.text === tokens['--primary-foreground']
  const inverted =
    link.background === tokens['--foreground'] && link.text === tokens['--background']
  return onPrimary || inverted
}

test.describe('US-PAGES-ACCESSIBILITY: skip link navigation', () => {
  test(
    'APP-PAGES-ACCESSIBILITY-001: a skip link is the first focusable element in the page chrome',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: any rendered page
      await startServerWithSchema(SKIP_LINK_APP)
      await page.goto('/')

      // WHEN: the user presses Tab from the top of the document
      await page.keyboard.press('Tab')

      // THEN: the first focused element is the skip link
      const focused = page.locator(':focus')
      await expect(focused).toHaveText(/skip to (main )?content/i)
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-002: activating the skip link moves focus to the main content region',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a rendered page with a skip link
      await startServerWithSchema(SKIP_LINK_APP)
      await page.goto('/')

      // WHEN: the skip link is focused and activated
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')

      // THEN: focus moves into the main content region
      const main = page.locator('main')
      await expect(main).toBeFocused()
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-003: the skip link is written in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with an English page and a French page
      await startServerWithSchema(BILINGUAL_SKIP_LINK_APP)

      // WHEN: a keyboard user reaches the skip link on the English page
      await page.goto('/')
      await page.keyboard.press('Tab')

      // THEN: it reads in English
      await expect(page.locator(':focus')).toHaveText('Skip to main content')

      // WHEN: the same user reaches it on the French page
      await page.goto('/horaires')
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      await page.keyboard.press('Tab')

      // THEN: it reads in French, the language the page declares
      await expect(page.locator(':focus')).toHaveText('Aller au contenu principal')
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-004: an app renames the skip link with the sovrium.page.skipToContent key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French app that sets `sovrium.page.skipToContent` in its translations
      await startServerWithSchema(OVERRIDDEN_SKIP_LINK_APP)

      // WHEN: a keyboard user reaches the skip link
      await page.goto('/')
      await page.keyboard.press('Tab')

      // THEN: it reads the app's own words, and still moves focus to the main content
      await expect(page.locator(':focus')).toHaveText('Aller aux horaires')
      await page.keyboard.press('Enter')
      await expect(page.locator('main')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-005: the focused skip link is painted with the app role tokens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that sets its own primary, foreground and background colours
      await startServerWithSchema(BRANDED_SKIP_LINK_APP)
      await page.goto('/')

      // WHEN: a keyboard user focuses the skip link, so it becomes visible
      await page.keyboard.press('Tab')
      await expect(page.locator(SKIP_LINK)).toBeFocused()

      // THEN: its background and text are the app's primary pair (or its
      // foreground on background), not a fixed palette colour the app cannot reach
      const colours = await readSkipLinkColours(page)
      expect(
        isPaintedWithRoleTokens(colours),
        `skip link painted ${colours.link.text} on ${colours.link.background}; ` +
          `role tokens: ${JSON.stringify(colours.tokens)}`
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-006: on a page that opens with its own header and navigation, the skip link moves the focus past them to the content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French page whose first component is a header holding a nav of two links
      await startServerWithSchema(HEADER_FIRST_APP)
      await page.goto('/')

      // WHEN: a keyboard user activates the skip link, then presses Tab
      await page.keyboard.press('Tab')
      await expect(page.locator(SKIP_LINK)).toBeFocused()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Tab')

      // THEN: the focus lands on the content's link, past the header and its navigation
      await expect(page.getByRole('link', { name: 'Lien du contenu' })).toBeFocused()

      // AND: the page keeps one main landmark, and it holds neither the header nor the nav
      await expect(page.getByRole('main')).toHaveCount(1)
      const mainHoldsChrome = await page.evaluate(() => {
        const main = document.querySelector('main')
        return main === null || main.querySelector('header, nav') !== null
      })
      expect(mainHoldsChrome).toBe(false)
    }
  )

  test(
    'APP-PAGES-ACCESSIBILITY-007: a page that closes with its own footer draws it after the main landmark, as the page’s contentinfo, on a content-directory page as on a plain one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose page declares a header first and a
      // footer last, and a plain page declared the same way
      await startServerWithSchema(DOCS_FOOTER_APP)

      // WHEN: an article renders
      await page.goto('/docs/installation')

      // THEN: the page keeps one main landmark, which holds the article; the
      // footer is the page's contentinfo landmark — a footer inside `main` is
      // not one — and it follows `main`, as the header precedes it
      await expectChromeAroundMain(page)

      // WHEN: the plain page renders
      await page.goto('/about')

      // THEN: its footer is drawn after `main` the same way
      await expectChromeAroundMain(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-ACCESSIBILITY-REGRESSION: user can skip to main content via the first-focusable skip link',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(SKIP_LINK_APP)
      await page.goto('/')

      await test.step('APP-PAGES-ACCESSIBILITY-001: skip link is first focusable', async () => {
        await page.keyboard.press('Tab')
        await expect(page.locator(':focus')).toHaveText(/skip to (main )?content/i)
      })

      await test.step('APP-PAGES-ACCESSIBILITY-002: activating moves focus to main', async () => {
        await page.keyboard.press('Enter')
        await expect(page.locator('main')).toBeFocused()
      })

      await test.step('APP-PAGES-ACCESSIBILITY-003: the skip link follows the page language', async () => {
        await startServerWithSchema(BILINGUAL_SKIP_LINK_APP)
        await page.goto('/')
        await page.keyboard.press('Tab')
        await expect(page.locator(':focus')).toHaveText('Skip to main content')
        await page.goto('/horaires')
        await page.keyboard.press('Tab')
        await expect(page.locator(':focus')).toHaveText('Aller au contenu principal')
      })

      await test.step('APP-PAGES-ACCESSIBILITY-004: sovrium.page.skipToContent renames it', async () => {
        await startServerWithSchema(OVERRIDDEN_SKIP_LINK_APP)
        await page.goto('/')
        await page.keyboard.press('Tab')
        await expect(page.locator(':focus')).toHaveText('Aller aux horaires')
      })

      await test.step('APP-PAGES-ACCESSIBILITY-005: the focused skip link wears the role tokens', async () => {
        await startServerWithSchema(BRANDED_SKIP_LINK_APP)
        await page.goto('/')
        await page.keyboard.press('Tab')
        await expect(page.locator(SKIP_LINK)).toBeFocused()
        const colours = await readSkipLinkColours(page)
        expect(
          isPaintedWithRoleTokens(colours),
          `skip link painted ${colours.link.text} on ${colours.link.background}; ` +
            `role tokens: ${JSON.stringify(colours.tokens)}`
        ).toBe(true)
      })

      await test.step('APP-PAGES-ACCESSIBILITY-006: the skip link moves past a leading header and its nav', async () => {
        await startServerWithSchema(HEADER_FIRST_APP)
        await page.goto('/')
        await page.keyboard.press('Tab')
        await expect(page.locator(SKIP_LINK)).toBeFocused()
        await page.keyboard.press('Enter')
        await page.keyboard.press('Tab')
        await expect(page.getByRole('link', { name: 'Lien du contenu' })).toBeFocused()
        await expect(page.getByRole('main')).toHaveCount(1)
        const mainHoldsChrome = await page.evaluate(() => {
          const main = document.querySelector('main')
          return main === null || main.querySelector('header, nav') !== null
        })
        expect(mainHoldsChrome).toBe(false)
      })

      await test.step('APP-PAGES-ACCESSIBILITY-007: a page closing with its own footer draws it after main, as its contentinfo', async () => {
        await startServerWithSchema(DOCS_FOOTER_APP)
        await page.goto('/docs/installation')
        await expectChromeAroundMain(page)
        await page.goto('/about')
        await expectChromeAroundMain(page)
      })
    }
  )
})
