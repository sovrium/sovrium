/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for what a form shows when its table refuses the write
 *
 * User Story: US-FORMS-REFUSED-WRITES
 *
 * A table may refuse a row for a reason no single answer explains: a check
 * constraint over a column's trimmed length, say. The engine then names no
 * field and answers its generic refusal. A form that declares an `onError`
 * message has written, for exactly that case, the words its visitor should
 * read; those words are shown, and the answers she typed stay in place.
 */

test.use({ serverMode: 'inprocess' })

/** What the form's author wrote for a write the table refused. */
const AUTHOR_MESSAGE = 'A note title needs at least 10 characters.'

/** The engine's own sentence for a write it could not store, naming no field. */
const GENERIC_REFUSAL = 'The submission could not be stored.'

/**
 * A team's notes: the table refuses a title shorter than ten characters by a
 * check constraint, which no form-level rule repeats, and the form writing it
 * declares its own inline refusal message.
 */
const teamNotesApp = {
  name: 'team-notes',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
      constraints: [{ name: 'chk_notes_title_10', check: 'length(trim(title)) >= 10' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-note',
      title: 'New note',
      submitTo: { table: 'notes', storeSubmission: false },
      fields: [{ kind: 'table-field' as const, column: 'title', label: 'Title', required: true }],
      onSuccess: { type: 'toast' as const, message: 'Note saved' },
      onError: { type: 'message' as const, message: AUTHOR_MESSAGE },
    },
  ],
}

/** Send a five-character title, which the table's check constraint refuses. */
const submitShortTitle = async (page: Page): Promise<void> => {
  await page.goto('/forms/new-note')
  await page.getByLabel('Title').fill('short')
  await page.getByRole('button', { name: 'Submit' }).click()
}

/** The author's message is shown in place of the generic refusal, and the answer is kept. */
const expectAuthorMessageAndAnswerKept = async (page: Page): Promise<void> => {
  const alert = page.locator('[data-form-error-message]')
  await expect(alert).toHaveText(AUTHOR_MESSAGE)
  await expect(page.getByText(GENERIC_REFUSAL)).toHaveCount(0)
  await expect(page.getByLabel('Title')).toHaveValue('short')
}

/**
 * A studio's contact form, which keeps a copy of every submission in the
 * engine's submission log and writes the address to a table anyone may fill.
 */
const contactFormApp = {
  name: 'atelier-marceau',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'email', type: 'email' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact the studio',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field' as const, column: 'email', label: 'Email' }],
    },
  ],
}

/** Words only a database or its driver would say: none may reach a visitor. */
const expectNoInternalText = (body: string): void => {
  expect(body).not.toContain('form_submissions')
  expect(body).not.toMatch(/relation|failed query|insert into|does not exist|postgres|sqlite/i)
}

test.describe('US-FORMS-REFUSED-WRITES: A Refused Write Speaks in the Author’s Words', () => {
  test(
    'APP-FORMS-646: a submission a table check constraint refuses, naming no field, shows the onError message the form declares instead of the generic refusal, keeps the typed answer and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the team's notes, whose table refuses a title under ten
      // characters and whose form declares its own refusal message
      await startServerWithSchema(teamNotesApp)

      // WHEN: a colleague submits a five-character title
      await submitShortTitle(page)

      // THEN: the form shows the message its author wrote for a refused write,
      // not the engine's generic sentence, and her answer is still in the
      // field, ready to lengthen
      await expectAuthorMessageAndAnswerKept(page)

      // AND: nothing was written
      const rows = await executeQuery('SELECT title FROM notes')
      expect(rows.rows).toEqual([])
    }
  )

  test(
    'APP-FORMS-650: a submission the engine cannot record for a reason outside the table answers 422 with the generic sentence and none of the failure’s own text, to a JSON client and to a native post',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a contact form that keeps a copy of every submission, on an
      // engine whose submission log has gone missing (renamed away), so the
      // write fails in the engine's own storage, not in the visitor's answers
      await startServerWithSchema(contactFormApp)
      await executeQuery('ALTER TABLE system.form_submissions RENAME TO form_submissions_moved')

      // WHEN: a script sends the form as JSON
      const json = await request.post('/api/forms/contact/submissions', {
        data: { email: 'claire@atelier-marceau.example' },
      })

      // THEN: it reads the generic sentence, exactly, and nothing about the
      // database: no table, no query, no driver message, and never an empty one
      expect(json.status()).toBe(422)
      const jsonText = await json.text()
      expect(JSON.parse(jsonText)).toEqual({
        error: 'submission_invalid',
        message: GENERIC_REFUSAL,
      })
      expectNoInternalText(jsonText)

      // WHEN: a browser posts the same form natively, asking for a page
      const native = await request.post('/api/forms/contact/submissions', {
        form: { email: 'paul@atelier-marceau.example' },
        headers: { accept: 'text/html' },
      })

      // THEN: the error page says the same generic sentence, and nothing else
      expect(native.status()).toBe(422)
      const errorPage = await native.text()
      expect(errorPage).toContain(GENERIC_REFUSAL)
      expectNoInternalText(errorPage)
    }
  )

  test(
    'APP-FORMS-REFUSED-WRITES-REGRESSION: a colleague whose note the table refuses reads the form’s own words and keeps her answer',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(teamNotesApp)

      await test.step('APP-FORMS-646: a check-constraint refusal shows the declared onError message and keeps the answer', async () => {
        await submitShortTitle(page)
        await expectAuthorMessageAndAnswerKept(page)
        const rows = await executeQuery('SELECT title FROM notes')
        expect(rows.rows).toEqual([])
      })

      await test.step('APP-FORMS-650: a submission the engine cannot record answers the generic sentence, as JSON and as a page', async () => {
        await startServerWithSchema(contactFormApp, { freshDatabase: true })
        await executeQuery('ALTER TABLE system.form_submissions RENAME TO form_submissions_moved')

        const json = await request.post('/api/forms/contact/submissions', {
          data: { email: 'claire@atelier-marceau.example' },
        })
        expect(json.status()).toBe(422)
        const jsonText = await json.text()
        expect(JSON.parse(jsonText)).toEqual({
          error: 'submission_invalid',
          message: GENERIC_REFUSAL,
        })
        expectNoInternalText(jsonText)

        const native = await request.post('/api/forms/contact/submissions', {
          form: { email: 'paul@atelier-marceau.example' },
          headers: { accept: 'text/html' },
        })
        expect(native.status()).toBe(422)
        const errorPage = await native.text()
        expect(errorPage).toContain(GENERIC_REFUSAL)
        expectNoInternalText(errorPage)
      })
    }
  )
})
