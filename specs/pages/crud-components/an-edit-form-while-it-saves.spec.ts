/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  watchPendingRelease,
} from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for an edit form while it saves
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-006
 *
 * A file of its own, beside `update-record-form.spec.ts`, because the update-form story holds the
 * 50 criteria a story may carry.
 */

// ── The edit form's submit while the save is on its way ──────────────────────
//
// An edit form saves through the page script, whether its onSuccess moves on
// or only shows a toast (the plain page post is the path of a reader without
// JavaScript, DEC-1667). On that path the submit reads "Saving…" and is disabled until the answer
// arrives, whichever `onSuccess` the form declares. Each spec holds the save at a gate.

/** A blog editor: one form moves on once saved, the other only shows a toast. */
const savingEditorApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form',
          props: { id: 'edit-post-form' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'posts',
            submitLabel: 'Save the post',
            onSuccess: { toast: { message: 'Post saved', variant: 'success' }, navigate: '/posts' },
          },
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
        },
      ],
    },
    {
      name: 'quick-edit',
      path: '/posts/:id/quick-edit',
      meta: { lang: 'en-US', title: 'Quick edit', description: 'Retitle a post' },
      components: [
        {
          type: 'form',
          props: { id: 'quick-edit-form' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'posts',
            submitLabel: 'Save the post',
            onSuccess: { toast: { message: 'Post saved', variant: 'success' } },
          },
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
        },
      ],
    },
    {
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
      components: [{ type: 'text', element: 'h1', content: 'All posts' }],
    },
  ],
} as const

const SPRING_POST = [
  "INSERT INTO posts (title, body) VALUES ('Spring menu', 'Asparagus and morels')",
]

const EDIT_SUBMIT = '#edit-post-form button[type="submit"]'
const QUICK_SUBMIT = '#quick-edit-form button[type="submit"]'

