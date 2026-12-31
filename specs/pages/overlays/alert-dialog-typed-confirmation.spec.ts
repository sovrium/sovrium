/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectRateLimitToast,
  spendWriteBudget,
  WRITE_BUDGET_ENV,
} from '@/specs/fixtures/write-budget'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for an alert dialog's typed confirmation
 *
 * User Story: US-PAGES-OVERLAYS-ALERT-DIALOG-TYPED-CONFIRMATION
 * Source: src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts → confirmText
 *
 * A project is deleted only once its owner types its name. The deletion is
 * read back through the records API, so "the button did nothing" and "the
 * button deleted the project" cannot be mistaken for each other.
 */

const projectsApp = {
  name: 'project-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-GB', title: 'Project', description: 'One project' },
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'button',
          variant: 'destructive' as const,
          props: {
            id: 'open-delete',
            label: 'Delete project…',
            interactions: { click: { modal: 'confirm-delete' } },
          },
        },
        {
          type: 'alert-dialog',
          props: { id: 'confirm-delete', title: 'Delete this project?' },
          content: 'Delete $record.name and everything in it? This cannot be undone.',
          confirmLabel: 'Delete project',
          confirmText: '$record.name',
          action: { type: 'crud', operation: 'delete', table: 'projects' },
        },
      ],
    },
  ],
}

