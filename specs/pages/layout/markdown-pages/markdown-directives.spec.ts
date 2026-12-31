/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/** A warning callout's accent (its left border) is the warning role. */
const WARNING_ACCENT_TOKENS = ['--color-warning-solid', '--sv-warning-solid'] as const
/** A danger callout's accent is the destructive role. */
const DANGER_ACCENT_TOKENS = ['--color-destructive', '--destructive'] as const

/**
 * E2E Tests for markdown component directives (container shortcodes)
 *
 * Notes on test bodies:
 *   These specs target the container-directive syntax
 *   (US-PAGES-LAYOUT-MARKDOWN-PAGES-003, cluster 3): `::: callout … :::`
 *   blocks resolve to existing Sovrium SSR components via
 *   `markdown-directives.ts` (`directiveToComponent`):
 *     - callout    → alert   (interactive-components.ts `alert` renderer)
 *     - code-block → code chrome (pre + chrome wrapper)
 *     - cta        → button  (interactive-components.ts `button` renderer)
 *     - icon       → icon    (interactive-components.ts `icon` renderer)
 *   Inner markdown is rendered + sanitized before reaching the component, and
 *   the components are SSR-only (no client island). Unknown directive names
 *   degrade to their inner markdown.
 *
 *   `:::details <summary>` … `:::` (APP-PAGES-MARKDOWN-206..209) folds a
 *   block under a native `<details>`/`<summary>`: closed by default, the
 *   header's remainder taken verbatim as plain-text summary (default
 *   "Details"), the body rendered and sanitized like any directive body.
 *
 *   The directive map lives in `src/presentation/render/markdown/markdown-directives.ts`.
 */

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-005: markdown directives', () => {
  test(
    'APP-PAGES-MARKDOWN-060: ::: callout ::: resolves to a themed alert component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a callout directive
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'callout',
            path: '/callout',
            components: [],
            markdown: {
              content: '# Callout\n\n::: callout\nThis is an important note for readers.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/callout')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the directive renders as the alert component carrying the text
      const alert = article.locator('[role="alert"], [data-component="alert"]')
      await expect(alert).toBeVisible()
      await expect(alert).toContainText('This is an important note for readers.')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-061: ::: code-block ::: resolves to code-block chrome around the inner code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a code-block directive wrapping a fence
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'codeblock',
            path: '/codeblock',
            components: [],
            markdown: {
              content:
                '# Code Block\n\n::: code-block\n```typescript\nconst port = 3000\n```\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/codeblock')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the directive produces a code-block chrome wrapper around <pre><code>
      const chrome = article.locator('[data-component="code-block"]')
      await expect(chrome).toBeVisible()
      await expect(chrome.locator('pre code')).toContainText('const port = 3000')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-062: ::: cta ::: resolves to a button with the inner content as its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with a cta directive
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'cta',
            path: '/cta',
            components: [],
            markdown: {
              content: '# CTA\n\n::: cta\nGet Started\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/cta')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the directive renders a button labeled with the inner content
      await expect(article.getByRole('button', { name: 'Get Started' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-063: ::: icon ::: resolves to an icon component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with an icon directive carrying a name attribute
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'icon',
            path: '/icon',
            components: [],
            markdown: {
              content: '# Icon\n\n::: icon name="check"\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/icon')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the directive renders an icon component
      await expect(article.locator('[data-component="icon"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-064: inner directive markdown is rendered and sanitized',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a callout directive whose inner markdown has emphasis + a smuggled script
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'inner',
            path: '/inner',
            components: [],
            markdown: {
              content:
                '# Inner\n\n::: callout\nRead the **bold** part. <script>window.__pwned = 1</script>\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/inner')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: inner markdown is rendered (emphasis becomes <strong>) ...
      const alert = article.locator('[role="alert"], [data-component="alert"]')
      await expect(alert.locator('strong')).toHaveText('bold')
      // ... and sanitized (no live script reaches the component)
      await expect(alert.locator('script')).toHaveCount(0)
      const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
      expect(pwned).toBeUndefined()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-065: directive components adopt theme tokens',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a callout directive in an app with theme colors configured
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { info: '#0ea5e9', primary: '#3b82f6' } },
        pages: [
          {
            id: '1',
            name: 'themed-callout',
            path: '/themed-callout',
            components: [],
            markdown: {
              content: '# Themed\n\n::: callout\nThemed note.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/themed-callout')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the alert adopts the theme-aware token classes (info family),
      // matching the theme-aware-components alert mapping — coloring flows from
      // the existing token system, not bespoke directive styles.
      const alert = article.locator('[role="alert"], [data-component="alert"]')
      const cls = (await alert.getAttribute('class')) ?? ''
      expect(cls).toMatch(/(info|alert)/)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-066: directives are SSR-only (no client island mounted)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a callout directive
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'ssr-only',
            path: '/ssr-only',
            components: [],
            markdown: {
              content: '# SSR\n\n::: callout\nServer-rendered only.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/ssr-only')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the alert is present in server HTML and no island hydration marker
      // (`data-island`) is emitted for the directive component.
      const alert = article.locator('[role="alert"], [data-component="alert"]')
      await expect(alert).toBeVisible()
      await expect(article.locator('[data-island]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-067: an unknown directive name degrades to its inner markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a directive name with no component mapping
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'unknown-directive',
            path: '/unknown-directive',
            components: [],
            markdown: {
              content:
                '# Unknown\n\n::: mystery\nThis content has **emphasis** and should still render.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/unknown-directive')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: the page does not 500; the inner markdown renders (emphasis kept)
      await expect(article).toContainText('This content has')
      await expect(article.locator('strong', { hasText: 'emphasis' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-151: a callout declaring type warning renders as a warning',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a runbook page with a plain callout and a warning callout
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'runbook',
            path: '/runbook',
            components: [],
            markdown: {
              content:
                '# Database restore\n\n' +
                '::: callout\nRestores take about ten minutes for a 5 GB database.\n:::\n\n' +
                '::: callout type="warning"\nRestoring overwrites every record written since the backup.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: an operator opens the runbook
      await page.goto('/runbook')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()
      const callouts = article.locator('[data-component="alert"]')
      await expect(callouts).toHaveCount(2)

      // THEN: the warning callout announces its declared type
      const warning = callouts.filter({ hasText: 'overwrites every record' })
      await expect(warning).toHaveAttribute('data-type', 'warning')

      // AND: it is styled differently from the plain informational callout
      const info = callouts.filter({ hasText: 'about ten minutes' })
      await expectTokenBound(warning, 'border-left-color', WARNING_ACCENT_TOKENS)
      await expectTokenNotBound(info, 'border-left-color', WARNING_ACCENT_TOKENS)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-152: callouts declaring note, tip and danger each carry their type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page using the note, tip and danger callout types beside a
      // plain callout
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'deploy-guide',
            path: '/deploy-guide',
            components: [],
            markdown: {
              content:
                '# Deploying to production\n\n' +
                '::: callout\nDeploys run from the main branch only.\n:::\n\n' +
                '::: callout type="note"\nThe deploy log is kept for thirty days.\n:::\n\n' +
                '::: callout type="tip"\nTag the release first so the changelog groups its commits.\n:::\n\n' +
                '::: callout type="danger"\nNever rotate the signing key during a deploy.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the guide
      await page.goto('/deploy-guide')
      const callouts = page.locator('article[data-component="markdown"] [data-component="alert"]')
      await expect(callouts).toHaveCount(4)

      // THEN: each typed callout announces the type it declares
      await expect(callouts.filter({ hasText: 'thirty days' })).toHaveAttribute('data-type', 'note')
      await expect(callouts.filter({ hasText: 'Tag the release' })).toHaveAttribute(
        'data-type',
        'tip'
      )
      const danger = callouts.filter({ hasText: 'signing key' })
      await expect(danger).toHaveAttribute('data-type', 'danger')

      // AND: the danger callout does not look like the plain informational one
      const info = callouts.filter({ hasText: 'main branch only' })
      await expectTokenBound(danger, 'border-left-color', DANGER_ACCENT_TOKENS)
      await expectTokenNotBound(info, 'border-left-color', DANGER_ACCENT_TOKENS)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-153: a callout without a type renders as info',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a callout that declares no type
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'office-hours',
            path: '/office-hours',
            components: [],
            markdown: {
              content:
                '# Office hours\n\n' +
                '::: callout\nThe support desk answers between 9:00 and 17:00, Monday to Friday.\n:::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/office-hours')
      const callout = page.locator('article[data-component="markdown"] [data-component="alert"]')

      // THEN: the callout is the informational kind
      await expect(callout).toHaveCount(1)
      await expect(callout).toHaveAttribute('data-type', 'info')
      await expect(callout).toContainText('9:00 and 17:00')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-154: a callout declaring an unknown type falls back to info',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page whose callout declares a type the renderer does not know
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'holidays',
            path: '/holidays',
            components: [],
            markdown: {
              content:
                '# Public holidays\n\n' +
                '::: callout type="celebration"\nThe office is closed on 25 December.\n:::\n\n' +
                'Plan leave requests two weeks ahead.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      const response = await page.goto('/holidays')

      // THEN: the page still renders, with the rest of its content
      expect(response?.status()).toBe(200)
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toContainText('Plan leave requests two weeks ahead.')

      // AND: the callout degrades to the informational kind with its text intact
      const callout = article.locator('[data-component="alert"]')
      await expect(callout).toHaveAttribute('data-type', 'info')
      await expect(callout).toContainText('closed on 25 December')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-206: a details block renders closed under its summary and opens to its rendered markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an export guide whose edge case sits in a details block holding
      // emphasis, a list, a fenced command and a link
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'exporting',
            path: '/exporting',
            components: [],
            markdown: {
              content:
                '# Exporting records\n\n' +
                'Run the export from the records page.\n\n' +
                ':::details Why is my CSV export empty?\n' +
                'The export only includes rows **you can read**. Check:\n\n' +
                "- the view's filters\n" +
                "- your role's read permission\n\n" +
                '```bash\nsovrium records export tasks --format csv\n```\n\n' +
                'See [permissions](/docs/permissions) for the rules.\n' +
                ':::\n\n' +
                'Exports finish within a minute for 10,000 rows.\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/exporting')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: one closed details element shows its summary and hides its body
      const details = article.locator('details')
      await expect(details).toHaveCount(1)
      expect(await details.getAttribute('open')).toBeNull()
      const summary = details.locator('summary')
      await expect(summary).toHaveText('Why is my CSV export empty?')
      await expect(summary).toBeVisible()
      await expect(details.getByRole('listitem').first()).toBeHidden()

      // AND: the prose after the block stays outside it and visible
      await expect(
        article.getByText('Exports finish within a minute for 10,000 rows.')
      ).toBeVisible()
      await expect(details).not.toContainText('10,000 rows')

      // WHEN: the reader clicks the summary
      await summary.click()

      // THEN: the block opens onto its markdown, rendered, not printed as source
      await expect(details).toHaveAttribute('open', '')
      await expect(details.getByRole('listitem')).toHaveText([
        "the view's filters",
        "your role's read permission",
      ])
      await expect(details.locator('strong')).toHaveText('you can read')
      await expect(details.locator('pre code')).toContainText(
        'sovrium records export tasks --format csv'
      )
      await expect(details.getByRole('link', { name: 'permissions' })).toHaveAttribute(
        'href',
        '/docs/permissions'
      )
      await expect(details).not.toContainText(':::')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-207: a details block opens and closes from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page whose only interactive element is a details block
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'backups',
            path: '/backups',
            components: [],
            markdown: {
              content:
                '# Backups\n\n' +
                'A backup runs every night at 02:00.\n\n' +
                ':::details What happens when a backup fails?\n' +
                'The next run retries it, and the operator receives one email per failed night.\n' +
                ':::\n',
              layout: 'prose',
            },
          },
        ],
      })
      await page.goto('/backups')
      const details = page.locator('article[data-component="markdown"] details')
      const summary = details.locator('summary')
      const body = details.getByText('one email per failed night')

      // WHEN: a keyboard user tabs into the page. TWO presses: every page opens
      // with the skip link as its first focusable element
      // (APP-PAGES-ACCESSIBILITY-001), so the second Tab reaches the block.
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')

      // THEN: the summary takes the focus
      await expect(summary).toBeFocused()

      // WHEN: she presses Enter
      await page.keyboard.press('Enter')

      // THEN: the block opens and its text shows
      await expect(details).toHaveAttribute('open', '')
      await expect(body).toBeVisible()

      // WHEN: she presses Space
      await page.keyboard.press('Space')

      // THEN: the block closes again
      await expect(body).toBeHidden()
      expect(await details.getAttribute('open')).toBeNull()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-208: a details block without a title is summarised as Details',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page whose details block names no summary
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'limits',
            path: '/limits',
            components: [],
            markdown: {
              content:
                '# Upload limits\n\n' +
                'Files up to 25 MB upload from the form.\n\n' +
                ':::details\n' +
                'Larger files are refused with a 413 answer; upload them from the bucket page.\n' +
                ':::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      const response = await page.goto('/limits')

      // THEN: the page renders and the block is summarised as "Details"
      expect(response?.status()).toBe(200)
      const details = page.locator('article[data-component="markdown"] details')
      await expect(details).toHaveCount(1)
      const summary = details.locator('summary')
      await expect(summary).toHaveText('Details')

      // AND: the body is folded under it until opened
      const body = details.getByText('Larger files are refused')
      await expect(body).toBeHidden()
      await summary.click()
      await expect(body).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-209: a details block title and body are sanitized',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a details block whose title smuggles an image handler and whose
      // body smuggles a script beside real emphasis
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'setup',
            path: '/setup',
            components: [],
            markdown: {
              content:
                '# Setup\n\n' +
                ':::details Setup notes <img src="x" onerror="window.__pwned = 1">\n' +
                'Run the **migration** first. <script>window.__pwned = 2</script>\n' +
                ':::\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page and the block
      await page.goto('/setup')
      const details = page.locator('article[data-component="markdown"] details')
      const summary = details.locator('summary')
      await expect(summary).toContainText('Setup notes')
      await summary.click()

      // THEN: the title is text only: no element is created inside the summary
      await expect(summary.locator('img')).toHaveCount(0)

      // AND: the body's markdown is rendered while its raw HTML is dropped
      await expect(details.locator('strong')).toHaveText('migration')
      await expect(details.locator('script')).toHaveCount(0)

      // AND: nothing smuggled ever runs
      const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
      expect(pwned).toBeUndefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-DIRECTIVES-REGRESSION: callout, code-block, cta, icon and details directives + inner sanitization, theming, SSR-only, and unknown fallback end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // One document carrying every directive kind + an unknown directive, in a
      // themed app, so each directive step asserts against one render.
      await resetPublicSchema()
      await startServerWithSchema({
        name: 'markdown-directives',
        design: { colors: { info: '#0ea5e9', primary: '#3b82f6' } },
        pages: [
          {
            id: '1',
            name: 'directives',
            path: '/directives',
            components: [],
            markdown: {
              content:
                '# Directives\n\n' +
                '::: callout\nRead the **bold** part. <script>window.__pwned = 1</script>\n:::\n\n' +
                '::: code-block\n```typescript\nconst port = 3000\n```\n:::\n\n' +
                '::: cta\nGet Started\n:::\n\n' +
                '::: icon name="check"\n:::\n\n' +
                '::: mystery\nUnknown but **renders**.\n:::\n',
              layout: 'prose',
            },
          },
          {
            id: '2',
            name: 'details',
            path: '/details',
            components: [],
            markdown: {
              content:
                '# Exporting records\n\n' +
                ':::details Why is my CSV export empty?\n' +
                'The export only includes rows **you can read**.\n\n' +
                "- the view's filters\n" +
                "- your role's read permission\n\n" +
                '```bash\nsovrium records export tasks --format csv\n```\n\n' +
                'See [permissions](/docs/permissions) for the rules.\n' +
                ':::\n\n' +
                ':::details\n' +
                'Larger files are refused with a 413 answer.\n' +
                ':::\n\n' +
                ':::details Setup notes <img src="x" onerror="window.__pwned = 1">\n' +
                'Run the **migration** first. <script>window.__pwned = 2</script>\n' +
                ':::\n\n' +
                'Exports finish within a minute for 10,000 rows.\n',
              layout: 'prose',
            },
          },
        ],
      })
      await page.goto('/directives')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()
      const alert = article.locator('[role="alert"], [data-component="alert"]')

      await test.step('APP-PAGES-MARKDOWN-060: callout resolves to an alert', async () => {
        await expect(alert).toBeVisible()
        await expect(alert).toContainText('Read the')
      })

      await test.step('APP-PAGES-MARKDOWN-061: code-block resolves to code chrome', async () => {
        const chrome = article.locator('[data-component="code-block"]')
        await expect(chrome.locator('pre code')).toContainText('const port = 3000')
      })

      await test.step('APP-PAGES-MARKDOWN-062: cta resolves to a button', async () => {
        await expect(article.getByRole('button', { name: 'Get Started' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-063: icon resolves to an icon component', async () => {
        await expect(article.locator('[data-component="icon"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-064: inner markdown rendered + sanitized', async () => {
        await expect(alert.locator('strong')).toHaveText('bold')
        await expect(alert.locator('script')).toHaveCount(0)
        const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
        expect(pwned).toBeUndefined()
      })

      await test.step('APP-PAGES-MARKDOWN-065: directive components adopt theme tokens', async () => {
        const cls = (await alert.getAttribute('class')) ?? ''
        expect(cls).toMatch(/(info|alert)/)
      })

      await test.step('APP-PAGES-MARKDOWN-066: directives are SSR-only', async () => {
        await expect(article.locator('[data-island]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-067: unknown directive degrades to inner markdown', async () => {
        await expect(article.locator('strong', { hasText: 'renders' })).toBeVisible()
      })

      const foldPage = page.locator('article[data-component="markdown"]')
      const folds = foldPage.locator('details')
      const exportFold = folds.filter({ hasText: 'Why is my CSV export empty?' })
      const exportSummary = exportFold.locator('summary')

      await test.step('APP-PAGES-MARKDOWN-207: a details block opens and closes from the keyboard', async () => {
        await page.goto('/details')
        await expect(folds).toHaveCount(3)
        // The skip link takes the first Tab; the first summary the second.
        await page.keyboard.press('Tab')
        await page.keyboard.press('Tab')
        await expect(exportSummary).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(exportFold).toHaveAttribute('open', '')
        await expect(exportFold.getByRole('listitem').first()).toBeVisible()
        await page.keyboard.press('Space')
        await expect(exportFold.getByRole('listitem').first()).toBeHidden()
        expect(await exportFold.getAttribute('open')).toBeNull()
      })

      await test.step('APP-PAGES-MARKDOWN-206: a details block renders closed under its summary and opens to its rendered markdown', async () => {
        await expect(exportSummary).toHaveText('Why is my CSV export empty?')
        await expect(foldPage.getByText('Exports finish within a minute')).toBeVisible()
        await expect(exportFold).not.toContainText('10,000 rows')
        await exportSummary.click()
        await expect(exportFold).toHaveAttribute('open', '')
        await expect(exportFold.getByRole('listitem')).toHaveText([
          "the view's filters",
          "your role's read permission",
        ])
        await expect(exportFold.locator('strong')).toHaveText('you can read')
        await expect(exportFold.locator('pre code')).toContainText(
          'sovrium records export tasks --format csv'
        )
        await expect(exportFold.getByRole('link', { name: 'permissions' })).toHaveAttribute(
          'href',
          '/docs/permissions'
        )
        await expect(exportFold).not.toContainText(':::')
      })

      await test.step('APP-PAGES-MARKDOWN-208: a details block without a title is summarised as Details', async () => {
        const untitled = folds.filter({ hasText: 'Larger files are refused' })
        await expect(untitled.locator('summary')).toHaveText('Details')
        const body = untitled.getByText('Larger files are refused')
        await expect(body).toBeHidden()
        await untitled.locator('summary').click()
        await expect(body).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-209: a details block title and body are sanitized', async () => {
        const setup = folds.filter({ hasText: 'Setup notes' })
        await setup.locator('summary').click()
        await expect(setup.locator('summary img')).toHaveCount(0)
        await expect(setup.locator('strong')).toHaveText('migration')
        await expect(setup.locator('script')).toHaveCount(0)
        const pwned = await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)
        expect(pwned).toBeUndefined()
      })

      {
        const { response, article, callouts, info } =
          await test.step('APP-PAGES-MARKDOWN-CALLOUT-TYPES-REGRESSION: callouts carry their declared type, default to info, and fall back on an unknown type end-to-end', async () => {
            // GIVEN: one runbook carrying every callout type, a plain callout and an
            // unknown type
            await startServerWithSchema(
              {
                name: 'markdown-callout-types',
                pages: [
                  {
                    id: '1',
                    name: 'runbook',
                    path: '/runbook',
                    components: [],
                    markdown: {
                      content:
                        '# Database restore\n\n' +
                        '::: callout\nRestores take about ten minutes for a 5 GB database.\n:::\n\n' +
                        '::: callout type="warning"\nRestoring overwrites every record written since the backup.\n:::\n\n' +
                        '::: callout type="note"\nThe restore log is kept for thirty days.\n:::\n\n' +
                        '::: callout type="tip"\nPause the scheduled jobs first to shorten the restore.\n:::\n\n' +
                        '::: callout type="danger"\nNever restore a backup onto the live replica.\n:::\n\n' +
                        '::: callout type="celebration"\nThe last drill finished in eight minutes.\n:::\n\n' +
                        'Confirm the restore in the operations channel.\n',
                      layout: 'prose',
                    },
                  },
                ],
              },
              { freshDatabase: true }
            )
            const response = await page.goto('/runbook')
            const article = page.locator('article[data-component="markdown"]')
            const callouts = article.locator('[data-component="alert"]')
            const info = callouts.filter({ hasText: 'about ten minutes' })

            return { response, article, callouts, info }
          })

        await test.step('APP-PAGES-MARKDOWN-151: a callout declaring type warning renders as a warning', async () => {
          const warning = callouts.filter({ hasText: 'overwrites every record' })
          await expect(warning).toHaveAttribute('data-type', 'warning')
          await expectTokenBound(warning, 'border-left-color', WARNING_ACCENT_TOKENS)
          await expectTokenNotBound(info, 'border-left-color', WARNING_ACCENT_TOKENS)
        })

        await test.step('APP-PAGES-MARKDOWN-152: callouts declaring note, tip and danger each carry their type', async () => {
          await expect(callouts.filter({ hasText: 'thirty days' })).toHaveAttribute(
            'data-type',
            'note'
          )
          await expect(callouts.filter({ hasText: 'scheduled jobs' })).toHaveAttribute(
            'data-type',
            'tip'
          )
          const danger = callouts.filter({ hasText: 'live replica' })
          await expect(danger).toHaveAttribute('data-type', 'danger')
          await expectTokenBound(danger, 'border-left-color', DANGER_ACCENT_TOKENS)
          await expectTokenNotBound(info, 'border-left-color', DANGER_ACCENT_TOKENS)
        })

        await test.step('APP-PAGES-MARKDOWN-153: a callout without a type renders as info', async () => {
          await expect(info).toHaveAttribute('data-type', 'info')
        })

        await test.step('APP-PAGES-MARKDOWN-154: a callout declaring an unknown type falls back to info', async () => {
          expect(response?.status()).toBe(200)
          await expect(article).toContainText('Confirm the restore in the operations channel.')
          await expect(callouts.filter({ hasText: 'eight minutes' })).toHaveAttribute(
            'data-type',
            'info'
          )
        })
      }
    }
  )
})
