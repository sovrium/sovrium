/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the AI Drafts Page Action
 *
 * User Story: US-AI-CHAT-AI-DRAFTS
 * Schema: src/domain/models/app/pages/components/action-ai.ts (`openAiDrafts`)
 * API Schema: src/domain/models/api/ai/drafts.ts (`POST /api/ai/drafts`)
 *
 * A bakery's blog: a page button asks the `copywriter` agent to draft posts;
 * the person reviews the drafts and creates the ones she keeps herself.
 */

test.use({ serverMode: 'inprocess' })

/** What the model answers for two spring posts: a JSON array of drafts. */
const SPRING_POSTS = JSON.stringify([
  {
    title: 'Spring opening hours',
    summary: 'From March we open at 7 am, Tuesday to Sunday.',
    reading_minutes: 2,
  },
  {
    title: 'Our new rye loaf',
    summary: 'A dark rye with sunflower seeds, baked every Friday.',
    reading_minutes: 3,
  },
])

/** The bakery's blog; `perMemberTokens` gives the agent an allowance per member. */
const bakeryBlog = (
  options: {
    readonly auth?: boolean
    readonly fields?: readonly string[]
    readonly agentTables?: readonly string[]
    readonly perMemberTokens?: number
    readonly agentEnabled?: boolean
  } = {}
) => ({
  name: 'bakery-blog',
  ...(options.auth === false
    ? {}
    : { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }),
  tables: [
    {
      id: 1,
      name: 'blog_posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'summary', type: 'long-text' as const },
        { id: 3, name: 'reading_minutes', type: 'integer' as const },
        { id: 4, name: 'featured', type: 'checkbox' as const },
        { id: 5, name: 'author', type: 'user' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'] as const,
        create: ['admin', 'member'] as const,
        fields: [{ field: 'featured', write: ['admin'] as const }],
      },
    },
    {
      id: 2,
      name: 'recipes',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
  ],
  agents: [
    {
      name: 'copywriter',
      role: 'member',
      systemPrompt: 'You write short, warm posts for a neighbourhood bakery.',
      ...(options.agentEnabled === false && { enabled: false }),
      tools: {
        tables: [...(options.agentTables ?? ['blog_posts'])],
        actions: ['record.read' as const, 'record.create' as const],
      },
      ...(options.perMemberTokens === undefined
        ? {}
        : { limits: { perMember: { tokens: options.perMemberTokens } } }),
    },
  ],
  pages: [
    {
      name: 'posts',
      path: '/posts',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Blog posts' },
        {
          type: 'button' as const,
          content: 'Draft posts with AI',
          action: {
            action: 'openAiDrafts' as const,
            table: 'blog_posts',
            agent: 'copywriter',
            fields: [...(options.fields ?? ['title', 'summary', 'reading_minutes'])],
            maxCount: 3,
          },
        },
      ],
    },
  ],
})

/** Ask the copywriter for drafts; answers the status and the body. */
async function draft(
  request: APIRequestContext,
  body: Readonly<Record<string, unknown>> = {}
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const response = await request.post('/api/ai/drafts', {
    data: {
      table: 'blog_posts',
      agent: 'copywriter',
      prompt: 'Two posts for the spring',
      count: 2,
      ...body,
    },
  })
  const text = await response.text()
  return {
    status: response.status(),
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
  }
}

