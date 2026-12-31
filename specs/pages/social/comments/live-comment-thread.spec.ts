/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a comment thread that follows its record live
 *
 * User Story: US-PAGES-SOCIAL-COMMENTS-LIVE-THREAD
 * Source: src/domain/models/app/pages/components/component-types/specialty/comments.ts
 *
 * The realtime connection carries a `comment` event when a comment on a record
 * is posted, edited, deleted or moderated, to subscribers who may read that
 * record. A `comments` thread re-reads itself on each event, so what it draws is always what the
 * list answers its reader: a comment pending moderation appears to moderators and its author only,
 * and a reader who may not read the record receives nothing.
 *
 * The record change feed specs cover table records, which comments are not.
 */

const PASSWORD = 'LiveThread2026!'
const INES = { email: 'ines@atelier.example', password: PASSWORD, name: 'Inès Ferrand' }
const THEO = { email: 'theo@atelier.example', password: PASSWORD, name: 'Théo Lemaire' }
const LEA = { email: 'lea@atelier.example', password: PASSWORD, name: 'Léa Garnier' }
const HUGO = { email: 'hugo@atelier.example', password: PASSWORD, name: 'Hugo Martin' }

/** The ticket thread page, live, over a table whose comments are published as posted. */
const liveThreadApp = (moderation: 'auto' | 'manual') => ({
  name: 'atelier-live-thread',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        comment: ['admin', 'member'] as const,
      },
      comments: { threading: true, moderation },
    },
  ],
  pages: [
    {
      name: 'ticket',
      path: '/ticket',
      meta: { lang: 'en-US', title: 'Ticket', description: 'The ticket thread' },
      components: [
        {
          type: 'comments' as const,
          table: 'tickets',
          recordId: '1',
        },
      ],
    },
  ],
})

/**
 * A second browser context on the same server, signed in as `credentials` —
 * another person at another desk. The caller closes it.
 */
const openSignedInContext = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/**
 * Open the ticket page in `context`, recording every realtime frame it receives,
 * once its thread's connection says it is listening.
 */
const openThread = async (context: BrowserContext) => {
  const page = await context.newPage()
  const frames: string[] = []
  const listening = new Promise<void>((resolve) =>
    page.on('websocket', (socket) =>
      socket.on('framereceived', (frame) => {
        frames.push(String(frame.payload))
        resolve()
      })
    )
  )
  await page.goto('/ticket')
  await listening
  return { page, frames }
}

/** The ticket page with its thread's keys written under `props` (DEC-1824 point 5). */
const propsSpelledLiveApp = () => {
  const app = liveThreadApp('auto')
  return {
    ...app,
    pages: [
      {
        ...app.pages[0]!,
        components: [{ type: 'comments' as const, props: { table: 'tickets', recordId: '1' } }],
      },
    ],
  }
}

/**
 * The ticket page, its thread's keys under `props`, open at Léa's desk with
 * the ticket's first comment drawn: the comment Inès then posts appears in
 * Léa's open thread, carried by a comment event.
 */
async function expectPropsSpelledThreadFollowsLive({
  page,
  browser,
  request,
}: {
  readonly page: Page
  readonly browser: Browser
  readonly request: Page['request']
}): Promise<void> {
  expect(
    (
      await request.post('/api/tables/tickets/records', {
        data: { fields: { title: 'Lefort kitchen' } },
      })
    ).status()
  ).toBe(201)
  expect(
    (
      await request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Is the oak worktop cut to size?' },
      })
    ).status()
  ).toBe(201)
  await page.goto('/')
  const lea = await openSignedInContext(browser, page, LEA)
  const leaPage = await lea.newPage()
  const frames: string[] = []
  leaPage.on('websocket', (socket) =>
    socket.on('framereceived', (frame) => frames.push(String(frame.payload)))
  )
  await leaPage.goto('/ticket')
  // The page's live connection has spoken: a change made now reaches it
  await expect
    .poll(() => frames.length, { message: 'the page opened no live connection' })
    .toBeGreaterThan(0)
  await expect(leaPage.getByText('Is the oak worktop cut to size?')).toBeVisible()

  // WHEN: Inès posts a comment on the ticket
  expect(
    (
      await request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Worktop delivered to the site.' },
      })
    ).status()
  ).toBe(201)

  // THEN: it appears in Léa's open thread, carried by a comment event
  await expect(leaPage.getByText('Worktop delivered to the site.')).toBeVisible()
  expect(frames.join('\n')).toContain('"type":"comment"')
  await lea.close()
}

