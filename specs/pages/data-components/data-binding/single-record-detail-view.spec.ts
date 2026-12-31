/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Single Record Detail Page
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-004
 */

/**
 * Bodies for APP-PAGES-DATA-026..028, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema, which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQueryFn
  readonly page: Page
  readonly request: APIRequestContext
}

const runData026 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<SpecContext, 'page' | 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  // GIVEN: The ordinary data-binding shape every detail page uses —
  // `content: '$record.<field>'` on a component under a single-mode
  // dataSource. Nothing here is unusual or opt-in; APP-PAGES-DATA-018 above
  // already exercises the identical shape.
  //
  // WHY `container` AND NOT `text`: the component type decides which renderer receives the
  // substituted string, and `container` is the narrowest legal config whose renderer accepts an
  // author's HTML.
  //
  // The rule: a value that comes from a record is written as text, whatever
  // it begins with. The CONFIG author's literal decides which branch an
  // element takes, never the stored value.
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      {
        name: 'authors',
        fields: [
          { name: 'slug', type: 'single-line-text' },
          { name: 'bio', type: 'long-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'author-detail',
        path: '/authors/:slug',
        meta: { lang: 'en-US', title: 'Author', description: 'Author detail' },
        components: [
          {
            type: 'container',
            props: { id: 'author-detail' },
            dataSource: { table: 'authors', mode: 'single', param: 'slug' },
            children: [{ type: 'container', props: { id: 'author-bio' }, content: '$record.bio' }],
          },
        ],
      },
    ],
  })

  // AND: Two authors. `safe-author` is the POSITIVE CONTROL — an ordinary
  // bio that does not open with a tag. Without it a green run could mean
  // "the binding rendered nothing at all", and every absence assertion
  // below would hold vacuously.
  await executeQuery([
    "INSERT INTO authors (slug, bio) VALUES ('safe-author', 'Writes about databases.')",
    `INSERT INTO authors (slug, bio) VALUES ('xss-author', '<script>alert("xss")</script><img src=x onerror="alert(1)">')`,
  ])

  // AND: The control page renders its bound value — the binding works.
  await page.goto('/authors/safe-author')
  await expect(page.locator('#author-bio')).toContainText('Writes about databases.')

  // WHEN: A visitor opens the page bound to the hostile record.
  await page.goto('/authors/xss-author')

  // THEN: The bound element exists and still carries the record value. `textContent` (not
  // `toContainText`, which reads innerText) because the characters are written as a text node: the
  // whole value must be there, or the absence assertions below would hold vacuously.
  const bio = page.locator('#author-bio')
  await expect(bio).toBeVisible()
  expect(await bio.textContent()).toContain('alert("xss")')

  // AND: No live element was created from the record value. Scoped to the bound element, because a
  // Sovrium page legitimately injects its own runtime scripts at the body level: an unscoped
  // `page.locator('script')` count would be noise, not signal.
  await expect(bio.locator('script')).toHaveCount(0)
  await expect(bio.locator('[onerror], [onclick], [onload]')).toHaveCount(0)
  await expect(bio.locator('img[src="x"]')).toHaveCount(0)
}

const runData027 = async ({
  page,
  startServerWithSchema,
  executeQuery,
}: Pick<SpecContext, 'page' | 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  // GIVEN: An author HTML template that interpolates a bound value into an
  // ATTRIBUTE rather than into text — `content: '<img alt="$record.bio">'`.
  //
  // WHY THIS IS A DISTINCT CASE FROM -026. There the author's literal is text; here the author
  // wrote HTML deliberately, so the template is meant to render as markup and the value lands in an
  // ATTRIBUTE. The rule is the same: a record value stays the value of the attribute it is bound
  // to, whatever characters it holds.
  //
  // The substitution applies the full five-character escape, because it cannot tell a text
  // destination from an attribute one.
  //
  // HOW THIS IS ASSERTED — with the PARSER, not a regex: the characters of the value still appear
  // inside `alt`, harmlessly, as text. Only asking the DOM which ATTRIBUTES the element carries
  // answers the question.
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      {
        name: 'authors',
        fields: [
          { name: 'slug', type: 'single-line-text' },
          { name: 'bio', type: 'long-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'author-detail',
        path: '/authors/:slug',
        meta: { lang: 'en-US', title: 'Author', description: 'Author detail' },
        components: [
          {
            type: 'container',
            props: { id: 'author-detail' },
            dataSource: { table: 'authors', mode: 'single', param: 'slug' },
            children: [
              {
                type: 'container',
                props: { id: 'author-avatar' },
                content: '<img id="avatar" src="/assets/portrait.png" alt="$record.bio">',
              },
            ],
          },
        ],
      },
    ],
  })

  // AND: Three authors. `plain-author` is the POSITIVE CONTROL that the
  // attribute binding works at all; `angle-author` is the INVERSE control
  // for over-escaping; `quote-author` carries the payload.
  await executeQuery([
    "INSERT INTO authors (slug, bio) VALUES ('plain-author', 'Writes about databases.')",
    "INSERT INTO authors (slug, bio) VALUES ('angle-author', 'Proved a < b and Q4 > Q3')",
    `INSERT INTO authors (slug, bio) VALUES ('quote-author', '" onerror="alert(1)')`,
  ])

  // AND: The control page renders the author's own markup AND puts the
  // bound value in the attribute. Without this the assertions below could
  // hold because the template never rendered an <img> in the first place.
  await page.goto('/authors/plain-author')
  await expect(page.locator('#avatar')).toBeAttached()
  await expect(page.locator('#avatar')).toHaveAttribute('alt', 'Writes about databases.')

  // AND: The INVERSE control. `a < b` and `Q4 > Q3` are ordinary prose. The escape applied at the
  // substitution point must survive the browser's own entity decoding and leave the reader looking
  // at the characters the author stored, never at `a &lt; b`.
  await page.goto('/authors/angle-author')
  await expect(page.locator('#avatar')).toHaveAttribute('alt', 'Proved a < b and Q4 > Q3')

  // WHEN: A visitor opens the page bound to the hostile record.
  await page.goto('/authors/quote-author')

  // THEN: The image is still one element with one author-written attribute set. Read through the
  // DOM.
  const avatar = page.locator('#avatar')
  await expect(avatar).toBeAttached()
  await expect(avatar).not.toHaveAttribute('onerror')

  // AND: The stored value round-tripped whole into the attribute it was bound to. This is the
  // assertion that discriminates.
  await expect(avatar).toHaveAttribute('alt', '" onerror="alert(1)')

  // AND: Nothing anywhere in the bound subtree acquired an event-handler attribute.
  await expect(page.locator('#author-detail [onerror], #author-detail [onload]')).toHaveCount(0)
}

const runData028 = async ({
  page,
  request,
  startServerWithSchema,
  executeQuery,
}: Pick<
  SpecContext,
  'page' | 'request' | 'startServerWithSchema' | 'executeQuery'
>): Promise<void> => {
  // GIVEN: Two things neither -026 nor -027 exercises.
  //
  // 1. A PREFIXED template — `content: 'Bio: $record.bio'`, where the binding is not at position
  //   0. The guarantee "record data renders as text" holds for every template, wherever the binding
  //   sits in it.
  //
  // 2. An ANONYMOUS write. The cases above store their value with `executeQuery`; here it arrives
  //   through a public form. A form declaring no `access` block is open to anonymous callers and
  //   its submission writes a row into the bound table, which every later visitor to the detail
  //   page reads.
  await startServerWithSchema({
    name: 'test-app',
    tables: [
      {
        name: 'authors',
        fields: [
          { name: 'slug', type: 'single-line-text' },
          { name: 'bio', type: 'long-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'author-signup',
        title: 'Add your bio',
        submitTo: { table: 'authors' },
        fields: [
          { kind: 'table-field', column: 'slug', required: true },
          { kind: 'table-field', column: 'bio', required: true },
        ],
      },
    ],
    pages: [
      {
        name: 'author-detail',
        path: '/authors/:slug',
        meta: { lang: 'en-US', title: 'Author', description: 'Author detail' },
        components: [
          {
            type: 'container',
            props: { id: 'author-detail' },
            dataSource: { table: 'authors', mode: 'single', param: 'slug' },
            children: [
              { type: 'container', props: { id: 'author-bio' }, content: 'Bio: $record.bio' },
            ],
          },
        ],
      },
    ],
  })

  // AND: A POSITIVE CONTROL row through the same anonymous route, so a
  // green run cannot mean "the form rejected everything".
  const safeSubmission = await request.post('/api/forms/author-signup/submissions', {
    data: { slug: 'safe-author', bio: 'Writes about databases.' },
  })
  expect(safeSubmission.status()).toBe(201)

  // WHEN: An anonymous stranger submits the payload through the same form.
  // No session, no account, no invitation.
  const hostileSubmission = await request.post('/api/forms/author-signup/submissions', {
    data: { slug: 'xss-author', bio: '<img src=z onerror="alert(1)">' },
  })

  // THEN: The submission is accepted — this is a legitimate public form. The render side owns the
  // guarantee.
  expect(hostileSubmission.status()).toBe(201)

  // AND: The row really is on disk, byte for byte, so the render assertions below are about the
  // value as it was sent.
  const stored = await executeQuery("SELECT bio FROM authors WHERE slug = 'xss-author'")
  expect(stored.rows[0]?.['bio']).toBe('<img src=z onerror="alert(1)">')

  // AND: The control page renders — the prefixed binding works.
  await page.goto('/authors/safe-author')
  await expect(page.locator('#author-bio')).toHaveText('Bio: Writes about databases.')

  // WHEN: Any later visitor opens the page bound to the hostile record.
  await page.goto('/authors/xss-author')

  // THEN: The payload is TEXT. An EXACT text match, not a `toContain`: the whole value is on the
  // page, as a text node.
  const bio = page.locator('#author-bio')
  await expect(bio).toBeVisible()
  await expect(bio).toHaveText('Bio: <img src=z onerror="alert(1)">')

  // AND: Nothing was parsed as markup. Scoped to the bound element, since a
  // Sovrium page legitimately injects its own runtime scripts at the body
  // level.
  await expect(bio.locator('img')).toHaveCount(0)
  await expect(bio.locator('[onerror], [onload], [onclick]')).toHaveCount(0)
}

/**
 * An item page bound to one record, printing its status, with a "Mark done"
 * button that reloads the same page and an "Archive" button that moves the
 * reader to a confirmation page.
 */
