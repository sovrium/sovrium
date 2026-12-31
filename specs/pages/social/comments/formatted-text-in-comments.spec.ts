/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for formatted text in comments
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-FORMATTING (DEC-1819)
 *
 * The comment box stays a text box with a toolbar that writes Markdown; the
 * server draws it through the one sanitiser and returns it as `contentHtml`.
 * Every test boots the corner shop's order page.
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

const NINA = { name: 'Nina Moreau', email: 'nina@shop.example' } as const

/** Select `words` inside the comment box, as a reader dragging over them would. */
const selectInBox = async (page: Page, words: string): Promise<void> => {
  await page.getByRole('textbox', { name: 'Write a comment' }).evaluate((box, target) => {
    const area = box as HTMLTextAreaElement
    const start = area.value.indexOf(target)
    area.focus()
    area.setSelectionRange(start, start + target.length)
  }, words)
}

/** The posted comment holding `text`. */
const postedComment = (page: Page, text: string) =>
  page.locator('[data-testid="comment"]').filter({ hasText: text })

/** A person whose name carries markup: it must read as text wherever it is drawn. */
const MALLORY_NAME = `Mallory <img src=x onerror="window.__commentRan='mention'">`

/**
 * One comment holding every hostile shape a writer could try, one per
 * paragraph, beside a safe link that must stay a link.
 */
const hostileComment = (malloryId: string): string =>
  [
    `Refund request, see our [refund policy](https://shop.example/refunds), cc @[${malloryId}]`,
    `Ask the [team page](https://shop.example/team "written by @[${malloryId}]") first`,
    `\`\`\`@[${malloryId}]\nrefund --order 1043\n\`\`\``,
    `<script>window.__commentRan = "script"</script>`,
    `<img src="x" onerror="window.__commentRan = 'img'">`,
    `<<script>script>window.__commentRan = "nested"<</script>/script><div><b onclick="window.__commentRan = 'malformed'">unclosed`,
    `[open the form](javascript:window.__commentRan='link')`,
    `[open it](JaVaScRiPt:window.__commentRan='case')`,
    `[the guide](&#106;avascript:window.__commentRan='entity')`,
    `[the guide](jav&#x09;ascript:window.__commentRan='tab')`,
    `[the scan](data:text/html;base64,PHNjcmlwdD53aW5kb3cuX19jb21tZW50UmFuPSJkYXRhIjwvc2NyaXB0Pg==)`,
    `<a href="javascript:window.__commentRan='anchor'">the anchor</a>`,
    `<svg onload="window.__commentRan = 'svg'"><circle r="4"/></svg>`,
    `<math><mi xlink:href="javascript:window.__commentRan='math'">x</mi></math>`,
  ].join('\n\n')

/** The formatting toolbar's buttons, in order. */
const FORMATTING_BUTTONS = ['Bold', 'Italic', 'Link', 'Bulleted list', 'Numbered list'] as const

/** The button names of the « Formatting » toolbar in a served document, parsed as a browser parses it. */
const servedToolbarButtons = (page: Page, html: string): Promise<readonly string[]> =>
  page.evaluate((source) => {
    const served = new DOMParser().parseFromString(source, 'text/html')
    const bar = served.querySelector('[role="toolbar"][aria-label="Formatting"]')
    return [...(bar?.querySelectorAll('button') ?? [])].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? ''
    )
  }, html)

/**
 * What in a piece of formatted text could run or lead to a script, parsed as a
 * browser parses it: an element that runs or loads, an event-handler
 * ATTRIBUTE, or a link whose address resolves to anything but http, https,
 * mailto or tel. Escaped text reads as text and is never a finding.
 */
const liveMarkupIn = (page: Page, html: string): Promise<readonly string[]> =>
  page.evaluate((source) => {
    const fragment = new DOMParser().parseFromString(`<body>${source}</body>`, 'text/html').body
    const running =
      'script,style,img,svg,math,iframe,frame,object,embed,link,meta,base,form,input,button,video,audio,source'
    const findings = [...fragment.querySelectorAll(running)].map((el) => `<${el.localName}>`)
    for (const el of fragment.querySelectorAll('*')) {
      for (const attribute of el.getAttributeNames()) {
        if (/^on/i.test(attribute)) findings.push(`${el.localName}[${attribute}]`)
      }
    }
    for (const el of fragment.querySelectorAll(
      '[href],[src],[action],[formaction],[xlink\\:href]'
    )) {
      for (const name of ['href', 'src', 'action', 'formaction', 'xlink:href']) {
        const address = el.getAttribute(name)
        if (address === null) continue
        // Resolved against an http page, as the thread resolves it
        const scheme = new URL(address, 'https://shop.example/order').protocol
        if (!['http:', 'https:', 'mailto:', 'tel:'].includes(scheme))
          findings.push(`${el.localName}[${name}=${scheme}]`)
      }
    }
    return findings
  }, html)

