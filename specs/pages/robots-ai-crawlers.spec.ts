/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the AI crawler policy in `/robots.txt`
 *
 * Source: docs/user-stories/as-developer/pages/robots-ai-crawlers.md
 *
 * The policy is a fixed default with no option (DEC-285).
 */

const RETRIEVAL_AGENTS = ['OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot', 'Meta-WebIndexer']

const TRAINING_AGENTS = [
  'GPTBot',
  'ClaudeBot',
  'Google-Extended',
  'Applebot-Extended',
  'Meta-ExternalAgent',
  'CCBot',
  'Bytespider',
]

/**
 * A consultancy's public site: a services page, and an internal preview under
 * the reserved `/_` prefix whose `Disallow` line must survive the new groups.
 */
const CONSULTANCY_APP = {
  name: 'northwind-consulting',
  pages: [
    {
      id: '1',
      name: 'services',
      path: '/services',
      meta: { title: 'Services', description: 'Data audits and migrations for small teams' },
      components: [{ type: 'text', element: 'h1', content: 'Services' }],
    },
    {
      id: '2',
      name: 'preview',
      path: '/_preview',
      components: [{ type: 'text', element: 'h1', content: 'Internal preview' }],
    },
  ],
} as const

/**
 * The robots.txt groups: each is the list of `User-agent` names that open it,
 * plus the rule lines that follow until the next blank line.
 */
const parseGroups = (
  robots: string
): readonly { readonly agents: readonly string[]; readonly rules: readonly string[] }[] =>
  robots
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').map((line) => line.trim()))
    .filter((lines) => lines.some((line) => line.startsWith('User-agent:')))
    .map((lines) => ({
      agents: lines
        .filter((line) => line.startsWith('User-agent:'))
        .map((line) => line.slice('User-agent:'.length).trim()),
      rules: lines.filter((line) => line.length > 0 && !line.startsWith('User-agent:')),
    }))

const groupFor = (robots: string, agent: string) =>
  parseGroups(robots).find((group) => group.agents.includes(agent))

test.describe('US-PAGES-ROBOTS-AI-CRAWLERS: AI Crawler Policy', () => {
  test(
    'APP-PAGES-ROBOTS-AI-001: robots.txt contains one group naming OAI-SearchBot, Claude-SearchBot, PerplexityBot and Meta-WebIndexer whose only rule is Allow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the consultancy site with the default crawl policy
      await startServerWithSchema(CONSULTANCY_APP)

      // WHEN: an assistant's crawler reads the policy
      const robots = await (await request.get('/robots.txt')).text()

      // THEN: the four retrieval crawlers share one group whose only rule is Allow: /
      const group = groupFor(robots, 'OAI-SearchBot')
      expect(group?.agents).toEqual(RETRIEVAL_AGENTS)
      expect(group?.rules).toEqual(['Allow: /'])
    }
  )

  test(
    'APP-PAGES-ROBOTS-AI-002: robots.txt contains one group naming GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, Meta-ExternalAgent, CCBot and Bytespider whose only rule is Disallow',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same site
      await startServerWithSchema(CONSULTANCY_APP)

      // WHEN: a training crawler reads the policy
      const robots = await (await request.get('/robots.txt')).text()

      // THEN: the seven training tokens share one group whose only rule is Disallow: /
      const group = groupFor(robots, 'GPTBot')
      expect(group?.agents).toEqual(TRAINING_AGENTS)
      expect(group?.rules).toEqual(['Disallow: /'])

      // AND: no retrieval crawler is caught by it
      for (const agent of RETRIEVAL_AGENTS) {
        expect(group?.agents).not.toContain(agent)
      }
    }
  )

  test(
    'APP-PAGES-ROBOTS-AI-003: the catch-all group states the content signal and still allows /',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same site
      await startServerWithSchema(CONSULTANCY_APP)

      // WHEN: any other crawler reads the policy
      const robots = await (await request.get('/robots.txt')).text()

      // THEN: the `*` group carries the advisory signal and keeps the site open
      const group = groupFor(robots, '*')
      expect(group?.rules).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no')
      expect(group?.rules).toContain('Allow: /')
    }
  )

  test(
    'APP-PAGES-ROBOTS-AI-004: the catch-all group keeps its /_ Disallow and the file ends with the absolute sitemap',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the same site, with an internal preview page
      await startServerWithSchema(CONSULTANCY_APP)

      // WHEN: a search engine reads the policy
      const robots = await (await request.get('/robots.txt')).text()

      // THEN: the AI groups exist (the positive control)…
      expect(groupFor(robots, 'GPTBot')).toBeDefined()
      // …and the ordinary rules stand for everyone else
      expect(groupFor(robots, '*')?.rules).toContain('Disallow: /_preview')
      expect(robots.trim().split('\n').at(-1)).toMatch(/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/)
    }
  )

  test(
    'APP-PAGES-ROBOTS-AI-005: sovrium build writes the same crawler groups into robots.txt',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: the site, built for a static host with robots.txt generation on
      const outputDir = await generateStaticSite(CONSULTANCY_APP, {
        baseUrl: 'https://northwind.example.com',
        generateRobotsTxt: true,
        generateSitemap: true,
      })

      // WHEN: the written policy is read
      const robots = await readFile(join(outputDir, 'robots.txt'), 'utf-8')

      // THEN: it carries the same three groups as the served one
      expect(groupFor(robots, 'OAI-SearchBot')?.rules).toEqual(['Allow: /'])
      expect(groupFor(robots, 'GPTBot')?.rules).toEqual(['Disallow: /'])
      expect(groupFor(robots, '*')?.rules).toContain(
        'Content-Signal: search=yes, ai-input=yes, ai-train=no'
      )
      expect(robots).toContain('Sitemap: https://northwind.example.com/sitemap.xml')
    }
  )

  test(
    'APP-PAGES-ROBOTS-AI-CRAWLERS-REGRESSION: assistants may read the site, training crawlers are asked to stay away, and search is untouched',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, generateStaticSite, request }) => {
      await startServerWithSchema(CONSULTANCY_APP)
      const robots = await (await request.get('/robots.txt')).text()

      await test.step('APP-PAGES-ROBOTS-AI-001: retrieval crawlers are allowed', async () => {
        expect(groupFor(robots, 'Claude-SearchBot')?.rules).toEqual(['Allow: /'])
      })

      await test.step('APP-PAGES-ROBOTS-AI-002: training crawlers are disallowed', async () => {
        expect(groupFor(robots, 'CCBot')?.rules).toEqual(['Disallow: /'])
      })

      await test.step('APP-PAGES-ROBOTS-AI-003: the catch-all states the content signal', async () => {
        expect(groupFor(robots, '*')?.rules).toContain(
          'Content-Signal: search=yes, ai-input=yes, ai-train=no'
        )
      })

      await test.step('APP-PAGES-ROBOTS-AI-004: search rules and the sitemap line are unchanged', async () => {
        expect(groupFor(robots, '*')?.rules).toContain('Disallow: /_preview')
        expect(robots).toMatch(/^Sitemap: https?:\/\/[^\s]+\/sitemap\.xml$/m)
      })

      await test.step('APP-PAGES-ROBOTS-AI-005: the build writes the same policy', async () => {
        const outputDir = await generateStaticSite(CONSULTANCY_APP, {
          baseUrl: 'https://northwind.example.com',
          generateRobotsTxt: true,
        })
        const built = await readFile(join(outputDir, 'robots.txt'), 'utf-8')
        expect(groupFor(built, 'Bytespider')?.rules).toEqual(['Disallow: /'])
      })
    }
  )
})
