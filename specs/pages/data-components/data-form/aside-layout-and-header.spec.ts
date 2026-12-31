/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a form laid out as a main column and an aside
 * (`layout: main-aside`, `asideWidth`, `fields[].region`), and for a form that
 * leaves out its own title and description (`showHeader: false`).
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-form.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-FORM-ASIDE
 */

const box = async (locator: Locator) => {
  const measured = await locator.boundingBox()
  expect(measured, 'the element is laid out').not.toBeNull()
  return measured!
}

const editorApp = {
  name: 'form-main-aside',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'excerpt', type: 'long-text' as const },
        { name: 'body', type: 'long-text' as const },
        { name: 'status', type: 'single-select' as const, options: ['Draft', 'Published'] },
        { name: 'publish_at', type: 'date' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/admin/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
          layout: 'main-aside' as const,
          asideWidth: '340px',
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'excerpt', label: 'Excerpt' },
            { field: 'body', label: 'Body' },
            { field: 'status', label: 'Status', region: 'aside' as const },
            { field: 'publish_at', label: 'Publish on', region: 'aside' as const },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The same editor with a pinned save bar and its fields grouped into two
 * sections, one per column: `Content` holds the main fields, `Publishing` the
 * aside ones. Same table as `editorApp`, so the regression can re-boot it on the
 * editor's database.
 */
const stickyEditorApp = {
  ...editorApp,
  name: 'form-main-aside-sticky',
  pages: [
    {
      ...editorApp.pages[0],
      components: [
        {
          ...editorApp.pages[0].components[0],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'posts',
            submitLabel: 'Save',
          },
          stickyActions: true,
          sections: [
            { title: 'Content', fields: ['title', 'excerpt', 'body'] },
            { title: 'Publishing', fields: ['status', 'publish_at'] },
          ],
        },
      ],
    },
  ],
} as const

const SEED_POST =
  "INSERT INTO posts (title, excerpt, body, status) VALUES ('Why we self-host', 'Owning the stack, plainly.', 'We moved every app onto one server we rent.', 'Draft')"

