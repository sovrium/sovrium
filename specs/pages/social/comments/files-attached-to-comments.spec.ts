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
 * E2E Tests for files attached to comments
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-ATTACHMENTS (DEC-1819)
 *
 * A signed-in author attaches files that sit in the app's storage, drawn by
 * name, type and size, an image as a lazy WebP thumbnail. The access,
 * deletion, export and erasure criteria live with their own stories'
 * spec files. Every test boots the corner shop's order page.
 */

/** A corner shop's order page with the order's thread; members comment. */
const orderThreadApp = {
  name: 'corner-shop-thread',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated', comment: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'order',
      path: '/order',
      components: [
        { type: 'text', element: 'h1', content: 'Order 1043' },
        { type: 'comments', table: 'orders', recordId: '1' },
      ],
    },
  ],
} as const

/** The shop's public news post: anyone reads it, and a visitor may comment as a guest. */
const newsPostApp = {
  name: 'corner-shop-news',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'authenticated', comment: 'all' },
      comments: { guestComments: true },
    },
  ],
  pages: [
    {
      name: 'news',
      path: '/news',
      components: [
        { type: 'text', element: 'h1', content: 'Spring opening hours' },
        { type: 'comments', table: 'posts', recordId: '1' },
      ],
    },
  ],
} as const

/** A workshop's supplier quotes: the buying team reads them, and a quote can be shared. */
const sharedQuotesApp = {
  name: 'atelier-quotes',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [{ id: 1, name: 'supplier', type: 'single-line-text' }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        comment: ['admin', 'member'],
        share: ['admin', 'member'],
      },
      comments: { moderation: 'manual' },
    },
  ],
} as const

const NINA = { name: 'Nina Moreau', email: 'nina@shop.example' } as const

/** A one-page PDF, small enough for any limit. */
const DELIVERY_NOTE = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
)

/** A 1×1 PNG: the photo of the dented box. */
const DENTED_BOX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** The posted comment holding `text`. */
const postedComment = (page: Page, text: string) =>
  page.locator('[data-testid="comment"]').filter({ hasText: text })

