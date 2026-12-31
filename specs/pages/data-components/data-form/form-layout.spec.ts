/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * A page form has no field groups: grouping fields is `forms[].fieldGroups`, specified in
 * specs/forms/field-groups.spec.ts.
 *
 * E2E Tests for form layout
 */

/**
 * Whether a form spans the content box of the card that holds it, read from
 * layout: its width is the card's width less the card's padding and border.
 * An inline-block form shrinks to its widest field instead.
 */
const spansItsCard = async (page: Page, form: Locator): Promise<boolean> => {
  const card = page.getByRole('region', { name: 'Contact' })
  const cardBox = await card.boundingBox()
  const formBox = await form.boundingBox()
  if (cardBox === null || formBox === null) return false
  const inner = await card.evaluate((element) => (element as HTMLElement).clientWidth)
  return formBox.width >= inner - 48 && formBox.width <= cardBox.width
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-004: form layout', () => {
  const layoutSchema = {
    name: 'form-layout-test-app',
    tables: [
      {
        name: 'users',
        fields: [
          { name: 'first_name', type: 'single-line-text' },
          { name: 'last_name', type: 'single-line-text' },
          { name: 'email', type: 'email' },
          { name: 'phone', type: 'single-line-text' },
          { name: 'language', type: 'single-line-text' },
          { name: 'timezone', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '4',
        name: 'user-profile',
        path: '/profile/edit',
        components: [
          {
            type: 'form',
            dataSource: { table: 'users', mode: 'single' },
            layout: 'two-column',
            action: { type: 'crud', operation: 'update', table: 'users' },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-016: layout single-column stacks fields vertically (default)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form with layout: single-column
      await startServerWithSchema({
        ...layoutSchema,
        pages: [
          {
            id: '4',
            name: 'user-profile',
            path: '/profile/edit',
            components: [
              {
                type: 'form',
                dataSource: { table: 'users', mode: 'single' },
                layout: 'single-column',
                action: { type: 'crud', operation: 'update', table: 'users' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO users (first_name, last_name, email, phone, language, timezone) VALUES ('Alice', 'Johnson', 'alice@example.com', '555-0100', 'en', 'UTC')"
      )

      // WHEN: user navigates to the form
      await page.goto('/profile/edit')

      // THEN: the form container has a single-column layout attribute
      await expect(page.locator('[data-layout="single-column"]')).toBeVisible()

      // THEN: fields are stacked vertically (each field is on its own row)
      const firstNameBox = await page.getByLabel(/first name/i).boundingBox()
      const lastNameBox = await page.getByLabel(/last name/i).boundingBox()
      expect(firstNameBox).not.toBeNull()
      expect(lastNameBox).not.toBeNull()
      // In single-column, last name should be below first name (higher Y value)
      expect(lastNameBox!.y).toBeGreaterThan(firstNameBox!.y)
    }
  )

  test(
    'APP-PAGES-FORM-017: layout two-column renders fields in 2-column responsive grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form with layout: two-column
      await startServerWithSchema(layoutSchema)
      await executeQuery(
        "INSERT INTO users (first_name, last_name, email, phone, language, timezone) VALUES ('Alice', 'Johnson', 'alice@example.com', '555-0100', 'en', 'UTC')"
      )

      // WHEN: user navigates to the form on a wide viewport
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/profile/edit')

      // THEN: the form container has a two-column layout attribute
      await expect(page.locator('[data-layout="two-column"]')).toBeVisible()

      // THEN: on desktop, fields within the same group are rendered side by side
      const firstNameBox = await page.getByLabel(/first name/i).boundingBox()
      const lastNameBox = await page.getByLabel(/last name/i).boundingBox()
      expect(firstNameBox).not.toBeNull()
      expect(lastNameBox).not.toBeNull()
      // In two-column layout, first name and last name should be on the same row
      // (similar Y coordinates, different X coordinates)
      expect(Math.abs(firstNameBox!.y - lastNameBox!.y)).toBeLessThan(10)
      expect(lastNameBox!.x).toBeGreaterThan(firstNameBox!.x)
    }
  )

  test(
    'APP-PAGES-FORM-LAYOUT-REGRESSION: user can complete full form layout workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: consolidated configuration from all @spec tests (two-column edit form)
      await startServerWithSchema(layoutSchema)
      await executeQuery(
        "INSERT INTO users (first_name, last_name, email, phone, language, timezone) VALUES ('Alice', 'Johnson', 'alice@example.com', '555-0100', 'en', 'UTC')"
      )

      await test.step('APP-PAGES-FORM-017: layout two-column renders fields in 2-column grid', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/profile/edit')
        await expect(page.locator('[data-layout="two-column"]')).toBeVisible()

        // Verify two-column positioning: firstName and lastName side by side
        const firstNameBox = await page.getByLabel(/first name/i).boundingBox()
        const lastNameBox = await page.getByLabel(/last name/i).boundingBox()
        expect(firstNameBox).not.toBeNull()
        expect(lastNameBox).not.toBeNull()
        expect(Math.abs(firstNameBox!.y - lastNameBox!.y)).toBeLessThan(10)
      })

      await test.step('APP-PAGES-FORM-016: verify fields render in layout', async () => {
        await expect(page.getByLabel(/first name/i)).toHaveValue('Alice')
        await expect(page.getByLabel(/email/i)).toHaveValue('alice@example.com')
        await expect(page.getByLabel(/language/i)).toHaveValue('en')
      })

      // A SECOND boot, because this criterion's subject is a form NESTED IN A CARD and
      // `layoutSchema` has no card. That nesting is the whole point — see `-067` itself: a bare
      // top-level form takes another render path and would prove nothing here.
      await test.step('APP-PAGES-FORM-067: a form in a card keeps its own column, and its submit clears the last field', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'form-layout-geometry-regression-app',
          pages: [
            {
              id: 'contact',
              name: 'contact',
              path: '/contact',
              meta: { lang: 'en-US', title: 'Contact', description: 'Get in touch' },
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: {
                    className: 'border-border bg-card flex flex-col gap-3 rounded-md border p-5',
                    'aria-label': 'Contact',
                  },
                  children: [
                    { type: 'text', element: 'h2', content: 'Contact' },
                    {
                      type: 'form',
                      props: { 'aria-label': 'Contact form' },
                      endpoint: { url: '/api/mock/contact', method: 'POST', submitLabel: 'Send' },
                      fields: [
                        { field: 'name', control: 'text', label: 'Your name' },
                        { field: 'message', control: 'textarea', label: 'Message' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/contact')

        // MEASURED, not asserted by class. An inline `display:inline-block` beats every display
        // utility, so a form that carried one would keep its column classes and paint none of them
        // — which is why this reads real geometry rather than a class list.
        const form = page.locator('form').first()
        await expect(form).toBeVisible()
        expect(await spansItsCard(page, form)).toBe(true)

        const fieldBox = await page.getByRole('textbox', { name: 'Message' }).boundingBox()
        const submitBox = await page.getByRole('button', { name: 'Send' }).boundingBox()
        expect(fieldBox).not.toBeNull()
        expect(submitBox).not.toBeNull()
        const separation = (submitBox?.y ?? 0) - ((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0))
        expect(separation).toBeGreaterThan(0)
      })

      {
        await test.step('APP-PAGES-FORM-LAYOUT-REGRESSION-2: an editor lays out a post form as the grid its className declares', async () => {
          await startServerWithSchema(blogEditorApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO posts (id, title, slug, excerpt, status, published_at) VALUES (1, 'Moving off spreadsheets', 'moving-off-spreadsheets', 'Three teams, one quarter.', 'draft', '2026-10-01')"
          )
        })

        await test.step('APP-PAGES-FORM-081: the form carries its className, served and interactive', async () => {
          const served = servedFormClasses(await (await page.request.get('/posts/1/edit')).text())
          for (const token of EDITOR_CLASSES) expect(served).toContain(token)
          await page.setViewportSize({ width: 1440, height: 900 })
          await page.goto('/posts/1/edit')
          await waitForIslandReady(page, '[data-island="crud-form"]')
          expect(await laysOutSideBySide(page)).toBe(true)
        })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-FORM-067: a form lays out as the column it declares — its submit is separated from the last field by a real distance, measured not asserted by class',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // ─── A FENCE. READ THIS BEFORE EDITING ──────────────────────────────────
      //
      // `SELF_DISPLAYING_TYPES` (`render/props/props-builder.ts`) carves a
      // handful of component types out of `buildEmptyElementStyles`, which otherwise puts
      // an INLINE `style="display:inline-block;…"` on any element whose
      // `hasContent` is false — and `hasContent` is `Boolean(content ||
      // children?.length)`, so a component whose body comes from a schema field
      // rather than from `children` reads as empty. An inline `display` beats
      // every class-based display utility, so such a box is inline-block and its
      // `flex`/`gap` classes paint nothing.
      //
      // That carve-out is a list kept by hand: a component missing from it shows a `gap` or an
      // `items-center` that computes and paints nothing. This test is what says so, for `form` —
      // the type whose body comes from `fields`.
      //
      // WHY THE FIXTURE NESTS THE FORM IN A CARD. The nesting is what matters, not the form: a
      // positional child goes through the empty-element branch, and `hasContent` is false for every
      // form because a form's body comes from `fields`. An inline `display:inline-block` would
      // blockify to `display: block` as a flex item of the card, and the form's own `flex flex-col
      // gap-3.5` would paint nothing. So the fixture keeps the card: a plain top-level form would
      // make this test green while saying nothing.
      //
      // ─── WHY THIS IS GEOMETRY AND NOT A CLASS CHECK ───────────────────────
      //
      // A class assertion cannot see this: the computed `gap` reads `14px` even
      // on a box whose display defeats it, because a `gap` there
      // computes and paints nothing. Only the DISTANCE between two real boxes
      // can fail.
      //
      // GIVEN: a page with an ordinary two-field form
      await startServerWithSchema({
        name: 'form-layout-geometry-app',
        pages: [
          {
            id: 'contact',
            name: 'contact',
            path: '/contact',
            meta: { lang: 'en-US', title: 'Contact', description: 'Get in touch' },
            components: [
              // THE CONSOLE'S OWN SHAPE, not a bare top-level form: on `/_admin/profile` every form
              // sits inside a bordered card — a `container` with its own `flex flex-col gap-3` —
              // and carries nothing but an `aria-label`. A fixture that flattens that away
              // exercises a different render path.
              {
                type: 'container',
                element: 'section',
                props: {
                  className: 'border-border bg-card flex flex-col gap-3 rounded-md border p-5',
                  'aria-label': 'Contact',
                },
                children: [
                  { type: 'text', element: 'h2', content: 'Contact' },
                  { type: 'text', element: 'p', content: 'Tell us what you need.' },
                  {
                    type: 'form',
                    props: { 'aria-label': 'Contact form' },
                    endpoint: { url: '/api/mock/contact', method: 'POST', submitLabel: 'Send' },
                    fields: [
                      { field: 'name', control: 'text', label: 'Your name' },
                      { field: 'message', control: 'textarea', label: 'Message' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens it
      await page.goto('/contact')
      const form = page.locator('form').first()
      await expect(form).toBeVisible()

      // THEN: the box lays out as the full-width column it declares, read from
      // where it lands: it spans the card's content box. `inline-block` is the
      // specific wrong answer here, and an inline-block form shrinks to its
      // widest field instead.
      expect(await spansItsCard(page, form)).toBe(true)

      // AND — THE CRITERION. The submit does not touch the control above it. Read as a DISTANCE
      // between two real boxes, because every class, every computed style and every locator would
      // read the same with the two touching.
      const lastField = page.getByRole('textbox', { name: 'Message' })
      const submit = page.getByRole('button', { name: 'Send' })
      const fieldBox = await lastField.boundingBox()
      const submitBox = await submit.boundingBox()
      expect(fieldBox).not.toBeNull()
      expect(submitBox).not.toBeNull()
      const separation = (submitBox?.y ?? 0) - ((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0))
      expect(separation).toBeGreaterThan(0)

      // AND: the column is full-bleed, which is the other half `w-full` buys and
      // the half a `display:block` fix would give away silently. Compared
      // against the form's own width rather than a pixel count, so a change of
      // container does not make this a false failure.
      const formBox = await form.boundingBox()
      expect(submitBox?.width ?? 0).toBeLessThanOrEqual((formBox?.width ?? 0) + 1)
      expect(fieldBox?.width ?? 0).toBeGreaterThan((formBox?.width ?? 0) * 0.5)
    }
  )
})

/**
 * A form's own `props.className` reaches the `<form>` it renders (`APP-PAGES-FORM-081`), so an
 * editor can lay its two sections side by side: content on the left, publication settings on the
 * right.
 *
 * Read twice, because the class can be lost at either seam: in the served
 * markup, and after the form's interactive component takes over.
 */
const EDITOR_CLASSES = ['grid', 'grid-cols-1', 'xl:grid-cols-[minmax(0,1fr)_22rem]', 'gap-6']

const blogEditorApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'excerpt', type: 'long-text' as const },
        { name: 'status', type: 'single-line-text' as const },
        { name: 'published_at', type: 'single-line-text' as const },
      ],
    },
  ],
  // Writing a new post is a `forms[]` entry placed on its page with `formRef`.
  forms: [
    {
      id: 1,
      name: 'write-post',
      title: 'Write a post',
      submitTo: { table: 'posts' },
      display: { submitLabel: 'Save draft' },
      fields: [
        { kind: 'table-field' as const, column: 'title', label: 'Title' },
        { kind: 'table-field' as const, column: 'excerpt', label: 'Excerpt' },
      ],
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a blog post' },
      components: [
        {
          type: 'form' as const,
          props: { className: EDITOR_CLASSES.join(' ') },
          dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'posts' },
          sections: [
            { title: 'Article', fields: ['title', 'slug', 'excerpt'] },
            { title: 'Publication', fields: ['status', 'published_at'] },
          ],
        },
      ],
    },
    {
      name: 'new-post',
      path: '/posts/new',
      meta: { lang: 'en-US', title: 'New post', description: 'Write a blog post' },
      components: [
        {
          type: 'form' as const,
          // A form placed by reference lays out its <form> through the body
          // part: its props.className belongs to the element naming the
          // component, which also holds the form's title.
          classes: { parts: { body: EDITOR_CLASSES.join(' ') } },
          formRef: 'write-post',
        },
      ],
    },
  ],
}

/** The `<form>` holding the post's Title input, wherever it sits on the page. */
const editorForm = (page: Page) =>
  page.locator('form').filter({ has: page.getByRole('textbox', { name: /title/i }) })

/**
 * Whether the editor form lays its children out as the two columns its
 * className declares, read from where they land: the second column starts to
 * the right of the first, at least the declared 24px gap away. A form that kept
 * the default single column stacks them, and this reads false.
 */
const laysOutSideBySide = async (page: Page): Promise<boolean> =>
  editorForm(page).evaluate((form) => {
    const boxes = Array.from(form.children)
      .map((child) => child.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
    const [first, second] = boxes
    if (first === undefined || second === undefined) return false
    return second.left >= first.right + 23 && Math.abs(second.top - first.top) < first.height
  })

/** The class tokens of the first `<form>` in a served document. */
const servedFormClasses = (html: string): readonly string[] =>
  (/<form\b[^>]*\sclass="([^"]*)"/.exec(html)?.[1] ?? '').split(/\s+/)

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-004: a form takes the classes it declares', () => {
  test(
    'APP-PAGES-FORM-081: a table-bound edit form carries its props.className on the rendered form, in the served page and once interactive, and a form placed by reference carries the classes of its body part there alike',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a blog editor whose edit form declares a two-column grid, and one post
      await startServerWithSchema(blogEditorApp)
      await executeQuery(
        "INSERT INTO posts (id, title, slug, excerpt, status, published_at) VALUES (1, 'Moving off spreadsheets', 'moving-off-spreadsheets', 'Three teams, one quarter.', 'draft', '2026-10-01')"
      )

      // WHEN: the editor's page is served
      const served = await (await page.request.get('/posts/1/edit')).text()

      // THEN: the served <form> carries every declared class
      const classes = servedFormClasses(served)
      for (const token of EDITOR_CLASSES) expect(classes).toContain(token)

      // WHEN: the editor opens it in a wide window and the form becomes interactive
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page, '[data-island="crud-form"]')
      const form = editorForm(page)
      await expect(form).toBeVisible()
      await expect(page.getByRole('textbox', { name: /title/i })).toHaveValue(
        'Moving off spreadsheets'
      )

      // THEN: the interactive form still carries them, and lays out as the grid
      // they declare rather than the default column
      const live = ((await form.getAttribute('class')) ?? '').split(/\s+/)
      for (const token of EDITOR_CLASSES) expect(live).toContain(token)
      expect(await laysOutSideBySide(page)).toBe(true)

      // WHEN: the form placed by reference, which declares the same classes on its body part, is opened
      await page.goto('/posts/new')
      await expect(page.getByRole('textbox', { name: /title/i })).toBeVisible()

      // THEN: it carries them too
      const created = ((await editorForm(page).getAttribute('class')) ?? '').split(/\s+/)
      for (const token of EDITOR_CLASSES) expect(created).toContain(token)
      expect(await laysOutSideBySide(page)).toBe(true)
    }
  )
})
