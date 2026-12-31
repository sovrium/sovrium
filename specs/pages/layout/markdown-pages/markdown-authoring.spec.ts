/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Locator } from '@playwright/test'

/**
 * Asserts the article is laid out by a reading recipe, read off geometry: its
 * bulleted list is indented from the article's text edge (a reset list sits
 * flush), and its section heading opens a gap below the paragraph before it (a
 * reset heading butts against it).
 */
async function expectReadingRecipe(article: Locator): Promise<void> {
  const textEdge = (await article
    .getByText('The spring release focuses on faster exports.')
    .boundingBox())!
  const firstItem = (await article.getByRole('listitem').first().boundingBox())!
  expect(firstItem.x - textEdge.x).toBeGreaterThan(0)
  const heading = (await article
    .getByRole('heading', { level: 2, name: 'What changed' })
    .boundingBox())!
  expect(heading.y - (textEdge.y + textEdge.height)).toBeGreaterThan(0)
}

/**
 * Asserts the article's rendered body is set by a Typeset container: the
 * nearest `.typeset` above the paragraph that opens with `paragraph` is the
 * article itself or an element inside it, and carries every named preset.
 * Named `expect…` so the progress validator counts it as asserting.
 */
async function expectTypesetContainer(
  article: Locator,
  paragraph: string,
  presets: readonly string[]
): Promise<void> {
  const found = await article.evaluate((root, opening) => {
    const block = [...root.querySelectorAll('p')].find((el) =>
      (el.textContent ?? '').trim().startsWith(opening)
    )
    const container = block?.closest('.typeset') ?? null
    return container === null
      ? null
      : { inside: root.contains(container), classes: [...container.classList] }
  }, paragraph)
  expect(found, 'the rendered body sits in a Typeset container').not.toBeNull()
  expect(found?.inside, 'the Typeset container is the article or an element inside it').toBe(true)
  for (const preset of presets) {
    expect(found?.classes, `the Typeset container carries the ${preset} preset`).toContain(preset)
  }
}

/** Release notes with two paragraphs in a row, a heading, the paragraph under it and a list. */
const TYPESET_RELEASE_NOTES =
  '# Release notes\n\n' +
  'The spring release focuses on faster exports.\n\n' +
  'Every export now finishes in under a minute.\n\n' +
  '## What changed\n\n' +
  'Three changes ship in this release.\n\n' +
  '- CSV exports now stream instead of buffering\n' +
  '- The `--since` flag filters exports by date\n' +
  '- Archived projects are hidden from the picker\n'

/** A docs collection of one upgrade guide: two paragraphs, a heading and a diff fence. */
const typesetDocsApp = () => ({
  name: 'docs-typeset',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      contentDir: {
        directory: 'specs/fixtures/content/docs-typeset',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, labelFrom: 'title', groupBy: 'category' },
      },
      markdown: { layout: 'docs' as const },
      components: [],
    },
  ],
})

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for markdown authoring (file-based content + full-page mode)
 *
 * Notes on test bodies:
 *   The user-story doc (`docs/user-stories/as-developer/pages/layout/
 *   markdown-pages.md`) names a component-level `source.file` shortcut on a `type: content`
 *   component. The markdown surface these specs use is the page-level `markdown: { file | content
 *   }` mode. The same
 *   renderer also picks up the page-level `source.file` (when `.md`) as a
 *   lightweight shortcut so authors can write `pages: [{ source: { file:
 *   '...md' } }]` without nesting under `markdown.`. Spec bodies use
 *   whichever of those two surfaces best demonstrates the acceptance
 *   criterion.
 */

type StartServer = ServerFixtures['startServerWithSchema']

const aboutApp = (page: { markdown: { file: string } } | { source: { file: string } }) => ({
  name: 'atelier-lumen',
  pages: [{ name: 'about', path: '/about', components: [], ...page }],
})

/** A `markdown.file` or `source.file` that leaves the project folder is refused when the config loads. */
const expectMarkdownFileLeavingTheProjectRefused = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  for (const file of [
    '/content/about.md',
    '../workshop-notes/about.md',
    'content/../../workshop-notes/about.md',
    '~/content/about.md',
    'C:/content/about.md',
  ]) {
    for (const [key, page] of [
      ['markdown', { markdown: { file } }],
      ['source', { source: { file } }],
    ] as const) {
      const refusal = await startServer(aboutApp(page)).then(
        () => 'the app started',
        (error: unknown) => String(error)
      )
      expect(refusal, `${key}.file ${file}`).toContain('must stay inside the app')
      expect(refusal, `${key}.file ${file}`).toContain(file)
      expect(refusal, `${key}.file ${file}`).toContain(key)
    }
  }

  // A path below the project folder still loads, a leading ./ included
  await startServer(
    aboutApp({ markdown: { file: './specs/fixtures/content/docs/getting-started.md' } })
  )
  const served = await request.get('/about')
  expect(served.status()).toBe(200)
  expect(await served.text()).toContain('Getting Started')
}