test.describe('US-PAGES-SOCIAL-COMMENTS-ATTACHMENTS: files attached to comments', () => {
  test(
    'APP-PAGES-COMMENTS-069: a signed-in author attaches a PDF to her comment; the posted comment shows the file name, type and size, and the file downloads as it was sent',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Nina on order 1043's thread
      await startServerWithSchema(orderThreadApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      await page.goto('/order')

      // WHEN: she writes a note, attaches the delivery note and posts
      await page.getByRole('textbox', { name: 'Write a comment' }).fill('Signed delivery note.')
      await page.getByLabel('Attach files').setInputFiles({
        name: 'delivery-note.pdf',
        mimeType: 'application/pdf',
        buffer: DELIVERY_NOTE,
      })
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the comment shows the file by name, type and size
      const comment = postedComment(page, 'Signed delivery note.')
      const file = comment.getByRole('link', { name: /delivery-note\.pdf/ })
      await expect(file).toBeVisible()
      await expect(comment).toContainText(/PDF/i)
      await expect(comment).toContainText(/\d+(?:[.,]\d+)?\s?(?:B|bytes|KB|kB)/)

      // AND: the file downloads, byte for byte
      await expect(file).toHaveAttribute('href', /\S/)
      const href = await file.evaluate((link) => (link as HTMLAnchorElement).href)
      const download = await page.request.get(href)
      expect(download.status()).toBe(200)
      expect(download.headers()['content-type']).toContain('application/pdf')
      expect(Buffer.compare(await download.body(), DELIVERY_NOTE)).toBe(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-070: a file larger than the storage limit is refused in the composer before anything is sent, with a message naming the limit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a shop whose operator caps files at 1 KB, and Nina on the thread
      await startServerWithSchema(orderThreadApp, { env: { STORAGE_MAX_FILE_SIZE: '1024' } })
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      await page.goto('/order')
      const posts: string[] = []
      page.on('request', (sent) => {
        if (sent.method() === 'POST' && /\/comments(\?|$)/.test(sent.url())) posts.push(sent.url())
      })

      // WHEN: she attaches a 4 KB scan
      await page.getByRole('textbox', { name: 'Write a comment' }).fill('Scan of the receipt.')
      await page.getByLabel('Attach files').setInputFiles({
        name: 'receipt-scan.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.alloc(4096, 0x25),
      })

      // THEN: the composer says the file is over the limit, naming it
      const refusal = page.getByRole('alert').filter({ hasText: /receipt-scan\.pdf/ })
      await expect(refusal).toContainText(/1 KB|1024/)

      // WHEN: she posts anyway
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the note is posted without the file, or not at all: never the file
      await expect
        .poll(async () => {
          const listed = await request.get('/api/tables/orders/records/1/comments')
          const { comments } = (await listed.json()) as {
            comments: readonly { attachments?: readonly unknown[] }[]
          }
          return comments.flatMap((comment) => comment.attachments ?? []).length
        })
        .toBe(0)
      expect(posts.length).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-COMMENTS-071: an attached image is drawn as a lazily loaded thumbnail, served as WebP',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a comment on order 1043 with the photo of the dented box
      await startServerWithSchema(orderThreadApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      const posted = await request.post('/api/tables/orders/records/1/comments', {
        multipart: {
          content: 'The box arrived dented.',
          files: { name: 'dented-box.png', mimeType: 'image/png', buffer: DENTED_BOX_PNG },
        },
      })
      expect(posted.status(), await posted.text()).toBe(201)

      // WHEN: Nina opens the thread
      await page.goto('/order')

      // THEN: the photo is a lazily loaded thumbnail
      const thumbnail = postedComment(page, 'The box arrived dented.').getByRole('img', {
        name: /dented-box\.png/,
      })
      await expect(thumbnail).toHaveAttribute('loading', 'lazy')

      // AND: it is served as WebP
      const src = await thumbnail.evaluate(
        (img) => (img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src
      )
      const served = await page.request.get(src)
      expect(served.status()).toBe(200)
      expect(served.headers()['content-type']).toContain('image/webp')
    }
  )

  // APP-PAGES-COMMENTS-079 — a guest attaches nothing (DEC-1827 point 7):
  // no « Attach files » control is served to her, and a post carrying files
  // is refused whole, so neither the comment nor a byte of the file is kept.
  test(
    'APP-PAGES-COMMENTS-079: a signed-out visitor commenting as a guest is served no « Attach files » control, and a guest post carrying a file is refused with 400, keeping neither the comment nor the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: the shop's public news post, open to guest comments
      await startServerWithSchema(newsPostApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Spring opening hours' } },
      })
      await signOut()

      // WHEN: a visitor opens the post
      await page.goto('/news')

      // THEN: she meets the guest form, and no control to attach a file,
      // neither drawn nor in the page as served
      await expect(page.getByLabel(/name/i).first()).toBeVisible()
      await expect(page.getByLabel('Attach files')).toHaveCount(0)
      const served = await (await page.request.get('/news')).text()
      expect(served).toContain('Spring opening hours')
      expect(served).not.toContain('type="file"')

      // WHEN: she posts a guest comment carrying a file anyway
      const posted = await request.post('/api/tables/posts/records/1/comments', {
        multipart: {
          content: 'Here is my loyalty card.',
          guestName: 'Paul Vidal',
          guestEmail: 'paul@visitor.example',
          files: { name: 'loyalty-card.pdf', mimeType: 'application/pdf', buffer: DELIVERY_NOTE },
        },
      })

      // THEN: the post is refused, and nothing of it is kept
      expect(posted.status()).toBe(400)
      const listed = await request.get('/api/tables/posts/records/1/comments')
      expect(await listed.text()).not.toContain('Here is my loyalty card.')
      const catalogued = await executeQuery(
        `SELECT count(*) AS n FROM system.file_storage_metadata WHERE filename = 'loyalty-card.pdf'`
      )
      expect(Number(catalogued.rows[0]?.['n'])).toBe(0)
    }
  )

  // APP-PAGES-COMMENTS-080 — a comment's file opens where its comment does
  // (DEC-1837 point 2): a share recipient reads it at comment level, never a
  // pending comment's, and at view level is answered as a stranger is.
  test(
    "APP-PAGES-COMMENTS-080: a comment's file opens to a share recipient where the comment does: byte for byte at comment level for an approved comment, never for a pending one, and at view level exactly as to a person with no share",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: supplier quotes, read by the buying team, comments waiting for
      // approval; Inès and Raphaël are viewers who read no quote
      await startServerWithSchema(sharedQuotesApp)
      const password = 'Atelier-Quotes-2026!'
      const as = (email: string) => signIn({ email, password })
      await createAuthenticatedViewer({
        name: 'Inès Moreau',
        email: 'ines@atelier.example',
        password,
      })
      await createAuthenticatedViewer({
        name: 'Raphaël Roux',
        email: 'raphael@atelier.example',
        password,
      })
      await createAuthenticatedMember({
        name: 'Clara Petit',
        email: 'clara@atelier.example',
        password,
      })
      await createAuthenticatedAdmin({
        name: 'Odile Garnier',
        email: 'odile@atelier.example',
        password,
      })
      await request.post('/api/tables/quotes/records', { data: { fields: { supplier: 'Ravel' } } })
      const comments = '/api/tables/quotes/records/1/comments'

      // AND: Clara attaches the floor plan to a comment Odile approves, and the
      // stand quote to one left pending
      const floorPlan = Buffer.from('%PDF-1.4\n% Floor plan, hall B\n%%EOF\n')
      await as('clara@atelier.example')
      const attach = async (content: string, name: string, buffer: Buffer) => {
        const posted = await request.post(comments, {
          multipart: { content, files: { name, mimeType: 'application/pdf', buffer } },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        const { comment } = (await posted.json()) as {
          comment: { id: string; attachments?: readonly { url: string }[] }
        }
        return { id: comment.id, url: comment.attachments?.[0]?.url ?? '' }
      }
      const approved = await attach('Floor plan for hall B attached.', 'floor-plan.pdf', floorPlan)
      const pending = await attach(
        'Pending: a cheaper stand quote.',
        'stand-quote.pdf',
        Buffer.from('%PDF-1.4\n% Stand quote\n%%EOF\n')
      )
      await as('odile@atelier.example')
      expect(
        (
          await request.patch(`${comments}/${approved.id}`, { data: { status: 'approved' } })
        ).status()
      ).toBe(200)

      // WHEN: Odile shares the quote with Inès at view level, and Inès then
      // Raphaël, who holds no share, ask for each file
      const shareWithInes = (level: 'view' | 'comment') =>
        request.post('/api/tables/quotes/records/1/shares', {
          data: { email: 'ines@atelier.example', level, notify: false },
        })
      expect((await shareWithInes('view')).status()).toBe(201)
      const asked = async (email: string) => {
        await as(email)
        const answers = []
        for (const url of [approved.url, pending.url]) {
          const answer = await request.get(url)
          answers.push({ status: answer.status(), text: await answer.text() })
        }
        return answers
      }
      const hersAtView = await asked('ines@atelier.example')
      const his = await asked('raphael@atelier.example')

      // THEN: at view level she is answered exactly as he is, and neither gets a file
      expect(hersAtView).toEqual(his)
      expect(his.map((answer) => answer.status)).toEqual([404, 404])

      // WHEN: Odile raises the share to comment level
      await as('odile@atelier.example')
      expect((await shareWithInes('comment')).status()).toBe(200)
      await as('ines@atelier.example')
      // Positive control: the approved comment itself now opens to her
      expect((await request.get(`${comments}/${approved.id}`)).status()).toBe(200)
      const plan = await request.get(approved.url)
      const quote = await request.get(pending.url)

      // THEN: the approved comment's floor plan downloads byte for byte
      expect(plan.status()).toBe(200)
      expect(Buffer.compare(await plan.body(), floorPlan)).toBe(0)

      // AND: the pending comment's quote stays absent to her
      expect(quote.status()).toBe(404)
      expect((await quote.body()).includes(Buffer.from('Stand quote'))).toBe(false)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot for the PDF and the photo; the storage limit needs a reboot with
  // the operator's cap set, the guest step one on the public news post, and
  // the share step one on the workshop's shared quotes.
  // Generated from 5 @spec tests.
  // ============================================================================
  test(
    'APP-PAGES-COMMENTS-ATTACHMENTS-REGRESSION: a member attaches a delivery note and a photo to her comments, and a file over the limit is refused in the composer',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
      executeQuery,
    }) => {
      await startServerWithSchema(orderThreadApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })

      await test.step('APP-PAGES-COMMENTS-069: a PDF is attached, shown and downloaded', async () => {
        await page.goto('/order')
        await page.getByRole('textbox', { name: 'Write a comment' }).fill('Signed delivery note.')
        await page.getByLabel('Attach files').setInputFiles({
          name: 'delivery-note.pdf',
          mimeType: 'application/pdf',
          buffer: DELIVERY_NOTE,
        })
        await page.getByRole('button', { name: 'Submit comment' }).click()
        const file = postedComment(page, 'Signed delivery note.').getByRole('link', {
          name: /delivery-note\.pdf/,
        })
        await expect(file).toBeVisible()
        const href = await file.evaluate((link) => (link as HTMLAnchorElement).href)
        const download = await page.request.get(href)
        expect(Buffer.compare(await download.body(), DELIVERY_NOTE)).toBe(0)
      })

      await test.step('APP-PAGES-COMMENTS-071: a photo is a lazy WebP thumbnail', async () => {
        const posted = await request.post('/api/tables/orders/records/1/comments', {
          multipart: {
            content: 'The box arrived dented.',
            files: { name: 'dented-box.png', mimeType: 'image/png', buffer: DENTED_BOX_PNG },
          },
        })
        expect(posted.status()).toBe(201)
        await page.goto('/order')
        const thumbnail = postedComment(page, 'The box arrived dented.').getByRole('img', {
          name: /dented-box\.png/,
        })
        await expect(thumbnail).toHaveAttribute('loading', 'lazy')
        const src = await thumbnail.evaluate(
          (img) => (img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src
        )
        expect((await page.request.get(src)).headers()['content-type']).toContain('image/webp')
      })

      await test.step('APP-PAGES-COMMENTS-070: a file over the operator limit is refused before sending', async () => {
        // Reboot: the operator's 1 KB cap is an env var read at start
        await startServerWithSchema(orderThreadApp, {
          freshDatabase: true,
          env: { STORAGE_MAX_FILE_SIZE: '1024' },
        })
        await createAuthenticatedUser(NINA)
        await request.post('/api/tables/orders/records', {
          data: { fields: { reference: 'ORD-1043' } },
        })
        await page.goto('/order')
        await page.getByLabel('Attach files').setInputFiles({
          name: 'receipt-scan.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.alloc(4096, 0x25),
        })
        await expect(
          page.getByRole('alert').filter({ hasText: /receipt-scan\.pdf/ })
        ).toContainText(/1 KB|1024/)
      })

      await test.step('APP-PAGES-COMMENTS-079: a guest is offered no file and her post with one is refused', async () => {
        // Reboot: a public post open to guest comments, on a fresh database
        await startServerWithSchema(newsPostApp, { freshDatabase: true })
        await createAuthenticatedUser(NINA)
        await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Spring opening hours' } },
        })
        await signOut()
        await page.goto('/news')
        await expect(page.getByLabel(/name/i).first()).toBeVisible()
        await expect(page.getByLabel('Attach files')).toHaveCount(0)
        const posted = await request.post('/api/tables/posts/records/1/comments', {
          multipart: {
            content: 'Here is my loyalty card.',
            guestName: 'Paul Vidal',
            guestEmail: 'paul@visitor.example',
            files: { name: 'loyalty-card.pdf', mimeType: 'application/pdf', buffer: DELIVERY_NOTE },
          },
        })
        expect(posted.status()).toBe(400)
        const catalogued = await executeQuery(
          `SELECT count(*) AS n FROM system.file_storage_metadata WHERE filename = 'loyalty-card.pdf'`
        )
        expect(Number(catalogued.rows[0]?.['n'])).toBe(0)
      })

      await test.step("APP-PAGES-COMMENTS-080: a comment's file opens to a share recipient where the comment does, never at view level, never for a pending comment", async () => {
        // Reboot: the workshop's supplier quotes, which a quote's owner shares
        await startServerWithSchema(sharedQuotesApp, { freshDatabase: true })
        const password = 'Atelier-Quotes-2026!'
        const as = (email: string) => signIn({ email, password })
        await createAuthenticatedViewer({
          name: 'Inès Moreau',
          email: 'ines@atelier.example',
          password,
        })
        await createAuthenticatedViewer({
          name: 'Raphaël Roux',
          email: 'raphael@atelier.example',
          password,
        })
        await createAuthenticatedMember({
          name: 'Clara Petit',
          email: 'clara@atelier.example',
          password,
        })
        await createAuthenticatedAdmin({
          name: 'Odile Garnier',
          email: 'odile@atelier.example',
          password,
        })
        await request.post('/api/tables/quotes/records', {
          data: { fields: { supplier: 'Ravel' } },
        })
        const comments = '/api/tables/quotes/records/1/comments'
        const floorPlan = Buffer.from('%PDF-1.4\n% Floor plan, hall B\n%%EOF\n')
        await as('clara@atelier.example')
        const attach = async (content: string, name: string, buffer: Buffer) => {
          const posted = await request.post(comments, {
            multipart: { content, files: { name, mimeType: 'application/pdf', buffer } },
          })
          expect(posted.status(), await posted.text()).toBe(201)
          const { comment } = (await posted.json()) as {
            comment: { id: string; attachments?: readonly { url: string }[] }
          }
          return { id: comment.id, url: comment.attachments?.[0]?.url ?? '' }
        }
        const approved = await attach(
          'Floor plan for hall B attached.',
          'floor-plan.pdf',
          floorPlan
        )
        const pending = await attach(
          'Pending: a cheaper stand quote.',
          'stand-quote.pdf',
          Buffer.from('%PDF-1.4\n% Stand quote\n%%EOF\n')
        )
        await as('odile@atelier.example')
        expect(
          (
            await request.patch(`${comments}/${approved.id}`, { data: { status: 'approved' } })
          ).status()
        ).toBe(200)
        const shareWithInes = (level: 'view' | 'comment') =>
          request.post('/api/tables/quotes/records/1/shares', {
            data: { email: 'ines@atelier.example', level, notify: false },
          })
        expect((await shareWithInes('view')).status()).toBe(201)
        const asked = async (email: string) => {
          await as(email)
          const answers = []
          for (const url of [approved.url, pending.url]) {
            const answer = await request.get(url)
            answers.push({ status: answer.status(), text: await answer.text() })
          }
          return answers
        }
        const hersAtView = await asked('ines@atelier.example')
        const his = await asked('raphael@atelier.example')
        expect(hersAtView).toEqual(his)
        expect(his.map((answer) => answer.status)).toEqual([404, 404])
        await as('odile@atelier.example')
        expect((await shareWithInes('comment')).status()).toBe(200)
        await as('ines@atelier.example')
        expect((await request.get(`${comments}/${approved.id}`)).status()).toBe(200)
        const plan = await request.get(approved.url)
        const quote = await request.get(pending.url)
        expect(plan.status()).toBe(200)
        expect(Buffer.compare(await plan.body(), floorPlan)).toBe(0)
        expect(quote.status()).toBe(404)
        expect((await quote.body()).includes(Buffer.from('Stand quote'))).toBe(false)
      })
    }
  )
})