const itemDeskApp = {
  name: 'item-desk',
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all', update: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: [
            { value: 'todo', label: 'To do' },
            { value: 'done', label: 'Done' },
            { value: 'archived', label: 'Archived' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'item',
      path: '/items/:id',
      meta: { lang: 'en-GB', title: 'Item', description: 'One item' },
      dataSource: { table: 'items', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'text',
          element: 'p',
          props: { id: 'item-status' },
          content: '$record.status',
        },
        {
          type: 'button',
          content: 'Mark done',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'items',
            data: { status: 'done' },
            onSuccess: { type: 'navigate', navigate: '/items/$record.id' },
          },
        },
        {
          type: 'button',
          content: 'Archive',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'items',
            data: { status: 'archived' },
            onSuccess: { type: 'navigate', navigate: '/archived' },
          },
        },
      ],
    },
    {
      name: 'archived',
      path: '/archived',
      meta: { lang: 'en-GB', title: 'Archived', description: 'Archived' },
      components: [{ type: 'text', element: 'h1', content: 'Item archived' }],
    },
  ],
} as const

const ITEM_DESK_ROWS =
  "INSERT INTO items (id, title, status) VALUES (1, 'Renew the lease', 'todo'), (2, 'Order chairs', 'todo')"

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: Single Record Detail Page', () => {
  test(
    'APP-PAGES-DATA-015: mode single fetches a single record by route parameter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a detail page with dataSource in single mode
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
              { name: 'content', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/blog/:slug',
            meta: { lang: 'en-US', title: 'Post', description: 'Blog post detail' },
            components: [
              {
                type: 'container',
                props: { id: 'post-detail' },
                dataSource: { table: 'posts', mode: 'single', param: 'slug' },
                children: [
                  {
                    type: 'text',
                    props: { id: 'post-title' },
                    content: '$record.title',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, slug, content) VALUES ('My First Post', 'my-first-post', 'Content here')",
      ])

      // WHEN: navigating to a specific post by slug
      await page.goto('/blog/my-first-post')

      // THEN: the single record should be fetched and rendered
      await expect(page.locator('#post-detail')).toBeVisible()
      await expect(page.locator('#post-title')).toContainText('My First Post')
    }
  )

  test(
    'APP-PAGES-DATA-016: param matches record by the specified route parameter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a detail page with param: 'slug' matching against the slug field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/blog/:slug',
            meta: { lang: 'en-US', title: 'Post', description: 'Post detail' },
            components: [
              {
                type: 'container',
                props: { id: 'post-detail' },
                dataSource: { table: 'posts', mode: 'single', param: 'slug' },
                children: [
                  {
                    type: 'text',
                    props: { id: 'post-title' },
                    content: '$record.title',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, slug) VALUES ('Hello World Post', 'hello-world')",
      ])

      // WHEN: navigating to a post with a known slug
      await page.goto('/blog/hello-world')

      // THEN: the record matching that slug should be displayed
      await expect(page.locator('#post-title')).toContainText('Hello World Post')
    }
  )

  test(
    'APP-PAGES-DATA-017: non-existent record returns 404 page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a detail page with single record mode
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/blog/:slug',
            meta: { lang: 'en-US', title: 'Post', description: 'Post detail' },
            components: [
              {
                type: 'container',
                props: { id: 'post-detail' },
                dataSource: { table: 'posts', mode: 'single', param: 'slug' },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to a non-existent slug
      const response = await page.goto('/blog/nonexistent-slug-xyz')

      // THEN: the server should return a 404 status
      expect(response?.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATA-018: $record variables resolve to single record field values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single record page with multiple $record.* template variables
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'slug', type: 'single-line-text' },
              { name: 'content', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'post-detail',
            path: '/blog/:slug',
            meta: { lang: 'en-US', title: 'Post', description: 'Post detail' },
            components: [
              {
                type: 'container',
                props: { id: 'post-detail' },
                dataSource: { table: 'posts', mode: 'single', param: 'slug' },
                children: [
                  {
                    type: 'text',
                    props: { id: 'post-title' },
                    content: '$record.title',
                  },
                  {
                    type: 'text',
                    props: { id: 'post-content' },
                    content: '$record.content',
                  },
                ],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, slug, content) VALUES ('My First Post', 'my-first-post', 'This is the content')",
      ])

      // WHEN: navigating to a specific post
      await page.goto('/blog/my-first-post')

      // THEN: all $record.* variables should resolve to actual field values
      await expect(page.locator('#post-title')).toContainText('My First Post')
      await expect(page.locator('#post-content')).toContainText('This is the content')
    }
  )

  test(
    'APP-PAGES-DATA-026: a $record value that opens with a tag is escaped, never promoted to raw HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The ordinary data-binding shape every detail page uses —
      // WHEN: A visitor opens the page bound to the hostile record.
      // THEN: The bound element exists and still carries the record value.
      await runData026({ page, startServerWithSchema, executeQuery })
      // The workflow ends on the hostile record's page with the value inert.
      await expect(page.locator('#author-bio').locator('script')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-027: a record value interpolated into an author HTML ATTRIBUTE cannot mint a second attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: An author HTML template that interpolates a bound value into an
      // WHEN: A visitor opens the page bound to the hostile record.
      // THEN: The image is still one element with one author-written attribute
      await runData027({ page, startServerWithSchema, executeQuery })
      // The workflow ends with no attribute minted out of the record value.
      await expect(page.locator('[onerror], [onclick], [onload]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-028: a payload stored by an anonymous form submission renders as text in a PREFIXED template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two things neither -026 nor -027 exercises.
      // WHEN: An anonymous stranger submits the payload through the same form.
      // THEN: The submission is accepted — this is a legitimate public form and
      await runData028({ page, request, startServerWithSchema, executeQuery })
      // The workflow ends with the stored payload still inert on the page.
      await expect(page.locator('script[data-from-record]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-062: an avatar placed on a page bound to one record reads the record — its name as the accessible label and as initials while the photo is empty — and never prints a $record token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a people directory whose person page is bound to one record by
      // its own dataSource, with an avatar and a sentence directly in the page
      await startServerWithSchema({
        name: 'people-directory',
        tables: [
          {
            id: 1,
            name: 'people',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'photo', type: 'single-attachment' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'person',
            path: '/people/:id',
            meta: { lang: 'en-US', title: 'Person', description: 'One person' },
            dataSource: { table: 'people', mode: 'single', param: 'id' },
            components: [
              {
                type: 'avatar',
                src: '$record.photo',
                label: '$record.name',
                size: 'lg',
                props: { id: 'person-avatar' },
              },
              { type: 'text', element: 'p', props: { id: 'person-name' }, content: '$record.name' },
            ],
          },
        ],
      })
      await executeQuery(["INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')"])

      // WHEN: a visitor opens Ada's page
      const response = await page.goto('/people/1')
      expect(response?.status()).toBe(200)

      // THEN (control): the sentence beside it reads the record
      await expect(page.locator('#person-name')).toHaveText('Ada Lovelace')

      // AND: the avatar is announced by the person's name
      const avatar = page.locator('#person-avatar')
      await expect(avatar).toHaveAttribute('aria-label', 'Ada Lovelace')

      // AND: with no photo stored it draws the initials derived from the name,
      // the documented fallback, rather than a picture at a broken address
      await expect(avatar.locator('[data-avatar-initials]')).toHaveText('AL')
      await expect(avatar.locator('img[src*="$record"]')).toHaveCount(0)

      // AND: no $record token reaches the served page — not in the label, the
      // alternative text nor the picture's address
      expect(await response?.text()).not.toContain('$record')
    }
  )

  test(
    'APP-PAGES-DATA-063: a page bound to one record by a route parameter not named id reads the record that parameter names, and still answers 404 for one that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a library whose shelf page names its segment after what it holds,
      // `/shelves/:shelf`, with no `shelf` column on the table — so the segment
      // can only name the record by its id — and whose author page names its
      // segment `slug`, after a column the table does have
      await startServerWithSchema({
        name: 'library',
        tables: [
          {
            id: 1,
            name: 'shelves',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'authors',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'shelf',
            path: '/shelves/:shelf',
            meta: { lang: 'en-US', title: 'Shelf', description: 'One shelf' },
            dataSource: { table: 'shelves', mode: 'single', param: 'shelf' },
            components: [
              { type: 'text', element: 'h1', props: { id: 'shelf-name' }, content: '$record.name' },
            ],
          },
          {
            name: 'author',
            path: '/authors/:slug',
            meta: { lang: 'en-US', title: 'Author', description: 'One author' },
            dataSource: { table: 'authors', mode: 'single', param: 'slug' },
            components: [
              {
                type: 'text',
                element: 'h1',
                props: { id: 'author-name' },
                content: '$record.name',
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')",
        "INSERT INTO authors (id, name, slug) VALUES (1, 'Mary Shelley', 'mary-shelley')",
      ])

      // WHEN: a visitor opens the second shelf
      const shelf = await page.goto('/shelves/2')

      // THEN: the page answers and reads the shelf the segment names, by its id
      expect(shelf?.status()).toBe(200)
      await expect(page.locator('#shelf-name')).toHaveText('Poetry')

      // WHEN: she opens a shelf that does not exist
      const missing = await page.goto('/shelves/99')

      // THEN: the page answers 404, as for any missing record
      expect(missing?.status()).toBe(404)

      // WHEN (control): she opens an author by the slug column its segment is named after
      const author = await page.goto('/authors/mary-shelley')

      // THEN: a segment named after a column still matches that column
      expect(author?.status()).toBe(200)
      await expect(page.locator('#author-name')).toHaveText('Mary Shelley')
    }
  )

  test(
    'APP-PAGES-DATA-064: a crud update button placed on a page bound to one record writes its data to that record and shows its success toast, as the delete button beside it acts on the same record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a task page bound to one record by its own dataSource, carrying
      // a one-press "Mark done" update button and a delete button
      await startServerWithSchema({
        name: 'task-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'status',
                type: 'single-select',
                options: [
                  { value: 'open', label: 'Open' },
                  { value: 'done', label: 'Done' },
                ],
              },
            ],
            permissions: {
              read: 'authenticated',
              update: 'authenticated',
              delete: 'authenticated',
            },
          },
        ],
        pages: [
          {
            name: 'task',
            path: '/tasks/:id',
            access: 'authenticated',
            meta: { lang: 'en-US', title: 'Task', description: 'One task' },
            dataSource: { table: 'tasks', mode: 'single', param: 'id' },
            components: [
              { type: 'text', element: 'h1', content: '$record.title' },
              {
                type: 'button',
                label: 'Mark done',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'tasks',
                  data: { status: 'done' },
                  onSuccess: { toast: { message: 'Task marked done', variant: 'success' } },
                },
              },
              {
                type: 'button',
                label: 'Delete',
                action: { type: 'crud', operation: 'delete', table: 'tasks' },
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO tasks (id, title, status) VALUES (1, 'Write report', 'open'), (2, 'File expenses', 'open')",
      ])
      await createAuthenticatedMember({ email: 'nadia@desk.example' })

      // WHEN: a member opens the first task and presses "Mark done"
      await page.goto('/tasks/1')
      await expect(page.getByRole('heading', { name: 'Write report' })).toBeVisible()
      const write = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().endsWith('/api/tables/tasks/records/1')
      )
      await page.getByRole('button', { name: 'Mark done' }).click()

      // THEN: the page's record is written — a PATCH to task 1 that succeeds
      expect((await write).status()).toBe(200)

      // AND: the success toast is shown
      await expect(page.getByText('Task marked done')).toBeVisible()

      // AND: task 1 is done and task 2 is untouched
      const first = await page.request.get('/api/tables/tasks/records/1')
      expect(((await first.json()) as { fields: { status: unknown } }).fields.status).toBe('done')
      const second = await page.request.get('/api/tables/tasks/records/2')
      expect(((await second.json()) as { fields: { status: unknown } }).fields.status).toBe('open')
    }
  )

  test(
    'APP-PAGES-DATA-065: a form created under a page whose route parameter names no column is accepted under the record the page shows, and a segment naming no record is refused as a missing parent, never a server error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a library whose shelf page names its segment after what it holds,
      // `/shelves/:shelf`, with no `shelf` column on the table, and embeds an
      // "Add a book" form whose shelf reference is locked to the page's record
      await startServerWithSchema(shelfFormApp)
      await executeQuery("INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')")

      // WHEN: a visitor opens the second shelf and adds a book from its form
      await page.goto('/shelves/2')
      await expect(page.locator('#shelf-name')).toHaveText('Poetry')
      await expect(page.locator('input[name="shelf_ref"][type="hidden"]')).toHaveValue('2')
      await page.getByLabel('Title').fill('Leaves of Grass')
      const submitted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/add-book/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Add book' }).click()

      // THEN: the submission is accepted under the shelf the page shows
      expect((await submitted).status()).toBe(201)

      // WHEN: the same form is posted from a shelf that does not exist, and from
      // a segment no id could hold
      const missing = await request.post('/api/forms/add-book/submissions', {
        headers: { referer: '/shelves/99' },
        data: { title: 'Probe missing', shelf_ref: '99' },
      })
      const malformed = await request.post('/api/forms/add-book/submissions', {
        headers: { referer: '/shelves/not-a-shelf' },
        data: { title: 'Probe malformed', shelf_ref: 'not-a-shelf' },
      })

      // THEN: both are refused as a missing parent record, the malformed one
      // exactly as the missing one, and neither is a server error
      expect(missing.status()).toBe(422)
      expect(malformed.status()).toBe(422)
      expect(await malformed.json()).toEqual(await missing.json())

      // AND: only the book added from the real shelf was stored
      const { rows } = await executeQuery('SELECT title, shelf_ref FROM books ORDER BY id')
      expect(rows).toEqual([{ title: 'Leaves of Grass', shelf_ref: '2' }])
    }
  )

  test(
    'APP-PAGES-DATA-066: a page bound to one record by a date column answers 404 for a segment that is no calendar date, as for a date no record holds, and reads the record of a real date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an events calendar whose event page is addressed by the event's
      // day, `/events/:day`, after the table's `day` date column
      await startServerWithSchema(eventsCalendarApp)
      await executeQuery(
        "INSERT INTO events (id, name, day) VALUES (1, 'Pi Day meetup', '2026-03-14'), (2, 'Spring cleanup', '2026-03-21')"
      )

      // WHEN: a visitor opens the event of a real date
      const event = await page.goto('/events/2026-03-14')

      // THEN: the page reads the event held on that day
      expect(event?.status()).toBe(200)
      await expect(page.locator('#event-name')).toHaveText('Pi Day meetup')

      // WHEN: she opens a day that is shaped like a date but is not one, a
      // segment that is no date at all, and a real day no event is held on
      const impossible = await page.request.get('/events/2026-02-30')
      const garbage = await page.request.get('/events/garbage')
      const empty = await page.request.get('/events/2026-03-15')

      // THEN: all three answer the page's 404, never a server error
      expect(empty.status()).toBe(404)
      expect(impossible.status()).toBe(404)
      expect(garbage.status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DATA-067: a record page bound by a column the reader cannot read answers not found for every value, exactly as for a value no record holds, while a reader of that column reads the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a staff directory whose person page is addressed by the
      // person's email, `/people/:email`, while the email column is read by
      // admins only; and a card page binding its container by the same column
      await startServerWithSchema(staffDirectoryApp)
      await executeQuery([
        "INSERT INTO people (id, name, email) VALUES (1, 'Ada Lovelace', 'ada@staff.example')",
      ])

      // WHEN: an admin, who reads the email column, opens Ada's page and card
      await createAuthenticatedAdmin({ email: 'root@staff.example', password: 'RootPass123!' })
      const adminPage = await page.goto('/people/ada@staff.example')

      // THEN (control): the record the email names is read
      expect(adminPage?.status()).toBe(200)
      await expect(page.locator('#person-name')).toHaveText('Ada Lovelace')
      await page.goto('/cards/ada@staff.example')
      await expect(page.locator('#card-name')).toHaveText('Ada Lovelace')

      // WHEN: a member, who may read the directory but not its email column,
      // asks for the page of an email a record holds and of one none holds
      await createAuthenticatedMember({ email: 'mia@staff.example', name: 'Mia Chen' })
      const held = await page.request.get('/people/ada@staff.example')
      const unheld = await page.request.get('/people/nobody@staff.example')

      // THEN: both answer the page's 404 — a value of a column she cannot read
      // tells her nothing about whether a record holds it
      expect(unheld.status()).toBe(404)
      expect(held.status()).toBe(404)
      expect(await held.text()).not.toContain('Ada Lovelace')

      // AND: the container bound by the same column draws no record either,
      // for the held email as for the unheld one
      const heldCard = await page.request.get('/cards/ada@staff.example')
      const unheldCard = await page.request.get('/cards/nobody@staff.example')
      expect(heldCard.status()).toBe(unheldCard.status())
      expect(await heldCard.text()).not.toContain('Ada Lovelace')
    }
  )

  // A crud update button on a record page runs the rest of its onSuccess chain once its row is
  // written: a `navigate` to the same page shows the new value, and a `navigate` elsewhere moves
  // the reader there.
  test(
    'APP-PAGES-DATA-UPDATE-NAVIGATE-001: a crud update button on a page bound to one record follows its onSuccess navigate once the write succeeds, to the same page showing the new value or to another page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an item page bound to one record, printing its status, with a
      // "Mark done" button that reloads the same page and an "Archive" button
      // that moves the reader to a confirmation page
      await startServerWithSchema(itemDeskApp)
      await executeQuery(ITEM_DESK_ROWS)

      // WHEN: the reader opens the first item and presses "Mark done"
      await page.goto('/items/1')
      await expect(page.locator('#item-status')).toHaveText('To do')
      const write = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().endsWith('/api/tables/items/records/1')
      )
      await page.getByRole('button', { name: 'Mark done' }).click()
      expect((await write).status()).toBe(200)

      // THEN: the page is loaded again at the same address, showing the new value
      await expect(page).toHaveURL('/items/1')
      await expect(page.locator('#item-status')).toHaveText('Done')

      // WHEN: the reader opens the second item and presses "Archive"
      await page.goto('/items/2')
      await expect(page.locator('#item-status')).toHaveText('To do')
      await page.getByRole('button', { name: 'Archive' }).click()

      // THEN: the reader lands on the confirmation page, and the item is archived
      await expect(page).toHaveURL('/archived')
      await expect(page.getByRole('heading', { name: 'Item archived' })).toBeVisible()
      const archived = await executeQuery('SELECT status FROM items WHERE id = 2')
      expect(archived.rows[0]?.status).toBe('archived')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 4 @spec tests - covers: single mode, param matching, 404, $record variables
  // ============================================================================

  test(
    'APP-PAGES-DATA-SINGLE-REGRESSION: user can verify full single record workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
    }) => {
      // The three security steps below each re-boot with their OWN single-table
      // schema. Table identity is positional, so a fresh boot whose table 1 is
      // not the previous table 1 reads as a destructive column drop — reset the
      // public schema between surfaces (same pattern as the forms regressions).
      const resetPublicSchema = async (): Promise<void> => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
        ])
      }

      await test.step('Setup: Start server with single record detail page', async () => {
        await startServerWithSchema({
          name: 'test-app',
          // The record-binding steps (062..064) share this boot: their tables
          // and pages ride beside the blog's.
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'slug', type: 'single-line-text' },
                { name: 'content', type: 'long-text' },
              ],
              // The boot declares auth (for 064), so an open table says so.
              permissions: { read: 'all' },
            },
            ...RECORD_BINDING_TABLES,
          ],
          pages: [
            ...RECORD_BINDING_PAGES,
            {
              name: 'post-detail',
              path: '/blog/:slug',
              meta: {
                lang: 'en-US',
                title: 'Post',
                description: 'Blog post detail',
              },
              components: [
                {
                  type: 'container',
                  props: { id: 'post-detail' },
                  dataSource: { table: 'posts', mode: 'single', param: 'slug' },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                    {
                      type: 'text',
                      props: { id: 'post-content' },
                      content: '$record.content',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title, slug, content) VALUES ('My First Post', 'my-first-post', 'This is the content')",
          "INSERT INTO posts (title, slug, content) VALUES ('Hello World Post', 'hello-world', 'Hello world content')",
          ...RECORD_BINDING_SQL,
        ])
      })

      await test.step('APP-PAGES-DATA-015: Fetch single record by route parameter', async () => {
        await page.goto('/blog/my-first-post')
        await expect(page.locator('#post-detail')).toBeVisible()
        await expect(page.locator('#post-title')).toContainText('My First Post')
      })

      await test.step('APP-PAGES-DATA-016: Match record by specified param', async () => {
        await page.goto('/blog/hello-world')
        await expect(page.locator('#post-title')).toContainText('Hello World Post')
      })

      await test.step('APP-PAGES-DATA-017: Return 404 for non-existent record', async () => {
        const response = await page.goto('/blog/nonexistent-slug-xyz')
        expect(response?.status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-018: Resolve $record variables to field values', async () => {
        await page.goto('/blog/my-first-post')
        await expect(page.locator('#post-title')).toContainText('My First Post')
        await expect(page.locator('#post-content')).toContainText('This is the content')
      })

      await test.step('APP-PAGES-DATA-062: an avatar on a page bound to one record reads its name as label and initials', async () => {
        const response = await page.goto('/people/1')
        expect(response?.status()).toBe(200)
        await expect(page.locator('#person-name')).toHaveText('Ada Lovelace')
        const avatar = page.locator('#person-avatar')
        await expect(avatar).toHaveAttribute('aria-label', 'Ada Lovelace')
        await expect(avatar.locator('[data-avatar-initials]')).toHaveText('AL')
        await expect(avatar.locator('img[src*="$record"]')).toHaveCount(0)
        expect(await response?.text()).not.toContain('$record')
      })

      await test.step('APP-PAGES-DATA-063: a route parameter naming no column reads the record by its id', async () => {
        const shelf = await page.goto('/shelves/2')
        expect(shelf?.status()).toBe(200)
        await expect(page.locator('#shelf-name')).toHaveText('Poetry')
        expect((await page.goto('/shelves/99'))?.status()).toBe(404)
        const author = await page.goto('/authors/mary-shelley')
        expect(author?.status()).toBe(200)
        await expect(page.locator('#author-name')).toHaveText('Mary Shelley')
      })

      await test.step('APP-PAGES-DATA-064: a crud update button on a page bound to one record writes that record', async () => {
        await createAuthenticatedMember({ email: 'nadia@desk.example' })
        await page.goto('/tasks/1')
        await expect(page.getByRole('heading', { name: 'Write report' })).toBeVisible()
        const write = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().endsWith('/api/tables/tasks/records/1')
        )
        await page.getByRole('button', { name: 'Mark done' }).click()
        expect((await write).status()).toBe(200)
        await expect(page.getByText('Task marked done')).toBeVisible()
        const first = await page.request.get('/api/tables/tasks/records/1')
        expect(((await first.json()) as { fields: { status: unknown } }).fields.status).toBe('done')
        const second = await page.request.get('/api/tables/tasks/records/2')
        expect(((await second.json()) as { fields: { status: unknown } }).fields.status).toBe(
          'open'
        )
        await page.context().clearCookies()
      })

      await test.step('APP-PAGES-DATA-080: a crud update button inside a container bound to one record writes its data to that record', async () => {
        await startServerWithSchema(taskCardApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO tasks (id, title, status) VALUES (1, 'Water the plants', 'open'), (2, 'Send the invoice', 'open')"
        )
        await page.goto('/')
        await expect(page.getByRole('heading', { name: 'Task Send the invoice' })).toBeVisible()
        const write = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            response.url().endsWith('/api/tables/tasks/records/2')
        )
        await page.getByRole('button', { name: 'Mark done' }).click()
        expect((await write).status()).toBe(200)
        const statusOf = async (id: number): Promise<unknown> =>
          (
            (await (await page.request.get(`/api/tables/tasks/records/${id}`)).json()) as {
              fields: { status: unknown }
            }
          ).fields.status
        await expect.poll(() => statusOf(2)).toBe('done')
        expect(await statusOf(1)).toBe('open')
      })

      await test.step('APP-PAGES-DATA-086: an edit form in a list row bound by `$record.id` shows its own row', async () => {
        await startServerWithSchema(siteJournalApp, { freshDatabase: true })
        await page.context().clearCookies()
        const bruno = await createAuthenticatedMember(BRUNO)
        const alice = await createAuthenticatedMember(ALICE)
        await seedJournal(executeQuery, alice.user.id, bruno.user.id)
        await page.goto('/journal')
        await expect(
          journalRow(page, 'Harbour wall inspection').getByRole('textbox', { name: 'Body' })
        ).toHaveValue('Three cracks on the north face, none deeper than 2 cm.')
        await expect(
          journalRow(page, 'Crane delivery').getByRole('textbox', { name: 'Body' })
        ).toHaveValue('Crane arrives Tuesday at 07:00 through the east gate.')
      })

      await test.step('APP-PAGES-DATA-087: saving one row writes that row only', async () => {
        await waitForIslandReady(page)
        const row = journalRow(page, 'Harbour wall inspection')
        const writes: string[] = []
        const onWrite = (sent: { method: () => string; url: () => string }): void => {
          if (sent.method() !== 'GET' && sent.url().includes('/api/tables/notes/records'))
            writes.push(`${sent.method()} ${new URL(sent.url()).pathname}`)
        }
        page.on('request', onWrite)
        await row
          .getByRole('textbox', { name: 'Body' })
          .fill('Three cracks on the north face; the deepest reached 3 cm after the storm.')
        await row.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(() => bodyOf(executeQuery, 1))
          .toBe('Three cracks on the north face; the deepest reached 3 cm after the storm.')
        page.off('request', onWrite)
        expect(writes).toEqual(['PATCH /api/tables/notes/records/1'])
        expect(await bodyOf(executeQuery, 2)).toBe(
          'Crane arrives Tuesday at 07:00 through the east gate.'
        )
        await page.reload()
        await expect(
          journalRow(page, 'Harbour wall inspection').getByRole('textbox', { name: 'Body' })
        ).toHaveValue('Three cracks on the north face; the deepest reached 3 cm after the storm.')
      })

      await test.step('APP-PAGES-DATA-088: a row the reader may not change is never changed through its form', async () => {
        await waitForIslandReady(page)
        const row = journalRow(page, 'Crane delivery')
        await expect(row.getByRole('textbox', { name: 'Body' })).toHaveValue(
          'Crane arrives Tuesday at 07:00 through the east gate.'
        )
        const refusals: number[] = []
        const onAnswer = (answer: {
          request: () => { method: () => string }
          url: () => string
          status: () => number
        }): void => {
          if (answer.request().method() === 'PATCH' && answer.url().includes('/records/2'))
            refusals.push(answer.status())
        }
        page.on('response', onAnswer)
        const body = row.getByRole('textbox', { name: 'Body' })
        if (await body.isEditable()) {
          await body.fill('Crane cancelled.')
          await row.getByRole('button', { name: 'Save' }).click()
        }
        await expect
          .poll(() => bodyOf(executeQuery, 2))
          .toBe('Crane arrives Tuesday at 07:00 through the east gate.')
        page.off('response', onAnswer)
        expect(refusals.every((status) => status === 404)).toBe(true)
        const direct = await page.request.patch('/api/tables/notes/records/2', {
          data: { fields: { body: 'Crane cancelled.' } },
        })
        expect(direct.status()).toBe(404)
      })

      await test.step('APP-PAGES-DATA-UPDATE-NAVIGATE-001: a crud update button follows its onSuccess navigate, to the same page or another', async () => {
        await startServerWithSchema(itemDeskApp, { freshDatabase: true })
        await executeQuery(ITEM_DESK_ROWS)
        await page.goto('/items/1')
        await expect(page.locator('#item-status')).toHaveText('To do')
        await page.getByRole('button', { name: 'Mark done' }).click()
        await expect(page).toHaveURL('/items/1')
        await expect(page.locator('#item-status')).toHaveText('Done')
        await page.goto('/items/2')
        await page.getByRole('button', { name: 'Archive' }).click()
        await expect(page).toHaveURL('/archived')
        const archived = await executeQuery('SELECT status FROM items WHERE id = 2')
        expect(archived.rows[0]?.status).toBe('archived')
      })

      await test.step('APP-PAGES-DATA-026: a $record value that opens with a tag is escaped, never promoted to raw HTML', async () => {
        await resetPublicSchema()
        await runData026({ page, startServerWithSchema, executeQuery })
      })

      await test.step('APP-PAGES-DATA-027: a record value interpolated into an attribute cannot mint a second attribute', async () => {
        await resetPublicSchema()
        await runData027({ page, startServerWithSchema, executeQuery })
      })

      await test.step('APP-PAGES-DATA-028: a payload stored by an anonymous submission renders as text in a prefixed template', async () => {
        await resetPublicSchema()
        await runData028({ page, request, startServerWithSchema, executeQuery })
      })

      // ── Story: a page bound to one record with no route parameter ──
      {
        await test.step('APP-PAGES-DATA-SINGLE-REGRESSION-2: a coach opens the growth page with no route parameter and meets the first person she coaches', async () => {
          await startServerWithSchema(growthWorkspaceSchema, { freshDatabase: true })
          const { user: coach } = await createAuthenticatedMember({
            email: 'nadia.benali@example.com',
            password: 'CoachPass123!',
            name: 'Nadia Benali',
          })
          await executeQuery([
            "INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (100, 'Riley Chen', 'Public speaking', 'another-coach')",
            `INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (101, 'Jordan Pike', 'Delegation', '${coach.id}')`,
          ])
        })

        await test.step('APP-PAGES-DATA-048: the first readable profile is bound, past a hidden first row', async () => {
          const response = await page.goto('/system/growth')
          expect(response?.status()).toBe(200)
          await expect(page.getByRole('heading', { name: 'Jordan Pike', level: 1 })).toBeVisible()
        })

        await test.step('APP-PAGES-DATA-049: a visitor who may read no profile gets 404', async () => {
          await executeQuery(`DELETE FROM growth_profiles WHERE id = 101`)
          const response = await page.request.get('/system/growth')
          expect(response.status()).toBe(404)
        })
      }

      // ── Story: a single-record binding honours its filter ──
      {
        await test.step('APP-PAGES-DATA-SINGLE-REGRESSION-3: a project page shows its own budget, and a release desk shows only the published notes it filters for', async () => {
          await startServerWithSchema(projectBudgetsApp, { freshDatabase: true })
          await executeQuery(PROJECT_BUDGETS_SQL)
        })

        await test.step("APP-PAGES-DATA-054: a component's single binding draws the record its filter matches", async () => {
          await page.goto('/projects/1')
          await expect(page.locator('#budget-amount')).toHaveText(/^Budget: 111(\.0+)?$/)
          await page.goto('/projects/2')
          await expect(page.locator('#budget-amount')).toHaveText(/^Budget: 222(\.0+)?$/)
        })

        await test.step('APP-PAGES-DATA-055: a page-level single binding draws the first record its filter matches', async () => {
          await startServerWithSchema(releaseDeskApp, { freshDatabase: true })
          await executeQuery(RELEASE_NOTES_SQL)
          await page.goto('/latest')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sovrium 0.34.2')
        })

        await test.step('APP-PAGES-DATA-056: a page-level binding with a param and a filter answers 404 for a record outside its filter', async () => {
          expect((await page.request.get('/notes/101')).status()).toBe(200)
          const draft = await page.request.get('/notes/100')
          expect(draft.status()).toBe(404)
          expect(await draft.text()).not.toContain('Draft: 0.35 notes')
        })
      }

      // ── Story: the route segment names its record on every road ──
      {
        await test.step('APP-PAGES-DATA-065: an inline-create submit under a segment naming no column is accepted, and a missing or malformed segment is a missing parent', async () => {
          await startServerWithSchema(shelfFormApp, { freshDatabase: true })
          await executeQuery("INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')")
          await page.goto('/shelves/2')
          await expect(page.locator('#shelf-name')).toHaveText('Poetry')
          await page.getByLabel('Title').fill('Leaves of Grass')
          const submitted = page.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/add-book/submissions') &&
              response.request().method() === 'POST'
          )
          await page.getByRole('button', { name: 'Add book' }).click()
          expect((await submitted).status()).toBe(201)
          const missing = await request.post('/api/forms/add-book/submissions', {
            headers: { referer: '/shelves/99' },
            data: { title: 'Probe missing', shelf_ref: '99' },
          })
          const malformed = await request.post('/api/forms/add-book/submissions', {
            headers: { referer: '/shelves/not-a-shelf' },
            data: { title: 'Probe malformed', shelf_ref: 'not-a-shelf' },
          })
          expect(missing.status()).toBe(422)
          expect(malformed.status()).toBe(422)
          expect(await malformed.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT title, shelf_ref FROM books ORDER BY id')
          expect(rows).toEqual([{ title: 'Leaves of Grass', shelf_ref: '2' }])
        })

        await test.step('APP-PAGES-DATA-066: a date column answers 404 for a segment that is no calendar date', async () => {
          await startServerWithSchema(eventsCalendarApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO events (id, name, day) VALUES (1, 'Pi Day meetup', '2026-03-14'), (2, 'Spring cleanup', '2026-03-21')"
          )
          expect((await page.goto('/events/2026-03-14'))?.status()).toBe(200)
          await expect(page.locator('#event-name')).toHaveText('Pi Day meetup')
          for (const day of ['2026-03-15', '2026-02-30', 'garbage']) {
            expect((await page.request.get(`/events/${day}`)).status()).toBe(404)
          }
        })

        await test.step('APP-PAGES-DATA-067: a record page bound by a column its reader cannot read answers not found for every value', async () => {
          await startServerWithSchema(staffDirectoryApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO people (id, name, email) VALUES (1, 'Ada Lovelace', 'ada@staff.example')",
          ])
          await createAuthenticatedAdmin({ email: 'root@staff.example', password: 'RootPass123!' })
          expect((await page.goto('/people/ada@staff.example'))?.status()).toBe(200)
          await expect(page.locator('#person-name')).toHaveText('Ada Lovelace')
          await page.goto('/cards/ada@staff.example')
          await expect(page.locator('#card-name')).toHaveText('Ada Lovelace')
          await createAuthenticatedMember({ email: 'mia@staff.example', name: 'Mia Chen' })
          const held = await page.request.get('/people/ada@staff.example')
          const unheld = await page.request.get('/people/nobody@staff.example')
          expect(unheld.status()).toBe(404)
          expect(held.status()).toBe(404)
          expect(await held.text()).not.toContain('Ada Lovelace')
          const heldCard = await page.request.get('/cards/ada@staff.example')
          const unheldCard = await page.request.get('/cards/nobody@staff.example')
          expect(heldCard.status()).toBe(unheldCard.status())
          expect(await heldCard.text()).not.toContain('Ada Lovelace')
        })

        await test.step('APP-PAGES-DATA-069: a visitor on a page bound to one record gets no favourite star, no script and sends no favourites request', async () => {
          await startServerWithSchema(notesDeskWithAuth, { freshDatabase: true })
          await executeQuery(FIELD_NOTE_ROWS)
          await page.context().clearCookies()
          await expectNoFavoritesChrome(page, '/note')
          const traffic = favoritesTraffic(page)
          await page.goto('/note')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(
            'Harbour wall inspection'
          )
          await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveCount(0)
          expect(traffic).toEqual([])
        })

        await test.step('APP-PAGES-DATA-070: a signed-in reader of the same page gets the star, and its script asks her favourites once', async () => {
          await createAuthenticatedUser({ email: 'ines@harbour.example', name: 'Inès Morel' })
          const traffic = favoritesTraffic(page)
          await page.goto('/note')
          await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveAttribute(
            'aria-pressed',
            'false'
          )
          await expect
            .poll(() => [...traffic].sort())
            .toEqual(['GET /api/favorites', 'POST /api/recent'])
        })

        await test.step('APP-PAGES-DATA-085: a signed-in reader of a list reading one record gets one star for it, drawn after the list and never among its items', async () => {
          await startServerWithSchema(notesDeskWithSingleLists, { freshDatabase: true })
          await executeQuery(FIELD_NOTE_ROWS)
          await page.context().clearCookies()
          await page.goto('/notes/1')
          await expect(page.getByTestId('note-row')).toHaveText('NOTE Harbour wall inspection')
          await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveCount(0)
          await createAuthenticatedUser({ email: 'ines@harbour.example', name: 'Inès Morel' })
          const traffic = favoritesTraffic(page)
          for (const [path, testId, drawn] of SINGLE_LIST_PAGES) {
            const sentBefore = traffic.length
            await page.goto(path)
            await expect(page.getByTestId(testId), path).toHaveText(drawn)
            await expect(
              page.getByTestId(testId).getByRole('button', { name: 'Add to favorites' }),
              path
            ).toHaveCount(0)
            const star = page.getByRole('button', { name: 'Add to favorites' })
            await expect(star, path).toHaveCount(1)
            await expect(star).toHaveAttribute('aria-pressed', 'false')
            await expect(star).toHaveAttribute('data-entity-id', '1')
            await expect
              .poll(() => traffic.slice(sentBefore).sort(), { message: path })
              .toEqual(['GET /api/favorites', 'POST /api/recent'])
          }
        })

        await test.step('APP-PAGES-DATA-071: without auth, neither a component nor a page bound to one record draws favourites chrome', async () => {
          await startServerWithSchema(notesDeskWithoutAuth, { freshDatabase: true })
          await executeQuery(FIELD_NOTE_ROWS)
          await page.context().clearCookies()
          await expectNoFavoritesChrome(page, '/note')
          await expectNoFavoritesChrome(page, '/notes/1')
          const traffic = favoritesTraffic(page)
          await page.goto('/note')
          await page.goto('/notes/1')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(
            'Harbour wall inspection'
          )
          expect(traffic).toEqual([])
        })
      }
    }
  )
})