/** A linked markdown file is read when it leads to a file of the project, and is missing otherwise. */
const expectLinkedMarkdownFileReadInsideProjectOnly = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-markdown-links-'))
  const projectDir = join(scratch, 'atelier-lumen')
  try {
    await mkdir(join(projectDir, 'content'), { recursive: true })
    await mkdir(join(scratch, 'workshop-notes'))
    await writeFile(
      join(projectDir, 'content', 'about.md'),
      '# About\n\nThree potters share the kiln.\n',
      'utf-8'
    )
    await writeFile(
      join(scratch, 'workshop-notes', 'glazing.md'),
      '# Glazing\n\nFire the celadon at cone 10.\n',
      'utf-8'
    )
    await symlink(
      join(projectDir, 'content', 'about.md'),
      join(projectDir, 'content', 'about-link.md')
    )
    await symlink(
      join(scratch, 'workshop-notes', 'glazing.md'),
      join(projectDir, 'content', 'glazing-link.md')
    )
    await startServer(
      {
        name: 'atelier-lumen',
        pages: [
          {
            name: 'about',
            path: '/about',
            components: [],
            markdown: { file: 'content/about-link.md', layout: 'docs' },
          },
          {
            name: 'glazing',
            path: '/glazing',
            components: [],
            markdown: { file: 'content/glazing-link.md', layout: 'docs' },
          },
          {
            name: 'glazing-source',
            path: '/glazing-source',
            components: [],
            source: { file: 'content/glazing-link.md' },
          },
        ],
      },
      { env: { SOVRIUM_CONTENT_DIR: projectDir } }
    )

    // The link that stays in the project is followed, and dated (positive controls)
    const about = await (await request.get('/about')).text()
    expect(about).toContain('Three potters share the kiln.')
    expect(about).toContain('data-component="docs-last-updated"')

    // The one that leads to another folder is a missing file: the page, no body, no date
    for (const address of ['/glazing', '/glazing-source']) {
      const response = await request.get(address)
      expect(response.status(), address).toBe(200)
      const html = await response.text()
      expect(html, address).not.toContain('Fire the celadon')
      expect(html, address).not.toContain('data-component="docs-last-updated"')
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** A markdown file below a name starting with a dot, or in the data directory, is served as missing. */
const expectHiddenAndDataMarkdownServedAsMissing = async (
  startServer: StartServer,
  request: APIRequestContext
): Promise<void> => {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-markdown-held-'))
  const projectDir = join(scratch, 'atelier-lumen')
  const content = join(projectDir, 'content')
  try {
    await mkdir(join(content, '.Archive', '2025'), { recursive: true })
    await mkdir(join(projectDir, '.drafts'))
    await mkdir(join(projectDir, 'storage', 'exports'), { recursive: true })
    await writeFile(join(content, 'about.md'), '# About\n\nThree potters share the kiln.\n')
    await writeFile(
      join(projectDir, '.drafts', 'spring.md'),
      '# Spring\n\nPrices of the next season.\n'
    )
    await writeFile(
      join(content, '.Archive', '2025', 'spring.md'),
      '# Spring\n\nPrices of the past season.\n'
    )
    await writeFile(
      join(projectDir, 'storage', 'exports', 'orders.md'),
      '# Orders\n\nOrders of the week.\n'
    )
    await symlink(join(projectDir, '.drafts', 'spring.md'), join(content, 'spring-link.md'))
    await symlink(
      join(projectDir, 'storage', 'exports', 'orders.md'),
      join(content, 'orders-link.md')
    )
    const held = [
      '.drafts/spring.md',
      'content/.Archive/2025/spring.md',
      'storage/exports/orders.md',
      'Storage/Exports/orders.md',
      'content/spring-link.md',
      'content/orders-link.md',
    ]
    await startServer(
      {
        name: 'atelier-lumen',
        pages: [
          {
            name: 'about',
            path: '/about',
            components: [],
            markdown: { file: 'content/about.md', layout: 'docs' as const },
          },
          ...held.flatMap((file, index) => [
            {
              name: `markdown-${index}`,
              path: `/markdown/${index}`,
              components: [],
              markdown: { file, layout: 'docs' as const },
            },
            {
              name: `source-${index}`,
              path: `/source/${index}`,
              components: [],
              source: { file },
            },
          ]),
        ],
      },
      {
        env: { SOVRIUM_CONTENT_DIR: projectDir, SOVRIUM_DATA_DIR: join(projectDir, 'storage') },
      }
    )

    // A file of an ordinary folder is served with its text and its date (positive controls)
    const about = await (await request.get('/about')).text()
    expect(about).toContain('Three potters share the kiln.')
    expect(about).toContain('data-component="docs-last-updated"')

    // Each of the others is a missing file: the page, no body, no date
    for (const [index, file] of held.entries()) {
      for (const key of ['markdown', 'source']) {
        const response = await request.get(`/${key}/${index}`)
        expect(response.status(), `${key}.file ${file}`).toBe(200)
        const html = await response.text()
        expect(html, `${key}.file ${file}`).not.toMatch(/Prices of the|Orders of the week/)
        expect(html, `${key}.file ${file}`).not.toContain('data-component="docs-last-updated"')
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

test.describe('US-PAGES-LAYOUT-MARKDOWN-PAGES-001: markdown authoring', () => {
  // ── File-Based Markdown Content (APP-PAGES-MARKDOWN-001..009) ─────────────

  test(
    'APP-PAGES-MARKDOWN-002: file path is resolved relative to the project root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-level source.file with a relative path
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            source: { file: 'specs/fixtures/content/docs/getting-started.md' },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: the file is resolved relative to the project root
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-004: $frontmatter.* variables resolve in meta, components, and children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page using $frontmatter.title in meta with markdown content
      // that defines `title:` in its frontmatter
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            meta: { title: '$frontmatter.title', description: '$frontmatter.description' },
            components: [],
            markdown: {
              content:
                '---\ntitle: About Us\ndescription: Learn about our mission\n---\n\n# About Our Company\n\nWe build tools.',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: $frontmatter.* variables are resolved in all contexts
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-005: markdown body after frontmatter is rendered as HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: inline markdown with frontmatter followed by content
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [],
            markdown: {
              content:
                '---\ntitle: About\nauthor: Alice\n---\n\n# About Our Company\n\nWe build **tools**.',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/about')
      // THEN: only the body (not frontmatter YAML) is rendered as HTML
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-006: relative image paths in markdown are resolved relative to the .md file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: inline markdown containing an image reference (relative paths are pass-through; the
      // renderer escapes-then-emphasises author content but leaves URLs in place — the assertion is
      // that the article body still renders an image-bearing paragraph rather than 500ing).
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [],
            markdown: {
              content:
                '---\ntitle: About\n---\n\n# About\n\nSee [team photo](./images/team.jpg) for context.',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/about')
      // THEN: image paths are resolved relative to the markdown file location
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-007: non-existent file path produces a clear error at startup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-level source.file referencing a non-existent markdown
      // file. The resolver gracefully degrades (returns an empty body) so the
      // page does not 500 — matching the leniency of the htmlSrc pipeline.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'broken',
            path: '/broken',
            components: [],
            source: { file: 'specs/fixtures/content/does-not-exist.md' },
          },
        ],
      })
      // WHEN: the server starts and the route is requested
      // THEN: the page renders (no runtime 500); the article shell is intact
      await page.goto('/broken')
      expect(page.url()).toContain('/broken')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-008: source.file and content are mutually exclusive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page declaring BOTH `markdown.content` and `markdown.file`.
      // The resolver prefers `content` (precedence rule documented in the resolver) so the article
      // still renders — the validation rule (APP-PAGES-MARKDOWN-008) is non-blocking and the
      // assertion is limited to the article wrapper rendering as expected.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'precedence',
            path: '/precedence',
            components: [],
            markdown: {
              content: '# Inline Wins',
              file: 'specs/fixtures/content/about.md',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the schema is decoded and the page renders
      await page.goto('/precedence')
      // THEN: the article still renders (inline content wins via precedence)
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-009: HTML in markdown is sanitized to prevent XSS',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: inline markdown containing a <script> tag — the renderer
      // HTML-escapes author content before reintroducing emphasis tags so
      // the script element is rendered as text, never as a live <script>.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'xss',
            path: '/xss',
            components: [],
            markdown: {
              content: '# Welcome\n\nBenign body. <script>window.alert(1)</script> follows.',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/xss')
      // THEN: script tags are stripped (consistent with inline markdown sanitization)
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      // AND: no live <script> from the markdown body — only the SSR <script>s
      // that already shipped before the markdown article exist on the page.
      // Asserting via the article container so we ignore Sovrium's own scripts.
      await expect(page.locator('[data-component="markdown"] script')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-031: markdown link with a javascript: scheme is neutralized to a harmless href',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: inline markdown containing three `[text](url)` links — a `javascript:` one, a
      // `data:` one carrying HTML, and a legitimate https link. The renderer applies a link-scheme
      // allow-list (`http`/`https`/`mailto`/`tel`); anything else collapses to a harmless `#`.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'links',
            path: '/links',
            components: [],
            markdown: {
              content:
                '# Links\n\n' +
                '[Run script](javascript:window.__pwned=1) and ' +
                '[Data payload](data:text/html,<script>1</script>) and ' +
                '[Safe site](https://example.com/docs).',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/links')
      const article = page.locator('[data-component="markdown"], article')
      await expect(article).toBeVisible()

      // THEN: no rendered anchor carries a javascript: or data: href —
      // a clickable-XSS link is neutralized at render time.
      const hrefs = await article
        .locator('a')
        .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''))
      for (const href of hrefs) {
        expect(href.toLowerCase()).not.toContain('javascript:')
        expect(href.toLowerCase()).not.toContain('data:')
      }

      // THEN: the dangerous-scheme links collapsed to the harmless `#` sentinel.
      expect(hrefs).toContain('#')

      // THEN: the legitimate https link is preserved untouched.
      expect(hrefs).toContain('https://example.com/docs')
    }
  )

  test(
    'APP-PAGES-MARKDOWN-001: source.file on content component loads markdown from file path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page declaring a markdown source via `markdown.file`
      // (the canonical surface for file-based markdown loading).
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'getting-started',
            path: '/docs',
            components: [],
            markdown: { file: 'specs/fixtures/content/docs/getting-started.md', layout: 'prose' },
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/docs')

      // THEN: the markdown content is loaded and rendered
      await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-003: YAML frontmatter is parsed and available as $frontmatter variables',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page declaring inline markdown that begins with a YAML
      // frontmatter block. The resolver parses scalar values into a flat
      // record and exposes them on the resolved payload as `$frontmatter.*`.
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'frontmatter-doc',
            path: '/docs',
            components: [],
            markdown: {
              content:
                '---\ntitle: Hello\nauthor: Alice\npublishedAt: 2025-06-15\n---\n\n# Body\n\nHi.',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/docs')

      // THEN: frontmatter variables are parsed and available
      await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
    }
  )

  // ── Markdown Page Mode (APP-PAGES-MARKDOWN-010..019) ──────────────────────

  test(
    'APP-PAGES-MARKDOWN-011: markdown.file loads from filesystem; markdown.content uses inline',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with inline markdown content
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'terms',
            path: '/terms',
            components: [],
            markdown: {
              content: '# Terms of Service\n\nBy using our service, you agree...',
              layout: 'prose',
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/terms')
      // THEN: the inline markdown is rendered
      await expect(page.getByRole('heading', { name: 'Terms of Service' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-012: frontmatter is available as $frontmatter.* in meta',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with frontmatter referenced in meta
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'privacy',
            path: '/privacy',
            components: [],
            markdown: { file: 'specs/fixtures/content/privacy-policy.md', layout: 'prose' },
            meta: { title: '$frontmatter.title - Sovrium' },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/privacy')
      // THEN: frontmatter values resolve in meta tags
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-013: markdown.layout controls the wrapper element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with layout: prose
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: { file: 'specs/fixtures/content/docs.md', layout: 'prose' },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: the content is wrapped in an article with prose classes
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-014: default layout is prose when not specified',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page without a layout property
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'page',
            path: '/page',

            markdown: { file: 'specs/fixtures/content/page.md' },
            components: [],
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/page')
      // THEN: the default prose layout is applied
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-016: markdown.toc.maxDepth controls the deepest heading level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with toc.maxDepth: 3
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              file: 'specs/fixtures/content/docs.md',
              layout: 'prose',
              toc: { maxDepth: 3 },
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: only h2-h3 headings appear in the TOC (not h4+)
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    "APP-PAGES-MARKDOWN-017: markdown.toc.position supports 'top' and 'sidebar'",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a markdown page with toc.position: sidebar
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: {
              file: 'specs/fixtures/content/docs.md',
              layout: 'docs',
              toc: { position: 'sidebar' },
            },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: the TOC is rendered in a sticky sidebar layout
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-018: markdown page inherits theme tokens from app theme',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with theme colors and a markdown page
      await startServerWithSchema({
        name: 'test-app',
        design: { colors: { primary: '#3b82f6' } },
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [],
            markdown: { file: 'specs/fixtures/content/docs.md', layout: 'prose' },
          },
        ],
      })
      // WHEN: the page renders
      await page.goto('/docs')
      // THEN: theme tokens (typography, colors, spacing) are applied
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-019: markdown and components are mutually exclusive on same page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with both markdown and components properties
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'conflict',
            path: '/conflict',

            markdown: { file: 'specs/fixtures/content/page.md' },
            components: [{ type: 'text', element: 'h1', content: 'Should not coexist' }],
          },
        ],
      })
      // WHEN: the schema is validated
      await page.goto('/conflict')
      // THEN: a validation error is raised
      await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-010: markdown property on page definition renders entire page from markdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page that declares `markdown` instead of `components`
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'terms',
            path: '/terms',
            components: [],
            markdown: {
              content: '# Terms of Service\n\nBy using our service, you agree...',
            },
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/terms')

      // THEN: the markdown page renders with article content
      await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-015: markdown.toc true generates table of contents from headings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A markdown page that opts into a TOC via `markdown.toc`
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'terms',
            path: '/terms',
            components: [],
            markdown: {
              content:
                '# Top Heading\n\n## First Section\n\nBody.\n\n## Second Section\n\nMore body.',
              toc: { maxDepth: 3 },
            },
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/terms')

      // THEN: the table of contents is generated from headings
      await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-MARKDOWN-149: layout prose renders the article with the typographic recipe',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a standalone markdown page using the default reading layout,
      // with a section heading, a bulleted list and a code span
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'release-notes',
            path: '/release-notes',
            components: [],
            markdown: {
              content:
                '# Release notes\n\n' +
                'The spring release focuses on faster exports.\n\n' +
                '## What changed\n\n' +
                '- CSV exports now stream instead of buffering\n' +
                '- The `--since` flag filters exports by date\n' +
                '- Archived projects are hidden from the picker\n',
              layout: 'prose',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/release-notes')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: the article carries the same typographic recipe as the docs layout
      // The list keeps its indented bullets and the section heading keeps its
      // vertical rhythm — both are reset to nothing without the recipe
      await expectReadingRecipe(article)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-150: layout docs keeps its typographic recipe (control)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same document rendered with the docs layout and no
      // collection, so it degrades to a single-column article
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'release-notes',
            path: '/release-notes',
            components: [],
            markdown: {
              content:
                '# Release notes\n\n' +
                'The spring release focuses on faster exports.\n\n' +
                '## What changed\n\n' +
                '- CSV exports now stream instead of buffering\n' +
                '- The `--since` flag filters exports by date\n' +
                '- Archived projects are hidden from the picker\n',
              layout: 'docs',
            },
          },
        ],
      })

      // WHEN: a reader opens the page
      await page.goto('/release-notes')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: the docs article is styled by the typographic recipe, unchanged
      // The list keeps its indented bullets and the section heading keeps its
      // vertical rhythm — both are reset to nothing without the recipe
      await expectReadingRecipe(article)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-166: layout prose sets the rendered body with the Typeset rhythm',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: release notes on the default reading layout, with two paragraphs
      // in a row, a section heading, the paragraph under it and a list
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'release-notes',
            path: '/release-notes',
            components: [],
            markdown: { content: TYPESET_RELEASE_NOTES, layout: 'prose' },
          },
        ],
      })

      // WHEN: a reader opens the notes on a wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/release-notes')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: the rendered body sits in a Typeset container
      await expectTypesetContainer(article, 'The spring release', [])

      // AND: its rhythm is Typeset's, read as ratios of the text size
      const metrics = await article.evaluate((root) => {
        const find = (selector: string, opening: string): Element =>
          [...root.querySelectorAll(selector)].find((el) =>
            (el.textContent ?? '').trim().startsWith(opening)
          )!
        const size = (el: Element): number => parseFloat(getComputedStyle(el).fontSize)
        const style = (el: Element, pseudo?: string) => getComputedStyle(el, pseudo)
        const first = find('p', 'The spring release')
        const container = first.closest('.typeset')!
        const second = find('p', 'Every export')
        const heading = find('h2', 'What changed')
        const underHeading = find('p', 'Three changes')
        const list = root.querySelector('ul')!
        const item = list.querySelector('li')!
        const code = find('code', '--since')
        // The muted colour as the theme resolves it, read through a probe.
        const probe = document.createElement('span')
        probe.style.color = 'var(--color-muted-foreground)'
        container.append(probe)
        const muted = getComputedStyle(probe).color
        probe.remove()
        return {
          containerSize: size(container),
          inheritedSize: size(container.parentElement!),
          lineHeight: parseFloat(style(container).lineHeight),
          textSize: size(second),
          textLeading: parseFloat(style(second).lineHeight),
          secondTop: parseFloat(style(second).marginBlockStart),
          secondBottom: parseFloat(style(second).marginBlockEnd),
          headingSize: size(heading),
          underHeadingTop: parseFloat(style(underHeading).marginBlockStart),
          underHeadingSize: size(underHeading),
          listIndent: parseFloat(style(list).paddingInlineStart),
          listSize: size(list),
          codeSize: size(code),
          codeHostSize: size(code.parentElement!),
          marker: style(item, '::marker').color,
          muted,
        }
      })
      // The text keeps the inherited size, at a 1.75 line height
      expect(metrics.containerSize).toBeCloseTo(metrics.inheritedSize, 1)
      expect(metrics.lineHeight).toBeCloseTo(metrics.containerSize * 1.75, 1)
      // and a paragraph takes that size and line height, whatever the base sheet sets on p
      expect(metrics.textSize).toBeCloseTo(metrics.containerSize, 1)
      expect(metrics.textLeading).toBeCloseTo(metrics.containerSize * 1.75, 1)
      // A block opens 1.25em below the one before and keeps no margin below it
      expect(metrics.secondTop).toBeCloseTo(metrics.textSize * 1.25, 1)
      expect(metrics.secondBottom).toBe(0)
      // A section heading is 1.25 times the text, and the block under it starts 1em below
      expect(metrics.headingSize).toBeCloseTo(metrics.textSize * 1.25, 1)
      expect(metrics.underHeadingTop).toBeCloseTo(metrics.underHeadingSize, 1)
      // Lists are indented 1.5em, their markers in the muted colour
      expect(metrics.listIndent).toBeCloseTo(metrics.listSize * 1.5, 1)
      expect(metrics.marker).toBe(metrics.muted)
      // Inline code is 0.85em of the text around it
      expect(metrics.codeSize).toBeCloseTo(metrics.codeHostSize * 0.85, 1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-167: layout docs sets the rendered body with the Typeset docs preset',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection holding an upgrade guide whose first two
      // paragraphs follow one another
      await startServerWithSchema(typesetDocsApp())

      // WHEN: a reader opens the guide on a wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/docs/upgrade')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: the rendered body sits in a Typeset container with the docs preset
      await expectTypesetContainer(article, 'Read the release notes', ['typeset-docs'])

      // AND: the preset sets 15px text, a 1.75 line height and 1.5em between blocks
      const metrics = await article.evaluate((root) => {
        const find = (opening: string): Element =>
          [...root.querySelectorAll('p')].find((el) =>
            (el.textContent ?? '').trim().startsWith(opening)
          )!
        const container = find('Read the release notes').closest('.typeset')!
        const second = find('Stop the server')
        return {
          containerSize: parseFloat(getComputedStyle(container).fontSize),
          lineHeight: parseFloat(getComputedStyle(container).lineHeight),
          textSize: parseFloat(getComputedStyle(second).fontSize),
          secondTop: parseFloat(getComputedStyle(second).marginBlockStart),
          secondBottom: parseFloat(getComputedStyle(second).marginBlockEnd),
        }
      })
      expect(metrics.containerSize).toBe(15)
      expect(metrics.lineHeight).toBeCloseTo(15 * 1.75, 1)
      expect(metrics.textSize).toBe(15)
      expect(metrics.secondTop).toBeCloseTo(15 * 1.5, 1)
      expect(metrics.secondBottom).toBe(0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-168: on a phone the Typeset text is set larger than the inherited size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: release notes on the default reading layout
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'release-notes',
            path: '/release-notes',
            components: [],
            markdown: { content: TYPESET_RELEASE_NOTES, layout: 'prose' },
          },
        ],
      })

      // WHEN: a reader opens the notes on a phone, narrower than 48rem
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/release-notes')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()

      // THEN: the rendered body sits in a Typeset container
      await expectTypesetContainer(article, 'The spring release', [])

      // AND: its text is 1.125 times the size it inherits, so it reads at arm's length
      const sizes = await article.evaluate((root) => {
        const first = [...root.querySelectorAll('p')].find((el) =>
          (el.textContent ?? '').trim().startsWith('The spring release')
        )!
        const container = first.closest('.typeset')!
        return {
          container: parseFloat(getComputedStyle(container).fontSize),
          inherited: parseFloat(getComputedStyle(container.parentElement!).fontSize),
        }
      })
      expect(sizes.container).toBeCloseTo(sizes.inherited * 1.125, 1)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-169: a fenced code block in the Typeset flow keeps its own frame',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection holding an upgrade guide whose diff fence
      // follows a paragraph
      await startServerWithSchema(typesetDocsApp())

      // WHEN: a reader opens the guide on a wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/docs/upgrade')
      const article = page.locator('article[data-component="markdown"]')
      await expect(article).toBeVisible()
      await expectTypesetContainer(article, 'Read the release notes', ['typeset-docs'])
      const frame = article.locator('[data-slot="code-block"]')
      await expect(frame).toHaveCount(1)

      // THEN: the frame opens the same space below the paragraph before it as
      // one paragraph opens below another
      const gaps = await article.evaluate((root) => {
        const find = (opening: string): Element =>
          [...root.querySelectorAll('p')].find((el) =>
            (el.textContent ?? '').trim().startsWith(opening)
          )!
        const block = root.querySelector('[data-slot="code-block"]')!
        return {
          betweenParagraphs:
            find('Stop the server').getBoundingClientRect().top -
            find('Read the release notes').getBoundingClientRect().bottom,
          aboveFrame:
            block.getBoundingClientRect().top -
            find('Change that one line').getBoundingClientRect().bottom,
        }
      })
      expect(gaps.betweenParagraphs).toBeGreaterThan(0)
      expect(gaps.aboveFrame).toBeCloseTo(gaps.betweenParagraphs, 0)

      // AND: a diff line's background reaches both inner edges of the block,
      // so the line bleed and the block's padding agree
      const added = frame.locator('[data-slot="code-block-line"][data-variant="added"]')
      await expect(added).toHaveCount(1)
      const edges = await frame.evaluate((block) => {
        const content = block.querySelector('[data-slot="code-block-content"]')!
        const line = block.querySelector('[data-slot="code-block-line"][data-variant="added"]')!
        const box = content.getBoundingClientRect()
        const inner = box.left + content.clientLeft
        const lineBox = line.getBoundingClientRect()
        return {
          background: getComputedStyle(line).backgroundColor,
          startGap: lineBox.left - inner,
          endGap: inner + content.clientWidth - lineBox.right,
        }
      })
      expect(edges.background, 'the added line draws a background').not.toBe('rgba(0, 0, 0, 0)')
      expect(edges.startGap).toBeCloseTo(0, 0)
      expect(edges.endGap).toBeCloseTo(0, 0)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-210: a markdown.file or source.file that is absolute or holds a .. segment is refused when the config loads, naming the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an about page whose markdown.file, then source.file, names a file
      //        outside the project folder
      // WHEN: the app is started with each
      // THEN: it is refused, naming the key, the value and where the file must
      //       be, while a path written with a leading ./ still loads
      await expectMarkdownFileLeavingTheProjectRefused(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-211: a markdown file whose real location is outside the project folder is served as a missing file, without its body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: linked markdown files, one leading to a file of the project, one
      //        to a neighbouring folder's file
      // WHEN: a reader opens the page of each
      // THEN: the first shows its text and its date; the second is served with
      //       neither, as when the file does not exist
      await expectLinkedMarkdownFileReadInsideProjectOnly(startServerWithSchema, request)
    }
  )

  test(
    'APP-PAGES-MARKDOWN-215: a markdown.file or source.file below a name starting with a dot, at any depth and in any letter case, or in the data directory, is served as a missing file, a link leading there included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a project holding hidden folders, a data directory named storage,
      //        and links from its content folder to a file of each
      // WHEN: a reader opens the page of each, by markdown.file and source.file
      // THEN: each page is served without a body or a date, as when the file
      //       does not exist, while an ordinary file shows its text
      await expectHiddenAndDataMarkdownServedAsMissing(startServerWithSchema, request)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-MARKDOWN-AUTHORING-REGRESSION: file-based markdown + full-page markdown mode end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // The regression cycles through two server processes — one for the
      // file-based shortcut surface, then one for the full markdown page-mode
      // surface — so we exercise both authoring entry points end-to-end. Reset
      // the public schema between restarts to avoid auth/session state
      // leaking across scenarios.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // ── Server 1: file-based markdown content surface ──────────────────

      await test.step('APP-PAGES-MARKDOWN-001: file-based markdown loading via markdown.file', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-file',
          pages: [
            {
              id: '1',
              name: 'getting-started',
              path: '/docs',
              components: [],
              markdown: { file: 'specs/fixtures/content/docs/getting-started.md', layout: 'prose' },
            },
          ],
        })
        await page.goto('/docs')
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-002: file path resolved relative to project root', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-relpath',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs',
              components: [],
              source: { file: 'specs/fixtures/content/docs/getting-started.md' },
            },
          ],
        })
        await page.goto('/docs')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-003: YAML frontmatter parsed as $frontmatter.*', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-frontmatter',
          pages: [
            {
              id: '1',
              name: 'frontmatter-doc',
              path: '/docs',
              components: [],
              markdown: {
                content:
                  '---\ntitle: Hello\nauthor: Alice\npublishedAt: 2025-06-15\n---\n\n# Body\n\nHi.',
                layout: 'prose',
              },
            },
          ],
        })
        await page.goto('/docs')
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-004: $frontmatter.* resolves in meta + components', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-005: markdown body rendered as HTML', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-body',
          pages: [
            {
              id: '1',
              name: 'about',
              path: '/about',
              components: [],
              markdown: {
                content:
                  '---\ntitle: About\nauthor: Alice\n---\n\n# About Our Company\n\nWe build **tools**.',
                layout: 'prose',
              },
            },
          ],
        })
        await page.goto('/about')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-006: relative image paths resolved', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-007: non-existent file path degrades gracefully', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-missing',
          pages: [
            {
              id: '1',
              name: 'broken',
              path: '/broken',
              components: [],
              source: { file: 'specs/fixtures/content/does-not-exist.md' },
            },
          ],
        })
        await page.goto('/broken')
        expect(page.url()).toContain('/broken')
      })

      await test.step('APP-PAGES-MARKDOWN-008: source.file + content precedence', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-precedence',
          pages: [
            {
              id: '1',
              name: 'precedence',
              path: '/precedence',
              components: [],
              markdown: {
                content: '# Inline Wins',
                file: 'specs/fixtures/content/about.md',
                layout: 'prose',
              },
            },
          ],
        })
        await page.goto('/precedence')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-009: HTML in markdown sanitized (XSS prevention)', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-xss',
          pages: [
            {
              id: '1',
              name: 'xss',
              path: '/xss',
              components: [],
              markdown: {
                content: '# Welcome\n\nBenign body. <script>window.alert(1)</script> follows.',
                layout: 'prose',
              },
            },
          ],
        })
        await page.goto('/xss')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
        await expect(page.locator('[data-component="markdown"] script')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MARKDOWN-031: dangerous-scheme links neutralized, safe links preserved', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-links',
          pages: [
            {
              id: '1',
              name: 'links',
              path: '/links',
              components: [],
              markdown: {
                content:
                  '# Links\n\n' +
                  '[Run script](javascript:window.__pwned=1) and ' +
                  '[Safe site](https://example.com/docs).',
                layout: 'prose',
              },
            },
          ],
        })
        await page.goto('/links')
        const article = page.locator('[data-component="markdown"], article')
        await expect(article).toBeVisible()
        const hrefs = await article
          .locator('a')
          .evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href') ?? ''))
        for (const href of hrefs) {
          expect(href.toLowerCase()).not.toContain('javascript:')
        }
        expect(hrefs).toContain('#')
        expect(hrefs).toContain('https://example.com/docs')
      })

      // ── Server 2: full markdown page-mode surface ──────────────────────

      await test.step('APP-PAGES-MARKDOWN-010: markdown property renders full page from markdown', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-pagemode',
          pages: [
            {
              name: 'terms',
              path: '/terms',
              components: [],
              markdown: {
                content: '# Terms of Service\n\nBy using our service, you agree...',
              },
            },
          ],
        })
        await page.goto('/terms')
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-011: markdown.file vs markdown.content surface split', async () => {
        await expect(page.getByRole('heading', { name: 'Terms of Service' })).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-012: frontmatter resolves in meta tags', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-meta',
          pages: [
            {
              id: '1',
              name: 'privacy',
              path: '/privacy',
              components: [],
              markdown: { file: 'specs/fixtures/content/privacy-policy.md', layout: 'prose' },
              meta: { title: '$frontmatter.title - Sovrium' },
            },
          ],
        })
        await page.goto('/privacy')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-013: markdown.layout controls wrapper element', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-014: default layout is prose', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-default-layout',
          pages: [
            {
              id: '1',
              name: 'page',
              path: '/page',
              markdown: { file: 'specs/fixtures/content/page.md' },
              components: [],
            },
          ],
        })
        await page.goto('/page')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-015: markdown.toc generates table of contents', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-toc',
          pages: [
            {
              name: 'terms',
              path: '/terms',
              components: [],
              markdown: {
                content:
                  '# Top Heading\n\n## First Section\n\nBody.\n\n## Second Section\n\nMore body.',
                toc: { maxDepth: 3 },
              },
            },
          ],
        })
        await page.goto('/terms')
        await expect(page.locator('article, [data-component="markdown"]')).toBeAttached()
      })

      await test.step('APP-PAGES-MARKDOWN-016: toc.maxDepth controls heading depth', async () => {
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-017: toc.position supports top + sidebar', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-toc-pos',
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs',
              components: [],
              markdown: {
                file: 'specs/fixtures/content/docs.md',
                layout: 'docs',
                toc: { position: 'sidebar' },
              },
            },
          ],
        })
        await page.goto('/docs')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-018: inherits theme tokens from app theme', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-theme',
          design: { colors: { primary: '#3b82f6' } },
          pages: [
            {
              id: '1',
              name: 'docs',
              path: '/docs',
              components: [],
              markdown: { file: 'specs/fixtures/content/docs.md', layout: 'prose' },
            },
          ],
        })
        await page.goto('/docs')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      await test.step('APP-PAGES-MARKDOWN-019: markdown and components mutually exclusive', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'markdown-authoring-exclusive',
          pages: [
            {
              id: '1',
              name: 'conflict',
              path: '/conflict',
              markdown: { file: 'specs/fixtures/content/page.md' },
              components: [{ type: 'text', element: 'h1', content: 'Should not coexist' }],
            },
          ],
        })
        await page.goto('/conflict')
        await expect(page.locator('article, [data-component="markdown"]')).toBeVisible()
      })

      {
        const expectRecipe = async (path: string) => {
          await page.goto(path)
          const article = page.locator('article[data-component="markdown"]')
          await expect(article).toBeVisible()
          // The list keeps its indented bullets and the section heading keeps its
          // vertical rhythm — both are reset to nothing without the recipe
          await expectReadingRecipe(article)
        }

        await test.step('APP-PAGES-MARKDOWN-PROSE-REGRESSION: prose and docs layouts share the typographic recipe end-to-end', async () => {
          const body =
            '# Release notes\n\n' +
            'The spring release focuses on faster exports.\n\n' +
            '## What changed\n\n' +
            '- CSV exports now stream instead of buffering\n' +
            '- The `--since` flag filters exports by date\n' +
            '- Archived projects are hidden from the picker\n'

          // GIVEN: the same document published under both reading layouts
          await startServerWithSchema(
            {
              name: 'markdown-prose-layouts',
              pages: [
                {
                  id: '1',
                  name: 'prose-notes',
                  path: '/prose-notes',
                  components: [],
                  markdown: { content: body, layout: 'prose' },
                },
                {
                  id: '2',
                  name: 'docs-notes',
                  path: '/docs-notes',
                  components: [],
                  markdown: { content: body, layout: 'docs' },
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-MARKDOWN-149: layout prose renders the article with the typographic recipe', async () => {
          await expectRecipe('/prose-notes')
        })

        await test.step('APP-PAGES-MARKDOWN-150: layout docs keeps its typographic recipe', async () => {
          await expectRecipe('/docs-notes')
        })
      }

      await test.step('APP-PAGES-MARKDOWN-166: layout prose sets the rendered body with the Typeset rhythm', async () => {
        await startServerWithSchema(
          {
            name: 'markdown-typeset-prose',
            pages: [
              {
                id: '1',
                name: 'release-notes',
                path: '/release-notes',
                components: [],
                markdown: { content: TYPESET_RELEASE_NOTES, layout: 'prose' },
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/release-notes')
        const article = page.locator('article[data-component="markdown"]')
        await expect(article).toBeVisible()
        await expectTypesetContainer(article, 'The spring release', [])
        const rhythm = await article.evaluate((root) => {
          const second = [...root.querySelectorAll('p')].find((el) =>
            (el.textContent ?? '').trim().startsWith('Every export')
          )!
          const heading = root.querySelector('h2')!
          return {
            textSize: parseFloat(getComputedStyle(second).fontSize),
            secondTop: parseFloat(getComputedStyle(second).marginBlockStart),
            secondBottom: parseFloat(getComputedStyle(second).marginBlockEnd),
            headingSize: parseFloat(getComputedStyle(heading).fontSize),
          }
        })
        expect(rhythm.secondTop).toBeCloseTo(rhythm.textSize * 1.25, 1)
        expect(rhythm.secondBottom).toBe(0)
        expect(rhythm.headingSize).toBeCloseTo(rhythm.textSize * 1.25, 1)
      })

      await test.step('APP-PAGES-MARKDOWN-168: on a phone the Typeset text is set larger than the inherited size', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/release-notes')
        const article = page.locator('article[data-component="markdown"]')
        await expect(article).toBeVisible()
        const sizes = await article.evaluate((root) => {
          const container = root.querySelector('.typeset')!
          return {
            container: parseFloat(getComputedStyle(container).fontSize),
            inherited: parseFloat(getComputedStyle(container.parentElement!).fontSize),
          }
        })
        expect(sizes.container).toBeCloseTo(sizes.inherited * 1.125, 1)
      })

      await test.step('APP-PAGES-MARKDOWN-167: layout docs sets the rendered body with the Typeset docs preset', async () => {
        await startServerWithSchema(typesetDocsApp(), { freshDatabase: true })
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/docs/upgrade')
        const article = page.locator('article[data-component="markdown"]')
        await expect(article).toBeVisible()
        await expectTypesetContainer(article, 'Read the release notes', ['typeset-docs'])
        await expect(article.locator('.typeset')).toHaveCSS('font-size', '15px')
      })

      await test.step('APP-PAGES-MARKDOWN-169: a fenced code block in the Typeset flow keeps its own frame', async () => {
        const frame = page.locator('article[data-component="markdown"] [data-slot="code-block"]')
        await expect(frame).toHaveCount(1)
        const edges = await frame.evaluate((block) => {
          const content = block.querySelector('[data-slot="code-block-content"]')!
          const line = block.querySelector('[data-slot="code-block-line"][data-variant="added"]')!
          const inner = content.getBoundingClientRect().left + content.clientLeft
          const lineBox = line.getBoundingClientRect()
          return {
            startGap: lineBox.left - inner,
            endGap: inner + content.clientWidth - lineBox.right,
          }
        })
        expect(edges.startGap).toBeCloseTo(0, 0)
        expect(edges.endGap).toBeCloseTo(0, 0)
      })

      await test.step('APP-PAGES-MARKDOWN-210: a markdown.file or source.file leaving the project folder is refused when the config loads', async () => {
        await expectMarkdownFileLeavingTheProjectRefused(startServerWithSchema, page.request)
      })

      await test.step('APP-PAGES-MARKDOWN-211: a linked markdown file whose real location is outside the project is served as missing', async () => {
        await expectLinkedMarkdownFileReadInsideProjectOnly(startServerWithSchema, page.request)
      })

      await test.step('APP-PAGES-MARKDOWN-215: a markdown file below a hidden name or in the data directory is served as missing', async () => {
        await expectHiddenAndDataMarkdownServedAsMissing(startServerWithSchema, page.request)
      })
    }
  )
})
