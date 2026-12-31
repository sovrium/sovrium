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
 * E2E Tests for /llms.txt + /llms-full.txt generation
 *
 * User Story: US-PAGES-LLMS-TXT-GENERATION-001
 * Source: src/application/use-cases/server/static-content-generators.ts
 *
 * These tests lock the llmstxt.org structure (H1 title, blockquote description, H2 sections grouped
 * by nav.groupBy, `- [title](url): desc` bullets) and the full-text concatenation contract.
 *
 * contentDir.index (APP-PAGES-LLMS-009, DEC-055): when a collection declares `index`, the index
 * article's bullet deep-links the collection BASE PATH (its single canonical URL) instead of the
 * slugged URL; non-index entries keep their slugged URLs. Uses the dedicated
 * `specs/fixtures/content/docs-index/` collection.
 *
 * Access scoping (APP-PAGES-LLMS-017..019): both documents are public, so a collection whose
 * `access` keeps visitors out must contribute nothing to them. Covered by the split
 * APP-PAGES-LLMS-ACCESS-REGRESSION.
 */

const DOCS_LLMS_APP = {
  name: 'llms-generation-app',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename' as const,
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
} as const

/**
 * A consultancy knowledge base: public product docs beside a staff handbook
 * that requires signing in and a leadership handbook restricted to admins
 * (APP-PAGES-LLMS-017..019). Titles and body sentences are distinctive so each
 * document can be searched for them.
 */
const KNOWLEDGE_BASE_APP = {
  name: 'meridian-knowledge-base',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' },
    },
    {
      id: '2',
      name: 'handbook',
      path: '/handbook/:slug',
      access: 'authenticated',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/handbook-internal',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' },
    },
    {
      id: '3',
      name: 'leadership',
      path: '/leadership/:slug',
      access: ['admin'],
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/handbook-leadership',
        slugFrom: 'filename',
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' },
    },
  ],
} as const

/** Both agent documents, fetched anonymously (the way an agent reads them). */
const readLlmsDocuments = async (
  page: Page
): Promise<{ readonly index: string; readonly full: string }> => {
  const index = await page.request.get('/llms.txt')
  const full = await page.request.get('/llms-full.txt')
  expect(index.status()).toBe(200)
  expect(full.status()).toBe(200)
  return { index: await index.text(), full: await full.text() }
}

/**
 * Bodies for the criteria listed below, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runLlms009 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection whose `index` names the introduction article
  // (grouped by category; introduction / installation / configuration)
  await startServerWithSchema({
    name: 'llms-index-canonical',
    pages: [
      {
        id: '1',
        name: 'docs',
        path: '/docs/:slug',
        components: [],
        contentDir: {
          directory: 'specs/fixtures/content/docs-index',
          slugFrom: 'filename',
          index: 'introduction',
          sort: { field: 'order', direction: 'asc' },
          nav: { enabled: true, groupBy: 'category' },
        },
        markdown: { layout: 'docs' },
      },
    ],
  })

  // WHEN: /llms.txt is requested
  const response = await page.goto('/llms.txt')
  const body = (await response?.text()) ?? ''

  // THEN: the index article's PRECISE bullet deep-links the base path —
  // its single canonical URL (`](/docs)` cannot be satisfied by the
  // slugged `](/docs/introduction)` form)
  expect(response?.status()).toBe(200)
  expect(body).toContain('- [Introduction](/docs)')
  expect(body).not.toContain('(/docs/introduction)')

  // AND: non-index entries keep their slugged URLs
  expect(body).toContain('- [Installation](/docs/installation)')
}

/**
 * APP-PAGES-LLMS-021: a section heading is its group's `nav.groupLabels` label,
 * and only an unlabelled key is humanized.
 */