/**
 * The record-binding surfaces of APP-PAGES-DATA-062..064, all served by the regression's first
 * boot: a person page carrying an avatar, a shelf page whose segment names no column, an author
 * page whose segment names one, and a task page carrying a crud update button.
 */
const RECORD_BINDING_TABLES = [
  {
    name: 'people',
    fields: [
      { name: 'name', type: 'single-line-text' as const, required: true },
      { name: 'photo', type: 'single-attachment' as const },
    ],
    permissions: { read: 'all' as const },
  },
  {
    name: 'shelves',
    fields: [{ name: 'name', type: 'single-line-text' as const }],
    permissions: { read: 'all' as const },
  },
  {
    name: 'authors',
    fields: [
      { name: 'name', type: 'single-line-text' as const },
      { name: 'slug', type: 'single-line-text' as const },
    ],
    permissions: { read: 'all' as const },
  },
  {
    name: 'tasks',
    fields: [
      { name: 'title', type: 'single-line-text' as const },
      {
        name: 'status',
        type: 'single-select' as const,
        options: [
          { value: 'open', label: 'Open' },
          { value: 'done', label: 'Done' },
        ],
      },
    ],
    permissions: {
      read: 'authenticated' as const,
      update: 'authenticated' as const,
      delete: 'authenticated' as const,
    },
  },
]