test.describe('US-PAGES-SOCIAL-COMMENTS-FORMATTING: formatted text in comments', () => {
  // APP-PAGES-COMMENTS-066 — the toolbar is in the page the server sends, for
  // whoever may write, before anything is focused (DEC-1830 point 1): a
  // keyboard or screen-reader user meets a « Formatting » toolbar of five
  // named, enabled buttons. Its behaviour may load on the composer's first
  // use; a button pressed before then still formats, so the button press comes
  // first and the shortcut only once the box shows the button's result.
  test(
    'APP-PAGES-COMMENTS-066: the comment box offers Bold, Italic, Link and the two lists from the page as served, before anything is focused and never to a visitor who may not write; bold and italic wrap the selected words by button or shortcut, and the posted comment is drawn with its bold, italics, link and list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Nina on order 1043's thread
      await startServerWithSchema(orderThreadApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      await page.goto('/order')
      const box = page.getByRole('textbox', { name: 'Write a comment' })

      // THEN: before anything is focused, the box carries its formatting
      // toolbar: five named buttons, each one usable
      const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
      for (const name of FORMATTING_BUTTONS) {
        await expect(toolbar.getByRole('button', { name })).toBeEnabled()
      }

      // AND: the toolbar is in the page as the server sent it
      const served = await (await page.request.get('/order')).text()
      expect(await servedToolbarButtons(page, served)).toEqual([...FORMATTING_BUTTONS])

      // AND: a visitor who may not write meets no toolbar
      const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const visitorPage = await visitor.newPage()
      await visitorPage.goto('/order')
      await expect(visitorPage.getByRole('heading', { name: 'Order 1043' })).toBeVisible()
      await expect(visitorPage.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0)
      await visitor.close()

      // WHEN: she writes her note and makes « Friday » bold with the button
      await box.fill('Ships Friday, the vase is fragile.')
      await selectInBox(page, 'Friday')
      await toolbar.getByRole('button', { name: 'Bold' }).click()

      // THEN: the box holds the Markdown around the word
      await expect(box).toHaveValue('Ships **Friday**, the vase is fragile.')

      // WHEN: she makes « fragile » italic with the shortcut
      await selectInBox(page, 'fragile')
      await page.keyboard.press('ControlOrMeta+i')

      // THEN: the box holds the Markdown around each word
      await expect(box).toHaveValue('Ships **Friday**, the vase is *fragile*.')

      // WHEN: she adds a link and a list, written as Markdown, and posts
      await box.fill(
        'Ships **Friday**, the vase is *fragile*. See the [packing guide](https://shop.example/packing).\n\n- bubble wrap\n- double box'
      )
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: the comment is drawn formatted
      const comment = postedComment(page, 'Ships')
      await expect(comment.locator('strong')).toHaveText('Friday')
      await expect(comment.locator('em')).toHaveText('fragile')
      const link = comment.getByRole('link', { name: 'packing guide' })
      await expect(link).toHaveAttribute('href', 'https://shop.example/packing')
      await expect(link).toHaveAttribute('rel', /nofollow/)
      await expect(link).toHaveAttribute('rel', /ugc/)
      await expect(comment.getByRole('listitem')).toHaveText(['bubble wrap', 'double box'])
      await expect(comment).not.toContainText('**')
    }
  )

  // APP-PAGES-COMMENTS-067 — what matters is the parsed markup, not the text:
  // escaped `&lt;img onerror=…&gt;` is harmless text a reader may well read,
  // so the assertion parses the formatted text as a browser does and finds no
  // element that runs or loads, no event-handler attribute and no link to
  // anything but http, https, mailto or tel (DEC-1830 point 2).
  test(
    'APP-PAGES-COMMENTS-067: a comment holding a script, an HTML tag with an event handler, a javascript: or data: link, however it is spelt, SVG or MathML, or a mention of a person whose name carries markup, is drawn as harmless text, nothing in it runs and no link in it leads to a script',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Mallory, whose name carries markup, and Nina on order 1043's thread
      await startServerWithSchema(orderThreadApp)
      const { user: mallory } = await createAuthenticatedUser({
        name: 'Mallory Dupuis',
        email: 'mallory@shop.example',
      })
      // The name is written as stored, so the reading does not rest on what the sign-up form keeps
      await executeQuery(`UPDATE auth.user SET name = $1 WHERE email = $2`, [
        MALLORY_NAME,
        'mallory@shop.example',
      ])
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })

      // WHEN: Nina posts a comment holding every hostile shape, and mentions Mallory
      const posted = await request.post('/api/tables/orders/records/1/comments', {
        data: { content: hostileComment(mallory.id) },
      })
      expect(posted.status(), await posted.text()).toBe(201)

      // THEN: the API's formatted text, parsed, holds nothing live
      const body = (await posted.json()) as { comment?: { contentHtml?: string } }
      const html = body.comment?.contentHtml
      expect(html, 'the comment carries no formatted text').toEqual(expect.any(String))
      expect(await liveMarkupIn(page, html ?? '')).toEqual([])
      // Positive control: the safe link of the same comment is kept as a link
      expect(html).toContain('href="https://shop.example/refunds"')

      // WHEN: Nina opens the thread
      await page.goto('/order')
      const comment = postedComment(page, 'Refund request')
      await expect(comment).toBeVisible()

      // THEN: nothing in the comment ran
      expect(await page.evaluate(() => (window as { __commentRan?: string }).__commentRan)).toBe(
        undefined
      )

      // AND: the drawn text holds no element that runs or loads, no
      // event-handler attribute and no link to a script (the row's own
      // controls are the thread's; the text is what the comment brought)
      const drawnText = comment.locator('p', { hasText: 'Refund request' }).locator('..')
      expect(await liveMarkupIn(page, await drawnText.innerHTML())).toEqual([])
      await expect(drawnText.getByRole('link', { name: 'refund policy' })).toHaveAttribute(
        'href',
        'https://shop.example/refunds'
      )

      // AND: Mallory's name reads as the text it is
      await expect(comment).toContainText(`@${MALLORY_NAME}`)
      // AND: a name written where no text is drawn, a link's title or a code
      // block's first line, leaves the link and the code exactly as written
      const teamLink = comment.locator('a[href="https://shop.example/team"]')
      await expect(teamLink).toHaveText('team page')
      expect(await teamLink.evaluate((link) => link.getAttributeNames().sort())).toEqual([
        'href',
        'rel',
      ])
      await expect(comment.locator('pre code')).toHaveText('refund --order 1043')
      await expect(comment).not.toContainText('written by')
    }
  )

  test(
    'APP-PAGES-COMMENTS-068: a plain comment written over several lines is drawn on as many lines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a plain comment on order 1043, written over three lines
      await startServerWithSchema(orderThreadApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Called the client.\nShe is out until Monday.\nWill call back then.' },
      })

      // WHEN: Nina opens the thread
      await page.goto('/order')

      // THEN: the three lines read on three lines
      const comment = postedComment(page, 'Called the client.')
      await expect(comment).toBeVisible()
      const lines = await comment.evaluate((row) => {
        const text = (row.querySelector('p') as HTMLElement | null)?.innerText ?? ''
        return text
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
      })
      expect(lines).toEqual([
        'Called the client.',
        'She is out until Monday.',
        'Will call back then.',
      ])
    }
  )

  // APP-PAGES-COMMENTS-077 — mentions survive formatting (DEC-1827 point 6).
  // The server draws `contentHtml` with each mention resolved, so the thread
  // parses no markup; a mention inside bold text must still read as the name,
  // and the `@[id]` markup must never reach the reader.
  test(
    'APP-PAGES-COMMENTS-077: a mention inside a formatted comment reads as the person name, kept in its bold, and the mention markup never shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Léa and Nina on order 1043's thread; Nina mentions Léa in bold
      await startServerWithSchema(orderThreadApp)
      const { user: lea } = await createAuthenticatedUser({
        name: 'Léa Fontaine',
        email: 'lea@shop.example',
      })
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })
      const posted = await request.post('/api/tables/orders/records/1/comments', {
        data: { content: `**@[${lea.id}] please call the courier** before noon.` },
      })
      expect(posted.status(), await posted.text()).toBe(201)

      // WHEN: Nina opens the thread
      await page.goto('/order')

      // THEN: the bold part reads « @Léa Fontaine please call the courier »
      const comment = postedComment(page, 'before noon.')
      await expect(comment.locator('strong')).toHaveText('@Léa Fontaine please call the courier')

      // AND: the markup is nowhere in what she reads
      await expect(comment).not.toContainText('@[')
      await expect(comment).not.toContainText(lea.id)
    }
  )

  // APP-PAGES-COMMENTS-078 — the toolbar follows the rule that draws the box,
  // a guest's included (DEC-1830 point 1): on a table that takes guest
  // comments, a signed-out visitor is served the toolbar beside the guest form.
  test(
    'APP-PAGES-COMMENTS-078: on a table that takes guest comments, a signed-out visitor meets the formatting toolbar beside the guest form, in the page as served, and its Bold button wraps the selected words',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, signOut }) => {
      // GIVEN: the shop's public news post, open to guest comments
      await startServerWithSchema(newsPostApp)
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/posts/records', {
        data: { fields: { title: 'Spring opening hours' } },
      })
      await signOut()

      // WHEN: a visitor who is signed in to nothing opens the post
      await page.goto('/news')

      // THEN: the guest form is there, and beside it the toolbar, its five
      // buttons usable before anything is focused
      await expect(page.getByLabel(/name/i).first()).toBeVisible()
      const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
      for (const name of FORMATTING_BUTTONS) {
        await expect(toolbar.getByRole('button', { name })).toBeEnabled()
      }

      // AND: the toolbar is in the page as the server sent it
      const served = await (await page.request.get('/news')).text()
      expect(await servedToolbarButtons(page, served)).toEqual([...FORMATTING_BUTTONS])

      // WHEN: once the thread is live, she writes her comment and makes
      // « Saturday » bold with the button
      await waitForIslandReady(page, 'section[data-component="comments"][data-island="comments"]')
      const box = page.getByRole('textbox', { name: /comment/i })
      await box.fill('Open on Saturday too?')
      await box.evaluate((area) => {
        const text = area as HTMLTextAreaElement
        const start = text.value.indexOf('Saturday')
        text.focus()
        text.setSelectionRange(start, start + 'Saturday'.length)
      })
      await toolbar.getByRole('button', { name: 'Bold' }).click()

      // THEN: the box holds the Markdown around the word
      await expect(box).toHaveValue('Open on **Saturday** too?')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One boot of the order page serves every member step; Léa and Mallory are
  // signed up first so Nina, signed up last, writes every comment. The guest
  // step reboots on the public news post.
  // Generated from 5 @spec tests.
  // ============================================================================
  test(
    'APP-PAGES-COMMENTS-FORMATTING-REGRESSION: a member formats her comment, a hostile comment stays harmless text, a plain comment keeps its lines, and a mention inside bold reads as the name',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      signOut,
    }) => {
      await startServerWithSchema(orderThreadApp)
      const { user: lea } = await createAuthenticatedUser({
        name: 'Léa Fontaine',
        email: 'lea@shop.example',
      })
      const { user: mallory } = await createAuthenticatedUser({
        name: 'Mallory Dupuis',
        email: 'mallory@shop.example',
      })
      await executeQuery(`UPDATE auth.user SET name = $1 WHERE email = $2`, [
        MALLORY_NAME,
        'mallory@shop.example',
      ])
      await createAuthenticatedUser(NINA)
      await request.post('/api/tables/orders/records', {
        data: { fields: { reference: 'ORD-1043' } },
      })

      await test.step('APP-PAGES-COMMENTS-066: the served toolbar formats the selection and the comment is drawn formatted', async () => {
        await page.goto('/order')
        const box = page.getByRole('textbox', { name: 'Write a comment' })
        const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
        for (const name of FORMATTING_BUTTONS) {
          await expect(toolbar.getByRole('button', { name })).toBeEnabled()
        }
        const served = await (await page.request.get('/order')).text()
        expect(await servedToolbarButtons(page, served)).toEqual([...FORMATTING_BUTTONS])
        const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const visitorPage = await visitor.newPage()
        await visitorPage.goto('/order')
        await expect(visitorPage.getByRole('heading', { name: 'Order 1043' })).toBeVisible()
        await expect(visitorPage.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0)
        await visitor.close()
        await box.fill('Ships Friday, the vase is fragile.')
        await selectInBox(page, 'Friday')
        await toolbar.getByRole('button', { name: 'Bold' }).click()
        await expect(box).toHaveValue('Ships **Friday**, the vase is fragile.')
        await selectInBox(page, 'fragile')
        await page.keyboard.press('ControlOrMeta+i')
        await expect(box).toHaveValue('Ships **Friday**, the vase is *fragile*.')
        await page.getByRole('button', { name: 'Submit comment' }).click()
        const comment = postedComment(page, 'Ships')
        await expect(comment.locator('strong')).toHaveText('Friday')
        await expect(comment.locator('em')).toHaveText('fragile')
      })

      await test.step('APP-PAGES-COMMENTS-067: a hostile comment is drawn as harmless text', async () => {
        const posted = await request.post('/api/tables/orders/records/1/comments', {
          data: { content: hostileComment(mallory.id) },
        })
        expect(posted.status()).toBe(201)
        const html = ((await posted.json()) as { comment?: { contentHtml?: string } }).comment
          ?.contentHtml
        expect(html).toEqual(expect.any(String))
        expect(await liveMarkupIn(page, html ?? '')).toEqual([])
        await page.goto('/order')
        const comment = postedComment(page, 'Refund request')
        await expect(comment).toBeVisible()
        expect(await page.evaluate(() => (window as { __commentRan?: string }).__commentRan)).toBe(
          undefined
        )
        const drawnText = comment.locator('p', { hasText: 'Refund request' }).locator('..')
        expect(await liveMarkupIn(page, await drawnText.innerHTML())).toEqual([])
        await expect(comment).toContainText(`@${MALLORY_NAME}`)
      })

      await test.step('APP-PAGES-COMMENTS-068: a plain comment keeps its lines', async () => {
        await request.post('/api/tables/orders/records/1/comments', {
          data: { content: 'Called the client.\nShe is out until Monday.' },
        })
        await page.goto('/order')
        const lines = await postedComment(page, 'Called the client.').evaluate((row) =>
          ((row.querySelector('p') as HTMLElement | null)?.innerText ?? '')
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        )
        expect(lines).toEqual(['Called the client.', 'She is out until Monday.'])
      })

      await test.step('APP-PAGES-COMMENTS-077: a mention inside bold reads as the name', async () => {
        await request.post('/api/tables/orders/records/1/comments', {
          data: { content: `**@[${lea.id}] please call the courier** before noon.` },
        })
        await page.goto('/order')
        const comment = postedComment(page, 'before noon.')
        await expect(comment.locator('strong')).toHaveText('@Léa Fontaine please call the courier')
        await expect(comment).not.toContainText('@[')
        await expect(comment).not.toContainText(lea.id)
      })

      await test.step('APP-PAGES-COMMENTS-078: a guest meets the toolbar and its Bold formats her words', async () => {
        // Reboot: a public post open to guest comments, on a fresh database
        await startServerWithSchema(newsPostApp, { freshDatabase: true })
        await createAuthenticatedUser(NINA)
        await request.post('/api/tables/posts/records', {
          data: { fields: { title: 'Spring opening hours' } },
        })
        await signOut()
        await page.goto('/news')
        const toolbar = page.getByRole('toolbar', { name: 'Formatting' })
        for (const name of FORMATTING_BUTTONS) {
          await expect(toolbar.getByRole('button', { name })).toBeEnabled()
        }
        const served = await (await page.request.get('/news')).text()
        expect(await servedToolbarButtons(page, served)).toEqual([...FORMATTING_BUTTONS])
        await waitForIslandReady(page, 'section[data-component="comments"][data-island="comments"]')
        const box = page.getByRole('textbox', { name: /comment/i })
        await box.fill('Open on Saturday too?')
        await box.evaluate((area) => {
          const text = area as HTMLTextAreaElement
          const start = text.value.indexOf('Saturday')
          text.focus()
          text.setSelectionRange(start, start + 'Saturday'.length)
        })
        await toolbar.getByRole('button', { name: 'Bold' }).click()
        await expect(box).toHaveValue('Open on **Saturday** too?')
      })
    }
  )
})