const expectLlms021 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a docs collection grouped by category whose sidebar labels the
  // "Intro" group "First steps" and leaves "Guides" unlabelled
  await startServerWithSchema({
    name: 'llms-group-labels',
    pages: [
      {
        ...DOCS_LLMS_APP.pages[0],
        contentDir: {
          ...DOCS_LLMS_APP.pages[0].contentDir,
          nav: { enabled: true, groupBy: 'category', groupLabels: { Intro: 'First steps' } },
        },
      },
    ],
  })

  // WHEN: /llms.txt is requested
  const response = await page.goto('/llms.txt')
  const body = (await response?.text()) ?? ''

  // THEN: the labelled group is headed by the label the sidebar shows…
  expect(response?.status()).toBe(200)
  expect(body).toMatch(/^## First steps$/m)
  expect(body).not.toMatch(/^## Intro$/m)
  // …its article is still listed under it…
  expect(body).toContain('- [Getting Started](/docs/getting-started)')
  // …and the unlabelled group keeps its humanized key
  expect(body).toMatch(/^## Guides$/m)
}

test.describe('US-PAGES-LLMS-TXT-GENERATION-001: llms txt generation', () => {
  test(
    'APP-PAGES-LLMS-001: /llms.txt leads with an H1 site title and a blockquote description',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with content-directory docs pages
      await startServerWithSchema(DOCS_LLMS_APP)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: it opens with an H1 title followed by a blockquote description
      expect(response?.status()).toBe(200)
      expect(body).toMatch(/^# .+/m)
      expect(body).toMatch(/^> .+/m)
    }
  )

  test(
    'APP-PAGES-LLMS-002: /llms.txt groups pages into H2 sections by contentDir.nav.groupBy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: docs pages grouped by their "category" frontmatter
      await startServerWithSchema(DOCS_LLMS_APP)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: each category surfaces as an H2 section
      expect(body).toMatch(/^## Intro/m)
      expect(body).toMatch(/^## Guides/m)
    }
  )

  test(
    'APP-PAGES-LLMS-003: each page is a - [title](url): description bullet under its section',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: docs pages with frontmatter titles
      await startServerWithSchema(DOCS_LLMS_APP)

      // WHEN: /llms.txt is requested
      const response = await page.goto('/llms.txt')
      const body = (await response?.text()) ?? ''

      // THEN: each page is a markdown link bullet to its resolved URL
      expect(body).toContain('- [Getting Started](/docs/getting-started)')
    }
  )

  test(
    'APP-PAGES-LLMS-004: /llms-full.txt concatenates the markdown body of each page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: docs pages with markdown bodies
      await startServerWithSchema(DOCS_LLMS_APP)

      // WHEN: /llms-full.txt is requested
      const response = await page.goto('/llms-full.txt')
      const body = (await response?.text()) ?? ''

      // THEN: it contains the full markdown body of the pages
      expect(response?.status()).toBe(200)
      expect(body).toContain('# Getting Started')
    }
  )

  test(
    'APP-PAGES-LLMS-009: /llms.txt deep-links an index-bearing collection index entry at the base path',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection whose `index` names the introduction article
      // WHEN: /llms.txt is requested
      // THEN: the index article's PRECISE bullet deep-links the base path —
      await runLlms009({ startServerWithSchema, page })
      // The workflow ends with the generated index still listing the page.
      expect(await (await page.goto('/llms.txt'))?.text()).toContain('/docs/installation')
    }
  )

  test(
    'APP-PAGES-LLMS-017: a collection that requires signing in is left out of llms.txt and llms-full.txt',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a knowledge base whose staff handbook requires a session
      await startServerWithSchema(KNOWLEDGE_BASE_APP)

      // WHEN: an agent reads both documents without signing in
      const { index, full } = await readLlmsDocuments(page)

      // THEN: no handbook article is listed in the index
      expect(index).not.toContain('On-call Escalation Roster')
      expect(index).not.toContain('Travel Expense Limits')
      expect(index).not.toContain('/handbook/')

      // AND: no handbook body is concatenated into the full document
      expect(full).not.toContain('page the duty engineer')
      expect(full).not.toContain('Hotel nights are reimbursed')
    }
  )

  test(
    'APP-PAGES-LLMS-018: a public collection is still listed and concatenated beside a gated one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same knowledge base, whose product docs are public
      await startServerWithSchema(KNOWLEDGE_BASE_APP)

      // WHEN: an agent reads both documents without signing in
      const { index, full } = await readLlmsDocuments(page)

      // THEN: the public articles are listed with their URLs
      expect(index).toContain('- [Getting Started](/docs/getting-started)')
      expect(index).toMatch(/^## Intro/m)

      // AND: their bodies are concatenated
      expect(full).toContain('Welcome to the documentation.')
    }
  )

  test(
    'APP-PAGES-LLMS-019: a collection restricted to a role is left out of both documents too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a knowledge base whose leadership handbook is restricted to admins
      await startServerWithSchema(KNOWLEDGE_BASE_APP)

      // WHEN: an agent reads both documents without signing in
      const { index, full } = await readLlmsDocuments(page)

      // THEN: the leadership article is neither listed nor concatenated
      expect(index).not.toContain('Salary Bands 2026')
      expect(index).not.toContain('/leadership/')
      expect(full).not.toContain('Senior consultants sit between')
    }
  )

  test(
    'APP-PAGES-LLMS-021: /llms.txt heads each section with its contentDir.nav.groupLabels label, and humanizes only an unlabelled key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a docs collection labelling its "Intro" group "First steps" and not "Guides"
      // WHEN: /llms.txt is requested
      // THEN: the labelled group carries its label, the unlabelled one its humanized key
      await expectLlms021({ startServerWithSchema, page })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LLMS-GENERATION-REGRESSION: valid llmstxt.org-structured /llms.txt and full /llms-full.txt',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(DOCS_LLMS_APP)

      await test.step('APP-PAGES-LLMS-001: H1 title + blockquote description', async () => {
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toMatch(/^# .+/m)
        expect(body).toMatch(/^> .+/m)
      })

      await test.step('APP-PAGES-LLMS-002: H2 sections by groupBy', async () => {
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toMatch(/^## Intro/m)
      })

      await test.step('APP-PAGES-LLMS-003: page bullets with resolved URLs', async () => {
        const body = (await (await page.goto('/llms.txt'))?.text()) ?? ''
        expect(body).toContain('- [Getting Started](/docs/getting-started)')
      })

      await test.step('APP-PAGES-LLMS-004: /llms-full.txt concatenates bodies', async () => {
        const body = (await (await page.goto('/llms-full.txt'))?.text()) ?? ''
        expect(body).toContain('# Getting Started')
      })

      // contentDir.index (DEC-055)

      await test.step('APP-PAGES-LLMS-009: llms.txt deep-links the collection base path, not its index file', async () => {
        await runLlms009({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-021: sections headed by their nav.groupLabels label', async () => {
        await expectLlms021({ startServerWithSchema, page })
      })

      {
        const { index, full } =
          await test.step('APP-PAGES-LLMS-ACCESS-REGRESSION: a docs site with a gated handbook publishes only public articles', async () => {
            await startServerWithSchema(KNOWLEDGE_BASE_APP, { freshDatabase: true })
            const { index, full } = await readLlmsDocuments(page)

            return { index, full }
          })

        await test.step('APP-PAGES-LLMS-017: session-gated handbook left out', async () => {
          expect(index).not.toContain('On-call Escalation Roster')
          expect(index).not.toContain('/handbook/')
          expect(full).not.toContain('page the duty engineer')
        })

        await test.step('APP-PAGES-LLMS-018: public docs still listed and concatenated', async () => {
          expect(index).toContain('- [Getting Started](/docs/getting-started)')
          expect(full).toContain('Welcome to the documentation.')
        })

        await test.step('APP-PAGES-LLMS-019: role-restricted handbook left out', async () => {
          expect(index).not.toContain('Salary Bands 2026')
          expect(full).not.toContain('Senior consultants sit between')
        })
      }
    }
  )
})