test.describe('US-PAGES-SOCIAL-COMMENTS-LIVE-THREAD: Live comment thread', () => {
  test(
    'APP-PAGES-COMMENTS-LIVE-001: a reply one member posts appears in another member’s open thread without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Léa has the ticket thread open; it holds Inès's question
      await startServerWithSchema(liveThreadApp('auto'))
      await createAuthenticatedMember(LEA)
      await createAuthenticatedMember(INES)
      expect(
        (
          await request.post('/api/tables/tickets/records', {
            data: { fields: { title: 'Lefort kitchen' } },
          })
        ).status()
      ).toBe(201)
      const question = await request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Is the oak worktop cut to size?' },
      })
      expect(question.status()).toBe(201)
      const questionId = String(((await question.json()) as { comment: { id: string } }).comment.id)
      await signIn(LEA)
      await page.goto('/ticket')
      await expect(page.getByText('Is the oak worktop cut to size?')).toBeVisible()
      await page.evaluate(() => {
        ;(window as unknown as { untouched: boolean }).untouched = true
      })

      // WHEN: Inès, at her own desk, replies
      const ines = await openSignedInContext(browser, page, INES)
      const reply = await ines.request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Yes, 2.40 m, edges sanded.', parentCommentId: questionId },
      })
      expect(reply.status()).toBe(201)

      // THEN: the reply appears in Léa's thread, and the page was never reloaded
      await expect(page.getByText('Yes, 2.40 m, edges sanded.')).toBeVisible()
      expect(
        await page.evaluate(() => (window as unknown as { untouched?: boolean }).untouched)
      ).toBe(true)
      await ines.close()
    }
  )

  test(
    'APP-PAGES-COMMENTS-LIVE-002: a comment held for moderation appears live to a moderator and to its author, and not to another member',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: comments are moderated; Inès (admin, a moderator), Théo (its future author) and
      // Léa (another member) each have the thread open
      await startServerWithSchema(liveThreadApp('manual'))
      await createAuthenticatedMember(THEO)
      await createAuthenticatedMember(LEA)
      await createAuthenticatedAdmin(INES)
      expect(
        (
          await request.post('/api/tables/tickets/records', {
            data: { fields: { title: 'Lefort kitchen' } },
          })
        ).status()
      ).toBe(201)
      await page.goto('/ticket')
      const theo = await openSignedInContext(browser, page, THEO)
      const lea = await openSignedInContext(browser, page, LEA)
      const theoThread = await openThread(theo)
      const leaThread = await openThread(lea)

      // WHEN: Théo posts a comment, which waits for moderation
      const posted = await theo.request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Can we move the delivery to Friday?' },
      })
      expect(posted.status()).toBe(201)
      expect(((await posted.json()) as { status: string }).status).toBe('pending')

      // THEN: it appears in Inès's thread and in Théo's own, without a reload
      await expect(page.getByText('Can we move the delivery to Friday?')).toBeVisible()
      await expect(theoThread.page.getByText('Can we move the delivery to Friday?')).toBeVisible()

      // AND: Léa's thread never shows it
      await leaThread.page.waitForTimeout(3000)
      await expect(leaThread.page.getByText('Can we move the delivery to Friday?')).toHaveCount(0)
      expect(leaThread.frames.join('\n')).not.toContain('Can we move the delivery to Friday?')

      // WHEN: Inès approves it — THEN: it appears in Léa's thread too
      await signIn(INES)
      const commentId = String(((await posted.json()) as { comment: { id: string } }).comment.id)
      const approved = await request.patch(`/api/tables/tickets/records/1/comments/${commentId}`, {
        data: { status: 'approved' },
      })
      expect(approved.status(), await approved.text()).toBe(200)
      await expect(leaThread.page.getByText('Can we move the delivery to Friday?')).toBeVisible()
      await theo.close()
      await lea.close()
    }
  )

  test(
    'APP-PAGES-COMMENTS-LIVE-003: a reader who may not read the record receives no comment event of it, while a reader who may does',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Hugo is a viewer, a role the tickets table does not let read; Léa is a member
      await startServerWithSchema(liveThreadApp('auto'))
      await createAuthenticatedViewer(HUGO)
      await createAuthenticatedMember(LEA)
      await createAuthenticatedMember(INES)
      expect(
        (
          await request.post('/api/tables/tickets/records', {
            data: { fields: { title: 'Lefort kitchen' } },
          })
        ).status()
      ).toBe(201)
      await page.goto('/')
      const hugo = await openSignedInContext(browser, page, HUGO)
      const lea = await openSignedInContext(browser, page, LEA)
      const hugoThread = await openThread(hugo)
      const leaThread = await openThread(lea)

      // WHEN: Inès posts a comment on the ticket
      const posted = await request.post('/api/tables/tickets/records/1/comments', {
        data: { content: 'Worktop delivered to the site.' },
      })
      expect(posted.status()).toBe(201)
      const commentId = String(((await posted.json()) as { comment: { id: string } }).comment.id)

      // THEN: Léa's connection carries the event and her thread draws the comment (the control)
      await expect(leaThread.page.getByText('Worktop delivered to the site.')).toBeVisible()
      expect(leaThread.frames.join('\n')).toContain('"type":"comment"')

      // AND: Hugo's connection carries nothing of it, as if the record had no comments
      await hugoThread.page.waitForTimeout(3000)
      const hugoReceived = hugoThread.frames.join('\n')
      expect(hugoReceived).not.toContain('"type":"comment"')
      expect(hugoReceived).not.toContain(commentId)
      await expect(hugoThread.page.getByText('Worktop delivered to the site.')).toHaveCount(0)
      await hugo.close()
      await lea.close()
    }
  )

  // APP-PAGES-COMMENTS-LIVE-004 — the thread's keys under `props` (DEC-1824
  // point 5). `table` and `recordId` are accepted at the top of the node and
  // under its `props`, and the thread draws the same either way; the page's
  // live connection must find the thread's table in both spellings too.
  test(
    'APP-PAGES-COMMENTS-LIVE-004: a thread whose table and record are written under its props follows its record live like one written at the top',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the ticket page, its thread's keys written under `props`, and two members
      await startServerWithSchema(propsSpelledLiveApp())
      await createAuthenticatedMember(LEA)
      await createAuthenticatedMember(INES)
      // WHEN: Léa holds the thread open and Inès posts a comment on the ticket
      // THEN: it appears in Léa's open thread, carried by a comment event
      await expectPropsSpelledThreadFollowsLive({ page, browser, request })
    }
  )

  test(
    'APP-PAGES-COMMENTS-LIVE-REGRESSION: members follow a ticket thread live, moderation and record access included',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
    }) => {
      // Boot 1 (auto moderation) serves -001 and -003; boot 2 (manual) serves -002.
      const { lea, hugo } =
        await test.step('Setup: a published-as-posted ticket thread', async () => {
          await startServerWithSchema(liveThreadApp('auto'))
          await createAuthenticatedViewer(HUGO)
          await createAuthenticatedMember(LEA)
          await createAuthenticatedMember(INES)
          expect(
            (
              await request.post('/api/tables/tickets/records', {
                data: { fields: { title: 'Lefort kitchen' } },
              })
            ).status()
          ).toBe(201)
          await page.goto('/')
          return {
            lea: await openThread(await openSignedInContext(browser, page, LEA)),
            hugo: await openThread(await openSignedInContext(browser, page, HUGO)),
          }
        })

      await test.step('APP-PAGES-COMMENTS-LIVE-001: a reply one member posts appears in another member’s open thread without a reload', async () => {
        const posted = await request.post('/api/tables/tickets/records/1/comments', {
          data: { content: 'Worktop delivered to the site.' },
        })
        expect(posted.status()).toBe(201)
        await expect(lea.page.getByText('Worktop delivered to the site.')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-LIVE-003: a reader who may not read the record receives no comment event of it, while a reader who may does', async () => {
        expect(lea.frames.join('\n')).toContain('"type":"comment"')
        expect(hugo.frames.join('\n')).not.toContain('"type":"comment"')
      })

      await test.step('APP-PAGES-COMMENTS-LIVE-002: a comment held for moderation appears live to a moderator and to its author, and not to another member', async () => {
        await startServerWithSchema(liveThreadApp('manual'), { freshDatabase: true })
        await createAuthenticatedMember(THEO)
        await createAuthenticatedMember(LEA)
        await createAuthenticatedAdmin(INES)
        expect(
          (
            await request.post('/api/tables/tickets/records', {
              data: { fields: { title: 'Lefort kitchen' } },
            })
          ).status()
        ).toBe(201)
        await page.goto('/ticket')
        const theo = await openSignedInContext(browser, page, THEO)
        const other = await openThread(await openSignedInContext(browser, page, LEA))
        const posted = await theo.request.post('/api/tables/tickets/records/1/comments', {
          data: { content: 'Can we move the delivery to Friday?' },
        })
        expect(posted.status()).toBe(201)
        await expect(page.getByText('Can we move the delivery to Friday?')).toBeVisible()
        await other.page.waitForTimeout(3000)
        await expect(other.page.getByText('Can we move the delivery to Friday?')).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-LIVE-004: a thread whose keys are written under its props follows its record live', async () => {
        await startServerWithSchema(propsSpelledLiveApp(), { freshDatabase: true })
        await createAuthenticatedMember(LEA)
        await createAuthenticatedMember(INES)
        await expectPropsSpelledThreadFollowsLive({ page, browser, request })
      })
    }
  )
})
