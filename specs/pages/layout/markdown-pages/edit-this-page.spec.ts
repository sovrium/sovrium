/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the docs-article "Edit this page" affordance (contentDir.editUrl)
 *
 * User Story: US-PAGES-LAYOUT-MARKDOWN-PAGES-016
 * Source:
 *   - src/domain/models/app/pages/content-dir.ts (optional `editUrl` on `ContentDirSchema` — a URL
 *   template).
 *   - src/presentation/render/markdown/markdown-page-resolver.ts (interpolate the
 *     template into a resolved `editUrl` on `ResolvedMarkdownPage`; the resolver
 *     already holds the derived slug + `currentLang`, so `{slug}` / `{path}` /
 *     `{lang}` all resolve there — NOT from `current.href`, whose nav pattern
 *     carries no `/:lang/` prefix).
 *   - src/presentation/render/markdown/docs-contribution-footer.tsx (renders the
 *     "Edit this page" `<a target="_blank" rel="noopener noreferrer">` in the docs
 *     contribution FOOTER, ONLY when the resolved `editUrl` is present).
 *
 * CONTRIBUTION FOOTER — the docs "Edit this page" affordance lives EXCLUSIVELY in a
 * platform-rendered contribution footer (`[data-component="docs-contribution- footer"]`,
 * docs-contribution-footer.tsx) at the FOOT of a docs-layout article, beside DocsPrevNext, whenever
 * ANY of {editUrl, issueUrl, contributionNote} is set. It renders an "Edit this page" link (when
 * editUrl set) + a "Report an issue" link (when issueUrl set) + the contributionNote text (when
 * set). The header affordance cluster (`renderDocsMarkdownAffordances`) keeps ONLY Copy/View as
 * Markdown. `contentDir.issueUrl` reuses the same `buildContentDirEditUrl` interpolation as editUrl
 * but its placeholders are OPTIONAL (a bare issue URL is valid). Chrome label: "Report an issue"
 * (EN) / "Signaler un problème" (FR) in DocsChromeLabels.
 *
 * `contentDir.editUrl` is a URL template with `{slug}` (resolved article slug),
 * `{path}` (source file path relative to `directory`, i.e. `{slug}.md`), and
 * `{lang}` (active request language, empty when no `/:lang/` prefix). Absent ⇒
 * no link (opt-in per collection, default off). Mirrors Docusaurus `editUrl` /
 * VitePress `editLink.pattern` / Starlight `editLink.baseUrl`.
 *
 * Placeholder coverage across the suite: `{slug}` is exercised in APP-106
 * (monolingual, clean href), `{lang}` in APP-108 (bilingual). `{path}` is a
 * trivial alias of `{slug}.md` and is documented on the schema; it is not given
 * a dedicated case because its interpolated result is indistinguishable from
 * `{slug}.md` for `slugFrom: 'filepath'` collections.
 *
 * Fixtures: the shared `specs/fixtures/content/docs` collection with nav enabled
 * (so the docs three-column layout + article header render), mirroring the
 * sibling copy-view-as-markdown spec.
 */

