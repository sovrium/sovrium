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
 * E2E specs for **@mentions in the comments composer** — picking a person with
 * `@`, posting the mention, and reading it back as a name.
 *
 * Source: src/presentation/islands/comments/
 * Source story: docs/user-stories/as-developer/pages/social/comments.md
 *   → US-PAGES-SOCIAL-COMMENTS-MENTIONS
 *
 * The client posts `{ content, parentCommentId? }`: a mention travels as `@[<user id>]` markup
 * inside `content`, so a comment trigger filtered on `mentionsOnly` fires for a comment written in
 * the page, not only for an API caller who already holds the ids.
 *
 * The contract these specs pin:
 *
 *   - Typing `@` in the composer opens a listbox named "Mention someone" over
 *     the people who can READ the record, minus the writer themselves.
 *   - Picking a person puts their NAME in the textarea; the posted body carries
 *     `@[<user id>]` markup in its place. The body is the one canonical carrier
 *     of a mention — the server derives the mention list from it.
 *   - The thread renders every `@[<user id>]` as `@<name>` for any reader, and
 *     a mention it cannot resolve to a person who can read the record as
 *     `@unknown user` — never the markup, never an id.
 *   - A typed `@name` that was not picked is plain text.
 *
 * VACUITY: an absent option, an absent id or an absent `@[` all pass on a
 * thread that never loaded. Every absence below is paired with a positive
 * control on the same page — the reader's option is offered, the mention's name
 * is rendered — so an empty surface cannot satisfy a test.
 */

const PASSWORD = 'SecurePass123!'

/** The writer: a member who can read and comment. */
const DAVE = { email: 'dave.moreau@example.com', password: PASSWORD, name: 'Dave Moreau' } as const
/** A second member — part of the record's audience, so mentionable. */
const CAROL = {
  email: 'carol.dupont@example.com',
  password: PASSWORD,
  name: 'Carol Dupont',
} as const
/** Another member whose name shares a prefix with Carol's, for the keyboard spec. */
const CAMILLE = {
  email: 'camille.roux@example.com',
  password: PASSWORD,
  name: 'Camille Roux',
} as const
/** A viewer — the table does not grant `viewer` read, so never mentionable. */
const VICTOR = {
  email: 'victor.lambert@example.com',
  password: PASSWORD,
  name: 'Victor Lambert',
} as const

/**
 * A task table readable by admins and members only. `viewer` is deliberately
 * absent from `read`, which is what makes Victor the person the picker must
 * never offer.
 */
const restrictedThreadApp = {
  name: 'comment-mentions',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        comment: ['admin', 'member'],
      },
      comments: { threading: true },
    },
  ],
  pages: [
    {
      id: '10',
      name: 'task-thread',
      path: '/task',
      meta: { lang: 'en-US', title: 'Task', description: 'Task discussion' },
      components: [
        {
          type: 'comments',
          props: {
            table: 'tasks',
            recordId: '1',
            placeholder: 'Write a comment…',
            limit: 20,
            sort: 'oldest',
          },
        },
      ],
    },
  ],
  // `as const` on the WHOLE object: `auth.strategies` decodes to a non-empty
  // readonly tuple, which only an annotation on the array itself provides.
} as const

/** The same thread over a table anyone may read, for the anonymous reader. */
const publicThreadApp = {
  name: 'comment-mentions-public',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'authenticated', comment: 'authenticated' },
      // Anonymous visitors list a thread only where guest comments are on — the
      // public-blog shape this reader stands for.
      comments: { guestComments: true },
    },
  ],
  pages: [
    {
      id: '10',
      name: 'article-thread',
      path: '/article',
      meta: { lang: 'en-US', title: 'Article', description: 'Article discussion' },
      components: [
        {
          type: 'comments',
          props: {
            table: 'articles',
            recordId: '1',
            placeholder: 'Write a comment…',
            limit: 20,
            sort: 'oldest',
          },
        },
      ],
    },
  ],
} as const

const SEED_TASK = "INSERT INTO tasks (title) VALUES ('Renew the office lease')"
const SEED_ARTICLE = "INSERT INTO articles (title) VALUES ('Spring newsletter')"