const RECORD_BINDING_PAGES = [
  {
    name: 'person',
    path: '/people/:id',
    meta: { lang: 'en-US', title: 'Person', description: 'One person' },
    dataSource: { table: 'people', mode: 'single' as const, param: 'id' },
    components: [
      {
        type: 'avatar' as const,
        src: '$record.photo',
        label: '$record.name',
        size: 'lg' as const,
        props: { id: 'person-avatar' },
      },
      {
        type: 'text' as const,
        element: 'p' as const,
        props: { id: 'person-name' },
        content: '$record.name',
      },
    ],
  },
  {
    name: 'shelf',
    path: '/shelves/:shelf',
    meta: { lang: 'en-US', title: 'Shelf', description: 'One shelf' },
    dataSource: { table: 'shelves', mode: 'single' as const, param: 'shelf' },
    components: [
      {
        type: 'text' as const,
        element: 'h1' as const,
        props: { id: 'shelf-name' },
        content: '$record.name',
      },
    ],
  },
  {
    name: 'author',
    path: '/authors/:slug',
    meta: { lang: 'en-US', title: 'Author', description: 'One author' },
    dataSource: { table: 'authors', mode: 'single' as const, param: 'slug' },
    components: [
      {
        type: 'text' as const,
        element: 'h1' as const,
        props: { id: 'author-name' },
        content: '$record.name',
      },
    ],
  },
  {
    name: 'task',
    path: '/tasks/:id',
    access: 'authenticated' as const,
    meta: { lang: 'en-US', title: 'Task', description: 'One task' },
    dataSource: { table: 'tasks', mode: 'single' as const, param: 'id' },
    components: [
      { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
      {
        type: 'button' as const,
        label: 'Mark done',
        action: {
          type: 'crud' as const,
          operation: 'update' as const,
          table: 'tasks',
          data: { status: 'done' },
          onSuccess: { toast: { message: 'Task marked done', variant: 'success' as const } },
        },
      },
      {
        type: 'button' as const,
        label: 'Delete',
        action: { type: 'crud' as const, operation: 'delete' as const, table: 'tasks' },
      },
    ],
  },
]

const RECORD_BINDING_SQL = [
  "INSERT INTO people (id, name) VALUES (1, 'Ada Lovelace')",
  "INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')",
  "INSERT INTO authors (id, name, slug) VALUES (1, 'Mary Shelley', 'mary-shelley')",
  "INSERT INTO tasks (id, title, status) VALUES (1, 'Write report', 'open'), (2, 'File expenses', 'open')",
]

/**
 * APP-PAGES-DATA-065: a library whose `/shelves/:shelf` page (no `shelf` column)
 * embeds an "Add a book" form locked to the page's record.
 */
const shelfFormApp = {
  name: 'library',
  tables: [
    {
      id: 1,
      name: 'shelves',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'books',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'shelf_ref', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'add-book',
      title: 'Add a book',
      access: { require: 'all' },
      submitTo: { table: 'books' },
      display: { submitLabel: 'Add book' },
      fields: [
        { kind: 'table-field', column: 'title', label: 'Title', required: true },
        { kind: 'table-field', column: 'shelf_ref' },
      ],
    },
  ],
  pages: [
    {
      name: 'shelf',
      path: '/shelves/:shelf',
      meta: { lang: 'en-US', title: 'Shelf', description: 'One shelf' },
      dataSource: { table: 'shelves', mode: 'single', param: 'shelf' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'shelf-name' }, content: '$record.name' },
        {
          type: 'form',
          formRef: 'add-book',
          inlinePrefill: { prefill: { shelf_ref: '$parent.id' }, lockPrefill: true },
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-DATA-067: a staff directory addressed by an email column that only
 * admins read; members read the directory's other columns.
 */
const staffDirectoryApp = {
  name: 'staff-directory',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'people',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [
          { field: 'name', read: 'authenticated' },
          { field: 'email', read: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'person',
      path: '/people/:email',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Person', description: 'One colleague' },
      dataSource: { table: 'people', mode: 'single', param: 'email' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'person-name' }, content: '$record.name' },
      ],
    },
    {
      name: 'card',
      path: '/cards/:email',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Card', description: 'One colleague card' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'people', mode: 'single', param: 'email' },
          children: [
            { type: 'text', element: 'p', props: { id: 'card-name' }, content: '$record.name' },
          ],
        },
      ],
    },
  ],
} as const