/**
 * Bodies for the APP-PAGES-MARKDOWN criteria listed below, hoisted to module scope so
 * the @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runMd125 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection setting editUrl + issueUrl + contributionNote
  await startServerWithSchema({
    name: 'contribution-footer-app',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:path*',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs',
          slugFrom: 'filepath',
          nav: { enabled: true, labelFrom: 'title' },
          editUrl: 'https://github.com/acme/repo/edit/main/docs/{slug}.md',
          issueUrl: 'https://github.com/acme/repo/issues/new?title=Docs:%20{slug}',
          contributionNote: 'Found a problem with this page? Edit it or open an issue.',
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: a docs article renders
  await page.goto('/docs/getting-started')

  // THEN: the platform contribution footer renders at the foot of the article
  const footer = page.locator('[data-component="docs-contribution-footer"]')
  await expect(footer).toBeVisible()
  // AND: it carries the edit link (slug interpolated), the issue link (slug
  // interpolated), and the raw contribution note
  await expect(footer.getByRole('link', { name: /edit this page/i })).toHaveAttribute(
    'href',
    /\/docs\/getting-started\.md$/
  )
  await expect(footer.getByRole('link', { name: /report an issue/i })).toHaveAttribute(
    'href',
    /\/issues\/new\?title=Docs:%20getting-started$/
  )
  await expect(footer).toContainText('Found a problem with this page?')
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-016: edit this page', () => {
  test(
    'APP-PAGES-MARKDOWN-106: contentDir.editUrl renders an "Edit this page" link in the contribution footer with the interpolated slug and rel="noopener noreferrer"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose contentDir sets an editUrl template
      // (fictional repo) with the `{slug}` placeholder
      await startServerWithSchema({
        name: 'edit-this-page-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              editUrl: 'https://github.com/acme/repo/edit/main/docs/{slug}.md',
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: the "Edit this page" link renders in the platform contribution
      // FOOTER (for the docs layout the edit affordance lives exclusively in the
      // footer, not the header cluster), with `{slug}` interpolated to the slug
      const footer = page.locator('[data-component="docs-contribution-footer"]')
      await expect(footer).toBeVisible()
      const editLink = footer.getByRole('link', { name: /edit this page/i })
      await expect(editLink).toHaveAttribute(
        'href',
        /^https:\/\/github\.com\/acme\/repo\/edit\/main\/docs\/getting-started\.md$/
      )
      // AND: the link opens the external editor safely
      await expect(editLink).toHaveAttribute('rel', 'noopener noreferrer')
      // AND: the docs header keeps only Copy/View — no edit link there
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()
      await expect(header.getByRole('link', { name: /edit this page/i })).toHaveCount(0)
      // AND: the affordance is an <a>, not a heading — exactly one <h1> remains
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-107: with no editUrl on the contentDir, no "Edit this page" link renders (Copy/View affordances still render)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same docs collection WITHOUT an editUrl (opt-in, default off)
      await startServerWithSchema({
        name: 'no-edit-url-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: no "Edit this page" link exists anywhere (the feature is opt-in per
      // collection) — and with none of editUrl/issueUrl/note set, the contribution
      // footer does not render at all
      const header = page.locator('[data-component="docs-article-header"]')
      await expect(header).toBeVisible()
      await expect(page.getByRole('link', { name: /edit this page/i })).toHaveCount(0)
      await expect(page.locator('[data-component="docs-contribution-footer"]')).toHaveCount(0)

      // AND: the existing header Copy/View affordances are unaffected
      await expect(header.getByRole('button', { name: /copy.*markdown/i })).toBeVisible()
      await expect(header.getByRole('link', { name: /view as markdown/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-108: the {lang} placeholder interpolates per active locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual docs collection whose editUrl template uses `{lang}`
      await startServerWithSchema({
        name: 'edit-this-page-i18n-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              editUrl: 'https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md',
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the French article renders (the `/:lang/` prefix drives the active
      // language — the same surface the markdown i18n body specs use)
      await page.goto('/fr/docs/getting-started')

      // THEN: `{lang}` interpolates to `fr` in the footer edit link href (the edit
      // affordance lives in the contribution footer for the docs layout). The link
      // is located by a locale-agnostic accessible-name matcher (its label may be
      // localized — US-017's concern), so this spec is robust regardless of order.
      const frFooter = page.locator('[data-component="docs-contribution-footer"]')
      const frEdit = frFooter.getByRole('link', {
        name: /edit this page|modifier cette page/i,
      })
      await expect(frEdit).toHaveAttribute('href', /\/docs\/fr\/getting-started\.md$/)

      // WHEN: the English article renders
      await page.goto('/en/docs/getting-started')

      // THEN: `{lang}` interpolates to `en` from the same template + source
      const enFooter = page.locator('[data-component="docs-contribution-footer"]')
      const enEdit = enFooter.getByRole('link', {
        name: /edit this page|modifier cette page/i,
      })
      await expect(enEdit).toHaveAttribute('href', /\/docs\/en\/getting-started\.md$/)
    }
  )

  // ── contribution footer: edit + issue + note ────────────────────────

  test(
    'APP-PAGES-MARKDOWN-125: the contribution footer renders the edit link, the issue link, and the note when all three are configured',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection setting editUrl + issueUrl + contributionNote
      // WHEN: a docs article renders
      // THEN: the platform contribution footer renders at the foot of the article
      await runMd125({ startServerWithSchema, page })
      // The workflow ends with the contribution footer on the page.
      await expect(page.getByText('Found a problem with this page?')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-126: no contribution footer renders when none of editUrl / issueUrl / contributionNote is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection with NONE of the three contribution fields set
      await startServerWithSchema({
        name: 'no-contribution-footer-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: the contribution footer block does not render at all (opt-in)
      await expect(page.locator('[data-component="docs-contribution-footer"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-127: contentDir.issueUrl interpolates placeholders and passes a bare (no-placeholder) URL through verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a collection whose issueUrl carries the {slug} placeholder
      await startServerWithSchema({
        name: 'issue-url-placeholder-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              issueUrl: 'https://github.com/acme/repo/issues/new?title=Docs:%20{slug}',
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: the issue link's {slug} is interpolated to the resolved article slug
      const footer = page.locator('[data-component="docs-contribution-footer"]')
      await expect(footer.getByRole('link', { name: /report an issue/i })).toHaveAttribute(
        'href',
        /\/issues\/new\?title=Docs:%20getting-started$/
      )

      // GIVEN: a second collection whose issueUrl is a BARE tracker URL (no placeholder)
      await startServerWithSchema({
        name: 'issue-url-bare-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              issueUrl: 'https://github.com/acme/repo/issues/new',
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: a docs article renders
      await page.goto('/docs/getting-started')

      // THEN: the bare issue URL is used verbatim (a fresh "new issue" form is a
      // valid target — placeholders are optional for issueUrl)
      await expect(footer.getByRole('link', { name: /report an issue/i })).toHaveAttribute(
        'href',
        'https://github.com/acme/repo/issues/new'
      )
    }
  )

  test(
    'APP-PAGES-MARKDOWN-128: the "Report an issue" label localizes per active locale',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual docs collection with issueUrl set (so the footer + the
      // "Report an issue" link render)
      await startServerWithSchema({
        name: 'issue-label-i18n-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              issueUrl: 'https://github.com/acme/repo/issues/new',
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      // WHEN: the French article renders
      await page.goto('/fr/docs/getting-started')

      // THEN: the issue link is localized ("Signaler un problème")
      const frFooter = page.locator('[data-component="docs-contribution-footer"]')
      await expect(frFooter.getByRole('link', { name: /signaler un problème/i })).toBeVisible()

      // WHEN: the English article renders
      await page.goto('/en/docs/getting-started')

      // THEN: the issue link is the English default ("Report an issue")
      const enFooter = page.locator('[data-component="docs-contribution-footer"]')
      await expect(enFooter.getByRole('link', { name: /report an issue/i })).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  //
  // The contribution-footer specs (125, 126, 127, 128) run here as steps below.

  test(
    'APP-PAGES-MARKDOWN-EDIT-THIS-PAGE-REGRESSION: contentDir.editUrl renders a per-locale "Edit this page" link, absent when unset',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // A bilingual two-collection app: `docs` sets a `{lang}`-templated editUrl;
      // `plain` sets none — so the negative case (APP-107) and the positive cases
      // (APP-106 / APP-108) all run against one server.
      await startServerWithSchema({
        name: 'edit-this-page-regression',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
              editUrl: 'https://github.com/acme/repo/edit/main/docs/{lang}/{slug}.md',
              // issueUrl (+ localized "Report an issue" label) so the regression
              // also exercises the contribution footer's issue link (126/127/128).
              issueUrl: 'https://github.com/acme/repo/issues/new?title=Docs:%20{slug}',
            },
            markdown: { layout: 'docs' },
          },
          {
            id: '2',
            name: 'plain',
            path: '/plain/:path*',
            components: [],
            contentDir: {
              directory: 'specs/fixtures/content/docs',
              slugFrom: 'filepath',
              nav: { enabled: true, labelFrom: 'title' },
            },
            markdown: { layout: 'docs' },
          },
        ],
      })

      await test.step('APP-PAGES-MARKDOWN-106: the footer edit link renders with an interpolated slug + rel, single <h1>', async () => {
        await page.goto('/en/docs/getting-started')
        const footer = page.locator('[data-component="docs-contribution-footer"]')
        const editLink = footer.getByRole('link', {
          name: /edit this page|modifier cette page/i,
        })
        await expect(editLink).toHaveAttribute('href', /\/docs\/en\/getting-started\.md$/)
        await expect(editLink).toHaveAttribute('rel', 'noopener noreferrer')
        // AND: the header keeps only Copy/View — the edit affordance is footer-only
        await expect(
          page.locator('[data-component="docs-article-header"]').getByRole('link', {
            name: /edit this page/i,
          })
        ).toHaveCount(0)
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      })

      await test.step('APP-PAGES-MARKDOWN-108: the {lang} placeholder interpolates to fr on the French route', async () => {
        await page.goto('/fr/docs/getting-started')
        const footer = page.locator('[data-component="docs-contribution-footer"]')
        const editLink = footer.getByRole('link', {
          name: /edit this page|modifier cette page/i,
        })
        await expect(editLink).toHaveAttribute('href', /\/docs\/fr\/getting-started\.md$/)
      })

      await test.step('APP-PAGES-MARKDOWN-107: a collection with no editUrl renders no footer edit link (header Copy/View intact)', async () => {
        await page.goto('/en/plain/getting-started')
        const header = page.locator('[data-component="docs-article-header"]')
        await expect(header).toBeVisible()
        await expect(page.getByRole('link', { name: /edit this page/i })).toHaveCount(0)
        await expect(page.locator('[data-component="docs-contribution-footer"]')).toHaveCount(0)
        await expect(header.getByRole('button', { name: /copy.*markdown/i })).toBeVisible()
        await expect(header.getByRole('link', { name: /view as markdown/i })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-126: the `plain` collection (none of editUrl/issueUrl/note) renders no contribution footer', async () => {
        // still on /en/plain/getting-started from the prior step
        await expect(page.locator('[data-component="docs-contribution-footer"]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-127: the contribution footer issue link interpolates the {slug} placeholder', async () => {
        await page.goto('/en/docs/getting-started')
        const footer = page.locator('[data-component="docs-contribution-footer"]')
        await expect(footer.getByRole('link', { name: /report an issue/i })).toHaveAttribute(
          'href',
          /\/issues\/new\?title=Docs:%20getting-started$/
        )
      })

      await test.step('APP-PAGES-MARKDOWN-128: the "Report an issue" label localizes per active locale', async () => {
        await page.goto('/fr/docs/getting-started')
        await expect(
          page
            .locator('[data-component="docs-contribution-footer"]')
            .getByRole('link', { name: /signaler un problème/i })
        ).toBeVisible()
        await page.goto('/en/docs/getting-started')
        await expect(
          page
            .locator('[data-component="docs-contribution-footer"]')
            .getByRole('link', { name: /report an issue/i })
        ).toBeVisible()
      })

      // APP-PAGES-MARKDOWN-125 (the footer renders edit + issue + note when ALL
      // three are configured) keeps its dedicated @spec test above; this regression
      // exercises the no-footer, issue-interpolation, and localized-label paths.

      await test.step('APP-PAGES-MARKDOWN-125: the contribution footer invites a report on the rendered page', async () => {
        await runMd125({ startServerWithSchema, page })
      })
    }
  )
})