/** Validate `config` with the CLI; answer its exit code and everything it printed. */
async function validated(
  config: unknown
): Promise<{ readonly code: number | null; readonly said: string }> {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const run = await captureCliCommand('validate', [path])
    return { code: run.exitCode, said: `${run.stdout}\n${run.stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

test.describe('US-AI-CHAT-AI-DRAFTS: Records drafted by AI from a page button, created by a person', () => {
  test(
    'APP-AI-CHAT-AI-DRAFTS-001: A writer asks the agent for two posts from the page button, reviews the drafts, and creates them, and nothing is written before she does',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery, ai }) => {
      // GIVEN: the blog, a model answering two spring posts, and a member signed in
      await startServerWithSchema(bakeryBlog())
      await ai.seedResponse('spring', SPRING_POSTS)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      // WHEN: she opens the drafts dialog, asks for two spring posts and drafts them
      await page.goto('/posts')
      await page.getByRole('button', { name: 'Draft posts with AI' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('What to write').fill('Two posts for the spring')
      await dialog.getByLabel('How many').fill('2')
      await dialog.getByRole('button', { name: 'Draft' }).click()

      // THEN: both drafts are shown, and no record exists yet
      await expect(dialog.getByText('Spring opening hours')).toBeVisible()
      await expect(dialog.getByText('Our new rye loaf')).toBeVisible()
      const before = await executeQuery('SELECT COUNT(*)::int AS count FROM blog_posts')
      expect(Number(before.rows[0]?.count)).toBe(0)

      // WHEN: she creates them
      await dialog.getByRole('button', { name: 'Create records' }).click()

      // THEN: the two posts exist, with the values of their drafts
      await expect(dialog).toBeHidden()
      const rows = await executeQuery(
        'SELECT title, summary, reading_minutes FROM blog_posts ORDER BY title'
      )
      expect(rows.rows).toEqual([
        {
          title: 'Our new rye loaf',
          summary: 'A dark rye with sunflower seeds, baked every Friday.',
          reading_minutes: 3,
        },
        {
          title: 'Spring opening hours',
          summary: 'From March we open at 7 am, Tuesday to Sunday.',
          reading_minutes: 2,
        },
      ])
    }
  )

  test(
    "APP-AI-CHAT-AI-DRAFTS-002: The drafts route answers the drafts holding only the action's fields, each value checked against its field, and writes no record",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery, ai }) => {
      // GIVEN: the blog, and a model whose second draft adds a field the action does not
      // name and gives a reading time that is not a number
      await startServerWithSchema(bakeryBlog())
      await ai.seedResponse(
        'spring',
        JSON.stringify([
          {
            title: 'Spring opening hours',
            summary: 'From March we open at 7 am.',
            reading_minutes: 2,
          },
          { title: 'Our new rye loaf', reading_minutes: 'three', featured: true },
        ])
      )
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      // WHEN: she asks for two drafts
      const answer = await draft(request)

      // THEN: two drafts come back: the unnamed field and the refused value are left out
      expect(answer.status).toBe(200)
      expect(answer.body).toEqual({
        agent: 'copywriter',
        drafts: [
          {
            fields: {
              title: 'Spring opening hours',
              summary: 'From March we open at 7 am.',
              reading_minutes: 2,
            },
          },
          { fields: { title: 'Our new rye loaf' } },
        ],
      })

      // AND: nothing was written
      const count = await executeQuery('SELECT COUNT(*)::int AS count FROM blog_posts')
      expect(Number(count.rows[0]?.count)).toBe(0)
    }
  )

  test(
    'APP-AI-CHAT-AI-DRAFTS-003: Without a session the drafts route answers 401, and it answers 404 to an account that may not create records of the table and to a table and agent no page button declares',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: the blog and its model answer
      await startServerWithSchema(bakeryBlog())
      await ai.seedResponse('spring', SPRING_POSTS)

      // WHEN: a caller with no session asks
      // THEN: she is answered 401
      expect((await draft(request)).status).toBe(401)

      // WHEN: a viewer, who reads posts but may not create them, asks
      // THEN: she is answered 404
      await createAuthenticatedViewer({ email: 'leo.viewer@bakery.example' })
      expect((await draft(request)).status).toBe(404)

      // WHEN: a member asks for recipes, which no button declares
      // THEN: she is answered 404
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })
      expect((await draft(request, { table: 'recipes' })).status).toBe(404)

      // AND: the model was never asked
      expect(await ai.getChatRequests()).toHaveLength(0)

      // AND: the pair the page declares is answered (control)
      expect((await draft(request)).status).toBe(200)
    }
  )

  test(
    "APP-AI-CHAT-AI-DRAFTS-004: A count outside 1 to the action's maxCount, an empty prompt and a prompt over 2,000 characters are answered 400 before the model is asked",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, ai }) => {
      // GIVEN: the blog, whose button allows three drafts at most, and a member
      await startServerWithSchema(bakeryBlog())
      await ai.seedResponse('spring', SPRING_POSTS)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      // WHEN: she asks for four drafts, none, from an empty prompt and from a long one
      // THEN: each is refused with 400
      expect((await draft(request, { count: 4 })).status).toBe(400)
      expect((await draft(request, { count: 0 })).status).toBe(400)
      expect((await draft(request, { prompt: '' })).status).toBe(400)
      expect((await draft(request, { prompt: 'p'.repeat(2001) })).status).toBe(400)

      // AND: the model was never asked
      expect(await ai.getChatRequests()).toHaveLength(0)

      // AND: three drafts, the button's most, are answered (control)
      expect((await draft(request, { count: 3 })).status).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-AI-DRAFTS-005: A draft offers the model no tools, and text the model writes is kept as written, so a draft holding placeholders and a dollar sign is created as that literal text',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery, ai }) => {
      // GIVEN: the blog, whose agent may create records, and a model answering a draft
      // with a placeholder and a price
      await startServerWithSchema(bakeryBlog())
      const title = 'Hello {{user.email}}, the brioche is $5 today'
      await ai.seedResponse(
        'spring',
        JSON.stringify([{ title, summary: 'A $1 discount for {{user.name}}.' }])
      )
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      // WHEN: she asks for one draft, then creates it through the records API
      const answer = await draft(request, { count: 1 })
      expect(answer.status).toBe(200)
      const drafts = answer.body['drafts'] as readonly {
        readonly fields: Record<string, unknown>
      }[]
      expect(drafts[0]?.fields).toEqual({ title, summary: 'A $1 discount for {{user.name}}.' })
      const created = await request.post('/api/tables/blog_posts/records', {
        data: { fields: drafts[0]?.fields },
      })
      expect(created.status()).toBe(201)

      // THEN: the model was offered no tool, and no record was written by the agent
      expect((await ai.getLastRequest())?.tools ?? []).toHaveLength(0)

      // AND: the post holds the text exactly as written
      const rows = await executeQuery('SELECT title, summary FROM blog_posts')
      expect(rows.rows).toEqual([{ title, summary: 'A $1 discount for {{user.name}}.' }])
    }
  )

  test(
    "APP-AI-CHAT-AI-DRAFTS-006: Drafts are spent from the writer's allowance with the agent, so once it is spent she is answered 429 and the model is not called",
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, ai }) => {
      // GIVEN: a copywriter allowing each member 10 tokens a month, and a member
      await startServerWithSchema(bakeryBlog({ perMemberTokens: 10 }))
      await ai.seedResponse('spring', SPRING_POSTS)
      await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })

      // WHEN: she asks for drafts, which cost more than 10 tokens, then asks again
      const first = await draft(request)
      const asked = (await ai.getChatRequests()).length
      const second = await draft(request)

      // THEN: the first is answered and the second refused with the member limit
      expect(first.status).toBe(200)
      expect(second.status).toBe(429)
      expect(second.body).toMatchObject({ code: 'MEMBER_AI_LIMIT', agent: 'copywriter' })

      // AND: the model was not asked a second time
      expect(await ai.getChatRequests()).toHaveLength(asked)
    }
  )

  test(
    'APP-AI-CHAT-AI-DRAFTS-007: Validate refuses a drafts button naming a field the table does not have, a field the AI cannot draft, an agent whose tools do not list the table, and a drafts button in an app without sign-in, each naming the page',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: four blogs, each wrong in one way, and the right one
      // WHEN: each is validated
      const [unknownField, userField, tableNotListed, withoutAuth, control] = await Promise.all([
        validated(bakeryBlog({ fields: ['title', 'subtitle'] })),
        validated(bakeryBlog({ fields: ['title', 'author'] })),
        validated(bakeryBlog({ agentTables: ['recipes'] })),
        validated(bakeryBlog({ auth: false })),
        validated(bakeryBlog()),
      ])

      // THEN: each is refused with its sentence
      expect(unknownField.code).not.toBe(0)
      expect(unknownField.said).toContain(
        "Page 'posts': the openAiDrafts button names field 'subtitle', which table 'blog_posts' does not have."
      )
      expect(userField.code).not.toBe(0)
      expect(userField.said).toContain(
        "Page 'posts': the openAiDrafts button names field 'author', which the AI cannot draft. Name text, number, date, checkbox or single-select fields."
      )
      expect(tableNotListed.code).not.toBe(0)
      expect(tableNotListed.said).toContain(
        "Page 'posts': the openAiDrafts button sends table 'blog_posts' to agent 'copywriter', whose tools.tables does not list it."
      )
      expect(withoutAuth.code).not.toBe(0)
      expect(withoutAuth.said).toContain(
        "Page 'posts': the openAiDrafts button needs sign-in. Declare auth in the app."
      )

      // AND: the right blog validates (control)
      expect(control.code).toBe(0)
    }
  )

  test(
    'APP-AI-CHAT-AI-DRAFTS-008: A drafts button naming a disabled agent is not drawn, and the drafts route answers it 404 before the model is asked',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember, ai }) => {
      // GIVEN: the copywriter turned off by the operator
      await startServerWithSchema(bakeryBlog({ agentEnabled: false }))
      await ai.seedResponse('Two posts for the spring', SPRING_POSTS)
      await createAuthenticatedMember({ email: 'lou.writer@bakery.example' })

      // WHEN: a writer opens the posts page
      await page.goto('/posts')

      // THEN: the page is there, without the drafts button
      await expect(page.getByRole('heading', { name: 'Blog posts' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Draft posts with AI' })).toHaveCount(0)

      // AND: the drafts route answers 404, and the model is not asked
      expect((await draft(request)).status).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-AI-DRAFTS-REGRESSION: a writer drafts records with AI and creates the ones she keeps, within her rights and her allowance',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      executeQuery,
      ai,
    }) => {
      await test.step('APP-AI-CHAT-AI-DRAFTS-007: validate refuses an unknown field, an undraftable field, an unlisted table and a blog without sign-in', async () => {
        const unknownField = await validated(bakeryBlog({ fields: ['title', 'subtitle'] }))
        expect(unknownField.said).toContain(
          "Page 'posts': the openAiDrafts button names field 'subtitle', which table 'blog_posts' does not have."
        )
        const withoutAuth = await validated(bakeryBlog({ auth: false }))
        expect(withoutAuth.said).toContain(
          "Page 'posts': the openAiDrafts button needs sign-in. Declare auth in the app."
        )
        expect((await validated(bakeryBlog())).code).toBe(0)
      })

      // One boot serves the steps that share the blog.
      await startServerWithSchema(bakeryBlog())
      await ai.seedResponse('spring', SPRING_POSTS)

      await test.step('APP-AI-CHAT-AI-DRAFTS-003: no session is 401, a non-creator and an undeclared pair 404', async () => {
        expect((await draft(request)).status).toBe(401)
        await createAuthenticatedViewer({ email: 'leo.viewer@bakery.example' })
        expect((await draft(request)).status).toBe(404)
        await createAuthenticatedMember({ email: 'nora.vidal@bakery.example' })
        expect((await draft(request, { table: 'recipes' })).status).toBe(404)
      })

      await test.step('APP-AI-CHAT-AI-DRAFTS-004: counts and prompts out of bounds are 400', async () => {
        expect((await draft(request, { count: 4 })).status).toBe(400)
        expect((await draft(request, { prompt: '' })).status).toBe(400)
      })

      await test.step('APP-AI-CHAT-AI-DRAFTS-002: the drafts hold only the action fields, nothing written', async () => {
        const answer = await draft(request)
        expect(answer.status).toBe(200)
        expect(answer.body['drafts'] as readonly unknown[]).toHaveLength(2)
        const count = await executeQuery('SELECT COUNT(*)::int AS count FROM blog_posts')
        expect(Number(count.rows[0]?.count)).toBe(0)
        expect((await ai.getLastRequest())?.tools ?? []).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-AI-DRAFTS-001: the button drafts, she reviews and creates', async () => {
        await page.goto('/posts')
        await page.getByRole('button', { name: 'Draft posts with AI' }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByLabel('What to write').fill('Two posts for the spring')
        await dialog.getByLabel('How many').fill('2')
        await dialog.getByRole('button', { name: 'Draft' }).click()
        await expect(dialog.getByText('Spring opening hours')).toBeVisible()
        await dialog.getByRole('button', { name: 'Create records' }).click()
        await expect(dialog).toBeHidden()
        const count = await executeQuery('SELECT COUNT(*)::int AS count FROM blog_posts')
        expect(Number(count.rows[0]?.count)).toBe(2)
      })

      await test.step('APP-AI-CHAT-AI-DRAFTS-005: text is kept as the model wrote it', async () => {
        const title = 'Hello {{user.email}}, the brioche is $5 today'
        await ai.seedResponse('brioche', JSON.stringify([{ title }]))
        const answer = await draft(request, { prompt: 'One post about the brioche', count: 1 })
        const drafts = answer.body['drafts'] as readonly {
          readonly fields: Record<string, unknown>
        }[]
        expect(drafts[0]?.fields).toEqual({ title })
      })

      await test.step('APP-AI-CHAT-AI-DRAFTS-006: the allowance is spent, then 429', async () => {
        await startServerWithSchema(bakeryBlog({ perMemberTokens: 10 }), { freshDatabase: true })
        await ai.seedResponse('spring', SPRING_POSTS)
        await createAuthenticatedMember({ email: 'ines.member@bakery.example' })
        expect((await draft(request)).status).toBe(200)
        expect(await draft(request)).toMatchObject({
          status: 429,
          body: { code: 'MEMBER_AI_LIMIT' },
        })
      })

      await test.step("APP-AI-CHAT-AI-DRAFTS-008: a disabled agent's button is not drawn, and the route answers 404", async () => {
        await startServerWithSchema(bakeryBlog({ agentEnabled: false }), { freshDatabase: true })
        await ai.seedResponse('Two posts for the spring', SPRING_POSTS)
        await createAuthenticatedMember({ email: 'lou.writer@bakery.example' })
        await page.goto('/posts')
        await expect(page.getByRole('heading', { name: 'Blog posts' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Draft posts with AI' })).toHaveCount(0)
        const asked = (await ai.getChatRequests()).length
        expect((await draft(request)).status).toBe(404)
        expect(await ai.getChatRequests()).toHaveLength(asked)
      })
    }
  )
})