/** APP-PAGES-DATA-066: an events calendar addressed by its `day` date column. */
const eventsCalendarApp = {
  name: 'events-calendar',
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'day', type: 'date' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'event',
      path: '/events/:day',
      meta: { lang: 'en-US', title: 'Event', description: 'One event' },
      dataSource: { table: 'events', mode: 'single', param: 'day' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'event-name' }, content: '$record.name' },
      ],
    },
  ],
} as const

/**
 * A page bound to "the" record of a table by its OWN `dataSource` — no `param`, and a path with no
 * segment (`APP-PAGES-DATA-048`). The component-level twin (`APP-PAGES-DATA-045`) draws the first
 * record the visitor may read, and the page-level binding does the same rather than answer 404
 * because no segment names a record.
 *
 * A coaching workspace: each coach reads only the growth profiles of the people
 * they coach. The first row belongs to another coach, so it proves a row the
 * rule hides is passed over rather than turning the page into a 404.
 */
const growthWorkspaceSchema = {
  name: 'growth-workspace',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'growth_profiles',
      fields: [
        { name: 'person', type: 'single-line-text' as const, required: true },
        { name: 'focus', type: 'single-line-text' as const },
        { name: 'coach_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'coach_id', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
  pages: [
    {
      name: 'growth',
      path: '/system/growth',
      meta: { lang: 'en-US', title: 'Growth', description: 'The growth profile you look after' },
      dataSource: { table: 'growth_profiles', mode: 'single' as const },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.person' },
        { type: 'text' as const, props: { id: 'focus-line' }, content: 'Focus: $record.focus' },
        {
          type: 'card' as const,
          footer: [
            {
              type: 'text' as const,
              props: { id: 'card-footer' },
              content: 'Coached: $record.person',
            },
          ],
          children: [{ type: 'text' as const, content: 'This quarter' }],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: a page bound to one record with no route parameter', () => {
  test(
    'APP-PAGES-DATA-048: a page whose own single-record binding names no param, on a path with no segment, draws the first record the visitor may read instead of answering 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a coach signed in; the table's first row belongs to another
      // coach, then come two people she coaches
      await startServerWithSchema(growthWorkspaceSchema)
      const { user: coach } = await createAuthenticatedMember({
        email: 'nadia.benali@example.com',
        password: 'CoachPass123!',
        name: 'Nadia Benali',
      })
      await executeQuery([
        "INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (100, 'Riley Chen', 'Public speaking', 'another-coach')",
        `INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (101, 'Jordan Pike', 'Delegation', '${coach.id}')`,
        `INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (102, 'Sam Ortiz', 'Hiring', '${coach.id}')`,
      ])

      // AND (control): the records API lists her the two profiles she coaches
      const api = await page.request.get('/api/tables/growth_profiles/records')
      expect(api.status()).toBe(200)

      // WHEN: she opens the page bound to "the" growth profile
      const response = await page.goto('/system/growth')

      // THEN: the page answers and draws Jordan, the first profile she may read
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Jordan Pike', level: 1 })).toBeVisible()
      await expect(page.locator('#focus-line')).toHaveText('Focus: Delegation')
      // AND: a component slot (a card's footer) reads the same record
      await expect(page.locator('#card-footer')).toHaveText('Coached: Jordan Pike')

      // AND: nothing of Riley, whose row the rule hides from her, and not Sam,
      // her later profile — "first" is the table's order
      const html = await (await page.request.get('/system/growth')).text()
      expect(html).not.toContain('Riley Chen')
      expect(html).not.toContain('Sam Ortiz')
    }
  )

  // A visitor who may read no record gets 404: binding the first readable record never turns into
  // binding the first record whatever the rule says.
  test(
    'APP-PAGES-DATA-049: a page whose own single-record binding names no param answers 404 to a visitor who may read no record of the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a coach signed in, and a table holding only another coach's profile
      await startServerWithSchema(growthWorkspaceSchema)
      await createAuthenticatedMember({
        email: 'hugo.lambert@example.com',
        password: 'CoachPass123!',
        name: 'Hugo Lambert',
      })
      await executeQuery(
        "INSERT INTO growth_profiles (id, person, focus, coach_id) VALUES (100, 'Riley Chen', 'Public speaking', 'another-coach')"
      )

      // WHEN: he opens the page bound to "the" growth profile
      const response = await page.request.get('/system/growth')

      // THEN: the page answers 404, as for a record that does not exist, and
      // prints nothing of the profile he may not read
      expect(response.status()).toBe(404)
      expect(await response.text()).not.toContain('Riley Chen')
    }
  )
})

/**
 * A single-record binding honours its `filter` (`APP-PAGES-DATA-054` to `-056`). A project page
 * whose budget panel is bound to "the budget of this project" (`project eq $param.id`) draws that
 * project's budget, and its edit form saves over no other.
 *
 * The binding draws the first record its filter matches, the filter
 * AND-combined with `param` when both are set; a record the filter leaves out
 * answers as one that does not exist.
 *
 * Two projects, their budgets inserted in the opposite order, so the first
 * budget of the table belongs to the SECOND project.
 */
const projectBudgetsApp = {
  name: 'project-budgets',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'budgets',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-US', title: 'Project', description: 'A project and its budget' },
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'container' as const,
          props: { id: 'budget-summary' },
          dataSource: {
            table: 'budgets',
            mode: 'single' as const,
            filter: [{ field: 'project', operator: 'eq' as const, value: '$param.id' }],
          },
          children: [
            {
              type: 'text' as const,
              props: { id: 'budget-amount' },
              content: 'Budget: $record.amount',
            },
          ],
        },
      ],
    },
  ],
}