test.describe('US-PAGES-CRUD-COMPONENTS-006: An Edit Form While It Saves', () => {
  test(
    'APP-PAGES-CRUD-076: an edit form saving through the script reads Saving… with one ellipsis character, and a second press sends one save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the editor, its save held at a gate
      await startServerWithSchema(savingEditorApp)
      await executeQuery(SPRING_POST)
      const save = await holdRequests(page, '**/api/tables/posts/records/1', { method: 'PATCH' })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      const submit = page.locator('#edit-post-form button[type="submit"]')
      await expectAtRest(submit, 'Save the post')

      // WHEN: the editor retitles the post, saves, then presses again
      await page.locator('[name="title"]').fill('Spring menu, revised')
      await submit.click()

      // THEN: the submit reads Saving… — the single ellipsis character, never
      // three dots — and the second press sends nothing more
      await expectInFlight(submit, 'Saving\u2026')
      await expect(submit).not.toHaveText(/\.\.\./)
      await pressAgain(page, submit)
      await save.reached(1)

      // AND: once answered, the title is saved and the editor moves on
      save.release()
      await expect(page).toHaveURL('/posts')
      const result = await executeQuery('SELECT title FROM posts WHERE id = 1')
      expect(result.rows[0].title).toBe('Spring menu, revised')
      expect(save.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-CRUD-077: an edit form whose onSuccess is a toast alone saves through the script with its submit in flight, so a second press sends one save, and the page stays where it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the quick editor, whose success only shows a
      // toast, with its save held at a gate
      await startServerWithSchema(savingEditorApp)
      await executeQuery(SPRING_POST)
      const save = await holdRequests(page, '**/api/tables/posts/records/1', { method: 'PATCH' })
      await page.goto('/posts/1/quick-edit')
      await waitForIslandReady(page)
      const submit = page.locator(QUICK_SUBMIT)
      await expectAtRest(submit, 'Save the post')

      // WHEN: the editor retitles the post, saves, then presses again
      await page.locator('[name="title"]').fill('Spring menu, revised')
      await submit.click()

      // THEN: the submit says the save is on its way, and the second press
      // sends nothing more
      await expectInFlight(submit, 'Saving\u2026')
      await pressAgain(page, submit)
      await save.reached(1)

      // AND: once answered, the toast shows on the page the editor is on, the
      // submit is given back, and the title was saved once
      save.release()
      await expect(page.locator('[data-toast]', { hasText: 'Post saved' })).toBeVisible()
      await expect(page).toHaveURL('/posts/1/quick-edit')
      await expectAtRest(submit, 'Save the post')
      const result = await executeQuery('SELECT title FROM posts WHERE id = 1')
      expect(result.rows[0].title).toBe('Spring menu, revised')
      expect(save.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-CRUD-078: an edit form whose save is followed by a move keeps its submit in flight until the page moves on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the editor, which shows a toast and moves to the
      // posts list once saved, with the save held at a gate
      await startServerWithSchema(savingEditorApp)
      await executeQuery(SPRING_POST)
      const save = await holdRequests(page, '**/api/tables/posts/records/1', { method: 'PATCH' })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      const submit = page.locator(EDIT_SUBMIT)

      // WHEN: the editor retitles the post and saves
      await page.locator('[name="title"]').fill('Spring menu, for the terrace')
      await submit.click()
      await expectInFlight(submit, 'Saving\u2026')
      const released = await watchPendingRelease(page, EDIT_SUBMIT)

      // WHEN: the save is answered
      save.release()

      // THEN: the editor moves on to the posts list, and the submit never came
      // back in between — the toast's moment could not send the save again
      await expect(page).toHaveURL('/posts')
      expect(released()).toBe(false)
      const result = await executeQuery('SELECT title FROM posts WHERE id = 1')
      expect(result.rows[0].title).toBe('Spring menu, for the terrace')
    }
  )

  test(
    'APP-PAGES-CRUD-079: a refused save gives the submit back with the focus on it, and the error follows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the editor, whose save the server refuses
      await startServerWithSchema(savingEditorApp)
      await executeQuery(SPRING_POST)
      const refusal = await holdRequests(page, '**/api/tables/posts/records/1', {
        method: 'PATCH',
        answer: { status: 500, body: { message: 'The post is locked for review' } },
      })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      const submit = page.locator(EDIT_SUBMIT)

      // WHEN: the editor saves and the refusal comes back
      await page.locator('[name="title"]').fill('Spring menu, revised')
      await submit.click()
      await expectInFlight(submit, 'Saving\u2026')
      refusal.release()

      // THEN: the submit is given back with the focus on it — not on the page's
      // main region — and the refusal is shown
      await expectAtRest(submit, 'Save the post')
      await expect(submit).toBeFocused()
      await expect(
        page.getByRole('alert').filter({ hasText: 'The post is locked for review' })
      ).toBeVisible()
      await expect(page).toHaveURL('/posts/1/edit')
    }
  )

  test(
    'APP-PAGES-CRUD-UPDATE-PENDING-REGRESSION: an editor saves a post on a slow connection and presses twice, on a form that moves on and on one that only shows a toast',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      {
        // APP-PAGES-CRUD-UPDATE-PENDING-REGRESSION: the in-flight state, on its own app
        await test.step('APP-PAGES-CRUD-UPDATE-PENDING-REGRESSION: boot the blog editor with one post', async () => {
          await startServerWithSchema(savingEditorApp, { freshDatabase: true })
          await executeQuery(SPRING_POST)
        })

        await test.step('APP-PAGES-CRUD-076: the scripted save reads Saving… and saves once', async () => {
          const save = await holdRequests(page, '**/api/tables/posts/records/1', {
            method: 'PATCH',
          })
          await page.goto('/posts/1/edit')
          await waitForIslandReady(page)
          const submit = page.locator('#edit-post-form button[type="submit"]')
          await page.locator('[name="title"]').fill('Spring menu, revised')
          await submit.click()
          await expectInFlight(submit, 'Saving\u2026')
          await pressAgain(page, submit)
          await save.reached(1)
          save.release()
          await expect(page).toHaveURL('/posts')
          expect(save.count()).toBe(1)
        })

        await test.step('APP-PAGES-CRUD-077: a toast-only save goes by script, is in flight and saves once', async () => {
          const save = await holdRequests(page, '**/api/tables/posts/records/1', {
            method: 'PATCH',
          })
          await page.goto('/posts/1/quick-edit')
          await waitForIslandReady(page)
          const submit = page.locator(QUICK_SUBMIT)
          await page.locator('[name="title"]').fill('Spring menu, final')
          await submit.click()
          await expectInFlight(submit, 'Saving\u2026')
          await pressAgain(page, submit)
          await save.reached(1)
          save.release()
          await expect(page.locator('[data-toast]', { hasText: 'Post saved' })).toBeVisible()
          await expect(page).toHaveURL('/posts/1/quick-edit')
          await expectAtRest(submit, 'Save the post')
          expect(save.count()).toBe(1)
        })

        await test.step('APP-PAGES-CRUD-078: a save followed by a move keeps the submit in flight until the page moves on', async () => {
          const save = await holdRequests(page, '**/api/tables/posts/records/1', {
            method: 'PATCH',
          })
          await page.goto('/posts/1/edit')
          await waitForIslandReady(page)
          const submit = page.locator(EDIT_SUBMIT)
          await page.locator('[name="title"]').fill('Spring menu, for the terrace')
          await submit.click()
          await expectInFlight(submit, 'Saving\u2026')
          const released = await watchPendingRelease(page, EDIT_SUBMIT)
          save.release()
          await expect(page).toHaveURL('/posts')
          expect(released()).toBe(false)
        })

        await test.step('APP-PAGES-CRUD-079: a refused save gives the submit back focused', async () => {
          const refusal = await holdRequests(page, '**/api/tables/posts/records/1', {
            method: 'PATCH',
            answer: { status: 500, body: { message: 'The post is locked for review' } },
          })
          await page.goto('/posts/1/edit')
          await waitForIslandReady(page)
          const submit = page.locator(EDIT_SUBMIT)
          await page.locator('[name="title"]').fill('Spring menu, locked')
          await submit.click()
          refusal.release()
          await expectAtRest(submit, 'Save the post')
          await expect(submit).toBeFocused()
        })
      }

      // The refusal above still answers every save: the steps below send real ones.
      await page.unroute('**/api/tables/posts/records/1')
      await startServerWithSchema(answeringEditorApp, { freshDatabase: true })
      await executeQuery(SPRING_POST)

      await test.step('APP-PAGES-CRUD-OUTCOME-REGRESSION + APP-PAGES-CRUD-083: the quick-edit dialog stays open across a save', async () => {
        await page.goto('/posts/1')
        await page.locator('#open-quick-edit').click()
        const quickEdit = page.getByRole('dialog', { name: 'Quick edit' })
        await waitForIslandReady(page)
        await quickEdit.locator('[name="title"]').fill('Spring menu, revised')
        await quickEdit.getByRole('button', { name: 'Save the title' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Title saved' })).toBeVisible()
        await expect(quickEdit).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-082: a refusal shows its inline error, the focus, then the onError toast', async () => {
        const refusal = await holdRequests(page, '**/api/tables/posts/records/1', {
          method: 'PATCH',
          answer: { status: 500, body: { message: 'The post is locked for review' } },
        })
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        const submit = page.locator(EDIT_SUBMIT)
        await page.locator('[name="title"]').fill('Spring menu, locked')
        await submit.click()
        refusal.release()
        await expect(submit).toBeFocused()
        await expect(
          page.locator('[data-toast]', { hasText: 'The post could not be saved' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-CLOSE-REGRESSION: boot the post page with one post', async () => {
        // The refusal above still answers every save: the steps below send real ones.
        await page.unroute('**/api/tables/posts/records/1')
        await startServerWithSchema(retitleDialogApp, { freshDatabase: true })
        await executeQuery(SPRING_POST)
      })

      await test.step('APP-PAGES-CRUD-084: the save closes the dialog without reloading the page', async () => {
        const dialog = await openRetitleDialog(page)
        const documents = watchDocumentRequests(page)
        await dialog.locator('[name="title"]').fill('Spring menu, with morels')
        await dialog.getByRole('button', { name: 'Save the new title' }).click()
        await expect
          .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
          .toEqual([{ title: 'Spring menu, with morels' }])
        await expect(page.locator('[data-toast]', { hasText: 'Title updated' })).toBeVisible()
        await expect(dialog).toBeHidden()
        await expect(page).toHaveURL('/posts/1')
        expect(documents).toEqual([])
      })

      await test.step('APP-PAGES-CRUD-MOVE-REGRESSION: boot the editor that moves on to relative addresses', async () => {
        await startServerWithSchema(relativeMoveEditorApp, { freshDatabase: true })
        await executeQuery(SPRING_POST)
      })

      await test.step('APP-PAGES-CRUD-087: a toast and a relative move keep the submit in flight until the preview', async () => {
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await page.locator('[name="title"]').fill('Spring menu, for the terrace')
        await page.locator(EDIT_SUBMIT).click()
        await expect(page).toHaveURL('/posts/1/preview')
      })

      await test.step('APP-PAGES-CRUD-088: a relative move alone comes back with ?saved=1', async () => {
        await page.goto('/posts/1/rename')
        await waitForIslandReady(page)
        await page.locator('[name="title"]').fill('Spring menu, renamed')
        await page.getByRole('button', { name: 'Rename the post' }).click()
        await expect(page).toHaveURL('/posts/1/rename?saved=1')
      })

      await test.step('APP-PAGES-CRUD-089: a scripted save closes its dialog when close is not set', async () => {
        await startServerWithSchema(renameToCommentsApp, { freshDatabase: true })
        await executeQuery(SPRING_POST)
        const dialog = await openRetitleDialog(page)
        await dialog.locator('[name="title"]').fill('Spring menu, with morels')
        await dialog.getByRole('button', { name: 'Save the new title' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Title updated' })).toBeVisible()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-PAGES-CRUD-SAVE-SAME-PAGE-001: a toast beside a navigate to the page it is on shows once on the reloaded page', async () => {
        await startServerWithSchema(reloadingRetitleApp, { freshDatabase: true })
        await executeQuery(SPRING_POST)
        const dialog = await openRetitleDialog(page)
        await dialog.locator('[name="title"]').fill('Spring menu, with morels')
        await dialog.getByRole('button', { name: 'Save the new title' }).click()
        await expect(page.getByRole('heading', { name: 'Spring menu, with morels' })).toBeVisible()
        await expect(page).toHaveURL('/posts/1')
        const toast = page.locator('[data-toast]', { hasText: 'Title updated' })
        await expect(toast).toBeVisible()
        await expect(toast).toHaveCount(1)
      })
    }
  )
})

// ── Once it has answered ────────────────────────────────────────────────────
//
// A refused save shows the inline error, gives the submit back with the focus on it, and only then
// raises `onError.toast`. In a dialog, a saved write closes the dialog unless `onSuccess.close` is
// `false`, which keeps a quick editor open across several saves.

/** A blog with an editor that tells a refusal with a toast, and a quick-edit dialog that stays open. */
const answeringEditorApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form',
          props: { id: 'edit-post-form' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'posts',
            submitLabel: 'Save the post',
            onSuccess: { toast: { message: 'Post saved', variant: 'success' }, navigate: '/posts' },
            onError: { toast: { message: 'The post could not be saved', variant: 'error' } },
          },
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
        },
      ],
    },
    {
      name: 'post',
      path: '/posts/:id',
      meta: { lang: 'en-US', title: 'Post', description: 'One post' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-quick-edit',
            label: 'Quick edit',
            interactions: { click: { modal: 'quick-edit-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'quick-edit-dialog', title: 'Quick edit' },
          children: [
            {
              type: 'form',
              props: { id: 'quick-edit-dialog-form' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'posts',
                submitLabel: 'Save the title',
                onSuccess: { toast: { message: 'Title saved', variant: 'success' }, close: false },
              },
              dataSource: { table: 'posts', mode: 'single', param: 'id' },
            },
          ],
        },
        {
          type: 'button',
          props: {
            id: 'open-rename',
            label: 'Rename',
            interactions: { click: { modal: 'rename-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'rename-dialog', title: 'Rename' },
          children: [
            {
              type: 'form',
              props: { id: 'rename-dialog-form' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'posts',
                submitLabel: 'Rename the post',
                onSuccess: { toast: { message: 'Post renamed', variant: 'success' } },
              },
              dataSource: { table: 'posts', mode: 'single', param: 'id' },
            },
          ],
        },
      ],
    },
    {
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
      components: [{ type: 'text', element: 'h1', content: 'All posts' }],
    },
  ],
} as const

test.describe('US-PAGES-CRUD-COMPONENTS-006: An Edit Form Once It Has Answered', () => {
  test(
    'APP-PAGES-CRUD-082: a refused save shows the onError toast after the inline error, with the focus already back on the submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the editor, whose save the server refuses
      await startServerWithSchema(answeringEditorApp)
      await executeQuery(SPRING_POST)
      const refusal = await holdRequests(page, '**/api/tables/posts/records/1', {
        method: 'PATCH',
        answer: { status: 500, body: { message: 'The post is locked for review' } },
      })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      const submit = page.locator(EDIT_SUBMIT)

      // WHEN: the editor saves and the refusal comes back
      await page.locator('[name="title"]').fill('Spring menu, revised')
      await submit.click()
      refusal.release()

      // THEN: the inline error is shown and the submit has the focus back
      await expect(
        page.getByRole('alert').filter({ hasText: 'The post is locked for review' })
      ).toBeVisible()
      await expect(submit).toBeFocused()

      // AND: the onError toast follows, and the editor stays on the form
      await expect(
        page.locator('[data-toast]', { hasText: 'The post could not be saved' })
      ).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Post saved' })).toHaveCount(0)
      await expect(page).toHaveURL('/posts/1/edit')
    }
  )

  test(
    'APP-PAGES-CRUD-083: an edit form in a dialog with onSuccess close false keeps the dialog open on the saved values, while the same form without it closes its dialog',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post page, its Quick edit dialog open
      await startServerWithSchema(answeringEditorApp)
      await executeQuery(SPRING_POST)
      await page.goto('/posts/1')
      await page.locator('#open-quick-edit').click()
      const quickEdit = page.getByRole('dialog', { name: 'Quick edit' })
      await expect(quickEdit).toBeVisible()
      await waitForIslandReady(page)

      // WHEN: the editor saves a new title from the dialog
      await quickEdit.locator('[name="title"]').fill('Spring menu, revised')
      await quickEdit.getByRole('button', { name: 'Save the title' }).click()

      // THEN: the save is confirmed and written
      await expect(page.locator('[data-toast]', { hasText: 'Title saved' })).toBeVisible()
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, revised' }])

      // AND: the dialog is still open, on the saved value, for the next save
      await expect(quickEdit).toBeVisible()
      await expect(quickEdit.locator('[name="title"]')).toHaveValue('Spring menu, revised')

      // GIVEN (control): the Rename dialog, whose form declares no close
      await page.goto('/posts/1')
      await page.locator('#open-rename').click()
      const rename = page.getByRole('dialog', { name: 'Rename' })
      await expect(rename).toBeVisible()
      await waitForIslandReady(page)

      // WHEN: the editor renames the post from it
      await rename.locator('[name="title"]').fill('Spring menu, final')
      await rename.getByRole('button', { name: 'Rename the post' }).click()

      // THEN: the write is saved and that dialog closes, as a write in a dialog does
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, final' }])
      await expect(rename).toBeHidden()
    }
  )
})

// ── A save that closes its dialog without leaving the page (APP-PAGES-CRUD-084)
//
// `onSuccess.close: true` asks for the dialog to close once the write lands, so the save goes
// through the page script: the record is written, the toast shows, the dialog closes, and the page
// the editor was reading never reloads.

/** A post page whose Retitle dialog saves the title and closes behind the editor. */
const retitleDialogApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'post',
      path: '/posts/:id',
      meta: { lang: 'en-US', title: 'Post', description: 'One post' },
      components: [
        { type: 'text', element: 'h1', content: 'Post overview' },
        {
          type: 'button',
          props: {
            id: 'open-retitle',
            label: 'Retitle',
            interactions: { click: { modal: 'retitle-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'retitle-dialog', title: 'Retitle the post' },
          children: [
            {
              type: 'form',
              props: { id: 'retitle-dialog-form' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'posts',
                submitLabel: 'Save the new title',
                onSuccess: { toast: { message: 'Title updated', variant: 'success' }, close: true },
              },
              dataSource: { table: 'posts', mode: 'single', param: 'id' },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Record, from the moment it is called, every document request the page makes.
 * A save through the page script makes none; a plain page post, or a reload,
 * makes one.
 */
const watchDocumentRequests = (page: Page): readonly string[] => {
  const documents: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'document') {
      documents.push(`${request.method()} ${new URL(request.url()).pathname}`)
    }
  })
  return documents
}

/** Open the Retitle dialog on post 1 once its form has mounted. */
const openRetitleDialog = async (page: Page) => {
  await page.goto('/posts/1')
  await waitForIslandReady(page, '[data-island="dialog"]')
  await page.locator('#open-retitle').click()
  const dialog = page.getByRole('dialog', { name: 'Retitle the post' })
  await expect(dialog).toBeVisible()
  await waitForIslandReady(page, '[data-island="crud-form"]')
  await expect(dialog.locator('[name="title"]')).toHaveValue('Spring menu')
  return dialog
}

test.describe('US-PAGES-CRUD-COMPONENTS-006: An Edit Form That Closes Its Dialog', () => {
  test(
    'APP-PAGES-CRUD-084: an edit form in a dialog whose onSuccess sets close true saves through the script, shows its toast and closes the dialog without reloading the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post page, its Retitle dialog open on the current title
      await startServerWithSchema(retitleDialogApp)
      await executeQuery(SPRING_POST)
      const dialog = await openRetitleDialog(page)
      const documents = watchDocumentRequests(page)

      // WHEN: the editor types a new title and saves it
      await dialog.locator('[name="title"]').fill('Spring menu, with morels')
      await dialog.getByRole('button', { name: 'Save the new title' }).click()

      // THEN: the write lands
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, with morels' }])

      // AND: the save is confirmed, and the dialog closes behind it
      await expect(page.locator('[data-toast]', { hasText: 'Title updated' })).toBeVisible()
      await expect(dialog).toBeHidden()

      // AND: the page never reloaded — same address, and no document was requested
      await expect(page).toHaveURL('/posts/1')
      await expect(page.getByRole('heading', { name: 'Post overview' })).toBeVisible()
      expect(documents).toEqual([])
    }
  )
})

// ── Where a save moves the reader on, and the dialog it closes (-087 … -089) ──
//
// An edit form's move after a save resolves a relative address (`preview`, `?saved=1`) against the
// page, by a plain page post and through the script alike, as every other action does. And a save
// through the page script — a toast beside a move — closes the dialog it sat in, as a save by a
// plain page post does.

/** A blog whose editors move on to an address relative to the edit page once saved. */
const relativeMoveEditorApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'edit-post',
      path: '/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form',
          props: { id: 'edit-post-form' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'posts',
            submitLabel: 'Save and preview',
            onSuccess: {
              toast: { message: 'Post saved', variant: 'success' },
              navigate: 'preview',
            },
          },
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
        },
      ],
    },
    {
      name: 'rename-post',
      path: '/posts/:id/rename',
      meta: { lang: 'en-US', title: 'Rename post', description: 'Rename a post' },
      components: [
        {
          type: 'form',
          props: { id: 'rename-post-form' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'posts',
            submitLabel: 'Rename the post',
            onSuccess: { navigate: '?saved=1' },
          },
          dataSource: { table: 'posts', mode: 'single', param: 'id' },
        },
      ],
    },
    {
      name: 'preview-post',
      path: '/posts/:id/preview',
      meta: { lang: 'en-US', title: 'Preview', description: 'Preview a post' },
      components: [{ type: 'text', element: 'h1', content: 'Preview' }],
    },
  ],
} as const

/** A post page whose Rename dialog saves through the script and jumps to the comments below. */
const renameToCommentsApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'post',
      path: '/posts/:id',
      meta: { lang: 'en-US', title: 'Post', description: 'One post' },
      components: [
        { type: 'text', element: 'h1', content: 'Post overview' },
        {
          type: 'button',
          props: {
            id: 'open-retitle',
            label: 'Retitle',
            interactions: { click: { modal: 'retitle-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'retitle-dialog', title: 'Retitle the post' },
          children: [
            {
              type: 'form',
              props: { id: 'retitle-dialog-form' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'posts',
                submitLabel: 'Save the new title',
                onSuccess: {
                  toast: { message: 'Title updated', variant: 'success' },
                  navigate: '/posts/1#comments',
                },
              },
              dataSource: { table: 'posts', mode: 'single', param: 'id' },
            },
          ],
        },
        { type: 'text', element: 'h2', props: { id: 'comments' }, content: 'Comments' },
      ],
    },
  ],
} as const

/**
 * A post page bound to the post, printing its title, whose Retitle dialog
 * saves, confirms with a toast, closes and loads the same page again.
 */
const reloadingRetitleApp = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'body', type: 'rich-text' },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'post',
      path: '/posts/:id',
      meta: { lang: 'en-US', title: 'Post', description: 'One post' },
      dataSource: { table: 'posts', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        {
          type: 'button',
          props: {
            id: 'open-retitle',
            label: 'Retitle',
            interactions: { click: { modal: 'retitle-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'retitle-dialog', title: 'Retitle the post' },
          children: [
            {
              type: 'form',
              props: { id: 'retitle-dialog-form' },
              action: {
                type: 'crud',
                operation: 'update',
                table: 'posts',
                submitLabel: 'Save the new title',
                onSuccess: {
                  toast: { message: 'Title updated', variant: 'success' },
                  close: true,
                  navigate: '/posts/$record.id',
                },
              },
              dataSource: { table: 'posts', mode: 'single', param: 'id' },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-CRUD-COMPONENTS-006: Where A Save Moves The Reader On', () => {
  test(
    'APP-PAGES-CRUD-087: an edit form whose toast sits beside a relative navigate keeps its submit in flight until it lands on the address resolved against the edit page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in the editor, which moves on to its preview — written
      // `preview`, next to the edit page — once saved, with the save held at a gate
      await startServerWithSchema(relativeMoveEditorApp)
      await executeQuery(SPRING_POST)
      const save = await holdRequests(page, '**/api/tables/posts/records/1', { method: 'PATCH' })
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      const submit = page.locator(EDIT_SUBMIT)

      // WHEN: the editor retitles the post and saves
      await page.locator('[name="title"]').fill('Spring menu, for the terrace')
      await submit.click()
      await expectInFlight(submit, 'Saving…')
      const released = await watchPendingRelease(page, EDIT_SUBMIT)

      // WHEN: the save is answered
      save.release()

      // THEN: the editor lands on the post's preview, resolved against the edit
      // page, and the submit never came back in between
      await expect(page).toHaveURL('/posts/1/preview')
      await expect(page.getByRole('heading', { name: 'Preview' })).toBeVisible()
      expect(released()).toBe(false)
      const result = await executeQuery('SELECT title FROM posts WHERE id = 1')
      expect(result.rows[0].title).toBe('Spring menu, for the terrace')
    }
  )

  test(
    'APP-PAGES-CRUD-088: an edit form whose navigate alone is a relative address lands on it resolved against the edit page once saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post open in its rename form, which comes back with `?saved=1` once saved
      await startServerWithSchema(relativeMoveEditorApp)
      await executeQuery(SPRING_POST)
      await page.goto('/posts/1/rename')
      await waitForIslandReady(page)

      // WHEN: the editor renames the post
      await page.locator('[name="title"]').fill('Spring menu, renamed')
      await page.getByRole('button', { name: 'Rename the post' }).click()

      // THEN: the record is saved
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, renamed' }])

      // AND: the editor is on the rename page again, with `?saved=1`
      await expect(page).toHaveURL('/posts/1/rename?saved=1')
    }
  )

  test(
    'APP-PAGES-CRUD-089: an edit form in a dialog saving through the script closes the dialog once saved when close is not set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post page, its Retitle dialog open — the form confirms with a toast
      // and jumps to the comments of the same page, so it saves through the script
      await startServerWithSchema(renameToCommentsApp)
      await executeQuery(SPRING_POST)
      const dialog = await openRetitleDialog(page)
      const documents = watchDocumentRequests(page)

      // WHEN: the editor types a new title and saves it
      await dialog.locator('[name="title"]').fill('Spring menu, with morels')
      await dialog.getByRole('button', { name: 'Save the new title' }).click()

      // THEN: the write lands and is confirmed
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Spring menu, with morels' }])
      await expect(page.locator('[data-toast]', { hasText: 'Title updated' })).toBeVisible()

      // AND: the dialog closes, as a save by a plain page post closes it
      await expect(dialog).toBeHidden()

      // AND: the reader is still on the post — at its comments — and no page was requested
      await expect(page).toHaveURL('/posts/1#comments')
      await expect(page.getByRole('heading', { name: 'Post overview' })).toBeVisible()
      expect(documents).toEqual([])
    }
  )

  // A save whose toast sits beside a navigate to the page's OWN address keeps its toast, as the
  // same move to another page does. Drawing the page again is what refreshes its own `$record`
  // text, so the toast has to survive it.
  test(
    'APP-PAGES-CRUD-SAVE-SAME-PAGE-001: an edit form in a dialog whose toast sits beside a navigate to the page it is on shows that toast once on the reloaded page, which reads the new value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a post page bound to the post, printing its title, whose Retitle
      // dialog saves, confirms with a toast, closes and reloads the same page
      await startServerWithSchema(reloadingRetitleApp)
      await executeQuery(SPRING_POST)
      const dialog = await openRetitleDialog(page)
      // (the open dialog hides the page behind it from the accessibility tree)
      await expect(page.locator('h1')).toHaveText('Spring menu')
      const documents = watchDocumentRequests(page)

      // WHEN: the editor types a new title and saves it
      await dialog.locator('[name="title"]').fill('Spring menu, with morels')
      await dialog.getByRole('button', { name: 'Save the new title' }).click()

      // THEN: the page is drawn again in place at its own address, with no
      // document loaded, and reads the new title
      await expect(page.getByRole('heading', { name: 'Spring menu, with morels' })).toBeVisible()
      await expect(page).toHaveURL('/posts/1')
      expect(documents).toEqual([])

      // AND: the reloaded page shows the confirmation, once
      const toast = page.locator('[data-toast]', { hasText: 'Title updated' })
      await expect(toast).toBeVisible()
      await expect(toast).toHaveCount(1)
    }
  )
})
