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
 * E2E Tests for docs-article CHROME internationalization
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-017
 * Source (renderer + a per-locale label map — NO new AppSchema property):
 *   - The active language rides on `ResolvedMarkdownPage`: a `lang` field in
 *   src/presentation/render/markdown/markdown-page-resolver.ts set from the
 *     resolver's `currentLang` (the `/:lang/` prefix flows to the
 *     resolver via `resolveMarkdownPage(page, params, app, detectedLanguage)`).
 *     `current.href` in the nav carries NO `/:lang/` prefix, so the language
 *     MUST come from `currentLang`, not from the href.
 *   - A per-locale label map (a presentation module mirroring
 *     src/presentation/render/markdown/docs-sidebar-tabs.ts's `TAB_LABELS` /
 *     `deriveLang` pattern; default English for any locale without a map entry).
 *   - Components `markdown.lang` is threaded through:
 *     src/presentation/render/page/markdown-article.tsx (`renderToc`,
 *     `renderDocsArticleHeader`, `renderDocsMarkdownAffordances`, the last-updated
 *     stamp) + src/presentation/render/markdown/docs-prev-next.tsx.
 *
 * These specs lock a per-locale label map so the chrome LABELS follow the active language.
 *
 * Label set (EN → FR):
 *   - "Home" → "Accueil"
 *   - "Previous" → "Précédent", "Next" → "Suivant" (the ←/→ arrows stay)
 *   - "On this page" → "Sur cette page"
 *   - "View as Markdown" → "Voir en Markdown", "Copy as Markdown" → "Copier en Markdown"
 *   - "Edit this page" → "Modifier cette page"
 *   - "Last updated" → "Dernière mise à jour"
 *
 * Scope note — LABEL and DATE VALUE: APP-PAGES-MARKDOWN-109..111 assert the
 * localized "Last updated" LABEL; APP-PAGES-MARKDOWN-112/113 assert that the last-updated DATE
 * VALUE localizes too ("July 11, 2026" → "11 juillet 2026"). The active `currentLang` is threaded
 * through `resolveLastUpdated` into `formatHumanDate`, which formats the value via
 * `Intl.DateTimeFormat(lang, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })`,
 * defaulting to English when no locale is active. The fixture's `getting-started.md` carries
 * `updated: 2026-07-11` frontmatter so the rendered date is deterministic.
 *
 * Fixture: the dedicated `specs/fixtures/content/docs-chrome` collection —
 * `overview` (order 1) / `getting-started` (order 2, middle → has BOTH prev+next,
 * with `##` headings so the TOC has entries, and `updated:` frontmatter so the
 * last-updated stamp is deterministic) / `installation` (order 3). Isolated from
 * the shared `content/docs` collection so sibling spec counts are untouched.
 */

/** The docs collection page, shared by both apps below. */
const DOCS_CHROME_PAGE = {
  id: '1',
  name: 'docs',
  path: '/docs/:path*',
  components: [],
  contentDir: {
    directory: 'specs/fixtures/content/docs-chrome',
    slugFrom: 'filepath' as const,
    sort: { field: 'order', direction: 'asc' as const },
    nav: { enabled: true, groupBy: 'section', labelFrom: 'title' },
    // editUrl is set so the "Edit this page" → "Modifier cette page"
    // localization has a link to render.
    editUrl: 'https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md',
  },
  markdown: { layout: 'docs' as const, toc: { position: 'top' as const } },
}

const DOCS_CHROME_APP = {
  name: 'docs-chrome-i18n-app',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      // `de` is supported but has NO entry in the chrome label map — it exercises
      // the graceful English fallback (APP-111).
      { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' as const },
    ],
  },
  pages: [DOCS_CHROME_PAGE],
}

/** The same collection with its sidebar search (`nav.search: sidebar`), renaming nothing. */
const SEARCHABLE_CHROME_APP = {
  ...DOCS_CHROME_APP,
  name: 'docs-chrome-searchable-app',
  pages: [
    {
      ...DOCS_CHROME_PAGE,
      contentDir: {
        ...DOCS_CHROME_PAGE.contentDir,
        nav: { ...DOCS_CHROME_PAGE.contentDir.nav, search: 'sidebar' as const },
      },
    },
  ],
}