const PROJECT_BUDGETS_SQL = [
  "INSERT INTO projects (id, title) VALUES (1, 'Harbour wall repair'), (2, 'Lighthouse repaint')",
  'INSERT INTO budgets (id, project, amount) VALUES (1, 2, 222)',
  'INSERT INTO budgets (id, project, amount) VALUES (2, 1, 111)',
]

/**
 * A release desk: its `/latest` page is bound to "the" published release note
 * (no param), and `/notes/:id` to the note its address names among the
 * published ones. The first note of the table is a draft.
 */
const releaseDeskApp = {
  name: 'release-desk',
  tables: [
    {
      id: 1,
      name: 'release_notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['Draft', 'Published'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'latest',
      path: '/latest',
      meta: { lang: 'en-US', title: 'Latest release', description: 'The latest published note' },
      dataSource: {
        table: 'release_notes',
        mode: 'single' as const,
        filter: [{ field: 'status', operator: 'eq' as const, value: 'Published' }],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'note',
      path: '/notes/:id',
      meta: { lang: 'en-US', title: 'Release note', description: 'One published release note' },
      dataSource: {
        table: 'release_notes',
        mode: 'single' as const,
        param: 'id',
        filter: [{ field: 'status', operator: 'eq' as const, value: 'Published' }],
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
}

const RELEASE_NOTES_SQL = [
  `INSERT INTO release_notes (id, title, status) VALUES
     (100, 'Draft: 0.35 notes', 'Draft'),
     (101, 'Sovrium 0.34.2', 'Published'),
     (102, 'Sovrium 0.34.1', 'Published')`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: a single-record binding honours its filter', () => {
  test(
    'APP-PAGES-DATA-054: a component bound to one record with a filter draws the record its filter matches, not the first record of the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two projects, each page drawing the budget whose project is the
      // page's own; the first budget of the table belongs to the second project
      await startServerWithSchema(projectBudgetsApp)
      await executeQuery(PROJECT_BUDGETS_SQL)

      // WHEN: a visitor opens the first project's page
      await page.goto('/projects/1')

      // THEN: the page draws the first project and ITS budget
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour wall repair')
      await expect(page.locator('#budget-amount')).toHaveText(/^Budget: 111(\.0+)?$/)

      // WHEN: she opens the second project's page
      await page.goto('/projects/2')

      // THEN: the page draws the second project's budget
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lighthouse repaint')
      await expect(page.locator('#budget-amount')).toHaveText(/^Budget: 222(\.0+)?$/)
    }
  )

  test(
    'APP-PAGES-DATA-055: a page bound to one record with a filter and no param draws the first record its filter matches',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a release desk whose first note is a draft, then two published
      // notes; its latest-release page is bound to "the" published note
      await startServerWithSchema(releaseDeskApp)
      await executeQuery(RELEASE_NOTES_SQL)

      // WHEN: a visitor opens the latest-release page
      const response = await page.goto('/latest')

      // THEN: the page draws the first PUBLISHED note, and nothing of the draft
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sovrium 0.34.2')
      expect(await (await page.request.get('/latest')).text()).not.toContain('Draft: 0.35 notes')
    }
  )

  test(
    'APP-PAGES-DATA-056: a page bound to one record by a param and a filter answers 404 for a record its filter leaves out, as for one that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the release desk, whose note pages show published notes only
      await startServerWithSchema(releaseDeskApp)
      await executeQuery(RELEASE_NOTES_SQL)

      // AND (control): the draft is readable through the records API, so its
      // refusal below is the binding's filter and not the table's grant
      expect((await page.request.get('/api/tables/release_notes/records/100')).status()).toBe(200)

      // WHEN: a visitor opens a published note's page
      const published = await page.goto('/notes/101')

      // THEN: the page draws it
      expect(published?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sovrium 0.34.2')

      // WHEN: she opens the draft's page, and the page of a note that does not
      // exist
      const draft = await page.request.get('/notes/100')
      const missing = await page.request.get('/notes/99999')

      // THEN: the draft is answered exactly as the missing note, and the page
      // names nothing of it
      expect(missing.status()).toBe(404)
      expect(draft.status()).toBe(missing.status())
      expect(await draft.text()).not.toContain('Draft: 0.35 notes')
    }
  )
})

// ============================================================================
// What a single-record binding draws beside the author's children
// (APP-PAGES-DATA-069 to -071)
//
// A `mode: single` binding carries a favourite star, whose script asks the caller's favourites
// (`GET /api/favorites`) and writes a recent item (`POST /api/recent`) on every view. Favourites
// and recent items belong to a signed-in person: a visitor has none, and an app without `auth` has
// no person at all. The star is therefore drawn only where it can work: in an app that declares
// `auth`, for a request that carries a session.
//
// THE FIXTURE is a field-notes desk whose note page binds one note by its
// filter, as a public page would, in two flavours: one app declaring `auth`,
// and the same app without it, which also binds a page by its own `dataSource`.
// ============================================================================

const FIELD_NOTE_ROWS = "INSERT INTO notes (id, title) VALUES (1, 'Harbour wall inspection')"

const notesTable = {
  id: 1,
  name: 'notes',
  fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
  permissions: { read: 'all' },
} as const

const notePage = {
  name: 'note',
  path: '/note',
  meta: { lang: 'en-US', title: 'Field note', description: 'One field note' },
  components: [
    {
      type: 'container',
      dataSource: {
        table: 'notes',
        mode: 'single',
        filter: [{ field: 'id', operator: 'eq', value: 1 }],
      },
      children: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

/** The desk with sign-in declared: the star may be drawn, for a signed-in reader. */
const notesDeskWithAuth = {
  name: 'field-notes-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [notesTable],
  pages: [notePage],
} as const

/** The same desk with no `auth`, plus a page bound to the note by its own `dataSource`. */
const notesDeskWithoutAuth = {
  name: 'field-notes-desk-public',
  tables: [notesTable],
  pages: [
    notePage,
    {
      name: 'note-page',
      path: '/notes/:id',
      meta: { lang: 'en-US', title: 'Field note', description: 'One field note' },
      dataSource: { table: 'notes', mode: 'single', param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
} as const

/** A list reading the note its address names, in `mode: single` (APP-PAGES-DATA-085). */
const listOverNote = (testId: string, display: Record<string, unknown>) => ({
  type: 'list',
  props: { 'data-testid': testId },
  dataSource: { table: 'notes', mode: 'single', param: 'id' },
  ...display,
})

/** The desk with sign-in, reading a note through a list by a row template and by an item template. */
const notesDeskWithSingleLists = {
  ...notesDeskWithAuth,
  pages: [
    {
      name: 'note-row',
      path: '/notes/:id',
      meta: { lang: 'en-US', title: 'Field note', description: 'One field note' },
      components: [
        listOverNote('note-row', {
          children: [{ type: 'text', element: 'span', content: 'NOTE $record.title' }],
        }),
      ],
    },
    {
      name: 'note-item',
      path: '/note-items/:id',
      meta: { lang: 'en-US', title: 'Field note', description: 'One field note' },
      components: [
        listOverNote('note-item', { listDisplay: { itemTemplate: { title: '$record.title' } } }),
      ],
    },
  ],
}

/** Each page of {@link notesDeskWithSingleLists}: its address, its list, and what the list draws. */
const SINGLE_LIST_PAGES = [
  ['/notes/1', 'note-row', 'NOTE Harbour wall inspection'],
  ['/note-items/1', 'note-item', 'Harbour wall inspection'],
] as const

/** Every request the page sends to the caller's favourites or recent items, as `METHOD /path`. */
function favoritesTraffic(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname === '/api/favorites' || pathname === '/api/recent') {
      seen.push(`${request.method()} ${pathname}`)
    }
  })
  return seen
}

/** The served document of `path` draws the note, and no favourites chrome of any kind. */
async function expectNoFavoritesChrome(page: Page, path: string): Promise<void> {
  const html = await (await page.request.get(path)).text()
  // The positive half first, so an absence cannot pass on a page that failed to render
  expect(html).toContain('Harbour wall inspection')
  expect(html).not.toContain('data-favorites-toggle')
  expect(html).not.toContain('/api/favorites')
  expect(html).not.toContain('/api/recent')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: a single-record binding draws only what the config declares', () => {
  test(
    'APP-PAGES-DATA-069: a visitor with no session on a page bound to one record gets no favourite star, no favourites script, and sends no request to the favourites or recent items',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app declaring sign-in, whose public note page binds one note
      //        with `mode: single` and a filter, and the note itself
      await startServerWithSchema(notesDeskWithAuth)
      await executeQuery(FIELD_NOTE_ROWS)

      // WHEN: a visitor who has not signed in reads the page as the server sent it
      // THEN: the note is drawn, and nothing of a star or its script is
      await expectNoFavoritesChrome(page, '/note')

      // WHEN: she opens it in the browser and the page settles
      const traffic = favoritesTraffic(page)
      await page.goto('/note')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour wall inspection')

      // THEN: no star is offered, and no request that could only answer 401 is
      //       sent — the star's script asks synchronously on load, so by the
      //       time `goto` resolves on `load` any such request has been sent
      await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveCount(0)
      expect(traffic).toEqual([])
    }
  )

  // The star and its probe are there for the reader who has favourites, on the same page as -069.
  test(
    'APP-PAGES-DATA-070: a signed-in reader of a page bound to one record in an app declaring auth gets the favourite star, and its script asks her favourites once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the same app and note, and a reader who has signed in
      await startServerWithSchema(notesDeskWithAuth)
      await executeQuery(FIELD_NOTE_ROWS)
      await createAuthenticatedUser({ email: 'ines@harbour.example', name: 'Inès Morel' })

      // WHEN: she opens the note page and it settles
      const traffic = favoritesTraffic(page)
      await page.goto('/note')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour wall inspection')

      // THEN: the star is offered, not yet pressed
      await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )

      // AND: its script asked her favourites once and recorded one recent item
      await expect
        .poll(() => [...traffic].sort())
        .toEqual(['GET /api/favorites', 'POST /api/recent'])
    }
  )

  test(
    'APP-PAGES-DATA-071: in an app without auth, neither a component nor a page bound to one record draws favourites chrome',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the desk with no `auth` declared, the note, and two bindings of
      //        it: a container with `mode: single`, and a page's own `dataSource`
      await startServerWithSchema(notesDeskWithoutAuth)
      await executeQuery(FIELD_NOTE_ROWS)

      // WHEN: each page is read as the server sent it
      // THEN: each draws the note, and no star or favourites script
      await expectNoFavoritesChrome(page, '/note')
      await expectNoFavoritesChrome(page, '/notes/1')

      // AND: opened in the browser, neither sends a request to the favourites
      //      or recent items
      const traffic = favoritesTraffic(page)
      await page.goto('/note')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour wall inspection')
      await page.goto('/notes/1')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbour wall inspection')
      expect(traffic).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATA-085: a signed-in reader of a list reading one record, by a row or an item template, gets one favourite star for that record, drawn after the list and never among its items',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the desk with sign-in declared, and a note's own page holding a
      //        list that reads the note its address names in `mode: single`,
      //        drawn by a row template; a second page draws it by an item template
      await startServerWithSchema(notesDeskWithSingleLists)
      await executeQuery(FIELD_NOTE_ROWS)

      // AND (control): a visitor who has not signed in is drawn the note and no star
      await page.goto('/notes/1')
      await expect(page.getByTestId('note-row')).toHaveText('NOTE Harbour wall inspection')
      await expect(page.getByRole('button', { name: 'Add to favorites' })).toHaveCount(0)

      // GIVEN: a reader who has signed in
      await createAuthenticatedUser({ email: 'ines@harbour.example', name: 'Inès Morel' })
      const traffic = favoritesTraffic(page)

      for (const [path, testId, drawn] of SINGLE_LIST_PAGES) {
        // WHEN: she opens the note through the list
        const sentBefore = traffic.length
        await page.goto(path)

        // THEN: the list holds exactly what its template draws, and no star
        await expect(page.getByTestId(testId), path).toHaveText(drawn)
        await expect(
          page.getByTestId(testId).getByRole('button', { name: 'Add to favorites' }),
          path
        ).toHaveCount(0)

        // AND: the page offers one star for that note, not yet pressed
        const star = page.getByRole('button', { name: 'Add to favorites' })
        await expect(star, path).toHaveCount(1)
        await expect(star).toHaveAttribute('aria-pressed', 'false')
        await expect(star).toHaveAttribute('data-entity-id', '1')

        // AND: its script asked her favourites once and recorded one recent item
        await expect
          .poll(() => traffic.slice(sentBefore).sort(), { message: path })
          .toEqual(['GET /api/favorites', 'POST /api/recent'])
      }
    }
  )
})