test.describe('US-PAGES-OVERLAYS-ALERT-DIALOG-TYPED-CONFIRMATION: Typed confirmation', () => {
  test(
    'APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-001: should keep the confirm button disabled until the reader types the exact text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the Spring rebrand project, its owner signed in
      await startServerWithSchema(projectsApp)
      await executeQuery("INSERT INTO projects (id, name) VALUES (100, 'Spring rebrand')")
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.goto('/projects/100')

      // WHEN: she opens the dialog and types a near miss
      await page.locator('#open-delete').click()
      const dialog = page.getByRole('alertdialog')
      const confirm = dialog.getByRole('button', { name: 'Delete project' })
      await expect(confirm).toBeDisabled()
      await dialog.getByRole('textbox').fill('Spring rebran')

      // THEN: the button stays disabled
      await expect(confirm).toBeDisabled()

      // WHEN: she completes the name
      await dialog.getByRole('textbox').fill('Spring rebrand')

      // THEN: it enables
      await expect(confirm).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-002: should run the action once the typed text matches, and only then',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the same project and dialog
      await startServerWithSchema(projectsApp)
      await executeQuery("INSERT INTO projects (id, name) VALUES (100, 'Spring rebrand')")
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.goto('/projects/100')

      // WHEN: she types the name and confirms
      await page.locator('#open-delete').click()
      await page.getByRole('alertdialog').getByRole('textbox').fill('Spring rebrand')
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' }).click()

      // THEN: the project no longer exists
      await expect
        .poll(async () => (await page.request.get('/api/tables/projects/records/100')).status())
        .toBe(404)
    }
  )

  test(
    'APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-003: should ask for a record value that reads like a session token as written, never resolved against the session of the reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a project whose name, typed by a client into a shared intake
      // form, is the text of a session token
      await startServerWithSchema(projectsApp)
      await executeQuery("INSERT INTO projects (id, name) VALUES (101, '$session.user.email')")

      // AND: its owner signed in on its page
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.goto('/projects/101')

      // WHEN: she opens the delete dialog
      await page.locator('#open-delete').click()
      const dialog = page.getByRole('alertdialog')
      const confirm = dialog.getByRole('button', { name: 'Delete project' })
      const field = dialog.getByRole('textbox')

      // THEN: the dialog names the project as stored
      await expect(dialog).toContainText(
        'Delete $session.user.email and everything in it? This cannot be undone.'
      )

      // AND: what her session would make of that text does not answer the
      // question (`$session.user` is no session field, so it would read ".email")
      await field.fill('.email')
      await expect(confirm).toBeDisabled()

      // AND: her own address does not answer it either
      await field.fill('ines@marceau.example')
      await expect(confirm).toBeDisabled()

      // AND: the name, typed as stored, does
      await field.fill('$session.user.email')
      await expect(confirm).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-004: a confirmed delete refused because the writes were too many says so in a toast with how long to wait, and the project stays',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the Spring rebrand project, its owner signed in, her write budget spent
      await startServerWithSchema(projectsApp, {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery("INSERT INTO projects (id, name) VALUES (100, 'Spring rebrand')")
      await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.goto('/projects/100')
      const retryAfter = await spendWriteBudget(page.request, 'projects')

      // WHEN: she types the name and confirms the delete
      await page.locator('#open-delete').click()
      await page.getByRole('alertdialog').getByRole('textbox').fill('Spring rebrand')
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' }).click()

      // THEN: a toast says the requests were too many and how many seconds to
      // wait, instead of the dialog closing on a delete that never happened
      await expectRateLimitToast(page, { retryAfter })

      // AND: the project still exists, and its page is still usable
      expect((await page.request.get('/api/tables/projects/records/100')).status()).toBe(200)
      await expect(page.locator('#open-delete')).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-REGRESSION: an owner deletes a project only after typing its name',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      await test.step('APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-001: disabled until the name is typed', async () => {
        await startServerWithSchema(projectsApp)
        await executeQuery("INSERT INTO projects (id, name) VALUES (100, 'Spring rebrand')")
        await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await page.goto('/projects/100')
        await page.locator('#open-delete').click()
        await expect(
          page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' })
        ).toBeDisabled()
      })

      await test.step('APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-002: the action runs once it matches', async () => {
        await page.getByRole('alertdialog').getByRole('textbox').fill('Spring rebrand')
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' }).click()
        await expect
          .poll(async () => (await page.request.get('/api/tables/projects/records/100')).status())
          .toBe(404)
      })

      // ── Story 2: APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-REGRESSION-2 (-003)
      {
        await startServerWithSchema(projectsApp, { freshDatabase: true })
        await executeQuery("INSERT INTO projects (id, name) VALUES (101, '$session.user.email')")
        await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await page.goto('/projects/101')

        await test.step('APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-REGRESSION-2: an owner deletes a project whose name reads like a session token only by typing that name — APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-003: the name is asked for as written, never through the session', async () => {
          await page.locator('#open-delete').click()
          const dialog = page.getByRole('alertdialog')
          const confirm = dialog.getByRole('button', { name: 'Delete project' })
          await expect(dialog).toContainText('Delete $session.user.email and everything in it?')
          await dialog.getByRole('textbox').fill('.email')
          await expect(confirm).toBeDisabled()
          await dialog.getByRole('textbox').fill('$session.user.email')
          await expect(confirm).toBeEnabled()
          await confirm.click()
          await expect
            .poll(async () => (await page.request.get('/api/tables/projects/records/101')).status())
            .toBe(404)
        })
      }

      // A refused confirmed delete is told
      await test.step('APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-004: the refusal is told, the project stays', async () => {
        await startServerWithSchema(projectsApp, {
          rateLimitWindowSeconds: 60,
          env: WRITE_BUDGET_ENV,
          freshDatabase: true,
        })
        await executeQuery("INSERT INTO projects (id, name) VALUES (100, 'Spring rebrand')")
        await createAuthenticatedUser({ email: 'ines@marceau.example', name: 'Inès Garnier' })
        await page.goto('/projects/100')
        const retryAfter = await spendWriteBudget(page.request, 'projects')
        await page.locator('#open-delete').click()
        await page.getByRole('alertdialog').getByRole('textbox').fill('Spring rebrand')
        await page.getByRole('alertdialog').getByRole('button', { name: 'Delete project' }).click()
        await expectRateLimitToast(page, { retryAfter })
        expect((await page.request.get('/api/tables/projects/records/100')).status()).toBe(200)
      })
    }
  )
})