/**
 * The same collection, with its sidebar search, in an app that renames some of
 * the docs chrome's words through the engine's interface strings
 * (`languages.translations[<lang>]['sovrium.<key>']`), as it renames any other
 * engine word (APP-PAGES-MARKDOWN-200, 202, 203).
 */
const RENAMED_CHROME_APP = {
  ...SEARCHABLE_CHROME_APP,
  name: 'docs-chrome-renamed-app',
  languages: {
    ...DOCS_CHROME_APP.languages,
    translations: {
      fr: {
        'sovrium.docs.search': 'Chercher dans le guide',
        'sovrium.breadcrumb.label': 'Chemin de la page',
        'sovrium.docs.outline': 'Dans cet article',
        'sovrium.code.copy': 'Copier le code',
      },
      en: {
        'sovrium.docs.search': 'Find a page',
        'sovrium.docs.pager.previous': 'Newer',
        'sovrium.docs.pager.next': 'Older',
      },
    },
  },
}

/** The docs search field the sidebar draws (`nav.search: sidebar`). */
const SIDEBAR_SEARCH_FIELD =
  '[data-component="docs-sidebar-nav"] [data-slot="sidebar-header"] input[type="search"]'

/** Every accessible name an element of the page is given with `aria-label`. */
const ariaLabels = (page: Page): Promise<readonly string[]> =>
  page
    .locator('[aria-label]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label') ?? ''))

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-017: docs chrome i18n', () => {
  test(
    'APP-PAGES-MARKDOWN-109: the French route localizes the full docs-article chrome',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual docs collection on the docs layout
      await startServerWithSchema(DOCS_CHROME_APP)

      // WHEN: the middle article renders in French (the `/:lang/` prefix drives
      // the active language)
      await page.goto('/fr/docs/getting-started')

      // THEN: the breadcrumb "Home" label is localized
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()
      await expect(header.getByRole('link', { name: /^accueil$/i })).toBeVisible()

      // AND: the header affordances (Copy / View) are localized
      await expect(header.getByRole('button', { name: /copier en markdown/i })).toBeVisible()
      await expect(header.getByRole('link', { name: /voir en markdown/i })).toBeVisible()

      // AND: the "Edit this page" affordance lives in the contribution footer
      // (moved out of the header), localized to the active locale
      const footer = page.locator('[data-component="docs-contribution-footer"]')
      await expect(footer.getByRole('link', { name: /modifier cette page/i })).toBeVisible()

      // AND: the right-rail TOC label is localized
      await expect(page.locator('[data-component="markdown-toc"]')).toContainText('Sur cette page')

      // AND: the prev/next chrome labels are localized (the ←/→ arrows stay)
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext).toContainText('Précédent')
      await expect(prevNext).toContainText('Suivant')

      // AND: the last-updated LABEL is localized (the date VALUE is a follow-up)
      await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
        'Dernière mise à jour'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-110: the English route keeps the English chrome labels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same bilingual docs collection
      await startServerWithSchema(DOCS_CHROME_APP)

      // WHEN: the same middle article renders in English
      await page.goto('/en/docs/getting-started')

      // THEN: every chrome label is the English default, the default locale
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
      await expect(header.getByRole('button', { name: /copy as markdown/i })).toBeVisible()
      await expect(header.getByRole('link', { name: /view as markdown/i })).toBeVisible()
      const footer = page.locator('[data-component="docs-contribution-footer"]')
      await expect(footer.getByRole('link', { name: /edit this page/i })).toBeVisible()
      await expect(page.locator('[data-component="markdown-toc"]')).toContainText('On this page')
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext).toContainText('Previous')
      await expect(prevNext).toContainText('Next')
      await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
        'Last updated'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-111: a supported locale with no label-map entry falls back to English labels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the docs collection whose `de` locale is supported but has no
      // entry in the chrome label map
      await startServerWithSchema(DOCS_CHROME_APP)

      // WHEN: the article renders under the unmapped `/de/` locale
      await page.goto('/de/docs/getting-started')

      // THEN: the chrome gracefully falls back to English labels (default English
      // for any locale without a map entry)
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
      const footer = page.locator('[data-component="docs-contribution-footer"]')
      await expect(footer.getByRole('link', { name: /edit this page/i })).toBeVisible()
      await expect(page.locator('[data-component="markdown-toc"]')).toContainText('On this page')
    }
  )

  // ── @spec tests: last-updated DATE VALUE localization ────────────────
  //
  // The date VALUE localizes with its LABEL (US-017): the active `currentLang` is threaded through
  // `resolveLastUpdated` into `formatHumanDate`, which formats via `Intl.DateTimeFormat(lang, {
  // year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })`, defaulting to English when
  // no locale is active. The fixture's `getting-started.md` frontmatter pins `updated: 2026-07-11`
  // → deterministic value.
  test(
    'APP-PAGES-MARKDOWN-112: the French route localizes the last-updated date VALUE',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual docs collection on the docs layout, whose middle
      // article has `updated: 2026-07-11` frontmatter
      await startServerWithSchema(DOCS_CHROME_APP)

      // WHEN: the middle article renders under the French `/fr/` prefix
      await page.goto('/fr/docs/getting-started')

      // THEN: the last-updated stamp's DATE VALUE is the French long-form date
      // ("11 juillet 2026"), not the English "July 11, 2026"
      const lastUpdated = page.locator('[data-component="docs-last-updated"]')
      await expect(lastUpdated).toContainText('11 juillet 2026')
      await expect(lastUpdated).not.toContainText('July 11, 2026')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-113: the English route keeps the English last-updated date value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same bilingual docs collection
      await startServerWithSchema(DOCS_CHROME_APP)

      // WHEN: the same middle article renders under the English `/en/` prefix
      await page.goto('/en/docs/getting-started')

      // THEN: the last-updated DATE VALUE stays the English long-form date, the default locale's
      // `Intl.DateTimeFormat('en', …)` output
      await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
        'July 11, 2026'
      )
    }
  )

  // ── @spec tests: the docs chrome's words are engine strings an app renames ──
  //
  // Each word of the docs chrome is a key of the engine's interface strings, so it follows the page
  // language and answers the `sovrium.<key>` override: `docs.search`, `docs.outline`,
  // `docs.pager.previous` and `docs.pager.next`, and, for the breadcrumb and a fence's copy button,
  // `breadcrumb.label` and `code.copy`, the keys the `breadcrumb` and `code` components read.

  test(
    'APP-PAGES-MARKDOWN-200: an app renames the docs sidebar search placeholder with sovrium.docs.search, in each language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with its sidebar search, in an app whose
      // translations set `sovrium.docs.search` in French and in English
      await startServerWithSchema(RENAMED_CHROME_APP)

      // WHEN: an article renders in French
      await page.goto('/fr/docs/getting-started')

      // THEN: the search field's placeholder and accessible name are the app's French words
      const field = page.locator(SIDEBAR_SEARCH_FIELD)
      await expect(field).toHaveAttribute('placeholder', 'Chercher dans le guide')
      await expect(field).toHaveAccessibleName('Chercher dans le guide')

      // WHEN: the same article renders in English
      await page.goto('/en/docs/getting-started')

      // THEN: the field carries the app's English words
      const englishField = page.locator(SIDEBAR_SEARCH_FIELD)
      await expect(englishField).toHaveAttribute('placeholder', 'Find a page')
      await expect(englishField).toHaveAccessibleName('Find a page')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-201: on a French docs page the search field, the outline, the breadcrumb and the code copy button are named in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual docs collection with its sidebar search, renaming nothing
      await startServerWithSchema(SEARCHABLE_CHROME_APP)

      // WHEN: an article with an outline renders in French
      await page.goto('/fr/docs/getting-started')

      // THEN: the search field reads « Rechercher », short enough for the sidebar
      const field = page.locator(SIDEBAR_SEARCH_FIELD)
      await expect(field).toHaveAttribute('placeholder', 'Rechercher')
      await expect(field).toHaveAccessibleName('Rechercher')

      // THEN: the outline and the breadcrumb are named in French
      await expect(page.getByRole('navigation', { name: 'Table des matières' })).toBeVisible()
      await expect(
        page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: 'Fil d’Ariane' })
      ).toBeVisible()

      // WHEN: an article holding a fenced code block renders in French
      await page.goto('/fr/docs/installation')

      // THEN: the fence's copy button is named in French
      await expect(page.getByRole('button', { name: 'Copier', exact: true })).toBeVisible()

      // AND: no element of the French page carries one of the three English names
      for (const article of ['/fr/docs/getting-started', '/fr/docs/installation']) {
        await page.goto(article)
        const names = await ariaLabels(page)
        expect(names, article).not.toContain('Table of contents')
        expect(names, article).not.toContain('Breadcrumb')
        expect(names, article).not.toContain('Copy')
      }

      // WHEN: the same articles render in English
      await page.goto('/en/docs/getting-started')

      // THEN: the English page keeps the English names and placeholder
      await expect(page.locator(SIDEBAR_SEARCH_FIELD)).toHaveAttribute(
        'placeholder',
        'Search the docs'
      )
      await expect(page.getByRole('navigation', { name: 'Table of contents' })).toBeVisible()
      await expect(
        page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: 'Breadcrumb' })
      ).toBeVisible()
      await page.goto('/en/docs/installation')
      await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-202: an app renames the docs breadcrumb, outline and code copy button with sovrium.breadcrumb.label, sovrium.docs.outline and sovrium.code.copy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app whose French translations rename the breadcrumb, the
      // outline and the copy button
      await startServerWithSchema(RENAMED_CHROME_APP)

      // WHEN: an article with an outline renders in French
      await page.goto('/fr/docs/getting-started')

      // THEN: the breadcrumb and the outline carry the app's names
      await expect(
        page
          .locator('[data-component="docs-article-header"]')
          .getByRole('navigation', { name: 'Chemin de la page' })
      ).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Dans cet article' })).toBeVisible()

      // WHEN: an article holding a fenced code block renders in French
      await page.goto('/fr/docs/installation')

      // THEN: the copy button carries the app's name
      await expect(page.getByRole('button', { name: 'Copier le code', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-203: an app renames the docs pager labels with sovrium.docs.pager.previous and sovrium.docs.pager.next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app whose English translations call the pager's links
      // « Newer » and « Older », as a newest-first collection reads
      await startServerWithSchema(RENAMED_CHROME_APP)

      // WHEN: the middle article, which has both neighbours, renders in English
      await page.goto('/en/docs/getting-started')

      // THEN: the pager carries the app's words, not the engine's
      const prevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(prevNext).toContainText('Newer')
      await expect(prevNext).toContainText('Older')
      await expect(prevNext).not.toContainText('Previous')
      await expect(prevNext).not.toContainText('Next')

      // WHEN: the same article renders in French, which renames nothing
      await page.goto('/fr/docs/getting-started')

      // THEN: the French pager keeps the engine's French words
      const frenchPrevNext = page.locator('[data-component="docs-prev-next"]')
      await expect(frenchPrevNext).toContainText('Précédent')
      await expect(frenchPrevNext).toContainText('Suivant')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-DOCS-CHROME-I18N-REGRESSION: the docs chrome localizes per active locale with an English fallback',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(DOCS_CHROME_APP)

      await test.step('APP-PAGES-MARKDOWN-109: the French route localizes the full chrome', async () => {
        await page.goto('/fr/docs/getting-started')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header.getByRole('link', { name: /^accueil$/i })).toBeVisible()
        await expect(header.getByRole('button', { name: /copier en markdown/i })).toBeVisible()
        await expect(header.getByRole('link', { name: /voir en markdown/i })).toBeVisible()
        const footer = page.locator('[data-component="docs-contribution-footer"]')
        await expect(footer.getByRole('link', { name: /modifier cette page/i })).toBeVisible()
        await expect(page.locator('[data-component="markdown-toc"]')).toContainText(
          'Sur cette page'
        )
        const prevNext = page.locator('[data-component="docs-prev-next"]')
        await expect(prevNext).toContainText('Précédent')
        await expect(prevNext).toContainText('Suivant')
        await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
          'Dernière mise à jour'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-110: the English route keeps English labels', async () => {
        await page.goto('/en/docs/getting-started')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
        const footer = page.locator('[data-component="docs-contribution-footer"]')
        await expect(footer.getByRole('link', { name: /edit this page/i })).toBeVisible()
        await expect(page.locator('[data-component="markdown-toc"]')).toContainText('On this page')
        await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
          'Last updated'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-111: an unmapped locale falls back to English', async () => {
        await page.goto('/de/docs/getting-started')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header.getByRole('link', { name: /^home$/i })).toBeVisible()
        await expect(page.locator('[data-component="markdown-toc"]')).toContainText('On this page')
      })

      await test.step('APP-PAGES-MARKDOWN-112: the French route localizes the last-updated date VALUE', async () => {
        await page.goto('/fr/docs/getting-started')
        const lastUpdated = page.locator('[data-component="docs-last-updated"]')
        await expect(lastUpdated).toContainText('11 juillet 2026')
        await expect(lastUpdated).not.toContainText('July 11, 2026')
      })

      await test.step('APP-PAGES-MARKDOWN-113: the English route keeps the English last-updated date VALUE', async () => {
        await page.goto('/en/docs/getting-started')
        await expect(page.locator('[data-component="docs-last-updated"]')).toContainText(
          'July 11, 2026'
        )
      })

      await test.step('APP-PAGES-MARKDOWN-201: a French docs page names its search field, outline, breadcrumb and copy button in French', async () => {
        await startServerWithSchema(SEARCHABLE_CHROME_APP)
        await page.goto('/fr/docs/getting-started')
        const field = page.locator(SIDEBAR_SEARCH_FIELD)
        await expect(field).toHaveAttribute('placeholder', 'Rechercher')
        await expect(field).toHaveAccessibleName('Rechercher')
        await expect(page.getByRole('navigation', { name: 'Table des matières' })).toBeVisible()
        await expect(
          page
            .locator('[data-component="docs-article-header"]')
            .getByRole('navigation', { name: 'Fil d’Ariane' })
        ).toBeVisible()
        expect(await ariaLabels(page)).not.toContain('Table of contents')
        await page.goto('/fr/docs/installation')
        await expect(page.getByRole('button', { name: 'Copier', exact: true })).toBeVisible()
        expect(await ariaLabels(page)).not.toContain('Copy')
        await page.goto('/en/docs/getting-started')
        await expect(page.locator(SIDEBAR_SEARCH_FIELD)).toHaveAttribute(
          'placeholder',
          'Search the docs'
        )
        await expect(page.getByRole('navigation', { name: 'Table of contents' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-200: an app renames the docs search placeholder in each language', async () => {
        await startServerWithSchema(RENAMED_CHROME_APP)
        await page.goto('/fr/docs/getting-started')
        await expect(page.locator(SIDEBAR_SEARCH_FIELD)).toHaveAttribute(
          'placeholder',
          'Chercher dans le guide'
        )
        await page.goto('/en/docs/getting-started')
        await expect(page.locator(SIDEBAR_SEARCH_FIELD)).toHaveAccessibleName('Find a page')
      })

      await test.step('APP-PAGES-MARKDOWN-202: an app renames the docs breadcrumb, outline and copy button', async () => {
        await page.goto('/fr/docs/getting-started')
        await expect(
          page
            .locator('[data-component="docs-article-header"]')
            .getByRole('navigation', { name: 'Chemin de la page' })
        ).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Dans cet article' })).toBeVisible()
        await page.goto('/fr/docs/installation')
        await expect(
          page.getByRole('button', { name: 'Copier le code', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-203: an app renames the docs pager labels', async () => {
        await page.goto('/en/docs/getting-started')
        const prevNext = page.locator('[data-component="docs-prev-next"]')
        await expect(prevNext).toContainText('Newer')
        await expect(prevNext).toContainText('Older')
        await expect(prevNext).not.toContainText('Previous')
        await page.goto('/fr/docs/getting-started')
        await expect(page.locator('[data-component="docs-prev-next"]')).toContainText('Précédent')
      })
    }
  )
})