/**
 * A `crud` update button inside a container bound to one record writes THAT record
 * (`APP-PAGES-DATA-080`), as the same button placed directly on a page bound to one record does.
 *
 * Two tasks, the container bound to the SECOND, so a button that fell back to
 * the first row of the table would be caught.
 */
const taskCardApp = {
  name: 'task-card',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Today', description: 'The task of the day' },
      components: [
        {
          type: 'container' as const,
          props: { id: 'task-card' },
          dataSource: {
            table: 'tasks',
            mode: 'single' as const,
            filter: [{ field: 'id', operator: 'eq' as const, value: 2 }],
          },
          children: [
            { type: 'text' as const, element: 'h2' as const, content: 'Task $record.title' },
            {
              type: 'button' as const,
              label: 'Mark done',
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'tasks',
                data: { status: 'done' },
              },
            },
          ],
        },
      ],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: an update button inside a container bound to one record', () => {
  test(
    'APP-PAGES-DATA-080: a crud update button inside a container bound to one record writes its data to that record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two open tasks, and a home page whose card container is bound
      // to the second one and carries a "Mark done" update button
      await startServerWithSchema(taskCardApp)
      await executeQuery(
        "INSERT INTO tasks (id, title, status) VALUES (1, 'Water the plants', 'open'), (2, 'Send the invoice', 'open')"
      )

      // WHEN: a visitor opens the home page
      await page.goto('/')

      // THEN (control): the card reads the second task
      await expect(page.getByRole('heading', { name: 'Task Send the invoice' })).toBeVisible()

      // WHEN: she presses "Mark done"
      const write = page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          response.url().endsWith('/api/tables/tasks/records/2')
      )
      await page.getByRole('button', { name: 'Mark done' }).click()

      // THEN: the update is sent for the second task and succeeds
      expect((await write).status()).toBe(200)

      // AND: the second task is done and the first is still open
      const statusOf = async (id: number): Promise<unknown> =>
        (
          (await (await page.request.get(`/api/tables/tasks/records/${id}`)).json()) as {
            fields: { status: unknown }
          }
        ).fields.status
      await expect.poll(() => statusOf(2)).toBe('done')
      expect(await statusOf(1)).toBe('open')
    }
  )
})