const waitlistApp = {
  name: 'form-show-header',
  tables: [
    {
      // Not 1: the regression boots this app on the editor's database, and a shared id
      // would read as a rename of `posts` that drops its columns.
      id: 2,
      name: 'waitlist',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
      ],
      permissions: { create: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join-waitlist',
      title: 'Join the waitlist',
      description: 'We email you the moment a seat frees up.',
      submitTo: { table: 'waitlist' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
    {
      id: 2,
      name: 'ask-a-question',
      title: 'Ask the organisers',
      description: 'We answer within a working day.',
      submitTo: { table: 'waitlist' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'event',
      path: '/events/autumn-meetup',
      meta: { lang: 'en-US', title: 'Autumn meetup', description: 'All seats are taken' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'All seats are taken' },
        {
          type: 'form' as const,
          formRef: 'join-waitlist',
          showHeader: false,
          props: { 'data-testid': 'waitlist-form' },
        },
        {
          type: 'form' as const,
          formRef: 'ask-a-question',
          props: { 'data-testid': 'question-form' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-ASIDE: aside layout and header', () => {
  test(
    'APP-FORM-ASIDE-LAYOUT-001: from lg up the aside fields and the submit button sit in a 340px column to the right of the main fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a post editor whose status, publish date and submit button sit in a 340px aside
      await startServerWithSchema(editorApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED_POST)

      // WHEN: the editor is opened on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/admin/posts/1/edit')
      const title = await box(page.getByLabel('Title'))
      const body = await box(page.getByLabel('Body'))
      const status = await box(page.getByRole('combobox', { name: 'Status' }))
      const publishOn = await box(page.getByLabel('Publish on'))
      const save = await box(page.locator('form').getByRole('button').last())

      // THEN: the aside fields start right of the main column
      expect(status.x).toBeGreaterThanOrEqual(title.x + title.width)
      expect(publishOn.x).toBeCloseTo(status.x, 0)

      // AND: the aside column is 340px wide and its first field is level with the title
      expect(status.width).toBeLessThanOrEqual(340)
      expect(status.width).toBeGreaterThan(300)
      expect(Math.abs(status.y - title.y)).toBeLessThan(title.height + 32)

      // AND: the main column keeps its fields stacked, and the submit sits in the aside
      expect(body.x).toBeCloseTo(title.x, 0)
      expect(save.x).toBeGreaterThanOrEqual(title.x + title.width)

      // AND: without stickyActions it is the plain submit, at the bottom of the aside
      expect(save.y).toBeGreaterThan(publishOn.y + publishOn.height)
      await expect(page.getByRole('button', { name: 'Discard' })).toHaveCount(0)
    }
  )

  test(
    'APP-FORM-ASIDE-LAYOUT-002: below lg the same form stacks on one column, the aside fields after the main ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the same post editor
      await startServerWithSchema(editorApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED_POST)

      // WHEN: it is opened on an 800px-wide screen
      await page.setViewportSize({ width: 800, height: 1100 })
      await page.goto('/admin/posts/1/edit')
      const title = await box(page.getByLabel('Title'))
      const body = await box(page.getByLabel('Body'))
      const status = await box(page.getByRole('combobox', { name: 'Status' }))

      // THEN: the status field is aligned with the title and below the body
      expect(status.x).toBeCloseTo(title.x, 0)
      expect(status.y).toBeGreaterThan(body.y)
    }
  )

  test(
    'APP-FORM-ASIDE-LAYOUT-003: showHeader false drops the title and description of a referenced form and keeps its fields; a form without it keeps both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an event page whose own heading says the seats are taken, a
      // waitlist form with its header off, and a question form left as declared
      await startServerWithSchema(waitlistApp)

      // WHEN: a visitor opens the event page
      await page.goto('/events/autumn-meetup')
      const waitlist = page.getByTestId('waitlist-form')
      const question = page.getByTestId('question-form')

      // THEN: the waitlist form shows neither its title nor its description
      await expect(waitlist.getByRole('heading', { name: 'Join the waitlist' })).toHaveCount(0)
      await expect(waitlist.getByText('We email you the moment a seat frees up.')).toHaveCount(0)

      // AND: its fields still render
      await expect(waitlist.getByLabel('Email')).toBeVisible()

      // AND: the question form keeps both, which is what proves the locators match
      await expect(question.getByRole('heading', { name: 'Ask the organisers' })).toBeVisible()
      await expect(question.getByText('We answer within a working day.')).toBeVisible()
    }
  )

  test(
    'APP-FORM-ASIDE-LAYOUT-004: with stickyActions a main-aside form saves from the pinned bar, which counts changes and offers Discard, and the aside keeps only fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the post editor laid out as a main column and an aside, with a pinned save bar
      await startServerWithSchema(stickyEditorApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED_POST)

      // WHEN: the editor is opened on a short desktop screen
      await page.setViewportSize({ width: 1280, height: 500 })
      await page.goto('/admin/posts/1/edit')
      const bar = page.locator('[data-form-save-bar]')
      const save = page.getByRole('button', { name: 'Save' })

      // THEN: the pinned bar is drawn and says nothing changed yet
      await expect(bar.getByRole('status')).toHaveText('No unsaved changes')

      // AND: there is one Save button, the bar's, disabled while nothing changed; the aside keeps no submit of its own
      await expect(save).toHaveCount(1)
      await expect(bar.getByRole('button', { name: 'Save' })).toBeDisabled()

      // WHEN: a main field and an aside field change and the page scrolls back to the top
      await page.getByLabel('Title').fill('Why we self-host, two years on')
      await page.getByLabel('Publish on').fill('2026-11-02')
      await page.evaluate(() => window.scrollTo(0, 0))

      // THEN: the pinned bar counts both changes, stays in view and enables Save
      await expect(page.getByText('2 unsaved changes')).toBeInViewport()
      await expect(save).toBeEnabled()

      // WHEN: the editor discards
      await page.getByRole('button', { name: 'Discard' }).click()

      // THEN: the fields are back to their saved values and Save is disabled again
      await expect(page.getByLabel('Title')).toHaveValue('Why we self-host')
      await expect(save).toBeDisabled()
    }
  )

  test(
    'APP-FORM-ASIDE-LAYOUT-005: a main-aside form draws each section heading only in the column that holds its fields',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the post editor whose Content section holds the main fields and
      // whose Publishing section holds the aside ones
      await startServerWithSchema(stickyEditorApp)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery(SEED_POST)

      // WHEN: the editor is opened on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/admin/posts/1/edit')
      const content = page.getByRole('group', { name: 'Content' })
      const publishing = page.getByRole('group', { name: 'Publishing' })

      // THEN: each section is drawn once, never as an empty copy in the other column
      await expect(content).toHaveCount(1)
      await expect(publishing).toHaveCount(1)

      // AND: each section holds its own fields
      await expect(content.getByLabel('Title')).toHaveValue('Why we self-host')
      await expect(content.getByLabel('Body')).toBeVisible()
      await expect(publishing.getByRole('combobox', { name: 'Status' })).toBeVisible()
      await expect(publishing.getByLabel('Publish on')).toBeVisible()

      // AND: the Publishing section sits in the aside, right of the Content section
      const contentBox = await box(content)
      const publishingBox = await box(publishing)
      expect(publishingBox.x).toBeGreaterThanOrEqual(contentBox.x + contentBox.width)
    }
  )

  test(
    'APP-FORM-ASIDE-LAYOUT-REGRESSION: a post editor sets its publishing fields in an aside on desktop and stacks them on a tablet, and a referenced form can drop its header',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-FORM-ASIDE-LAYOUT-001: from lg up the aside fields and the submit button sit in a 340px column to the right of the main fields', async () => {
        // GIVEN: a post editor whose status, publish date and submit button sit in a 340px aside
        await startServerWithSchema(editorApp)
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery(SEED_POST)

        // WHEN: the editor is opened on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/admin/posts/1/edit')
        const title = await box(page.getByLabel('Title'))
        const body = await box(page.getByLabel('Body'))
        const status = await box(page.getByRole('combobox', { name: 'Status' }))
        const publishOn = await box(page.getByLabel('Publish on'))
        const save = await box(page.locator('form').getByRole('button').last())

        // THEN: the aside fields start right of the main column
        expect(status.x).toBeGreaterThanOrEqual(title.x + title.width)
        expect(publishOn.x).toBeCloseTo(status.x, 0)

        // AND: the aside column is 340px wide and its first field is level with the title
        expect(status.width).toBeLessThanOrEqual(340)
        expect(status.width).toBeGreaterThan(300)
        expect(Math.abs(status.y - title.y)).toBeLessThan(title.height + 32)

        // AND: the main column keeps its fields stacked, and the submit sits in the aside
        expect(body.x).toBeCloseTo(title.x, 0)
        expect(save.x).toBeGreaterThanOrEqual(title.x + title.width)

        // AND: without stickyActions it is the plain submit, at the bottom of the aside
        expect(save.y).toBeGreaterThan(publishOn.y + publishOn.height)
        await expect(page.getByRole('button', { name: 'Discard' })).toHaveCount(0)
      })

      await test.step('APP-FORM-ASIDE-LAYOUT-002: below lg the same form stacks on one column, the aside fields after the main ones', async () => {
        // GIVEN: the same post editor
        await startServerWithSchema(editorApp, { reuseIfSame: true })
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED_POST is already in the database the first step seeded.

        // WHEN: it is opened on an 800px-wide screen
        await page.setViewportSize({ width: 800, height: 1100 })
        await page.goto('/admin/posts/1/edit')
        const title = await box(page.getByLabel('Title'))
        const body = await box(page.getByLabel('Body'))
        const status = await box(page.getByRole('combobox', { name: 'Status' }))

        // THEN: the status field is aligned with the title and below the body
        expect(status.x).toBeCloseTo(title.x, 0)
        expect(status.y).toBeGreaterThan(body.y)
      })

      await test.step('APP-FORM-ASIDE-LAYOUT-004: with stickyActions a main-aside form saves from the pinned bar, which counts changes and offers Discard, and the aside keeps only fields', async () => {
        // GIVEN: the post editor laid out as a main column and an aside, with a pinned save bar
        await startServerWithSchema(stickyEditorApp)
        // The re-boot keeps this test's database: sign the first step's admin back in.
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        // SEED_POST is already in the database the first step seeded.

        // WHEN: the editor is opened on a short desktop screen
        await page.setViewportSize({ width: 1280, height: 500 })
        await page.goto('/admin/posts/1/edit')
        const bar = page.locator('[data-form-save-bar]')
        const save = page.getByRole('button', { name: 'Save' })

        // THEN: the pinned bar is drawn and says nothing changed yet
        await expect(bar.getByRole('status')).toHaveText('No unsaved changes')

        // AND: there is one Save button, the bar's, disabled while nothing changed
        await expect(save).toHaveCount(1)
        await expect(bar.getByRole('button', { name: 'Save' })).toBeDisabled()

        // WHEN: a main field and an aside field change and the page scrolls back to the top
        await page.getByLabel('Title').fill('Why we self-host, two years on')
        await page.getByLabel('Publish on').fill('2026-11-02')
        await page.evaluate(() => window.scrollTo(0, 0))

        // THEN: the pinned bar counts both changes, stays in view and enables Save
        await expect(page.getByText('2 unsaved changes')).toBeInViewport()
        await expect(save).toBeEnabled()

        // WHEN: the editor discards
        await page.getByRole('button', { name: 'Discard' }).click()

        // THEN: the fields are back to their saved values and Save is disabled again
        await expect(page.getByLabel('Title')).toHaveValue('Why we self-host')
        await expect(save).toBeDisabled()
      })

      await test.step('APP-FORM-ASIDE-LAYOUT-005: a main-aside form draws each section heading only in the column that holds its fields', async () => {
        // GIVEN: the same sectioned post editor, on the boot the previous step left
        // (it discarded, so the saved post is unchanged)

        // WHEN: the editor is opened on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/admin/posts/1/edit')
        const content = page.getByRole('group', { name: 'Content' })
        const publishing = page.getByRole('group', { name: 'Publishing' })

        // THEN: each section is drawn once, never as an empty copy in the other column
        await expect(content).toHaveCount(1)
        await expect(publishing).toHaveCount(1)

        // AND: each section holds its own fields
        await expect(content.getByLabel('Title')).toHaveValue('Why we self-host')
        await expect(content.getByLabel('Body')).toBeVisible()
        await expect(publishing.getByRole('combobox', { name: 'Status' })).toBeVisible()
        await expect(publishing.getByLabel('Publish on')).toBeVisible()

        // AND: the Publishing section sits in the aside, right of the Content section
        const contentBox = await box(content)
        const publishingBox = await box(publishing)
        expect(publishingBox.x).toBeGreaterThanOrEqual(contentBox.x + contentBox.width)
      })

      await test.step('APP-FORM-ASIDE-LAYOUT-003: showHeader false drops the title and description of a referenced form and keeps its fields; a form without it keeps both', async () => {
        // GIVEN: an event page whose own heading says the seats are taken, a
        // waitlist form with its header off, and a question form left as declared
        // A different app boots on this test's database: clear the editor's rows first.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(waitlistApp)

        // WHEN: a visitor opens the event page
        await page.goto('/events/autumn-meetup')
        const waitlist = page.getByTestId('waitlist-form')
        const question = page.getByTestId('question-form')

        // THEN: the waitlist form shows neither its title nor its description
        await expect(waitlist.getByRole('heading', { name: 'Join the waitlist' })).toHaveCount(0)
        await expect(waitlist.getByText('We email you the moment a seat frees up.')).toHaveCount(0)

        // AND: its fields still render
        await expect(waitlist.getByLabel('Email')).toBeVisible()

        // AND: the question form keeps both, which is what proves the locators match
        await expect(question.getByRole('heading', { name: 'Ask the organisers' })).toBeVisible()
        await expect(question.getByText('We answer within a working day.')).toBeVisible()
      })
    }
  )
})