/** The top-level composer — the textarea every signed-in reader is given. */
function composer(page: Page) {
  return page.getByRole('textbox', { name: 'Write a comment' })
}

/** The mention picker, wherever it is open. */
function mentionPicker(page: Page) {
  return page.getByRole('listbox', { name: 'Mention someone' })
}

test.describe('US-PAGES-SOCIAL-COMMENTS-MENTIONS: Mentions in the comments composer', () => {
  test(
    'APP-PAGES-COMMENTS-MENTION-001: typing @ in the composer offers matching people and picking one inserts their name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp, createAuthenticatedMember }) => {
      // GIVEN: a task record, Carol in its audience, and Dave signed in to write
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')

      // WHEN: Dave types an @ followed by the start of Carol's name
      await composer(page).click()
      await composer(page).pressSequentially('Can you check the lease, @Car')

      // THEN: the mention picker opens and offers Carol by name
      await expect(mentionPicker(page)).toBeVisible()
      await expect(mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })).toBeVisible()

      // WHEN: Dave picks Carol
      await mentionPicker(page).getByRole('option', { name: 'Carol Dupont' }).click()

      // THEN: the picker closes and the textarea reads her name where "@Car" was
      await expect(mentionPicker(page)).toBeHidden()
      await expect(composer(page)).toHaveValue(/^Can you check the lease, @Carol Dupont\s?$/)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-002: the picker offers only people who can read the record, never the writer',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      executeQuery,
      signUp,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Carol (member, can read), Victor (viewer, cannot read) and Dave
      // (member, the writer) — Victor is created before Dave signs in last
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await signUp(CAROL)
      await createAuthenticatedViewer(VICTOR)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')

      // WHEN: Dave opens the picker with a bare @
      await composer(page).click()
      await composer(page).pressSequentially('@')

      // THEN (control): the record's audience is offered — Carol is there
      await expect(mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })).toBeVisible()

      // AND: the viewer who cannot read the task is not, and neither is Dave
      await expect(mentionPicker(page).getByRole('option', { name: 'Victor Lambert' })).toHaveCount(
        0
      )
      await expect(mentionPicker(page).getByRole('option', { name: 'Dave Moreau' })).toHaveCount(0)

      // WHEN: Dave narrows the search to Victor's name
      await composer(page).pressSequentially('Vic')

      // THEN: the picker says there is nobody to mention rather than offering him
      await expect(mentionPicker(page)).toContainText('No matches')
      await expect(mentionPicker(page).getByRole('option')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-003: the picker is driven by the keyboard — arrows move, Enter and Tab pick, Escape closes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp, createAuthenticatedMember }) => {
      // GIVEN: two readers whose names both start with "Ca"
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await signUp(CAMILLE)
      await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')
      await composer(page).click()

      // WHEN: Dave types "@Ca" and moves down the list with the arrow keys
      await composer(page).pressSequentially('@Ca')
      const options = mentionPicker(page).getByRole('option')
      await expect(options).toHaveCount(2)
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowDown')

      // THEN: the second option becomes the active one, and ArrowUp moves back
      await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false')
      const secondName = (await options.nth(1).textContent())?.trim() ?? ''
      await page.keyboard.press('ArrowUp')
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowDown')

      // WHEN: Enter picks the active option
      await page.keyboard.press('Enter')

      // THEN: that person's name is inserted, and Enter did not submit the form
      await expect(mentionPicker(page)).toBeHidden()
      await expect(composer(page)).toHaveValue(new RegExp(`^@${secondName}\\s?$`))
      await expect(page.getByTestId('comment')).toHaveCount(0)

      // WHEN: Dave starts a second mention and picks it with Tab
      await composer(page).pressSequentially(' and @Cam')
      await expect(mentionPicker(page).getByRole('option', { name: 'Camille Roux' })).toBeVisible()
      await page.keyboard.press('Tab')

      // THEN: Camille is inserted and focus stayed in the composer
      await expect(composer(page)).toHaveValue(/@Camille Roux\s?$/)
      await expect(composer(page)).toBeFocused()

      // WHEN: Dave types a third @ and presses Escape
      await composer(page).pressSequentially(' @Car')
      await expect(mentionPicker(page)).toBeVisible()
      await page.keyboard.press('Escape')

      // THEN: the picker closes and the typed text is left exactly as typed
      await expect(mentionPicker(page)).toBeHidden()
      await expect(composer(page)).toHaveValue(/@Camille Roux\s? @Car$/)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-004: posting a picked mention sends @[id] markup and the thread shows the name, never the id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp, createAuthenticatedMember }) => {
      // GIVEN: Dave writing on the task, Carol in its audience
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      const carol = await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')

      // WHEN: Dave picks Carol and posts the comment
      await composer(page).click()
      await composer(page).pressSequentially('Lease draft is ready, @Car')
      await mentionPicker(page).getByRole('option', { name: 'Carol Dupont' }).click()
      await composer(page).pressSequentially('please sign it.')
      const posted = page.waitForRequest(
        (req) =>
          req.method() === 'POST' && req.url().endsWith('/api/tables/tasks/records/1/comments')
      )
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the request body carries the mention as markup in place of the name
      const body = (await posted).postDataJSON() as { content?: string; body?: string }
      const sent = body.content ?? body.body ?? ''
      expect(sent).toContain(`@[${carol.user.id}]`)
      expect(sent).not.toContain('@Carol Dupont')

      // AND: the thread renders the new comment with Carol's name
      const comment = page.getByTestId('comment').filter({ hasText: 'Lease draft is ready' })
      await expect(comment).toContainText('Lease draft is ready, @Carol Dupont please sign it.')

      // AND: neither the markup nor Carol's id reaches the page
      const html = await comment.innerHTML()
      expect(html).not.toContain('@[')
      expect(html).not.toContain(carol.user.id)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-005: the reply composer offers the same picker and the reply shows the name',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a threaded task with one top-level comment from Dave
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      const carol = await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      const seeded = await request.post('/api/tables/tasks/records/1/comments', {
        data: { content: 'Who owns the lease renewal?' },
      })
      expect(seeded.status()).toBe(201)
      await page.goto('/task')

      // WHEN: Dave opens the reply form and types an @ in it
      await page.getByRole('button', { name: /reply/i }).first().click()
      const replyBox = page.getByRole('textbox', { name: 'Reply' })
      await replyBox.click()
      await replyBox.pressSequentially('@Car')

      // THEN: the same picker opens from the reply composer
      await expect(mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })).toBeVisible()

      // WHEN: Dave picks Carol and submits the reply
      await mentionPicker(page).getByRole('option', { name: 'Carol Dupont' }).click()
      await expect(replyBox).toHaveValue(/^@Carol Dupont\s?$/)
      await replyBox.pressSequentially('it is yours.')
      await page.getByRole('button', { name: 'Submit reply' }).click()

      // THEN: the reply row names Carol and carries neither markup nor id
      const reply = page.getByTestId('comment-reply')
      await expect(reply).toContainText('@Carol Dupont it is yours.')
      const html = await reply.innerHTML()
      expect(html).not.toContain('@[')
      expect(html).not.toContain(carol.user.id)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-006: every reader of the thread sees the mention as the name, signed in or not',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: a public article where Dave mentioned Carol through the API markup
      await startServerWithSchema(publicThreadApp)
      await executeQuery(SEED_ARTICLE)
      const carol = await signUp(CAROL)
      await createAuthenticatedUser(DAVE)
      const posted = await request.post('/api/tables/articles/records/1/comments', {
        data: { content: `Thanks @[${carol.user.id}] for the photos.` },
      })
      expect(posted.status()).toBe(201)

      // WHEN: an anonymous visitor opens the article
      await signOut()
      await page.goto('/article')

      // THEN: the comment reads with Carol's name
      const comment = page.getByTestId('comment').filter({ hasText: 'for the photos' })
      await expect(comment).toContainText('Thanks @Carol Dupont for the photos.')

      // AND: the markup and the id never reach the visitor's page
      const html = await comment.innerHTML()
      expect(html).not.toContain('@[')
      expect(html).not.toContain(carol.user.id)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-007: a mention of someone outside the record’s audience renders as @unknown user',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one comment mentioning Carol (can read), Victor (cannot read) and
      // an id that belongs to nobody, written through the API
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      const carol = await signUp(CAROL)
      const victor = await createAuthenticatedViewer(VICTOR)
      await createAuthenticatedMember(DAVE)
      const ghostId = 'b7c1e0f4-5d2a-4c1e-9f3b-000000000000'
      const posted = await request.post('/api/tables/tasks/records/1/comments', {
        data: {
          content: `Looping in @[${carol.user.id}], @[${victor.user.id}] and @[${ghostId}].`,
        },
      })
      expect(posted.status()).toBe(201)

      // WHEN: Dave reads the thread
      await page.goto('/task')
      const comment = page.getByTestId('comment').filter({ hasText: 'Looping in' })

      // THEN (control): the reader in the audience resolves to her name
      await expect(comment).toContainText('@Carol Dupont')

      // AND: the two people who cannot be shown read as a neutral placeholder
      await expect(comment).toContainText(
        'Looping in @Carol Dupont, @unknown user and @unknown user.'
      )

      // AND: Victor's name, his id, the unknown id and the markup all stay off the page
      await expect(comment).not.toContainText('Victor Lambert')
      const html = await comment.innerHTML()
      expect(html).not.toContain('@[')
      expect(html).not.toContain(victor.user.id)
      expect(html).not.toContain(ghostId)
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-008: a typed @name that was not picked stays plain text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp, createAuthenticatedMember }) => {
      // GIVEN: Dave writing on the task, Carol in its audience
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')

      // WHEN: Dave types the start of Carol's name after an @
      await composer(page).click()
      await composer(page).pressSequentially('Ask @Car')

      // THEN (control): the picker is there to be declined — Carol is offered
      await expect(mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })).toBeVisible()

      // WHEN: Dave closes it with Escape, types the rest of her name himself, and posts
      await page.keyboard.press('Escape')
      await expect(mentionPicker(page)).toBeHidden()
      await composer(page).pressSequentially('ol Dupont about the deposit.')
      const posted = page.waitForRequest(
        (req) =>
          req.method() === 'POST' && req.url().endsWith('/api/tables/tasks/records/1/comments')
      )
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the body is exactly what was typed — no markup was invented
      const body = (await posted).postDataJSON() as { content?: string; body?: string }
      expect(body.content ?? body.body).toBe('Ask @Carol Dupont about the deposit.')

      // AND: the thread shows the same plain text
      await expect(
        page.getByTestId('comment').filter({ hasText: 'about the deposit' })
      ).toContainText('Ask @Carol Dupont about the deposit.')
    }
  )

  test(
    'APP-PAGES-COMMENTS-MENTION-009: editing a comment shows the mention as the name and saving keeps it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Dave's own comment mentioning Carol
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      const carol = await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      const posted = await request.post('/api/tables/tasks/records/1/comments', {
        data: { content: `@[${carol.user.id}] the landlord called.` },
      })
      expect(posted.status()).toBe(201)
      await page.goto('/task')

      // WHEN: Dave opens the edit box on it
      const comment = page.getByTestId('comment').filter({ hasText: 'the landlord called' })
      await comment.getByRole('button', { name: 'Edit' }).click()
      const editBox = page.getByRole('textbox', { name: 'Edit comment' })

      // THEN: the edit box reads the name, not the markup
      await expect(editBox).toHaveValue('@Carol Dupont the landlord called.')

      // WHEN: Dave appends to the text and saves
      await editBox.press('End')
      await editBox.pressSequentially(' Twice.')
      const patched = page.waitForRequest(
        (req) =>
          req.method() === 'PATCH' && req.url().includes('/api/tables/tasks/records/1/comments/')
      )
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the saved body still carries Carol's mention as markup
      const body = (await patched).postDataJSON() as { content?: string }
      expect(body.content).toBe(`@[${carol.user.id}] the landlord called. Twice.`)

      // AND: the thread reads the name again
      await expect(page.getByTestId('comment').filter({ hasText: 'Twice.' })).toContainText(
        '@Carol Dupont the landlord called. Twice.'
      )
    }
  )

  /**
   * 120 viewers — accounts the task table does not let read — whose names sort
   * before every reader's. The picker searches the account directory in name
   * order and keeps the readers, so a search that stops after one page of the
   * directory finds only these and offers nobody.
   */
  const SEED_ALPHABETICALLY_EARLIER_VIEWERS = `
    INSERT INTO auth.user (id, name, email, email_verified, role)
    SELECT 'viewer-' || lpad(g::text, 3, '0'),
           'Aaron Viewer ' || lpad(g::text, 3, '0'),
           'aaron.viewer.' || lpad(g::text, 3, '0') || '@example.com',
           true,
           'viewer'
    FROM generate_series(1, 120) AS g`

  test(
    'APP-PAGES-COMMENTS-MENTION-010: the picker finds a reader even when more than 100 people who cannot read the record sort before them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, signUp, createAuthenticatedMember }) => {
      // GIVEN: 120 viewers whose names sort before Carol's, Carol (a reader), and Dave writing
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await executeQuery(SEED_ALPHABETICALLY_EARLIER_VIEWERS)
      await signUp(CAROL)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')

      // WHEN: Dave opens the picker with a bare @
      await composer(page).click()
      await composer(page).pressSequentially('@')

      // THEN: Carol is offered
      await expect(mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })).toBeVisible()

      // AND: none of the viewers is, however early their names sort
      await expect(mentionPicker(page).getByRole('option', { name: /Aaron Viewer/ })).toHaveCount(0)
    }
  )

  /** A reader whose name sorts after every viewer seeded below. */
  const ZARA = {
    email: 'zara.martin@example.com',
    password: PASSWORD,
    name: 'Zara Martin',
  } as const

  /**
   * 2,100 viewers whose names all sort before Carol's and Zara's: more than any fixed page of the
   * directory.
   */
  const SEED_A_LARGE_DIRECTORY_OF_VIEWERS = `
    INSERT INTO auth.user (id, name, email, email_verified, role)
    SELECT 'bulk-viewer-' || lpad(g::text, 4, '0'),
           'Aaron Bulk ' || lpad(g::text, 4, '0'),
           'aaron.bulk.' || lpad(g::text, 4, '0') || '@example.com',
           true,
           'viewer'
    FROM generate_series(1, 2100) AS g`

  test(
    'APP-PAGES-COMMENTS-MENTION-011: the picker answers with a fixed number of queries however large the directory is, and still offers a reader sorting after 2,000 people who cannot read the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the restricted task thread on a server that reports how many
      // statements each request issued, two readers (Carol, Zara) and Dave writing.
      // The count is an env latched at boot, so this one boot is spawned.
      await startServerWithSchema(restrictedThreadApp, {
        mode: 'spawn',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await executeQuery(SEED_TASK)
      await signUp(CAROL)
      await signUp(ZARA)
      await createAuthenticatedMember(DAVE)

      const mentionable = '/api/tables/tasks/records/1/comments/mentionable?q='
      const readQueryCount = (headers: Record<string, string>): number => {
        const raw = headers['x-sovrium-db-queries']
        expect(
          raw,
          'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
        ).toBeDefined()
        return Number(raw)
      }
      const offeredNames = async (response: Awaited<ReturnType<typeof request.get>>) =>
        ((await response.json()) as { users: { name: string }[] }).users.map((u) => u.name)

      // A first call warms the per-process catalog probes, so the two
      // measured calls below compare like with like.
      expect((await request.get(mentionable)).status()).toBe(200)

      // WHEN: Dave's bare @ is answered over a directory of four people
      const small = await request.get(mentionable)
      expect(small.status()).toBe(200)
      const smallCount = readQueryCount(small.headers())
      // (positive control: both readers are offered, and never Dave)
      expect(await offeredNames(small)).toEqual(['Carol Dupont', 'Zara Martin'])

      // AND: the same bare @ is answered after 2,100 viewers who cannot read
      // the task join the directory, all sorting before both readers
      await executeQuery(SEED_A_LARGE_DIRECTORY_OF_VIEWERS)
      // Writing users moves the identity stamp, so the next request resolves its
      // caller in full once (per session, then remembered): warm up after the
      // seed so the measured call compares warm against warm, like the first pair.
      expect((await request.get(mentionable)).status()).toBe(200)
      const large = await request.get(mentionable)
      expect(large.status()).toBe(200)

      // THEN: the people offered are unchanged — Zara included, although more
      // than 2,000 non-readers sort before her
      expect(await offeredNames(large)).toEqual(['Carol Dupont', 'Zara Martin'])

      // AND: answering cost the same number of statements as over four people
      // cost-compare: uncached -- the mentionable directory is never kept by the read-set cache: both answers are computed
      expect(readQueryCount(large.headers())).toBe(smallCount)

      // AND: the composer offers Zara to Dave on the page itself
      await page.goto('/task')
      await composer(page).click()
      await composer(page).pressSequentially('@')
      await expect(mentionPicker(page).getByRole('option', { name: 'Zara Martin' })).toBeVisible()
      await expect(mentionPicker(page).getByRole('option', { name: /Aaron Bulk/ })).toHaveCount(0)
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-MENTION-REGRESSION: a writer mentions colleagues from the composer and every reader sees their names',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      signUp,
      signIn,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the restricted task thread, two readers sharing a prefix, a
      // viewer who cannot read, and Dave signed in last to write
      await startServerWithSchema(restrictedThreadApp)
      await executeQuery(SEED_TASK)
      await signUp(CAMILLE)
      const carol = await signUp(CAROL)
      const victor = await createAuthenticatedViewer(VICTOR)
      await createAuthenticatedMember(DAVE)
      await page.goto('/task')
      const picker = mentionPicker(page)

      await test.step('APP-PAGES-COMMENTS-MENTION-002: the picker offers only people who can read the record, never the writer', async () => {
        await composer(page).click()
        await composer(page).pressSequentially('@')
        await expect(picker.getByRole('option', { name: 'Carol Dupont' })).toBeVisible()
        await expect(picker.getByRole('option', { name: 'Victor Lambert' })).toHaveCount(0)
        await expect(picker.getByRole('option', { name: 'Dave Moreau' })).toHaveCount(0)
        await composer(page).pressSequentially('Vic')
        await expect(picker).toContainText('No matches')
        await expect(picker.getByRole('option')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await composer(page).fill('')
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-003: the picker is driven by the keyboard — arrows move, Enter and Tab pick, Escape closes', async () => {
        await composer(page).pressSequentially('@Ca')
        const options = picker.getByRole('option')
        await expect(options).toHaveCount(2)
        await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('ArrowDown')
        await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
        const secondName = (await options.nth(1).textContent())?.trim() ?? ''
        await page.keyboard.press('ArrowUp')
        await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(picker).toBeHidden()
        await expect(composer(page)).toHaveValue(new RegExp(`^@${secondName}\\s?$`))
        await expect(page.getByTestId('comment')).toHaveCount(0)
        await composer(page).pressSequentially(' and @Cam')
        await expect(picker.getByRole('option', { name: 'Camille Roux' })).toBeVisible()
        await page.keyboard.press('Tab')
        await expect(composer(page)).toHaveValue(/@Camille Roux\s?$/)
        await expect(composer(page)).toBeFocused()
        await composer(page).pressSequentially(' @Car')
        await expect(picker).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(picker).toBeHidden()
        await expect(composer(page)).toHaveValue(/@Camille Roux\s? @Car$/)
        await composer(page).fill('')
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-001: typing @ in the composer offers matching people and picking one inserts their name', async () => {
        await composer(page).pressSequentially('Lease draft is ready, @Car')
        await expect(picker.getByRole('option', { name: 'Carol Dupont' })).toBeVisible()
        await picker.getByRole('option', { name: 'Carol Dupont' }).click()
        await expect(picker).toBeHidden()
        await expect(composer(page)).toHaveValue(/^Lease draft is ready, @Carol Dupont\s?$/)
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-004: posting a picked mention sends @[id] markup and the thread shows the name, never the id', async () => {
        await composer(page).pressSequentially('please sign it.')
        const posted = page.waitForRequest(
          (req) =>
            req.method() === 'POST' && req.url().endsWith('/api/tables/tasks/records/1/comments')
        )
        await page.getByRole('button', { name: 'Submit comment' }).click()
        const body = (await posted).postDataJSON() as { content?: string; body?: string }
        const sent = body.content ?? body.body ?? ''
        expect(sent).toContain(`@[${carol.user.id}]`)
        expect(sent).not.toContain('@Carol Dupont')
        const comment = page.getByTestId('comment').filter({ hasText: 'Lease draft is ready' })
        await expect(comment).toContainText('Lease draft is ready, @Carol Dupont please sign it.')
        const html = await comment.innerHTML()
        expect(html).not.toContain('@[')
        expect(html).not.toContain(carol.user.id)
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-008: a typed @name that was not picked stays plain text', async () => {
        await composer(page).pressSequentially('Ask @Car')
        await expect(picker.getByRole('option', { name: 'Carol Dupont' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(picker).toBeHidden()
        await composer(page).pressSequentially('ol Dupont about the deposit.')
        const posted = page.waitForRequest(
          (req) =>
            req.method() === 'POST' && req.url().endsWith('/api/tables/tasks/records/1/comments')
        )
        await page.getByRole('button', { name: 'Submit comment' }).click()
        const body = (await posted).postDataJSON() as { content?: string; body?: string }
        expect(body.content ?? body.body).toBe('Ask @Carol Dupont about the deposit.')
        await expect(
          page.getByTestId('comment').filter({ hasText: 'about the deposit' })
        ).toContainText('Ask @Carol Dupont about the deposit.')
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-005: the reply composer offers the same picker and the reply shows the name', async () => {
        await page
          .getByTestId('comment')
          .filter({ hasText: 'Lease draft is ready' })
          .getByRole('button', { name: /reply/i })
          .click()
        const replyBox = page.getByRole('textbox', { name: 'Reply' })
        await replyBox.click()
        await replyBox.pressSequentially('@Car')
        await picker.getByRole('option', { name: 'Carol Dupont' }).click()
        await expect(replyBox).toHaveValue(/^@Carol Dupont\s?$/)
        await replyBox.pressSequentially('it is yours.')
        await page.getByRole('button', { name: 'Submit reply' }).click()
        const reply = page.getByTestId('comment-reply')
        await expect(reply).toContainText('@Carol Dupont it is yours.')
        const html = await reply.innerHTML()
        expect(html).not.toContain('@[')
        expect(html).not.toContain(carol.user.id)
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-009: editing a comment shows the mention as the name and saving keeps it', async () => {
        const comment = page.getByTestId('comment').filter({ hasText: 'Lease draft is ready' })
        await comment.getByRole('button', { name: 'Edit' }).click()
        const editBox = page.getByRole('textbox', { name: 'Edit comment' })
        await expect(editBox).toHaveValue('Lease draft is ready, @Carol Dupont please sign it.')
        await editBox.press('End')
        await editBox.pressSequentially(' Today.')
        const patched = page.waitForRequest(
          (req) =>
            req.method() === 'PATCH' && req.url().includes('/api/tables/tasks/records/1/comments/')
        )
        await page.getByRole('button', { name: 'Save' }).click()
        const body = (await patched).postDataJSON() as { content?: string }
        expect(body.content).toBe(
          `Lease draft is ready, @[${carol.user.id}] please sign it. Today.`
        )
        await expect(page.getByTestId('comment').filter({ hasText: 'Today.' })).toContainText(
          '@Carol Dupont please sign it. Today.'
        )
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-007: a mention of someone outside the record’s audience renders as @unknown user', async () => {
        const ghostId = 'b7c1e0f4-5d2a-4c1e-9f3b-000000000000'
        const posted = await request.post('/api/tables/tasks/records/1/comments', {
          data: {
            content: `Looping in @[${carol.user.id}], @[${victor.user.id}] and @[${ghostId}].`,
          },
        })
        expect(posted.status()).toBe(201)
        await page.reload()
        const comment = page.getByTestId('comment').filter({ hasText: 'Looping in' })
        await expect(comment).toContainText(
          'Looping in @Carol Dupont, @unknown user and @unknown user.'
        )
        await expect(comment).not.toContainText('Victor Lambert')
        const html = await comment.innerHTML()
        expect(html).not.toContain('@[')
        expect(html).not.toContain(victor.user.id)
        expect(html).not.toContain(ghostId)
      })

      await test.step('APP-PAGES-COMMENTS-MENTION-006: every reader of the thread sees the mention as the name, signed in or not', async () => {
        await startServerWithSchema(publicThreadApp)
        await executeQuery(SEED_ARTICLE)
        // The restart keeps the test's database, so Carol and Dave are still
        // registered: Dave signs back in rather than signing up again.
        await signIn({ email: DAVE.email, password: DAVE.password })
        const posted = await request.post('/api/tables/articles/records/1/comments', {
          data: { content: `Thanks @[${carol.user.id}] for the photos.` },
        })
        expect(posted.status()).toBe(201)
        await signOut()
        await page.goto('/article')
        const comment = page.getByTestId('comment').filter({ hasText: 'for the photos' })
        await expect(comment).toContainText('Thanks @Carol Dupont for the photos.')
        const html = await comment.innerHTML()
        expect(html).not.toContain('@[')
        expect(html).not.toContain(carol.user.id)
      })

      {
        await test.step('APP-PAGES-COMMENTS-MENTION-REGRESSION-2: the picker reaches readers past a page of people who cannot read the record', async () => {
          // Spawned: the query count MENTION-011 reads is an env latched at boot.
          await startServerWithSchema(restrictedThreadApp, {
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
          })
          await executeQuery(SEED_TASK)
          await executeQuery(SEED_ALPHABETICALLY_EARLIER_VIEWERS)
          await signUp(CAROL)
          await createAuthenticatedMember(DAVE)
          await page.goto('/task')
        })

        await test.step('APP-PAGES-COMMENTS-MENTION-010: the picker finds a reader even when more than 100 people who cannot read the record sort before them', async () => {
          await composer(page).click()
          await composer(page).pressSequentially('@')
          await expect(
            mentionPicker(page).getByRole('option', { name: 'Carol Dupont' })
          ).toBeVisible()
          await expect(
            mentionPicker(page).getByRole('option', { name: /Aaron Viewer/ })
          ).toHaveCount(0)
        })

        await test.step('APP-PAGES-COMMENTS-MENTION-011: the picker costs the same queries over 2,100 more non-readers, and reaches the reader sorting last', async () => {
          await signUp(ZARA)
          await signIn(DAVE)
          const mentionable = '/api/tables/tasks/records/1/comments/mentionable?q='
          const queries = (response: Awaited<ReturnType<typeof request.get>>) =>
            Number(response.headers()['x-sovrium-db-queries'])
          const names = async (response: Awaited<ReturnType<typeof request.get>>) =>
            ((await response.json()) as { users: { name: string }[] }).users.map((u) => u.name)
          expect((await request.get(mentionable)).status()).toBe(200)
          const before = await request.get(mentionable)
          expect(await names(before)).toEqual(['Carol Dupont', 'Zara Martin'])
          await executeQuery(SEED_A_LARGE_DIRECTORY_OF_VIEWERS)
          // The seed moves the identity stamp: one warm-up resolves the caller again, as above
          expect((await request.get(mentionable)).status()).toBe(200)
          const after = await request.get(mentionable)
          expect(await names(after)).toEqual(['Carol Dupont', 'Zara Martin'])
          expect(Number.isFinite(queries(before))).toBe(true)
          // cost-compare: uncached -- the mentionable directory is never kept by the read-set cache: both answers are computed
          expect(queries(after)).toBe(queries(before))
        })
      }
    }
  )
})
