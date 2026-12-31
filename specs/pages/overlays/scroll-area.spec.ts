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
 * E2E Tests for Scroll Area Component (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/overlays.md
 * User Story: US-PAGES-OVERLAYS-011
 *
 * APP-PAGES-SCROLL-AREA-001 (submission) guards that a form inside a scroll area
 * submits through its configured action, exactly as it does on a page. Unlike an
 * overlay, a scroll area renders at load — but its island re-injects its
 * server-rendered body (`childrenHtml`) when it hydrates. The nested `crud-form` marker the page's
 * first-load pass found is discarded with the markup it lived in, so the re-injected copy has to be
 * mounted too; otherwise its `<form>` has no submit handler and the browser submits it natively (a
 * document GET to the current URL carrying the field values) instead of a `fetch` POST to
 * `/api/tables/<table>/records`.
 *
 * The test waits for the scroll-area island to report ready before touching the
 * form: a user who types before hydration meets the server-rendered form, which the load-time guard
 * holds back — this criterion is about what replaces it.
 */

/**
 * Record, from the moment it is called, every document request the page makes
 * and every POST it sends to `apiPath`. A form that submits through its action
 * produces a `fetch`/`xhr` POST to `apiPath` and NO document request; a native
 * browser submit produces a document request instead.
 */
function trackSubmissions(page: Page, apiPath: string) {
  const apiPosts: string[] = []
  const documentRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.resourceType() === 'document') {
      documentRequests.push(`${request.method()} ${url.pathname}${url.search}`)
      return
    }
    if (request.method() === 'POST' && url.pathname === apiPath) {
      apiPosts.push(`${request.resourceType()} ${url.pathname}`)
    }
  })
  return { apiPosts, documentRequests }
}

/**
 * A bounded "Feedback" panel: a scroll area holding the release notes a reader
 * scrolls through, and the `feedback` form (`forms[]`, placed with `formRef`)
 * at the bottom of it.
 */
const feedbackScrollAreaSchema = {
  name: 'test-app',
  tables: [
    {
      id: 1,
      name: 'feedback',
      fields: [
        { id: 1, name: 'author', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'comment', type: 'long-text' as const, required: true },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'feedback',
      title: 'Feedback',
      submitTo: { table: 'feedback' },
      fields: [
        { kind: 'table-field' as const, column: 'author', required: true },
        { kind: 'table-field' as const, column: 'comment', required: true },
      ],
      onSuccess: { type: 'toast' as const, message: 'Thanks for your feedback' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'release-notes',
      path: '/release-notes',
      components: [
        {
          type: 'scroll-area',
          props: { id: 'release-notes-area', 'data-testid': 'release-notes-area' },
          scrollAreaHeight: '480px',
          scrollOrientation: 'vertical',
          children: [
            { type: 'text', element: 'h2', content: 'Release 2.4' },
            {
              type: 'text',
              element: 'p',
              content: 'Invoices can now be exported to CSV from the billing page.',
            },
            { type: 'form', props: { id: 'feedback-form' }, formRef: 'feedback' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-011: Scroll Area Component', () => {
  test(
    'APP-PAGES-SCROLL-AREA-001: a form placed with formRef inside a scroll area submits through its runtime and creates the record, never a native browser submit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a release-notes page whose scroll area places the `feedback` form with formRef
      // on `feedback`, with the scroll-area island hydrated
      await startServerWithSchema(feedbackScrollAreaSchema)
      await page.goto('/release-notes')
      await page
        .locator('[data-island="scroll-area"][data-island-ready]')
        .waitFor({ state: 'attached' })
      const submissions = trackSubmissions(page, '/api/forms/feedback/submissions')

      // WHEN: the user fills the form inside the scroll area and submits it
      const area = page.getByTestId('release-notes-area')
      await area.locator('[name="author"]').fill('Margaret Hamilton')
      await area.locator('[name="comment"]').fill('The CSV export saves me an hour a week.')
      await area.locator('button[type="submit"]').click()

      // THEN: the form runtime sends exactly one fetch POST to the feedback form's
      // records API, and the browser issues NO document request (a native
      // submit shows up there as a GET to /release-notes carrying the values)
      await expect
        .poll(() => ({ ...submissions }), {
          message:
            'the form inside the scroll area must submit through its runtime (POST /api/forms/feedback/submissions), not a native browser submit',
          timeout: 5000,
        })
        .toEqual({ apiPosts: ['fetch /api/forms/feedback/submissions'], documentRequests: [] })
      // AND: the URL gained no query string carrying the field values
      expect(new URL(page.url()).search, 'the URL must not carry the form values').toBe('')
      // AND: the record exists (polled: the request is observed when SENT)
      await expect
        .poll(async () => (await executeQuery('SELECT author, comment FROM feedback')).rows)
        .toEqual([
          { author: 'Margaret Hamilton', comment: 'The CSV export saves me an hour a week.' },
        ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SCROLL-AREA-REGRESSION: a form inside a scroll area submits through its runtime',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      await startServerWithSchema(feedbackScrollAreaSchema)
      await page.goto('/release-notes')

      await test.step('APP-PAGES-SCROLL-AREA-001: a form placed with formRef inside a scroll area submits through its runtime', async () => {
        await page
          .locator('[data-island="scroll-area"][data-island-ready]')
          .waitFor({ state: 'attached' })
        const submissions = trackSubmissions(page, '/api/forms/feedback/submissions')
        const area = page.getByTestId('release-notes-area')
        await area.locator('[name="author"]').fill('Margaret Hamilton')
        await area.locator('[name="comment"]').fill('The CSV export saves me an hour a week.')
        await area.locator('button[type="submit"]').click()
        await expect
          .poll(() => ({ ...submissions }), {
            message:
              'the form inside the scroll area must submit through its runtime (POST /api/forms/feedback/submissions), not a native browser submit',
            timeout: 5000,
          })
          .toEqual({ apiPosts: ['fetch /api/forms/feedback/submissions'], documentRequests: [] })
        await expect
          .poll(async () => (await executeQuery('SELECT author FROM feedback')).rows)
          .toEqual([{ author: 'Margaret Hamilton' }])
      })
    }
  )
})