// ============================================================================
// An edit form inside the row of a list (APP-PAGES-DATA-086 .. -088)
// ============================================================================

/**
 * A site journal: each inspector files notes on the harbour works, and the
 * `/journal` page lists every note with a small edit form in its row, bound to
 * that row by `mode: single` and a filter on `$record.id`. A member reads every
 * note but may change only the ones she wrote (the row-level write rule), the
 * same rule the records API applies to her.
 */
const siteJournalApp = {
  name: 'site-journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'body', type: 'long-text' as const },
        { id: 3, name: 'author_id', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as const,
        create: ['admin', 'member'] as const,
        update: ['admin', 'member'] as const,
        delete: ['admin'] as const,
      },
      rowLevelPermissions: {
        write: {
          when: { field: 'author_id', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
  pages: [
    {
      name: 'journal',
      path: '/journal',
      meta: { lang: 'en-GB', title: 'Site journal', description: 'Every note on the works' },
      access: { require: ['admin', 'member'] },
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'journal-rows' },
          dataSource: { table: 'notes', sort: [{ field: 'id', direction: 'asc' as const }] },
          children: [
            { type: 'text' as const, element: 'p' as const, content: 'NOTE $record.title' },
            {
              type: 'form' as const,
              dataSource: {
                table: 'notes',
                mode: 'single' as const,
                filter: [{ field: 'id', operator: 'eq' as const, value: '$record.id' }],
              },
              action: {
                type: 'crud' as const,
                operation: 'update' as const,
                table: 'notes',
                submitLabel: 'Save',
              },
              fields: [{ field: 'body', label: 'Body' }],
            },
          ],
        },
      ],
    },
  ],
}

const ALICE = { email: 'alice.marchand@site-journal.example', name: 'Alice Marchand' }
const BRUNO = { email: 'bruno.keller@site-journal.example', name: 'Bruno Keller' }

/** Two notes, the first by Alice and the second by Bruno. */
const seedJournal = (
  executeQuery: ExecuteQueryFn,
  aliceId: string,
  brunoId: string
): Promise<unknown> =>
  executeQuery(
    `INSERT INTO notes (id, title, body, author_id) VALUES
      (1, 'Harbour wall inspection', 'Three cracks on the north face, none deeper than 2 cm.', '${aliceId}'),
      (2, 'Crane delivery', 'Crane arrives Tuesday at 07:00 through the east gate.', '${brunoId}')`
  )

/** The row of the journal list whose title line names `title`. */
const journalRow = (page: Page, title: string) =>
  page
    .getByTestId('journal-rows')
    .getByRole('listitem')
    .filter({ hasText: `NOTE ${title}` })

const bodyOf = async (executeQuery: ExecuteQueryFn, id: number): Promise<unknown> =>
  (await executeQuery(`SELECT body FROM notes WHERE id = ${id}`)).rows[0]?.['body']

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: an edit form inside the row of a list', () => {
  test(
    'APP-PAGES-DATA-086: an edit form in the row template of a list, bound to its row by a filter on `$record.id`, shows that row’s own values in every row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the site journal with a note by Alice and one by Bruno, and
      // Alice signed in
      await startServerWithSchema(siteJournalApp)
      const bruno = await createAuthenticatedMember(BRUNO)
      const alice = await createAuthenticatedMember(ALICE)
      await seedJournal(executeQuery, alice.user.id, bruno.user.id)

      // WHEN: she opens the journal
      await page.goto('/journal')

      // THEN: each row's form holds the body of the note it sits beside, never
      // the other note's and never an empty field
      await expect(
        journalRow(page, 'Harbour wall inspection').getByRole('textbox', { name: 'Body' })
      ).toHaveValue('Three cracks on the north face, none deeper than 2 cm.')
      await expect(
        journalRow(page, 'Crane delivery').getByRole('textbox', { name: 'Body' })
      ).toHaveValue('Crane arrives Tuesday at 07:00 through the east gate.')
    }
  )

  test(
    'APP-PAGES-DATA-087: saving the edit form of one row of a list writes that row only, and leaves every other row as it was',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the site journal, Alice signed in, her own note first
      await startServerWithSchema(siteJournalApp)
      const bruno = await createAuthenticatedMember(BRUNO)
      const alice = await createAuthenticatedMember(ALICE)
      await seedJournal(executeQuery, alice.user.id, bruno.user.id)
      await page.goto('/journal')
      await waitForIslandReady(page)
      const row = journalRow(page, 'Harbour wall inspection')
      await expect(row.getByRole('textbox', { name: 'Body' })).toHaveValue(
        'Three cracks on the north face, none deeper than 2 cm.'
      )

      // Every write the page sends, so a save landing on another row shows.
      const writes: string[] = []
      page.on('request', (request) => {
        if (request.method() !== 'GET' && request.url().includes('/api/tables/notes/records'))
          writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
      })

      // WHEN: she rewrites the body of her note and saves its row
      await row
        .getByRole('textbox', { name: 'Body' })
        .fill('Three cracks on the north face; the deepest reached 3 cm after the storm.')
      await row.getByRole('button', { name: 'Save' }).click()

      // THEN: her note holds the new body
      await expect
        .poll(() => bodyOf(executeQuery, 1))
        .toBe('Three cracks on the north face; the deepest reached 3 cm after the storm.')

      // AND: the one write went to her note's address, and Bruno's note is untouched
      expect(writes).toEqual(['PATCH /api/tables/notes/records/1'])
      expect(await bodyOf(executeQuery, 2)).toBe(
        'Crane arrives Tuesday at 07:00 through the east gate.'
      )

      // AND: the page still shows the new body in her row after a reload
      await page.reload()
      await expect(
        journalRow(page, 'Harbour wall inspection').getByRole('textbox', { name: 'Body' })
      ).toHaveValue('Three cracks on the north face; the deepest reached 3 cm after the storm.')
    }
  )

  test(
    'APP-PAGES-DATA-088: the edit form in a list row the reader may read but not change never changes it: its save is refused as the records API refuses it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the site journal, Alice signed in; Bruno's note is one she
      // reads but, by the row-level rule, may not change
      await startServerWithSchema(siteJournalApp)
      const bruno = await createAuthenticatedMember(BRUNO)
      const alice = await createAuthenticatedMember(ALICE)
      await seedJournal(executeQuery, alice.user.id, bruno.user.id)
      await page.goto('/journal')
      await waitForIslandReady(page)
      const row = journalRow(page, 'Crane delivery')

      // THEN (control): his row's form shows his note, so the form is bound
      await expect(row.getByRole('textbox', { name: 'Body' })).toHaveValue(
        'Crane arrives Tuesday at 07:00 through the east gate.'
      )

      // WHEN: she changes the body in his row, if the form lets her, and saves
      const writes: number[] = []
      page.on('response', (response) => {
        if (response.request().method() === 'PATCH' && response.url().includes('/records/2'))
          writes.push(response.status())
      })
      const body = row.getByRole('textbox', { name: 'Body' })
      if (await body.isEditable()) {
        await body.fill('Crane cancelled.')
        await row.getByRole('button', { name: 'Save' }).click()
      }

      // THEN: his note is exactly as he wrote it, and any write the page sent
      // was refused as not found, never accepted
      await expect
        .poll(() => bodyOf(executeQuery, 2))
        .toBe('Crane arrives Tuesday at 07:00 through the east gate.')
      expect(writes.every((status) => status === 404)).toBe(true)

      // AND: the same change sent to the records API is refused the same way
      const direct = await page.request.patch('/api/tables/notes/records/2', {
        data: { fields: { body: 'Crane cancelled.' } },
      })
      expect(direct.status()).toBe(404)
    }
  )
})
