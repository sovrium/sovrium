/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countSubmissionsByFormName,
  countSubmissionsByFormNameAndStatus,
  eachDialect,
  expect,
  test,
} from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Form Availability
 *
 * User Story: US-FORMS-AVAILABILITY
 *
 * Covers opensAt / closesAt windows, maxSubmissions cap (atomic under
 * concurrency), spam-isolation from the cap counter, and the configurable
 * closedPage UI.
 *
 * APP-FORMS-174 covers the window at a form's custom `path` — the second URL
 * the same form answers on, which must reach the same availability decision.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/**
 * Four forms placed on four pages with `formRef` (APP-FORMS-390): a sign-up
 * closed with an authored closedPage, a survey closed with the default notice,
 * a waitlist not open yet, and an open contact form as the positive control.
 */
const embeddedAvailabilityApp = {
  name: 'embedded-availability-app',
  tables: [leadsTable],
  forms: [
    {
      id: 1,
      name: 'workshop-signup',
      title: 'Workshop sign-up',
      submitTo: { table: 'leads' },
      availability: {
        closesAt: '2020-01-01T00:00:00Z',
        closedPage: {
          type: 'page',
          title: 'Registrations are closed',
          message: 'The spring workshop is full. Watch this page for the autumn date.',
        },
      },
      fields: [
        { kind: 'table-field', column: 'name', required: true },
        { kind: 'table-field', column: 'email', required: true },
      ],
    },
    {
      id: 2,
      name: 'feedback-survey',
      title: 'Feedback survey',
      submitTo: { table: 'leads' },
      availability: { closesAt: '2020-01-01T00:00:00Z' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
    {
      id: 3,
      name: 'beta-waitlist',
      title: 'Beta waitlist',
      submitTo: { table: 'leads' },
      availability: { opensAt: '2999-01-01T00:00:00Z' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
    {
      id: 4,
      name: 'contact',
      title: 'Contact us',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
  pages: [
    {
      name: 'workshop',
      path: '/workshop',
      components: [{ type: 'form', formRef: 'workshop-signup' }],
    },
    {
      name: 'feedback',
      path: '/feedback',
      components: [{ type: 'form', formRef: 'feedback-survey' }],
    },
    {
      name: 'beta',
      path: '/beta',
      components: [{ type: 'form', formRef: 'beta-waitlist' }],
    },
    {
      name: 'contact',
      path: '/contact',
      components: [{ type: 'form', formRef: 'contact' }],
    },
  ],
} as const

/**
 * One answer per respondent (APP-FORMS-468..472): a staff pulse survey that
 * signed-in staff answer once per account, and an open-day feedback form that
 * a browser answers once, also placed on the `/visit` page with `formRef`.
 */
const oneAnswerApp = {
  name: 'one-answer-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'pulse_answers',
      fields: [{ id: 1, name: 'mood', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin'],
        create: 'authenticated',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
    {
      id: 2,
      name: 'open_day_answers',
      fields: [{ id: 1, name: 'comment', type: 'long-text' as const, required: true }],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'staff-pulse',
      title: 'Staff pulse survey',
      submitTo: { table: 'pulse_answers' },
      access: { require: 'authenticated' as const },
      availability: { oneResponsePer: 'account' as const },
      fields: [{ kind: 'table-field' as const, column: 'mood', required: true }],
    },
    {
      id: 2,
      name: 'open-day-feedback',
      title: 'Open day feedback',
      submitTo: { table: 'open_day_answers' },
      availability: { oneResponsePer: 'browser' as const },
      fields: [{ kind: 'table-field' as const, column: 'comment', required: true }],
    },
  ],
  pages: [
    {
      name: 'visit',
      path: '/visit',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Thanks for visiting' },
        { type: 'form' as const, formRef: 'open-day-feedback' },
      ],
    },
  ],
}

/** The one-answer app, with the staff pulse survey placed on a team page (APP-FORMS-501). */
const staffPulseOnTeamPageApp = {
  ...oneAnswerApp,
  pages: [
    ...oneAnswerApp.pages,
    {
      name: 'team',
      path: '/team',
      access: { require: 'authenticated' as const },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'This week at Acme' },
        { type: 'form' as const, formRef: 'staff-pulse' },
      ],
    },
  ],
}

const openDayApp = (oneResponsePer: 'account' | 'browser') => ({
  name: 'open-day-app',
  tables: [leadsTable],
  forms: [
    {
      id: 1,
      name: 'open-day',
      title: 'Open day',
      submitTo: { table: 'leads' },
      availability: { oneResponsePer },
      fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
    },
  ],
})

/** The notice a respondent who has answered sees in place of the form. */
const ALREADY_ANSWERED = /already answered/i

/**
 * Acme's staff surveys in English and French, with an icon (APP-FORMS-538):
 * the one-answer app's forms, plus a spring survey that has closed.
 */
const documentHeadApp = {
  ...oneAnswerApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
  },
  forms: [
    ...oneAnswerApp.forms,
    {
      id: 3,
      name: 'spring-survey',
      title: 'Spring survey',
      submitTo: { table: 'open_day_answers' },
      availability: { closesAt: '2020-01-01T00:00:00Z' },
      fields: [{ kind: 'table-field' as const, column: 'comment', required: true }],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-GB',
        title: 'Acme staff',
        description: 'Surveys for Acme staff',
        favicon: './favicon.svg',
      },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Acme staff' }],
    },
    ...oneAnswerApp.pages,
  ],
}

/** What the document of the current page is drawn with: its head, its typeface, its width. */
async function documentHeadOf(page: Page) {
  return page.evaluate(() => ({
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? null,
    stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]'), (link) =>
      link.getAttribute('href')
    ),
    icon: document.querySelector('link[rel~="icon"]')?.getAttribute('href') ?? null,
    font: getComputedStyle(document.body).fontFamily,
    layoutWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
}

/** A one-seat masterclass sign-up whose table takes each address once, stored in the ledger or not. */
const masterclassApp = (storeSubmission?: boolean) => ({
  name: 'masterclass-app',
  tables: [
    {
      id: 1,
      name: 'seats',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'masterclass',
      title: 'Glazing masterclass',
      submitTo: {
        table: 'seats',
        ...(storeSubmission === undefined ? {} : { storeSubmission }),
      },
      availability: { maxSubmissions: 1 },
      fields: [
        { kind: 'table-field' as const, column: 'attendee', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
})

test.describe('US-FORMS-AVAILABILITY: Form Availability', () => {
  // ============================================================================
  // @spec tests — exhaustive coverage of acceptance criteria
  // ============================================================================

  test(
    'APP-FORMS-103: opensAt > closesAt fails app schema validation citing both timestamps and form name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose opensAt is AFTER closesAt
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'inverted-window-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'launch',
              title: 'Launch',
              submitTo: { table: 'leads' },
              availability: {
                opensAt: '2026-06-01T00:00:00Z',
                closesAt: '2026-05-31T23:59:59Z',
              },
              fields: [{ kind: 'table-field', column: 'email', required: true }],
            },
          ],
        })
      ).rejects.toThrow(/2026-06-01.*2026-05-31|opensAt.*closesAt/)
      // THEN: Error message references both timestamps so the developer can fix the typo
    }
  )

  test(
    "APP-FORMS-104: submission before opensAt returns 403 'form not yet open'; GET shows closed UI; ledger has zero rows",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form whose opensAt is in the far future
      await startServerWithSchema({
        name: 'not-yet-open-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'launch',
            title: 'Product Launch RSVP',
            submitTo: { table: 'leads' },
            availability: { opensAt: '2099-01-01T00:00:00Z' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Submitting before the form opens
      const submission = await request.post('/api/forms/launch/submissions', {
        data: { name: 'Early', email: 'early@x.example' },
      })
      // THEN: 403 with structured body
      expect(submission.status()).toBe(403)
      const body = await submission.json()
      expect(body.error).toBe('form not yet open')
      expect(body.opensAt).toBe('2099-01-01T00:00:00Z')

      // WHEN: GET the form page
      const page = await request.get('/forms/launch')
      // THEN: The closed-page UI is rendered (no submit button)
      expect(page.status()).toBe(200)
      const html = await page.text()
      expect(html).toMatch(/not yet open|opens.*2099/i)

      // THEN: No ledger row was created
      expect(await countSubmissionsByFormName(executeQuery, 'launch')).toBe(0)
    }
  )

  test(
    "APP-FORMS-105: submission after closesAt returns 403 'form closed'; GET shows closed UI; ledger has zero rows",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form whose closesAt is in the past
      await startServerWithSchema({
        name: 'already-closed-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: 'Old Survey',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Submitting after the form closed
      const submission = await request.post('/api/forms/old-survey/submissions', {
        data: { name: 'Late', email: 'late@x.example' },
      })
      // THEN: 403 with structured body
      expect(submission.status()).toBe(403)
      const body = await submission.json()
      expect(body.error).toBe('form closed')
      expect(body.closedAt).toBe('1999-01-01T00:00:00Z')

      // WHEN: GET the form page
      const page = await request.get('/forms/old-survey')
      // THEN: The closed-page UI is rendered
      expect(page.status()).toBe(200)
      const html = await page.text()
      expect(html).toMatch(/closed|closesAt|expired/i)

      // THEN: No ledger row was created
      expect(await countSubmissionsByFormName(executeQuery, 'old-survey')).toBe(0)
    }
  )

  test(
    "APP-FORMS-106: submission past maxSubmissions returns 403 'submission limit reached' with maxSubmissions and currentCount",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with maxSubmissions: 2
      await startServerWithSchema({
        name: 'capped-form-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'beta-signup',
            title: 'Beta Signup',
            submitTo: { table: 'leads' },
            availability: { maxSubmissions: 2 },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Two successful submissions land
      for (let i = 0; i < 2; i++) {
        const ok = await request.post('/api/forms/beta-signup/submissions', {
          data: { name: `User ${i}`, email: `user${i}@x.example` },
        })
        expect(ok.status()).toBe(201)
      }

      // WHEN: A 3rd submission attempts to land
      const overCap = await request.post('/api/forms/beta-signup/submissions', {
        data: { name: 'Late', email: 'late@x.example' },
      })
      // THEN: 403 with structured body and current counts
      expect(overCap.status()).toBe(403)
      const body = await overCap.json()
      expect(body.error).toBe('submission limit reached')
      expect(body.maxSubmissions).toBe(2)
      expect(body.currentCount).toBe(2)
    }
  )

  test(
    'APP-FORMS-107: maxSubmissions is enforced atomically under concurrency (no row-corruption past cap)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form with maxSubmissions: 5; 3 submissions have already landed
      await startServerWithSchema({
        name: 'concurrent-cap-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'concert-tickets',
            title: 'Concert Tickets',
            submitTo: { table: 'leads' },
            availability: { maxSubmissions: 5 },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      for (let i = 0; i < 3; i++) {
        const r = await request.post('/api/forms/concert-tickets/submissions', {
          data: { name: `Pre ${i}`, email: `pre${i}@x.example` },
        })
        expect(r.status()).toBe(201)
      }

      // WHEN: 5 concurrent submissions race for the remaining 2 slots
      const concurrent = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          request.post('/api/forms/concert-tickets/submissions', {
            data: { name: `Race ${i}`, email: `race${i}@x.example` },
          })
        )
      )

      // THEN: Exactly 2 succeed (201), 3 are rejected (403)
      const successes = concurrent.filter((r) => r.status() === 201).length
      const rejections = concurrent.filter((r) => r.status() === 403).length
      expect(successes).toBe(2)
      expect(rejections).toBe(3)

      // THEN: Ledger has exactly 5 successful rows (no 6th from a race condition)
      expect(
        await countSubmissionsByFormNameAndStatus(executeQuery, 'concert-tickets', [
          'received',
          'processing',
          'done',
        ])
      ).toBe(5)
    }
  )

  test(
    "APP-FORMS-108: spam (honeypot/rate-limit) and 'failed' submissions DO NOT count against maxSubmissions",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form with maxSubmissions: 1 (every form carries the honeypot)
      await startServerWithSchema({
        name: 'spam-isolation-cap-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'workshop',
            title: 'Workshop',
            submitTo: { table: 'leads' },
            availability: { maxSubmissions: 1 },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A spam (honeypot trip) lands
      const spam = await request.post('/api/forms/workshop/submissions', {
        data: { name: 'Bot', email: 'bot@x.example', _hp: 'caught' },
      })
      expect(spam.status()).toBe(400)

      // WHEN: A legitimate submission lands
      const legit = await request.post('/api/forms/workshop/submissions', {
        data: { name: 'Real', email: 'real@x.example' },
      })
      // THEN: It succeeds — spam did not consume the slot
      expect(legit.status()).toBe(201)

      // WHEN: A 2nd legitimate submission attempts to land
      const over = await request.post('/api/forms/workshop/submissions', {
        data: { name: 'Late', email: 'late@x.example' },
      })
      // THEN: 403 with currentCount: 1 (only the legitimate one counted)
      expect(over.status()).toBe(403)
      const body = await over.json()
      expect(body.currentCount).toBe(1)

      // THEN: Ledger has both rows but only one with non-spam status
      expect(
        await countSubmissionsByFormNameAndStatus(executeQuery, 'workshop', [
          'received',
          'processing',
          'done',
        ])
      ).toBe(1)
    }
  )

  test(
    'APP-FORMS-109: availability.closedPage customizes the closed UI; default uses form title + boilerplate copy',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: Two forms — one with custom closedPage, one without
      await startServerWithSchema({
        name: 'closed-page-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'custom-closed',
            title: 'Coming Soon Form',
            submitTo: { table: 'leads' },
            availability: {
              closesAt: '1999-01-01T00:00:00Z',
              closedPage: {
                type: 'page',
                title: 'Coming Soon',
                message: 'See you on May 1',
                cta: { label: 'Notify me', href: '/notify' },
              },
            },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
          {
            id: 2,
            name: 'default-closed',
            title: 'Default Closed Form',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      })

      // WHEN: Visiting the custom closed-page form
      const customResponse = await request.get('/forms/custom-closed')
      const customHtml = await customResponse.text()
      // THEN: All three custom strings render
      expect(customHtml).toContain('Coming Soon')
      expect(customHtml).toContain('See you on May 1')
      expect(customHtml).toContain('Notify me')
      expect(customHtml).toContain('/notify')

      // WHEN: Visiting the default closed-page form
      const defaultResponse = await request.get('/forms/default-closed')
      const defaultHtml = await defaultResponse.text()
      // THEN: Form title + default closed copy render
      expect(defaultHtml).toContain('Default Closed Form')
      expect(defaultHtml).toMatch(/closed|expired/i)
    }
  )

  test(
    'APP-FORMS-174: a closed form served at a custom `path` renders the closed UI there too',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose window has already closed, published at BOTH the
      // canonical route and a friendly path
      await startServerWithSchema({
        name: 'closed-custom-path-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'old-survey',
            title: 'Old Survey',
            path: '/old-survey',
            submitTo: { table: 'leads' },
            availability: { closesAt: '1999-01-01T00:00:00Z' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: Visiting the canonical route
      const canonical = await request.get('/forms/old-survey')
      const canonicalHtml = await canonical.text()

      // THEN: The closed UI renders — with HTTP 200, not 403. A closed form
      // is a page a visitor is meant to read, not an error; only the
      // submission endpoint answers 403.
      expect(canonical.status()).toBe(200)
      expect(canonicalHtml).toContain('data-form-closed="closed"')

      // WHEN: Visiting the custom path
      const custom = await request.get('/old-survey')
      const customHtml = await custom.text()

      // THEN: The same closed UI, same status
      expect(custom.status()).toBe(200)
      expect(customHtml).toContain('data-form-closed="closed"')

      // THEN: And no submittable form behind it — a closed window that only
      // holds on one of the form's two URLs still takes submissions from the
      // other one
      expect(customHtml).not.toContain('data-form-name="old-survey"')
      expect(customHtml).not.toMatch(/<input[^>]+name="email"/)
    }
  )

  test(
    'APP-FORMS-390: a form placed on a page with formRef follows its availability window exactly as its own page does — the closed or not-yet-open notice, and no form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: four forms embedded on four pages with `formRef` — a sign-up
      // whose window closed with an authored closedPage, a survey closed with
      // no closedPage (default notice), a waitlist not open yet, and an open
      // contact form as the control that an embed still draws a form
      await startServerWithSchema(embeddedAvailabilityApp)

      // WHEN: a visitor opens the page embedding the open contact form
      await page.goto('/contact')
      // THEN: the embed draws the form (positive control: the placement renders)
      await expect(page.locator('form')).toHaveCount(1)
      await expect(page.locator('[data-form-closed]')).toHaveCount(0)

      // WHEN: a visitor opens the page embedding the closed sign-up
      await page.goto('/workshop')
      // THEN: the authored closed notice stands in place of the form, and no
      // form is there to fill in and have refused on submit
      const closedNotice = page.locator('[data-form-closed="closed"]')
      await expect(closedNotice).toContainText('Registrations are closed')
      await expect(closedNotice).toContainText(
        'The spring workshop is full. Watch this page for the autumn date.'
      )
      await expect(page.locator('form')).toHaveCount(0)
      await expect(page.locator('input[name="email"]')).toHaveCount(0)

      // WHEN: a visitor opens the page embedding the survey closed with no
      // closedPage, then the survey's own page
      await page.goto('/feedback')
      const embeddedDefault = page.locator('[data-form-closed="closed"]')
      await expect(embeddedDefault).toContainText('Feedback survey')
      await expect(page.locator('form')).toHaveCount(0)
      const embeddedDefaultText = (await embeddedDefault.innerText()).trim()
      await page.goto('/forms/feedback-survey')
      // THEN: the embed reads the same default notice the form's own page reads
      const standaloneDefaultText = (
        await page.locator('[data-form-closed="closed"]').innerText()
      ).trim()
      expect(embeddedDefaultText).toBe(standaloneDefaultText)

      // WHEN: a visitor opens the page embedding the waitlist that has not
      // opened yet, then the waitlist's own page
      await page.goto('/beta')
      const embeddedNotYet = page.locator('[data-form-closed="not-yet-open"]')
      await expect(embeddedNotYet).toContainText('Beta waitlist')
      await expect(page.locator('form')).toHaveCount(0)
      const embeddedNotYetText = (await embeddedNotYet.innerText()).trim()
      await page.goto('/forms/beta-waitlist')
      // THEN: the embed matches what the form's own page shows at that moment
      const standaloneNotYetText = (
        await page.locator('[data-form-closed="not-yet-open"]').innerText()
      ).trim()
      expect(embeddedNotYetText).toBe(standaloneNotYetText)
    }
  )

  test(
    'APP-FORMS-468: with oneResponsePer account, a respondent who answered sees the notice, her second submission is answered 403 already answered, and another account still answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signOut, executeQuery }) => {
      // GIVEN: A staff pulse survey limited to one answer per account, and
      // Inès, a member of staff, who has answered it
      await startServerWithSchema(oneAnswerApp)
      await createAuthenticatedUser({
        email: 'ines.moreau@acme.example',
        password: 'InesPulse2026!',
        name: 'Inès Moreau',
      })
      const first = await page.request.post('/api/forms/staff-pulse/submissions', {
        data: { mood: 'Calm before the release' },
      })
      expect(first.status()).toBe(201)

      // WHEN: She opens the survey again
      await page.goto('/forms/staff-pulse')

      // THEN: She is told she has answered, and offered no way to submit
      await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
      await expect(page.locator('button[type="submit"]')).toHaveCount(0)

      // WHEN: She posts a second answer straight to the endpoint
      const second = await page.request.post('/api/forms/staff-pulse/submissions', {
        data: { mood: 'Changed my mind' },
      })

      // THEN: It is refused as already answered, and adds no row
      // 403 OK: the form is visible to her; the refusal is the closed-form family, not a hidden one
      expect(second.status()).toBe(403)
      expect(((await second.json()) as { error?: string }).error).toBe('already answered')
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM pulse_answers`)).count).toBe(1)

      // WHEN: A colleague signs in and opens the survey
      await signOut()
      await createAuthenticatedUser({
        email: 'theo.lambert@acme.example',
        password: 'TheoPulse2026!',
        name: 'Théo Lambert',
      })
      await page.goto('/forms/staff-pulse')

      // THEN: The survey is his to answer, and his answer is filed
      await expect(page.locator('button[type="submit"]')).toBeVisible()
      const colleague = await page.request.post('/api/forms/staff-pulse/submissions', {
        data: { mood: 'Busy but fine' },
      })
      expect(colleague.status()).toBe(201)
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM pulse_answers`)).count).toBe(2)
    }
  )

  test(
    'APP-FORMS-469: oneResponsePer account on a form everyone may answer is refused when the config is read, suggesting browser, which validates there',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: An open-day form everyone may answer, asking for one answer per account

      // WHEN: The config is read
      // THEN: It is refused, naming the form and pointing at browser
      await expect(startServerWithSchema(openDayApp('account'))).rejects.toThrow(
        /open-day[\s\S]*oneResponsePer "account"[\s\S]*browser/
      )

      // GIVEN (control): The same form asking for one answer per browser
      await startServerWithSchema(openDayApp('browser'))

      // THEN: It boots and serves the form
      expect((await request.get('/forms/open-day')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-470: with oneResponsePer browser, a browser that answered sees the notice and is refused 403, another browser is still offered the form, and the marker cookie is HTTP-only with no answer in it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, startServerWithSchema, executeQuery }) => {
      // GIVEN: An open-day feedback form a browser answers once
      const { url } = await startServerWithSchema(oneAnswerApp)
      await page.goto('/forms/open-day-feedback')
      const before = new Set((await page.context().cookies()).map((cookie) => cookie.name))

      // WHEN: A visitor answers it
      await page.locator('textarea[name="comment"]').fill('The pottery workshop was the highlight')
      await page.locator('button[type="submit"]').click()
      await expect
        .poll(
          async () =>
            (await executeQuery(`SELECT COUNT(*)::int AS count FROM open_day_answers`)).count
        )
        .toBe(1)

      // THEN: Her browser holds a marker out of reach of scripts, carrying none of her answer
      const added = (await page.context().cookies()).filter((cookie) => !before.has(cookie.name))
      expect(added.length).toBeGreaterThan(0)
      for (const cookie of added) {
        expect(cookie.httpOnly).toBe(true)
        expect(decodeURIComponent(cookie.value)).not.toMatch(/pottery|highlight/i)
      }

      // WHEN: She opens the form again
      await page.goto('/forms/open-day-feedback')

      // THEN: She is told she has answered, with nothing to submit
      await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
      await expect(page.locator('textarea[name="comment"]')).toHaveCount(0)

      // WHEN: Her browser posts a second answer to the endpoint
      const again = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: { comment: 'One more thought' },
      })

      // THEN: It is refused as already answered
      expect(again.status()).toBe(403)
      expect(((await again.json()) as { error?: string }).error).toBe('already answered')

      // WHEN: Another browser opens the form
      const other = await browser.newContext({ baseURL: url })
      try {
        const otherPage = await other.newPage()
        await otherPage.goto('/forms/open-day-feedback')

        // THEN: It is offered the form
        await expect(otherPage.locator('textarea[name="comment"]')).toBeVisible()
        await expect(otherPage.getByText(ALREADY_ANSWERED)).toHaveCount(0)
      } finally {
        await other.close()
      }
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM open_day_answers`)).count
      ).toBe(1)
    }
  )

  test(
    'APP-FORMS-471: oneResponsePer holds on every route: the embed on a page shows the notice to a browser that answered on the form page, and refuses its submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The open-day form, answered once on its own page
      await startServerWithSchema(oneAnswerApp)
      await page.goto('/visit')

      // THEN (control): Before answering, the embed offers the form
      await expect(page.locator('textarea[name="comment"]')).toBeVisible()

      await page.goto('/forms/open-day-feedback')
      await page.locator('textarea[name="comment"]').fill('Loved the guided tour')
      await page.locator('button[type="submit"]').click()
      await expect
        .poll(
          async () =>
            (await executeQuery(`SELECT COUNT(*)::int AS count FROM open_day_answers`)).count
        )
        .toBe(1)

      // WHEN: The same visitor opens the page that embeds the form
      await page.goto('/visit')

      // THEN: The page is drawn, and in the form's place the notice
      await expect(page.getByRole('heading', { name: 'Thanks for visiting' })).toBeVisible()
      await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
      await expect(page.locator('textarea[name="comment"]')).toHaveCount(0)

      // WHEN: Her browser submits as the embed would
      const again = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: { comment: 'Second answer through the page' },
      })

      // THEN: It is refused, and the table keeps her one answer
      expect(again.status()).toBe(403)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM open_day_answers`)).count
      ).toBe(1)
    }
  )

  test(
    'APP-FORMS-472: a submission refused as spam or as invalid does not use the answer; the next valid one is accepted, and only that one is refused a second time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The open-day form, with its honeypot, answered once per browser
      await startServerWithSchema(oneAnswerApp)
      await page.goto('/forms/open-day-feedback')

      // WHEN: The browser posts a submission that trips the honeypot
      const spam = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: { comment: 'Cheap watches', _hp: 'filled by a bot' },
      })
      // THEN: It is refused as spam
      expect(spam.status()).toBe(400)

      // WHEN: The browser posts a submission missing its required comment
      const invalid = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: {},
      })
      // THEN: It is refused as invalid
      expect(invalid.status()).toBeGreaterThanOrEqual(400)
      expect(invalid.status()).toBeLessThan(500)

      // WHEN: The browser posts a valid answer
      const valid = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: { comment: 'The café ran out of croissants by ten' },
      })
      // THEN: It is accepted: neither refusal used the answer
      expect(valid.status()).toBe(201)

      // WHEN: The browser posts once more
      const again = await page.request.post('/api/forms/open-day-feedback/submissions', {
        data: { comment: 'And the parking was full' },
      })
      // THEN: Only now is it refused as already answered
      expect(again.status()).toBe(403)
      expect(((await again.json()) as { error?: string }).error).toBe('already answered')
      expect((await executeQuery(`SELECT comment FROM open_day_answers`)).rows).toEqual([
        { comment: 'The café ran out of croissants by ten' },
      ])
    }
  )

  test(
    'APP-FORMS-501: with oneResponsePer account, a page embedding the form shows the notice and draws no field to an account that answered, while another account is offered the form there',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, signOut }) => {
      // GIVEN: The staff pulse survey, one answer per account, placed on the team page
      await startServerWithSchema(staffPulseOnTeamPageApp)

      // GIVEN: Inès, a member of staff, who answered the survey on its own page
      await createAuthenticatedUser({
        email: 'ines.moreau@acme.example',
        password: 'InesPulse2026!',
        name: 'Inès Moreau',
      })
      const answered = await page.request.post('/api/forms/staff-pulse/submissions', {
        data: { mood: 'Calm before the release' },
      })
      expect(answered.status()).toBe(201)

      // WHEN: She opens the team page that embeds the survey
      await page.goto('/team')

      // THEN: The page is drawn, and in the survey's place the notice, with no field to fill
      await expect(page.getByRole('heading', { name: 'This week at Acme' })).toBeVisible()
      await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
      await expect(page.locator('input[name="mood"]')).toHaveCount(0)
      await expect(page.locator('button[type="submit"]')).toHaveCount(0)

      // WHEN: A colleague who has not answered opens the same page
      await signOut()
      await createAuthenticatedUser({
        email: 'theo.lambert@acme.example',
        password: 'TheoPulse2026!',
        name: 'Théo Lambert',
      })
      await page.goto('/team')

      // THEN: He is offered the survey there
      await expect(page.locator('input[name="mood"]')).toBeVisible()
      await expect(page.getByText(ALREADY_ANSWERED)).toHaveCount(0)
    }
  )

  // ============================================================================
  // @regression test — consolidated end-to-end walkthrough of the user story
  // ============================================================================

  // ── Why this regression is parameterized by dialect --
  //
  // `availability.maxSubmissions` is the ONE branch of this user story whose
  // implementation forks on the engine. `reserveSlotRaw`
  // (`repositories/forms/form-submission-repository-live.ts`) takes a Postgres path
  // that wraps the cap-guarded `INSERT ... SELECT ... WHERE (count) < cap` in a
  // transaction holding `pg_advisory_xact_lock`, and a separate SQLite path that relies
  // on SQLite's database-level write lock instead. The ledger is
  // `system.form_submissions` on Postgres and the flat `system_form_submissions` on
  // SQLite, and SQLite is the engine an install with no `DATABASE_URL` runs on.
  //
  // Running this matrix on both engines is what makes the cap branch falsifiable on
  // each. The other steps (opensAt/closesAt windows, the closed UI, honeypot isolation)
  // are engine-agnostic and simply ride along.
  test(
    'APP-FORMS-538: the closed page and the already-answered page are drawn in the hosted form’s own document, with its viewport, stylesheet and icon, fit a 375 pixel screen, and the closed page says it once, in the reader’s language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Acme's staff surveys in English and French, with an icon: a
      // spring survey that closed, a pulse survey answered once per account,
      // and the open-day feedback form as the open control
      await startServerWithSchema(documentHeadApp)
      await page.setViewportSize({ width: 375, height: 760 })

      // WHEN: a visitor opens the open-day feedback form
      await page.goto('/forms/open-day-feedback')
      const open = await documentHeadOf(page)

      // THEN (control): the hosted form draws its viewport, its stylesheet and the app's icon
      expect(open.viewport).toMatch(/width=device-width/)
      expect(open.stylesheets.length).toBeGreaterThan(0)
      expect(open.icon).toContain('favicon.svg')

      // WHEN: she opens the spring survey, which has closed
      await page.goto('/forms/spring-survey')
      const closed = await documentHeadOf(page)

      // THEN: the closed page is the same document: viewport, stylesheet, icon, typeface
      expect(closed.viewport).toBe(open.viewport)
      expect(closed.stylesheets).toEqual(open.stylesheets)
      expect(closed.icon).toBe(open.icon)
      expect(closed.font).toBe(open.font)
      expect(closed.font).not.toMatch(/times/i)

      // AND: it fits the screen, and says once that the form is closed
      expect(closed.layoutWidth).toBe(375)
      expect(closed.scrollWidth).toBeLessThanOrEqual(closed.layoutWidth)
      await expect(page.getByText('This form is closed.', { exact: true })).toBeVisible()
      expect(await page.locator('body').innerText()).not.toMatch(/no longer accepting/i)

      // WHEN: a French reader opens it
      await page.goto('/forms/spring-survey?lang=fr')

      // THEN: she reads the same single sentence in French
      await expect(page.getByText('Ce formulaire est fermé.', { exact: true })).toBeVisible()
      expect(await page.locator('body').innerText()).not.toMatch(/n’accepte plus/)

      // GIVEN: Inès, a member of staff, who has answered the pulse survey
      await createAuthenticatedUser({
        email: 'ines.moreau@acme.example',
        password: 'InesPulse2026!',
        name: 'Inès Moreau',
      })
      const answered = await page.request.post('/api/forms/staff-pulse/submissions', {
        data: { mood: 'Calm before the release' },
      })
      expect(answered.status()).toBe(201)

      // WHEN: she opens the pulse survey again
      await page.goto('/forms/staff-pulse')
      const notice = await documentHeadOf(page)

      // THEN: the already-answered page is the same document and fits the screen
      await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
      expect(notice.viewport).toBe(open.viewport)
      expect(notice.stylesheets).toEqual(open.stylesheets)
      expect(notice.icon).toBe(open.icon)
      expect(notice.font).toBe(open.font)
      expect(notice.layoutWidth).toBe(375)
      expect(notice.scrollWidth).toBeLessThanOrEqual(notice.layoutWidth)
    }
  )

  eachDialect('APP-FORMS-AVAILABILITY-REGRESSION', (dialect) => {
    test(
      'APP-FORMS-AVAILABILITY-REGRESSION: full availability matrix — windows, caps, spam isolation, closed UI',
      { tag: ['@regression', '@domain:forms'] },
      async ({
        page,
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      }) => {
        // The edit link issued while the contact form was published, read across its draft.
        const draftEdit = { url: '' }

        await test.step('APP-FORMS-103 + APP-FORMS-104 + APP-FORMS-105 + APP-FORMS-106 + APP-FORMS-107 + APP-FORMS-108 + APP-FORMS-109: Boot a multi-form app exercising opensAt, closesAt, maxSubmissions, a race-prone cap and closedPage', async () => {
          await startServerWithSchema(
            {
              name: 'availability-regression',
              tables: [
                leadsTable,
                ...masterclassApp().tables.map((table) => ({ ...table, id: 2 })),
              ],
              forms: [
                {
                  id: 1,
                  name: 'opening-soon',
                  title: 'Opening Soon',
                  submitTo: { table: 'leads' },
                  availability: { opensAt: '2099-01-01T00:00:00Z' },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
                {
                  id: 2,
                  name: 'closed-already',
                  title: 'Closed Already',
                  path: '/closed-already',
                  submitTo: { table: 'leads' },
                  availability: { closesAt: '1999-01-01T00:00:00Z' },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
                {
                  id: 3,
                  name: 'capped',
                  title: 'Capped',
                  submitTo: { table: 'leads' },
                  availability: { maxSubmissions: 2 },
                  fields: [
                    { kind: 'table-field', column: 'name', required: true },
                    { kind: 'table-field', column: 'email', required: true },
                  ],
                },
                {
                  id: 4,
                  name: 'race-capped',
                  title: 'Race Capped',
                  submitTo: { table: 'leads' },
                  availability: { maxSubmissions: 5 },
                  fields: [
                    { kind: 'table-field', column: 'name', required: true },
                    { kind: 'table-field', column: 'email', required: true },
                  ],
                },
                {
                  id: 5,
                  name: 'custom-closed',
                  title: 'Coming Soon Form',
                  submitTo: { table: 'leads' },
                  availability: {
                    closesAt: '1999-01-01T00:00:00Z',
                    closedPage: {
                      type: 'page',
                      title: 'Coming Soon',
                      message: 'See you on May 1',
                      cta: { label: 'Notify me', href: '/notify' },
                    },
                  },
                  fields: [{ kind: 'table-field', column: 'email', required: true }],
                },
                ...masterclassApp().forms.map((form) => ({ ...form, id: 6 })),
                ...masterclassApp(false).forms.map((form) => ({
                  ...form,
                  id: 7,
                  name: 'masterclass-unstored',
                })),
              ],
            },
            { databaseEngine: dialect }
          )
          const booted = await request.get('/forms/capped')
          expect(booted.status()).toBe(200)
        })

        await test.step('APP-FORMS-104: Future opensAt rejects with 403 form not yet open', async () => {
          const r = await request.post('/api/forms/opening-soon/submissions', {
            data: { email: 'early@x.example' },
          })
          // 403 OK: the form is visible to this caller; a closed, full or answered form is the closed-form family, not a hidden one
          expect(r.status()).toBe(403)
          const body = await r.json()
          expect(body.error).toBe('form not yet open')
        })

        await test.step('APP-FORMS-105: Past closesAt rejects with 403 form closed', async () => {
          const r = await request.post('/api/forms/closed-already/submissions', {
            data: { email: 'late@x.example' },
          })
          // 403 OK: the form is visible to this caller; a closed, full or answered form is the closed-form family, not a hidden one
          expect(r.status()).toBe(403)
          const body = await r.json()
          expect(body.error).toBe('form closed')
        })

        await test.step('APP-FORMS-174: the closed UI renders at the custom path as well as the canonical route', async () => {
          const canonical = await request.get('/forms/closed-already')
          expect(canonical.status()).toBe(200)
          expect(await canonical.text()).toContain('data-form-closed="closed"')

          const custom = await request.get('/closed-already')
          expect(custom.status()).toBe(200)
          const customHtml = await custom.text()
          expect(customHtml).toContain('data-form-closed="closed"')
          expect(customHtml).not.toContain('data-form-name="closed-already"')
        })

        await test.step('APP-FORMS-538: the closed page is the hosted form’s own document and says it once', async () => {
          await page.setViewportSize({ width: 375, height: 760 })
          await page.goto('/forms/capped')
          const open = await documentHeadOf(page)
          await page.goto('/forms/closed-already')
          const closed = await documentHeadOf(page)
          expect(closed.viewport).toBe(open.viewport)
          expect(closed.stylesheets).toEqual(open.stylesheets)
          expect(closed.font).toBe(open.font)
          expect(closed.scrollWidth).toBeLessThanOrEqual(closed.layoutWidth)
          await expect(page.getByText('This form is closed.', { exact: true })).toBeVisible()
          expect(await page.locator('body').innerText()).not.toMatch(/no longer accepting/i)
        })

        await test.step('APP-FORMS-106 + APP-FORMS-108: Spam (honeypot) does not consume cap; legitimate submissions fill the cap; 3rd legitimate is rejected', async () => {
          // Honeypot trip first — should NOT count
          const spamR = await request.post('/api/forms/capped/submissions', {
            data: { name: 'Bot', email: 'bot@x.example', _hp: 'spam' },
          })
          expect(spamR.status()).toBe(400)

          // Two legitimate fills the cap
          for (let i = 0; i < 2; i++) {
            const ok = await request.post('/api/forms/capped/submissions', {
              data: { name: `U${i}`, email: `u${i}@x.example` },
            })
            expect(ok.status()).toBe(201)
          }

          // Third legitimate is rejected
          const over = await request.post('/api/forms/capped/submissions', {
            data: { name: 'Over', email: 'over@x.example' },
          })
          // 403 OK: the form is visible to this caller; a closed, full or answered form is the closed-form family, not a hidden one
          expect(over.status()).toBe(403)
          const body = await over.json()
          expect(body.error).toBe('submission limit reached')
          expect(body.currentCount).toBe(2)

          // Ledger confirms exactly 2 non-spam rows
          expect(
            await countSubmissionsByFormNameAndStatus(
              executeQuery,
              'capped',
              ['received', 'processing', 'done'],
              dialect
            )
          ).toBe(2)
        })

        await test.step('APP-FORMS-107: concurrent submissions racing for the last slots never write past maxSubmissions', async () => {
          for (let i = 0; i < 3; i++) {
            const r = await request.post('/api/forms/race-capped/submissions', {
              data: { name: `Pre ${i}`, email: `pre${i}@x.example` },
            })
            expect(r.status()).toBe(201)
          }

          const concurrent = await Promise.all(
            Array.from({ length: 5 }, (_, i) =>
              request.post('/api/forms/race-capped/submissions', {
                data: { name: `Race ${i}`, email: `race${i}@x.example` },
              })
            )
          )
          expect(concurrent.filter((r) => r.status() === 201)).toHaveLength(2)
          expect(concurrent.filter((r) => r.status() === 403)).toHaveLength(3)

          expect(
            await countSubmissionsByFormNameAndStatus(
              executeQuery,
              'race-capped',
              ['received', 'processing', 'done'],
              dialect
            )
          ).toBe(5)
        })

        await test.step('APP-FORMS-109: a custom closedPage replaces the default closed copy, which the untouched form still shows', async () => {
          const customHtml = await (await request.get('/forms/custom-closed')).text()
          expect(customHtml).toContain('Coming Soon')
          expect(customHtml).toContain('See you on May 1')
          expect(customHtml).toContain('Notify me')
          expect(customHtml).toContain('/notify')

          const defaultHtml = await (await request.get('/forms/closed-already')).text()
          expect(defaultHtml).toContain('Closed Already')
          expect(defaultHtml).toMatch(/closed|expired/i)
        })

        await test.step('APP-FORMS-600: a submission the table refuses after it reserved a place takes no place, stored in the ledger or not', async () => {
          await executeQuery(
            `INSERT INTO seats (attendee, email) VALUES ('Hand-listed guest', 'guest@glaze.example')`
          )
          for (const formName of ['masterclass', 'masterclass-unstored']) {
            const refused = await request.post(`/api/forms/${formName}/submissions`, {
              data: { attendee: 'Leo Brandt', email: 'guest@glaze.example' },
            })
            expect(refused.ok()).toBe(false)
            expect(
              await countSubmissionsByFormNameAndStatus(
                executeQuery,
                formName,
                ['received', 'processing', 'done'],
                dialect
              )
            ).toBe(0)
            const accepted = await request.post(`/api/forms/${formName}/submissions`, {
              data: { attendee: 'Amara Okafor', email: `amara.${formName}@kiln.example` },
            })
            expect(accepted.status()).toBe(201)
          }
        })

        await test.step('APP-FORMS-390: a form placed on a page with formRef follows its availability window exactly as its own page does', async () => {
          // Reboot: the embedding pages are a different app on a fresh database
          await startServerWithSchema(embeddedAvailabilityApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })

          await page.goto('/contact')
          await expect(page.locator('form')).toHaveCount(1)
          await expect(page.locator('[data-form-closed]')).toHaveCount(0)

          await page.goto('/workshop')
          const closedNotice = page.locator('[data-form-closed="closed"]')
          await expect(closedNotice).toContainText('Registrations are closed')
          await expect(closedNotice).toContainText(
            'The spring workshop is full. Watch this page for the autumn date.'
          )
          await expect(page.locator('form')).toHaveCount(0)
          await expect(page.locator('input[name="email"]')).toHaveCount(0)

          await page.goto('/feedback')
          const embeddedDefault = page.locator('[data-form-closed="closed"]')
          await expect(embeddedDefault).toContainText('Feedback survey')
          await expect(page.locator('form')).toHaveCount(0)
          const embeddedDefaultText = (await embeddedDefault.innerText()).trim()
          await page.goto('/forms/feedback-survey')
          expect((await page.locator('[data-form-closed="closed"]').innerText()).trim()).toBe(
            embeddedDefaultText
          )

          await page.goto('/beta')
          const embeddedNotYet = page.locator('[data-form-closed="not-yet-open"]')
          await expect(embeddedNotYet).toContainText('Beta waitlist')
          await expect(page.locator('form')).toHaveCount(0)
          const embeddedNotYetText = (await embeddedNotYet.innerText()).trim()
          await page.goto('/forms/beta-waitlist')
          expect((await page.locator('[data-form-closed="not-yet-open"]').innerText()).trim()).toBe(
            embeddedNotYetText
          )
        })

        await test.step('APP-FORMS-468: one answer per account, kept against two concurrent submissions', async () => {
          // The team page placing the survey rides on the same boot (APP-FORMS-501)
          await startServerWithSchema(staffPulseOnTeamPageApp, {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedUser({
            email: 'ines.regression@acme.example',
            password: 'InesPulse2026!',
            name: 'Inès Moreau',
          })
          const racing = await Promise.all(
            ['Calm', 'Busy'].map((mood) =>
              page.request.post('/api/forms/staff-pulse/submissions', { data: { mood } })
            )
          )
          // 403 OK: the form is visible to this caller; a closed, full or answered form is the closed-form family, not a hidden one
          expect(racing.map((answer) => answer.status()).sort()).toEqual([201, 403])
          // 403 OK: the form is visible to her; the refusal is the closed-form family, not a hidden one
          const again = await page.request.post('/api/forms/staff-pulse/submissions', {
            data: { mood: 'Changed my mind' },
          })
          expect(((await again.json()) as { error?: string }).error).toBe('already answered')
          await page.goto('/forms/staff-pulse')
          await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
          await expect(page.locator('button[type="submit"]')).toHaveCount(0)
        })

        await test.step('APP-FORMS-501: a page embedding the form shows the account that answered the notice, and no field', async () => {
          await page.goto('/team')
          await expect(page.getByRole('heading', { name: 'This week at Acme' })).toBeVisible()
          await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
          await expect(page.locator('input[name="mood"]')).toHaveCount(0)
        })

        await test.step('APP-FORMS-472: a submission refused as spam does not use the answer of a browser', async () => {
          await page.context().clearCookies()
          const spam = await page.request.post('/api/forms/open-day-feedback/submissions', {
            data: { comment: 'Cheap watches', _hp: 'filled by a bot' },
          })
          expect(spam.status()).toBe(400)
          const valid = await page.request.post('/api/forms/open-day-feedback/submissions', {
            data: { comment: 'Loved the guided tour' },
          })
          expect(valid.status()).toBe(201)
        })

        await test.step('APP-FORMS-470: the browser that answered is refused, by a marker out of reach of scripts', async () => {
          const marker = (await page.context().cookies()).filter((cookie) =>
            cookie.name.includes('open-day-feedback')
          )
          expect(marker.map((cookie) => cookie.httpOnly)).toEqual([true])
          const again = await page.request.post('/api/forms/open-day-feedback/submissions', {
            data: { comment: 'One more thought' },
          })
          // 403 OK: the form is visible to this caller; a closed, full or answered form is the closed-form family, not a hidden one
          expect(again.status()).toBe(403)
          await page.goto('/forms/open-day-feedback')
          await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
        })

        await test.step('APP-FORMS-471: the page embedding the form shows the notice in its place', async () => {
          await page.goto('/visit')
          await expect(page.getByRole('heading', { name: 'Thanks for visiting' })).toBeVisible()
          await expect(page.getByText(ALREADY_ANSWERED)).toBeVisible()
          await expect(page.locator('textarea[name="comment"]')).toHaveCount(0)
        })

        // A boot refusal, last, so it cannot disturb the steps above.
        await test.step('APP-FORMS-560: an answer to the published contact form carries its edit link', async () => {
          // Reboot: the studio's app, both forms published, on a fresh database
          await startServerWithSchema(
            draftSurveyApp({ draft: false, withAuth: true, contactEditable: true }),
            { databaseEngine: dialect, freshDatabase: true }
          )
          const submitted = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Camille Durand', email: 'camille.durand@example.org' },
          })
          expect(submitted.status()).toBe(201)
          draftEdit.url = ((await submitted.json()) as { editUrl: string }).editUrl
          expect(draftEdit.url).toMatch(/^\/forms\/contact\/edit\//)
        })

        await test.step('APP-FORMS-557 + APP-FORMS-560: a draft answers every visitor address as an unknown name, its waiting edit link included', async () => {
          // Reboot: both forms put back in draft, on the same database
          await startServerWithSchema(
            draftSurveyApp({
              draft: true,
              withAuth: true,
              contactEditable: true,
              contactDraft: true,
            }),
            { databaseEngine: dialect }
          )
          const pairs = [
            ['/forms/autumn-survey', '/forms/winter-survey'],
            ['/autumn', '/winter'],
            ['/forms/autumn-survey?embed=true', '/forms/winter-survey?embed=true'],
            ['/api/forms/autumn-survey/steps/about', '/api/forms/winter-survey/steps/about'],
          ] as const
          for (const [draftAddress, unknownAddress] of pairs) {
            const draftAnswer = await request.get(draftAddress)
            const unknownAnswer = await request.get(unknownAddress)
            expect(draftAnswer.status(), draftAddress).toBe(404)
            expect(draftAnswer.headers()['content-type'], draftAddress).toBe(
              unknownAnswer.headers()['content-type']
            )
            expect(
              normaliseDraftBody(await draftAnswer.text(), 'autumn-survey', '/autumn'),
              draftAddress
            ).toBe(normaliseDraftBody(await unknownAnswer.text(), 'winter-survey', '/winter'))
          }
          const posted = await request.post('/api/forms/autumn-survey/submissions', {
            data: { name: 'Camille Durand', email: 'camille.durand@example.org' },
          })
          expect(posted.status()).toBe(404)
          expect(await countSubmissionsByFormName(executeQuery, 'autumn-survey', dialect)).toBe(0)
          const whileDraft = await request.get(draftEdit.url)
          expect(whileDraft.status()).toBe(404)
          expect(await whileDraft.text()).not.toContain('Camille Durand')
        })

        await test.step("APP-FORMS-577: a post to the draft's own path answers as a post to a path nothing declares", async () => {
          const answers = { name: 'Camille Durand', email: 'camille.durand@example.org' }
          const toDraft = await request.post('/autumn', { form: answers })
          const toNothing = await request.post('/winter', { form: answers })
          expect(toDraft.status()).toBe(toNothing.status())
          for (const header of ['content-type', 'cache-control']) {
            expect(toDraft.headers()[header], header).toBe(toNothing.headers()[header])
          }
          expect(normaliseDraftBody(await toDraft.text(), 'autumn-survey', '/autumn')).toBe(
            normaliseDraftBody(await toNothing.text(), 'winter-survey', '/winter')
          )
          expect(await countRows(executeQuery, 'survey_answers')).toBe(0)
        })

        await test.step('APP-FORMS-558: a page placing the draft draws itself and nothing of the form', async () => {
          await page.goto('/')
          await expect(page.getByRole('heading', { name: 'Atelier Marceau' })).toBeVisible()
          await expect(page.locator('form[data-form-name="autumn-survey"]')).toHaveCount(0)
          await expect(page.getByText('Autumn survey')).toHaveCount(0)
        })

        await test.step('APP-FORMS-559: an admin previews the draft under a notice, and her checked answers are not kept', async () => {
          await createAuthenticatedAdmin({
            email: 'ines.marceau@atelier-marceau.example',
            password: 'InesDraft2026!',
            name: 'Inès Marceau',
          })
          await page.goto('/forms/autumn-survey')
          await expect(
            page.getByRole('status').filter({ hasText: /only admins see this form/i })
          ).toBeVisible()
          await page.locator('input[name="name"]').fill('Inès Marceau')
          await page.getByRole('button', { name: 'Next' }).click()
          await page.locator('input[name="email"]').fill('ines.marceau@atelier-marceau.example')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(
            page
              .getByRole('status')
              .filter({ hasText: /passed the form's checks and were not kept/i })
          ).toBeVisible()
          expect(await countSubmissionsByFormName(executeQuery, 'autumn-survey', dialect)).toBe(0)
          expect(await countRows(executeQuery, 'survey_log')).toBe(0)
        })

        await test.step("APP-FORMS-582: the admin's preview and a published form served to her are kept by no shared cache", async () => {
          for (const address of ['/forms/autumn-survey', '/forms/contact']) {
            const served = await page.request.get(address)
            expect(served.status(), address).toBe(200)
            expect(served.headers()['cache-control'] ?? '', address).toContain('private')
            expect(served.headers()['cache-control'] ?? '', address).toContain('no-store')
          }
          await signOut()
        })

        await test.step('APP-FORMS-560: once published again, the same edit link opens the answer', async () => {
          // Reboot: both forms published, on the same database
          await startServerWithSchema(
            draftSurveyApp({ draft: false, withAuth: true, contactEditable: true }),
            { databaseEngine: dialect }
          )
          const afterDraft = await request.get(draftEdit.url)
          expect(afterDraft.status()).toBe(200)
          expect(await afterDraft.text()).toContain('Camille Durand')
        })

        await test.step('APP-FORMS-469: one answer per account on a form everyone may answer refuses the boot', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'open-day-regression',
                tables: [leadsTable],
                forms: [
                  {
                    id: 1,
                    name: 'open-day',
                    title: 'Open day',
                    submitTo: { table: 'leads' },
                    availability: { oneResponsePer: 'account' as const },
                    fields: [{ kind: 'table-field' as const, column: 'email', required: true }],
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/open-day[\s\S]*oneResponsePer "account"/)
        })

        await test.step('APP-FORMS-580: a preview checks a file and a drawn signature and stores neither, while the published form stores both', async () => {
          // Reboot: the survey in draft again, now asking for a portfolio and a signature
          await startServerWithSchema(
            draftSurveyApp({ draft: true, withAuth: true, withUploads: true }),
            { databaseEngine: dialect }
          )
          await signIn({
            email: 'ines.marceau@atelier-marceau.example',
            password: 'InesDraft2026!',
          })
          const metadata =
            dialect === 'sqlite' ? 'system_file_storage_metadata' : 'system.file_storage_metadata'
          const stored = () => countRows(executeQuery, metadata)
          const before = await stored()
          expect((await sendPortfolioAnswer(page)).ok()).toBe(true)
          expect(await stored()).toBe(before)
          // Reboot: the survey published, on the same database
          await startServerWithSchema(
            draftSurveyApp({ draft: false, withAuth: true, withUploads: true }),
            { databaseEngine: dialect }
          )
          expect((await sendPortfolioAnswer(page)).status()).toBe(201)
          expect(await stored()).toBeGreaterThanOrEqual(before + 2)
        })
      }
    )
  })

  // REGRESSION-SPLIT: suite-perf 21s, 12 boots — the availability regression already runs 30 s alone over two dialects and a dozen boots; the time limit needs a pinned server clock across twelve boots and two config refusals (21 s alone), so it boots here instead of growing that regression
  test(
    'APP-FORMS-AVAILABILITY-TIME-LIMIT-REGRESSION: a timed form is judged on a signed start by the server, sends what it holds when time runs out, and refuses a late, forged or premature time-up submission',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      const openedAt = Date.parse('2026-11-10T10:00:00Z')
      const at = (ms: number) => ({
        AUTH_SECRET: QUIZ_SECRET,
        SOVRIUM_DEV_CLOCK: new Date(openedAt + ms).toISOString(),
      })
      const timed = { started: '' }

      await test.step('APP-FORMS-565: timeLimit beside saveAndResume or editAfterSubmit is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(
            timedQuizApp({ timeLimit: '20m', extra: { saveAndResume: { enabled: true } } })
          )
        ).rejects.toThrow(/entry-quiz[\s\S]*timeLimit[\s\S]*saveAndResume/)
        await expect(
          startServerWithSchema(
            timedQuizApp({ timeLimit: '20m', extra: { editAfterSubmit: { window: '48h' } } })
          )
        ).rejects.toThrow(/entry-quiz[\s\S]*timeLimit[\s\S]*editAfterSubmit/)
      })

      await test.step('APP-FORMS-563: a time-up mark before the limit is checked like any other submission', async () => {
        await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
          env: at(0),
        })
        timed.started = readFormStart(await (await request.get('/forms/entry-quiz')).text())
        expect(timed.started).toMatch(/\S{16,}/)
        const skipped = await request.post('/api/forms/entry-quiz/submissions', {
          headers: { 'X-Sovrium-Form-Started': timed.started, 'X-Sovrium-Form-Time-Up': '1' },
          data: { candidate: 'Lina Haddad' },
        })
        expect(skipped.status()).toBe(400)
      })

      await test.step('APP-FORMS-562: past the limit and its grace, a submission and a step request are refused as time is up', async () => {
        await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
          env: at(120_000),
        })
        const late = await request.post('/api/forms/entry-quiz/submissions', {
          headers: { 'X-Sovrium-Form-Started': timed.started },
          data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
        })
        const lateStep = await request.post('/api/forms/entry-quiz/steps/who/advance', {
          headers: { 'X-Sovrium-Form-Started': timed.started },
          data: { candidate: 'Lina Haddad' },
        })
        for (const refused of [late, lateStep]) {
          // 403 OK: time is up on a form the caller may open; nothing is enumerated
          expect(refused.status()).toBe(403)
          expect(((await refused.json()) as { error?: string }).error).toBe('time is up')
        }
        const forged = await request.post('/api/forms/entry-quiz/submissions', {
          headers: {
            'X-Sovrium-Form-Started': `${timed.started.slice(0, -1)}${timed.started.endsWith('A') ? 'B' : 'A'}`,
          },
          data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
        })
        // 403 OK: a forged start is refused as time is up, on a form the caller may open
        expect(forged.status()).toBe(403)
        expect(await countSubmissionsByFormName(executeQuery, 'entry-quiz')).toBe(0)
      })

      await test.step('APP-FORMS-562: inside the limit, the same start files the answer', async () => {
        await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
          env: at(40_000),
        })
        const inTime = await request.post('/api/forms/entry-quiz/submissions', {
          headers: { 'X-Sovrium-Form-Started': timed.started },
          data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
        })
        expect(inTime.status()).toBe(201)
      })

      await test.step('APP-FORMS-564: a signed-in respondent keeps one clock across openings, erased with her account', async () => {
        const app = timedQuizApp({ timeLimit: '20m', signedIn: true })
        await startServerWithSchema(app, { env: at(0), freshDatabase: true })
        await createAuthenticatedUser({
          email: 'lina.haddad@example.org',
          password: 'LinaQuiz2026!',
          name: 'Lina Haddad',
        })
        const remainingAt = async (): Promise<string> =>
          /data-form-remaining="(\d+)"/.exec(
            await (await request.get('/forms/entry-quiz')).text()
          )?.[1] ?? ''
        expect(await remainingAt()).toBe('1200000')
        await startServerWithSchema(app, { env: at(12 * 60_000) })
        expect(await remainingAt()).toBe('480000')
        const scheduled = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE email = 'lina.haddad@example.org'`
        )
        const swept = await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(swept.status()).toBe(200)
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
      })

      await test.step("APP-FORMS-579: an admin's preview of a timed draft keeps no clock, and once published her first opening starts her full time", async () => {
        await startServerWithSchema(timedDraftQuiz(true), { env: at(0), freshDatabase: true })
        await createAuthenticatedAdmin({
          email: 'ines.marceau@atelier-marceau.example',
          password: 'InesQuiz2026!',
          name: 'Inès Marceau',
        })
        expect(await (await request.get('/forms/entry-quiz')).text()).toContain(
          'data-form-notice="draft-preview"'
        )
        expect((await request.get('/api/forms/entry-quiz/clock')).status()).toBe(200)
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
        await startServerWithSchema(timedDraftQuiz(false), { env: at(30 * 60_000) })
        expect(
          /data-form-remaining="(\d+)"/.exec(
            await (await request.get('/forms/entry-quiz')).text()
          )?.[1]
        ).toBe('1200000')
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(1)
      })

      await test.step('APP-FORMS-581: a restart with the quiz no longer timed deletes its kept clocks', async () => {
        await startServerWithSchema(timedQuizApp({ timeLimit: undefined, signedIn: true }), {
          env: at(30 * 60_000),
        })
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
      })

      await test.step('APP-FORMS-581 + APP-FORMS-582: a closed timed form, and one already answered, keep no clock and answer its request 404, and their notices to a signed-in respondent are kept by no shared cache', async () => {
        const expectPrivate = (served: { headers: () => Record<string, string> }) => {
          expect(served.headers()['cache-control'] ?? '').toContain('private')
          expect(served.headers()['cache-control'] ?? '').toContain('no-store')
        }
        await startServerWithSchema(
          timedQuizApp({
            timeLimit: undefined,
            signedIn: true,
            extra: { availability: { timeLimit: '20m', closesAt: '2020-01-01T00:00:00Z' } },
          }),
          { env: at(0) }
        )
        await createAuthenticatedUser({
          email: 'lina.haddad@example.org',
          password: 'LinaQuiz2026!',
          name: 'Lina Haddad',
        })
        expectPrivate(await request.get('/forms/entry-quiz'))
        expect((await request.get('/api/forms/entry-quiz/clock')).status()).toBe(404)
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
        await startServerWithSchema(
          timedQuizApp({
            timeLimit: undefined,
            signedIn: true,
            extra: { availability: { timeLimit: '20m', oneResponsePer: 'account' } },
          }),
          { env: at(0) }
        )
        const started = readFormStart(await (await request.get('/forms/entry-quiz')).text())
        const sent = await request.post('/api/forms/entry-quiz/submissions', {
          headers: { 'X-Sovrium-Form-Started': started },
          data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
        })
        expect(sent.status()).toBe(201)
        expectPrivate(await request.get('/forms/entry-quiz'))
        expect((await request.get('/api/forms/entry-quiz/clock')).status()).toBe(404)
        expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
      })

      await test.step('APP-FORMS-561 + APP-FORMS-566: the timer counts down, its start rides in a header, and at zero the form sends what it holds', async () => {
        // Reboot: the single-page quiz, served at 10:00 on a fresh database
        await startServerWithSchema(timedQuizApp({ timeLimit: '1m' }), {
          env: at(0),
          freshDatabase: true,
        })
        // A page of its own: a reboot moves the fixture's page, not this one
        await page.goto('/forms/entry-quiz')
        const quiz = await page.context().newPage()
        await quiz.clock.install()
        await quiz.goto(page.url())
        await expect(quiz.getByText('You have 1 minute to answer.')).toBeVisible()
        expect(await (await request.get('/forms/entry-quiz?lang=fr')).text()).toContain(
          'Vous avez 1 minute pour répondre.'
        )
        await expect(quiz.getByRole('timer', { name: 'Time left' })).toHaveText(/^(1:00|0:5\d)$/)
        expect(await quiz.context().cookies()).toEqual([])
        await quiz.locator('input[name="candidate"]').fill('Lina Haddad')
        // The server answers at 10:01:10, past the limit and inside its grace; a
        // reboot may take another port, so the open page's requests follow it there
        await startServerWithSchema(timedQuizApp({ timeLimit: '1m' }), { env: at(70_000) })
        const rebooted = new URL(page.url()).origin
        await quiz.route('**/api/forms/**', (route) => {
          const asked = new URL(route.request().url())
          return route.continue({ url: `${rebooted}${asked.pathname}${asked.search}` })
        })
        const sent = quiz.waitForRequest(
          (req) =>
            req.method() === 'POST' && req.url().includes('/api/forms/entry-quiz/submissions')
        )
        await quiz.clock.fastForward('01:01')
        expect((await sent).headers()['x-sovrium-form-started']).toMatch(/\S{16,}/)
        await expect(
          quiz.getByRole('status').filter({ hasText: 'Time is up: your answers were sent.' })
        ).toBeVisible()
        await expect.poll(async () => countRows(executeQuery, 'quiz_answers')).toBe(1)
      })
    }
  )

  test(
    'APP-FORMS-557: a draft form answers every visitor address exactly as an unknown form name does and stores nothing, while robots, a static file and a published form still answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: An autumn survey still in draft, at its own path too, beside a published contact form
      await startServerWithSchema(draftSurveyApp({ draft: true }))

      // WHEN: A visitor reaches the draft by every address, and an unknown name by the same ones
      // (the request fixture resolves a relative address for get and post only, so HEAD is absolute)
      const origin = new URL((await request.get('/robots.txt')).url()).origin
      const roads: ReadonlyArray<{
        readonly label: string
        readonly draft: () => ReturnType<typeof request.get>
        readonly unknown: () => ReturnType<typeof request.get>
      }> = [
        {
          label: 'page',
          draft: () => request.get('/forms/autumn-survey'),
          unknown: () => request.get('/forms/winter-survey'),
        },
        {
          label: 'path',
          draft: () => request.get('/autumn'),
          unknown: () => request.get('/winter'),
        },
        {
          label: 'embed',
          draft: () => request.get('/forms/autumn-survey?embed=true'),
          unknown: () => request.get('/forms/winter-survey?embed=true'),
        },
        {
          label: 'language',
          draft: () => request.get('/forms/autumn-survey?lang=fr'),
          unknown: () => request.get('/forms/winter-survey?lang=fr'),
        },
        {
          label: 'head',
          draft: () => request.head(`${origin}/forms/autumn-survey`),
          unknown: () => request.head(`${origin}/forms/winter-survey`),
        },
        {
          label: 'step fragment',
          draft: () => request.get('/api/forms/autumn-survey/steps/about'),
          unknown: () => request.get('/api/forms/winter-survey/steps/about'),
        },
        {
          label: 'step advance',
          draft: () =>
            request.post('/api/forms/autumn-survey/steps/about/advance', {
              data: { name: 'Camille Durand' },
            }),
          unknown: () =>
            request.post('/api/forms/winter-survey/steps/about/advance', {
              data: { name: 'Camille Durand' },
            }),
        },
        {
          label: 'draft save',
          draft: () =>
            request.post('/api/forms/autumn-survey/drafts', {
              data: { email: 'camille.durand@example.org', answers: { name: 'Camille Durand' } },
            }),
          unknown: () =>
            request.post('/api/forms/winter-survey/drafts', {
              data: { email: 'camille.durand@example.org', answers: { name: 'Camille Durand' } },
            }),
        },
        {
          label: 'submission',
          draft: () =>
            request.post('/api/forms/autumn-survey/submissions', {
              data: { name: 'Camille Durand', email: 'camille.durand@example.org' },
            }),
          unknown: () =>
            request.post('/api/forms/winter-survey/submissions', {
              data: { name: 'Camille Durand', email: 'camille.durand@example.org' },
            }),
        },
      ]

      for (const road of roads) {
        const draftAnswer = await road.draft()
        const unknownAnswer = await road.unknown()

        // THEN: The draft answers as the unknown name, status, type and body alike
        expect(draftAnswer.status(), road.label).toBe(404)
        expect(draftAnswer.status(), road.label).toBe(unknownAnswer.status())
        expect(draftAnswer.headers()['content-type'], road.label).toBe(
          unknownAnswer.headers()['content-type']
        )
        expect(draftAnswer.headers()['cache-control'], road.label).toBe(
          unknownAnswer.headers()['cache-control']
        )
        const draftBody = normaliseDraftBody(await draftAnswer.text(), 'autumn-survey', '/autumn')
        const unknownBody = normaliseDraftBody(
          await unknownAnswer.text(),
          'winter-survey',
          '/winter'
        )
        expect(draftBody, road.label).toBe(unknownBody)
        expect(draftBody, road.label).not.toContain('Autumn survey')
      }

      // THEN: Nothing reached the table or the submission ledger
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM survey_answers`)).count).toBe(
        0
      )
      expect(await countSubmissionsByFormName(executeQuery, 'autumn-survey')).toBe(0)

      // THEN (control): The published form, the robots file and the page's stylesheet still answer
      expect((await request.get('/forms/contact')).status()).toBe(200)
      const robots = await request.get('/robots.txt')
      expect(robots.status()).toBe(200)
      const home = await (await request.get('/')).text()
      const stylesheet = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/.exec(home)?.[1]
      expect(stylesheet).toBeDefined()
      expect((await request.get(stylesheet ?? '/')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-558: a page placing a draft form draws its own content and nothing of the form, while a published form placed on the same page is drawn',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A home page placing the draft survey and the published contact form
      await startServerWithSchema(draftSurveyApp({ draft: true }))

      // WHEN: A visitor opens the page
      await page.goto('/')

      // THEN: The page and the contact form are drawn
      await expect(page.getByRole('heading', { name: 'Atelier Marceau' })).toBeVisible()
      await expect(page.locator('form[data-form-name="contact"]')).toHaveCount(1)

      // THEN: Nothing of the draft survey is: no form, no title, no closed notice
      await expect(page.locator('form[data-form-name="autumn-survey"]')).toHaveCount(0)
      await expect(page.getByText('Autumn survey')).toHaveCount(0)
      await expect(page.locator('[data-form-closed]')).toHaveCount(0)
      // The one name input on the page is the contact form's own
      await expect(page.locator('input[name="name"]')).toHaveCount(1)
      await expect(page.locator('form[data-form-name="contact"] input[name="name"]')).toHaveCount(1)

      // GIVEN (control): The same app with the survey published
      await startServerWithSchema(draftSurveyApp({ draft: false }), { freshDatabase: true })
      await page.goto('/')

      // THEN: The survey is drawn on the page
      await expect(page.locator('form[data-form-name="autumn-survey"]')).toHaveCount(1)
    }
  )

  test(
    'APP-FORMS-559: an admin previews a draft form under a notice, her answers are checked and not kept and fire no automation, and a member or a visitor gets the 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The draft survey, an automation on its submissions, and the studio's admin signed in
      await startServerWithSchema(draftSurveyApp({ draft: true, withAuth: true }))
      await createAuthenticatedAdmin({
        email: 'ines.marceau@atelier-marceau.example',
        password: 'InesDraft2026!',
        name: 'Inès Marceau',
      })

      // WHEN: She opens the draft at its address
      await page.goto('/forms/autumn-survey')

      // THEN: She sees the form under a status saying only admins see it and nothing is kept
      const notice = page.getByRole('status').filter({ hasText: /only admins see this form/i })
      await expect(notice).toBeVisible()
      await expect(notice).toContainText(/not kept/i)
      await expect(page.getByRole('heading', { name: 'Autumn survey' })).toBeVisible()

      // WHEN: She leaves the required email empty and tries to finish
      await page.locator('input[name="name"]').fill('Inès Marceau')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: The form's own check refuses it, on the field
      await expect(page.locator('input[name="email"]')).toHaveAttribute('aria-invalid', 'true')

      // WHEN: She fills it and sends the preview
      await page.locator('input[name="email"]').fill('ines.marceau@atelier-marceau.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: The page says her answers passed the checks and were not kept
      await expect(
        page.getByRole('status').filter({ hasText: /passed the form's checks and were not kept/i })
      ).toBeVisible()

      // THEN: No row, no ledger entry, no automation run
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM survey_answers`)).count).toBe(
        0
      )
      expect(await countSubmissionsByFormName(executeQuery, 'autumn-survey')).toBe(0)
      expect(
        (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.automation_runs`)).count
      ).toBe(0)

      // THEN: The French notice says « vous »
      await page.goto('/forms/autumn-survey?lang=fr')
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: 'seuls les administrateurs voient ce formulaire' })
      ).toBeVisible()

      // WHEN: A member opens it, then a visitor
      await signOut()
      await createAuthenticatedMember({
        email: 'theo.lambert@atelier-marceau.example',
        password: 'TheoDraft2026!',
        name: 'Théo Lambert',
      })
      const asMember = await page.request.get('/forms/autumn-survey')
      await signOut()
      const asVisitor = await request.get('/forms/autumn-survey')

      // THEN: Both get the unknown form's 404
      expect(asMember.status()).toBe(404)
      expect(await asMember.text()).not.toContain('Autumn survey')
      expect(asVisitor.status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-560: an edit link issued while the form was published answers 404 while it is a draft, and opens the answer again once the draft is removed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The published contact form taking edits for two days, and an answer with its edit link
      await startServerWithSchema(draftSurveyApp({ draft: false, contactEditable: true }))
      const submitted = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Camille Durand', email: 'camille.durand@example.org' },
      })
      expect(submitted.status()).toBe(201)
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      expect(editUrl).toMatch(/^\/forms\/contact\/edit\//)
      const token = editUrl.split('/').at(-1) ?? ''

      // WHEN: The studio puts the form back in draft (a restart on the same database)
      await startServerWithSchema(
        draftSurveyApp({ draft: true, contactEditable: true, contactDraft: true })
      )

      // THEN: The edit link and its update answer 404, with nothing of the answer
      const whileDraft = await request.get(editUrl)
      expect(whileDraft.status()).toBe(404)
      expect(await whileDraft.text()).not.toContain('Camille Durand')
      const updateWhileDraft = await request.post(`/api/forms/contact/submissions/edit/${token}`, {
        data: { name: 'Camille Durand-Roy', email: 'camille.durand@example.org' },
      })
      expect(updateWhileDraft.status()).toBe(404)

      // WHEN: The form is published again
      await startServerWithSchema(draftSurveyApp({ draft: false, contactEditable: true }))

      // THEN: The same link opens the answer, not used up by the draft
      const afterDraft = await request.get(editUrl)
      expect(afterDraft.status()).toBe(200)
      expect(await afterDraft.text()).toContain('Camille Durand')
    }
  )

  test(
    'APP-FORMS-561: a timed form says how long the respondent has, counts down, and sends what it holds when time runs out, an empty required question included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(150_000)

      // GIVEN: An entry quiz that gives each respondent one minute
      await startServerWithSchema(timedQuizApp({ timeLimit: '1m' }))

      // WHEN: A candidate opens it
      await page.goto('/forms/entry-quiz')

      // THEN: The form says how long she has, and a timer named Time left counts down
      await expect(page.getByText('You have 1 minute to answer.')).toBeVisible()
      const timer = page.getByRole('timer', { name: 'Time left' })
      await expect(timer).toHaveText(/^\d+:\d{2}$/)
      const startedAt = await timer.textContent()
      await expect(timer).not.toHaveText(startedAt ?? '', { timeout: 5000 })
      await expect(timer).not.toBeFocused()

      // WHEN: She answers the first question, leaves the required second one empty, and time runs out
      await page.locator('input[name="candidate"]').fill('Lina Haddad')

      // THEN: The form sends what it holds and says so
      await expect(
        page.getByRole('status').filter({ hasText: 'Time is up: your answers were sent.' })
      ).toBeVisible({ timeout: 90_000 })

      // THEN: The row carries her answer, the unanswered question empty
      await expect
        .poll(
          async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM quiz_answers`)).count
        )
        .toBe(1)
      const row = await executeQuery(`SELECT candidate, capital FROM quiz_answers`)
      expect(row.candidate).toBe('Lina Haddad')
      expect(row.capital ?? '').toBe('')
    }
  )

  test(
    'APP-FORMS-562: the server refuses a submission or a step request past the limit, or without a valid start, with 403 time is up, and files one inside the limit',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A two-step timed quiz served at 10:00, its start read off the page
      const openedAt = Date.parse('2026-11-10T10:00:00Z')
      await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
        env: { AUTH_SECRET: QUIZ_SECRET, SOVRIUM_DEV_CLOCK: new Date(openedAt).toISOString() },
      })
      const started = readFormStart(await (await request.get('/forms/entry-quiz')).text())
      expect(started).toMatch(/\S{16,}/)

      // WHEN: The server answers at 10:02, past the minute and its 30 seconds of grace
      await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
        env: {
          AUTH_SECRET: QUIZ_SECRET,
          SOVRIUM_DEV_CLOCK: new Date(openedAt + 120_000).toISOString(),
        },
      })
      const late = await request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': started },
        data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
      })
      const lateStep = await request.post('/api/forms/entry-quiz/steps/who/advance', {
        headers: { 'X-Sovrium-Form-Started': started },
        data: { candidate: 'Lina Haddad' },
      })

      // THEN: Both are refused as time is up, and nothing is filed
      expect(late.status()).toBe(403)
      expect(((await late.json()) as { error?: string }).error).toBe('time is up')
      expect(lateStep.status()).toBe(403)
      expect(((await lateStep.json()) as { error?: string }).error).toBe('time is up')

      // WHEN: A submission carries no start, or a start whose last character was changed
      const forged = `${started.slice(0, -1)}${started.endsWith('A') ? 'B' : 'A'}`
      const unstamped = await request.post('/api/forms/entry-quiz/submissions', {
        data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
      })
      const tampered = await request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': forged },
        data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
      })

      // THEN: Each is refused the same way
      for (const refused of [unstamped, tampered]) {
        expect(refused.status()).toBe(403)
        expect(((await refused.json()) as { error?: string }).error).toBe('time is up')
      }
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM quiz_answers`)).count).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'entry-quiz')).toBe(0)

      // WHEN (control): The server answers at 10:00:40, inside the minute
      await startServerWithSchema(timedQuizApp({ timeLimit: '1m', multiStep: true }), {
        env: {
          AUTH_SECRET: QUIZ_SECRET,
          SOVRIUM_DEV_CLOCK: new Date(openedAt + 40_000).toISOString(),
        },
      })
      const inTime = await request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': started },
        data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
      })

      // THEN: It is filed
      expect(inTime.status()).toBe(201)
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM quiz_answers`)).count).toBe(1)
    }
  )

  test(
    'APP-FORMS-563: a submission marked as sent when time ran out, before the limit is reached, is checked like any other and its empty required question refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The timed quiz, served and answered within the same minute
      const openedAt = Date.parse('2026-11-10T10:00:00Z')
      const env = { AUTH_SECRET: QUIZ_SECRET, SOVRIUM_DEV_CLOCK: new Date(openedAt).toISOString() }
      await startServerWithSchema(timedQuizApp({ timeLimit: '20m' }), { env })
      const started = readFormStart(await (await request.get('/forms/entry-quiz')).text())

      // WHEN: A script marks its submission as timed out to skip the required question
      const skipped = await request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': started, 'X-Sovrium-Form-Time-Up': '1' },
        data: { candidate: 'Lina Haddad' },
      })

      // THEN: The required question is refused with its usual field error, and nothing is filed
      expect(skipped.status()).toBe(400)
      const body = (await skipped.json()) as {
        readonly fieldErrors?: ReadonlyArray<{ readonly name: string }>
      }
      expect((body.fieldErrors ?? []).map((error) => error.name)).toContain('capital')
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM quiz_answers`)).count).toBe(0)

      // WHEN (control): The same submission is sent at 10:20:10, when time has run out
      await startServerWithSchema(timedQuizApp({ timeLimit: '20m' }), {
        env: { ...env, SOVRIUM_DEV_CLOCK: new Date(openedAt + 20 * 60_000 + 10_000).toISOString() },
      })
      const timedOut = await request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': started, 'X-Sovrium-Form-Time-Up': '1' },
        data: { candidate: 'Lina Haddad' },
      })

      // THEN: It is filed with the question empty
      expect(timedOut.status()).toBe(201)
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM quiz_answers`)).count).toBe(1)
    }
  )

  test(
    'APP-FORMS-564: a signed-in respondent keeps one clock across openings and browsers, a visitor starts again, and an account recreated after deletion starts afresh',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: A twenty-minute quiz for signed-in candidates, opened by Lina at 10:00
      const openedAt = Date.parse('2026-11-10T10:00:00Z')
      const at = (minutes: number) => ({
        AUTH_SECRET: QUIZ_SECRET,
        SOVRIUM_DEV_CLOCK: new Date(openedAt + minutes * 60_000).toISOString(),
      })
      const app = timedQuizApp({ timeLimit: '20m', signedIn: true })
      await startServerWithSchema(app, { env: at(0) })
      const lina = {
        email: 'lina.haddad@example.org',
        password: 'LinaQuiz2026!',
        name: 'Lina Haddad',
      }
      await createAuthenticatedUser(lina)
      await page.goto('/forms/entry-quiz')
      await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^(20:00|19:5\d)$/)
      const cookies = await page.context().cookies()

      // WHEN: She opens it again at 10:12, in this browser and in another one holding her session
      await startServerWithSchema(app, { env: at(12) })
      await page.goto('/forms/entry-quiz')
      const other = await browser.newContext()
      await other.addCookies(cookies)
      const otherPage = await other.newPage()
      await otherPage.goto(page.url())

      // THEN: Both count from her first opening
      await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^(8:00|7:5\d)$/)
      await expect(otherPage.getByRole('timer', { name: 'Time left' })).toHaveText(/^(8:00|7:5\d)$/)
      await other.close()

      // WHEN: Her account is deleted, an account with her address is made, and it opens the quiz
      const linaAccount = await executeQuery(
        `SELECT id FROM auth.user WHERE email = '${lina.email}'`
      )
      const scheduled = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day'
         WHERE id = '${String(linaAccount.id)}'`
      )
      const swept = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(swept.status()).toBe(200)
      await page.context().clearCookies()
      await createAuthenticatedUser(lina)
      await page.goto('/forms/entry-quiz')

      // THEN: The new account starts afresh
      await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^(20:00|19:5\d)$/)

      // GIVEN (contrast): The same quiz open to visitors, opened at 10:00 and again at 10:12
      const visitorApp = timedQuizApp({ timeLimit: '20m' })
      await startServerWithSchema(visitorApp, { env: at(0), freshDatabase: true })
      expect((await request.get('/forms/entry-quiz')).status()).toBe(200)
      await startServerWithSchema(visitorApp, { env: at(12) })
      await page.context().clearCookies()
      await page.goto('/forms/entry-quiz')

      // THEN: A visitor's clock starts again on each opening
      await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^(20:00|19:5\d)$/)
    }
  )

  test(
    'APP-FORMS-565: timeLimit beside saveAndResume or editAfterSubmit is refused when the config is read, while the same timed form without them validates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The timed quiz, once with save and resume and once with an edit window

      // WHEN: Each config is read
      // THEN: Each is refused, naming the form and the other key
      await expect(
        startServerWithSchema(
          timedQuizApp({ timeLimit: '20m', extra: { saveAndResume: { enabled: true } } })
        )
      ).rejects.toThrow(/entry-quiz[\s\S]*timeLimit[\s\S]*saveAndResume/)
      await expect(
        startServerWithSchema(
          timedQuizApp({ timeLimit: '20m', extra: { editAfterSubmit: { window: '48h' } } })
        )
      ).rejects.toThrow(/entry-quiz[\s\S]*timeLimit[\s\S]*editAfterSubmit/)

      // GIVEN (control): The timed quiz alone
      await startServerWithSchema(timedQuizApp({ timeLimit: '20m' }))

      // THEN: It boots and serves the quiz
      expect((await request.get('/forms/entry-quiz')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-566: the timer is drawn in a frame and on a page, opening the form sets no cookie, the start travels in a request header, and the French form says how long in « vous » and warns at five minutes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The twenty-minute quiz, placed on the studio's page as well
      await startServerWithSchema(timedQuizApp({ timeLimit: '20m' }))

      for (const address of ['/forms/entry-quiz?embed=true', '/quiz']) {
        // WHEN: A candidate opens it in a frame, then on the page
        await page.context().clearCookies()
        await page.goto(address)

        // THEN: The timer is drawn, and opening the form set no cookie
        await expect(page.getByRole('timer', { name: 'Time left' }), address).toBeVisible()
        expect(await page.context().cookies(), address).toEqual([])

        // WHEN: She sends her answers
        const answered = page.waitForResponse(
          (res) =>
            res.request().method() === 'POST' &&
            res.url().includes('/api/forms/entry-quiz/submissions')
        )
        await page.locator('input[name="candidate"]').fill('Lina Haddad')
        await page.locator('input[name="capital"]').fill('Lisbon')
        await page.locator('button[type="submit"]').click()

        // THEN: The start travels in a request header
        const submission = await answered
        expect(submission.request().headers()['x-sovrium-form-started'], address).toMatch(/\S{16,}/)

        // AND: The only cookie is the one the submission's own answer sets, so it
        //      has landed before the next address is opened on a cleared browser
        expect(submission.ok(), address).toBe(true)
        const names = (await page.context().cookies()).map((cookie) => cookie.name)
        expect(names, address).toEqual(['sovrium_visitor_key'])
      }

      // WHEN: A French candidate opens it with her clock running, fifteen minutes later
      await page.clock.install()
      await page.goto('/forms/entry-quiz?lang=fr')

      // THEN: The form says how long, in « vous », and names its timer in French
      await expect(page.getByText('Vous avez 20 minutes pour répondre.')).toBeVisible()
      await expect(page.getByRole('timer', { name: 'Temps restant' })).toBeVisible()
      await page.clock.fastForward('15:00')
      await expect(
        page.getByRole('status').filter({ hasText: 'Plus que 5 minutes.' })
      ).toBeVisible()
    }
  )

  test(
    "APP-FORMS-577: a post to a draft form's own path is answered as a post to a path nothing declares, in status, type, headers and body",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The autumn survey still in draft at /autumn, and /winter declared by nothing
      await startServerWithSchema(draftSurveyApp({ draft: true }))

      // WHEN: A visitor posts answers to each address, as a browser form would
      const answers = { name: 'Camille Durand', email: 'camille.durand@example.org' }
      const toDraft = await request.post('/autumn', { form: answers })
      const toNothing = await request.post('/winter', { form: answers })

      // THEN: The draft's path answers exactly as the undeclared one
      expect(toDraft.status()).toBe(toNothing.status())
      for (const header of ['content-type', 'cache-control', 'x-eco-index']) {
        expect(toDraft.headers()[header], header).toBe(toNothing.headers()[header])
      }
      const draftBody = normaliseDraftBody(await toDraft.text(), 'autumn-survey', '/autumn')
      expect(draftBody).toBe(normaliseDraftBody(await toNothing.text(), 'winter-survey', '/winter'))
      expect(draftBody).not.toContain('No such form')

      // THEN: Nothing was stored
      expect(await countRows(executeQuery, 'survey_answers')).toBe(0)
    }
  )

  test(
    "APP-FORMS-579: an admin's preview of a timed draft keeps no clock, and once the form is published her first opening starts her full time",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The twenty-minute entry quiz, still a draft, previewed by the studio's admin at 10:00
      const openedAt = Date.parse('2026-11-10T10:00:00Z')
      const at = (minutes: number) => ({
        AUTH_SECRET: QUIZ_SECRET,
        SOVRIUM_DEV_CLOCK: new Date(openedAt + minutes * 60_000).toISOString(),
      })
      await startServerWithSchema(timedDraftQuiz(true), { env: at(0) })
      await createAuthenticatedAdmin({
        email: 'ines.marceau@atelier-marceau.example',
        password: 'InesQuiz2026!',
        name: 'Inès Marceau',
      })

      // WHEN: She opens the preview, and her page asks for its clock
      await page.goto('/forms/entry-quiz')
      await expect(
        page.getByRole('status').filter({ hasText: /only admins see this form/i })
      ).toBeVisible()
      await expect(page.getByRole('timer', { name: 'Time left' })).toBeVisible()
      await page.request.get('/api/forms/entry-quiz/clock')

      // THEN: No clock was kept for her
      expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)

      // WHEN: The quiz is published and she opens it half an hour later
      await startServerWithSchema(timedDraftQuiz(false), { env: at(30) })
      await page.goto('/forms/entry-quiz')

      // THEN: Her full time starts now
      await expect(page.getByRole('timer', { name: 'Time left' })).toHaveText(/^(20:00|19:5\d)$/)
    }
  )

  test(
    'APP-FORMS-580: a preview submission checks an uploaded file and a drawn signature and stores neither, while the published form stores both',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The autumn survey in draft, asking for a portfolio and a signature, and the admin signed in
      await startServerWithSchema(
        draftSurveyApp({ draft: true, withAuth: true, withUploads: true })
      )
      await createAuthenticatedAdmin({
        email: 'ines.marceau@atelier-marceau.example',
        password: 'InesDraft2026!',
        name: 'Inès Marceau',
      })
      const sendWithFiles = () =>
        page.request.post('/api/forms/autumn-survey/submissions', {
          multipart: {
            name: 'Inès Marceau',
            email: 'ines.marceau@atelier-marceau.example',
            portfolio: {
              name: 'portfolio-2026.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.4\n% Atelier Marceau portfolio\n'),
            },
            agreement: { name: 'signature.png', mimeType: 'image/png', buffer: SIGNATURE_DRAWING },
            'agreement.consent': 'true',
          },
        })

      // WHEN: She sends a preview with a file and a drawing
      const preview = await sendWithFiles()

      // THEN: It passed the checks, and nothing reached the storage
      expect(preview.ok()).toBe(true)
      expect(await countRows(executeQuery, 'system.file_storage_metadata')).toBe(0)
      expect(await countRows(executeQuery, 'survey_answers')).toBe(0)

      // GIVEN (control): The survey published
      await startServerWithSchema(
        draftSurveyApp({ draft: false, withAuth: true, withUploads: true })
      )

      // WHEN: The same answers are sent
      expect((await sendWithFiles()).status()).toBe(201)

      // THEN: The file and the drawing are stored with the answer
      expect(await countRows(executeQuery, 'system.file_storage_metadata')).toBeGreaterThanOrEqual(
        2
      )
    }
  )

  test(
    'APP-FORMS-581: a timed form that is closed or already answered keeps no clock, its clock request answering as for an untimed form, and a restart without the limit deletes its kept clocks',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      const env = {
        AUTH_SECRET: QUIZ_SECRET,
        SOVRIUM_DEV_CLOCK: '2026-11-10T10:00:00.000Z',
      }
      const lina = {
        email: 'lina.haddad@example.org',
        password: 'LinaQuiz2026!',
        name: 'Lina Haddad',
      }

      // GIVEN: The entry quiz for signed-in candidates, timed and closed since 2020
      await startServerWithSchema(
        timedQuizApp({
          timeLimit: undefined,
          signedIn: true,
          extra: { availability: { timeLimit: '20m', closesAt: '2020-01-01T00:00:00Z' } },
        }),
        { env }
      )
      await createAuthenticatedUser(lina)

      // WHEN: Lina opens it and asks for its clock
      await page.request.get('/forms/entry-quiz')
      const closedClock = await page.request.get('/api/forms/entry-quiz/clock')

      // THEN: No clock is kept, and the clock answers as for an untimed form
      expect(closedClock.status()).toBe(404)
      expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)

      // GIVEN: The quiz open, one answer per account, on a fresh database
      await startServerWithSchema(
        timedQuizApp({
          timeLimit: undefined,
          signedIn: true,
          extra: { availability: { timeLimit: '20m', oneResponsePer: 'account' } },
        }),
        { env, freshDatabase: true }
      )
      await createAuthenticatedUser(lina)
      const started = readFormStart(await (await page.request.get('/forms/entry-quiz')).text())
      const sent = await page.request.post('/api/forms/entry-quiz/submissions', {
        headers: { 'X-Sovrium-Form-Started': started },
        data: { candidate: 'Lina Haddad', capital: 'Lisbon' },
      })
      expect(sent.status()).toBe(201)

      // WHEN: Having answered, she opens the quiz again and asks for its clock
      await page.request.get('/forms/entry-quiz')
      const answeredClock = await page.request.get('/api/forms/entry-quiz/clock')

      // THEN: No clock is kept for an attempt she cannot make
      expect(answeredClock.status()).toBe(404)
      expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)

      // GIVEN: The open quiz without the one-answer rule, opened by Lina so that her clock is kept
      const openQuiz = (timeLimit: string | undefined) =>
        timedQuizApp({ timeLimit, signedIn: true })
      await startServerWithSchema(openQuiz('20m'), { env, freshDatabase: true })
      await createAuthenticatedUser(lina)
      await page.request.get('/forms/entry-quiz')
      expect(await countRows(executeQuery, 'system.form_clocks')).toBe(1)

      // WHEN: The studio restarts the app with the quiz no longer timed
      await startServerWithSchema(openQuiz(undefined), { env })

      // THEN: The clock kept for the quiz is deleted
      expect(await countRows(executeQuery, 'system.form_clocks')).toBe(0)
    }
  )

  test(
    "APP-FORMS-582: an admin's preview and a form page served to a signed-in visitor are marked private and not to be stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The draft autumn survey beside the published contact form, the admin signed in
      await startServerWithSchema(draftSurveyApp({ draft: true, withAuth: true }))
      await createAuthenticatedAdmin({
        email: 'ines.marceau@atelier-marceau.example',
        password: 'InesDraft2026!',
        name: 'Inès Marceau',
      })

      // WHEN: She opens the draft's preview and the published contact form
      const preview = await page.request.get('/forms/autumn-survey')
      const contact = await page.request.get('/forms/contact')

      // THEN: Both pages are hers alone: no shared cache may keep them
      expect(preview.status()).toBe(200)
      expect(contact.status()).toBe(200)
      for (const answer of [preview, contact]) {
        const cacheControl = answer.headers()['cache-control'] ?? ''
        expect(cacheControl).toContain('private')
        expect(cacheControl).toContain('no-store')
      }
    }
  )

  test(
    'APP-FORMS-600: on a form with a submission cap, a submission the table refuses after it reserved a place takes no place and leaves nothing stored, with or without storeSubmission false',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the one-seat masterclass, stored in the ledger or not, an address already listed by hand
      const ledgerRowsNaming = async (name: string) =>
        Number(
          (
            await executeQuery(
              `SELECT count(*) AS n FROM system.form_submissions WHERE form_name = 'masterclass' AND data->>'attendee' = $1`,
              [name]
            )
          ).rows[0]?.n
        )

      for (const storeSubmission of [undefined, false]) {
        await startServerWithSchema(masterclassApp(storeSubmission), { freshDatabase: true })
        await executeQuery(
          `INSERT INTO seats (attendee, email) VALUES ('Hand-listed guest', 'guest@glaze.example')`
        )

        // WHEN: a visitor signs up with the address already listed
        const refused = await request.post('/api/forms/masterclass/submissions', {
          data: { attendee: 'Leo Brandt', email: 'guest@glaze.example' },
        })

        // THEN: it is refused, and nothing of her answers is kept
        expect(refused.ok()).toBe(false)
        expect(await ledgerRowsNaming('Leo Brandt')).toBe(0)

        // WHEN: another visitor signs up with an address of her own
        const accepted = await request.post('/api/forms/masterclass/submissions', {
          data: { attendee: 'Amara Okafor', email: 'amara@kiln.example' },
        })

        // THEN: the one seat was still free
        expect(accepted.status()).toBe(201)
      }
    }
  )
})

/** The twenty-minute entry quiz for signed-in candidates, as a draft or published. */
const timedDraftQuiz = (draft: boolean) =>
  timedQuizApp({
    timeLimit: undefined,
    signedIn: true,
    extra: { availability: { timeLimit: '20m', ...(draft ? { draft: true } : {}) } },
  })

/** The admin's survey answers with a portfolio and a drawn signature, as a multipart post. */
const sendPortfolioAnswer = (page: Page) =>
  page.request.post('/api/forms/autumn-survey/submissions', {
    multipart: {
      name: 'Inès Marceau',
      email: 'ines.marceau@atelier-marceau.example',
      portfolio: {
        name: 'portfolio-2026.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% Atelier Marceau portfolio\n'),
      },
      agreement: { name: 'signature.png', mimeType: 'image/png', buffer: SIGNATURE_DRAWING },
      'agreement.consent': 'true',
    },
  })

/** A one-pixel drawing, as the signature well sends it. */
const SIGNATURE_DRAWING = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

// ============================================================================
// Draft forms (APP-FORMS-557 to APP-FORMS-560) and a time limit
// (APP-FORMS-561 to APP-FORMS-566). Each criterion boots its own config;
// the timed flow has a regression of its own.
// ============================================================================

/** The studio's autumn survey, a draft or published, beside a published contact form. */
const draftSurveyApp = (options: {
  readonly draft: boolean
  readonly withAuth?: boolean
  readonly contactEditable?: boolean
  readonly contactDraft?: boolean
  readonly withUploads?: boolean
}) => ({
  name: 'atelier-marceau',
  ...(options.withUploads === true ? { buckets: [{ name: 'portfolios' as const }] } : {}),
  ...(options.withAuth === true
    ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }
    : {}),
  tables: [
    leadsTable,
    {
      id: 2,
      name: 'survey_answers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'email', type: 'email' as const },
        ...(options.withUploads === true
          ? [
              {
                id: 3,
                name: 'portfolio',
                type: 'single-attachment' as const,
                bucket: 'portfolios',
              },
              { id: 4, name: 'consent_mark', type: 'signature' as const },
            ]
          : []),
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
    {
      id: 3,
      name: 'survey_log',
      fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'autumn-survey',
      title: 'Autumn survey',
      path: '/autumn',
      layout: 'multi-step' as const,
      submitTo: { table: 'survey_answers' },
      ...(options.draft ? { availability: { draft: true } } : {}),
      steps: [
        { id: 'about', title: 'About you', fields: ['name'] },
        {
          id: 'reach',
          title: 'How to reach you',
          fields: options.withUploads === true ? ['email', 'portfolio', 'agreement'] : ['email'],
        },
      ],
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
        ...(options.withUploads === true
          ? [
              { kind: 'table-field' as const, column: 'portfolio', label: 'Your portfolio' },
              {
                kind: 'signature' as const,
                name: 'agreement',
                label: 'Sign to share your portfolio',
                bind: { column: 'consent_mark' },
              },
            ]
          : []),
      ],
    },
    {
      id: 2,
      name: 'contact',
      title: 'Contact us',
      submitTo: { table: 'leads' },
      ...(options.contactEditable === true ? { editAfterSubmit: { window: '48h' } } : {}),
      ...(options.contactDraft === true ? { availability: { draft: true } } : {}),
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
  automations: [
    {
      name: 'log-autumn-answer',
      trigger: { type: 'form' as const, form: 'autumn-survey' },
      actions: [
        {
          name: 'note',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'survey_log', data: { note: 'An autumn answer arrived' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Atelier Marceau' },
        { type: 'form' as const, formRef: 'autumn-survey' },
        { type: 'form' as const, formRef: 'contact' },
      ],
    },
  ],
})

/** The rows of a table, on either database (a SQLite answer carries its rows). */
const countRows = async (
  executeQuery: (sql: string) => Promise<{ readonly count?: unknown; readonly rows?: unknown[] }>,
  table: string
): Promise<number> => {
  const result = await executeQuery(`SELECT COUNT(*) AS count FROM ${table}`)
  const row = (result.rows?.[0] ?? result) as { readonly count?: unknown }
  return Number(row.count ?? 0)
}

/** A 404 body with the asked name and path taken out, and per-request nonces dropped. */
const normaliseDraftBody = (body: string, name: string, path: string): string =>
  body
    .split(name)
    .join('<name>')
    .split(path)
    .join('<path>')
    .replace(/nonce="[^"]*"/g, '')

/** The secret both boots of a restart share, so a start signed by one is read by the next. */
const QUIZ_SECRET = 'entry-quiz-secret-for-the-time-limit-specs-0123456789'

/** The signed start a timed form page carries for its requests to send back. */
const readFormStart = (html: string): string => /data-form-started="([^"]+)"/.exec(html)?.[1] ?? ''

/** The studio's entry quiz, timed, on its own page and placed on `/quiz`. */
const timedQuizApp = (options: {
  readonly timeLimit: string | undefined
  readonly multiStep?: boolean
  readonly signedIn?: boolean
  readonly extra?: Record<string, unknown>
}) => ({
  name: 'entry-quiz-app',
  ...(options.signedIn === true
    ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }
    : {}),
  tables: [
    {
      id: 1,
      name: 'quiz_answers',
      fields: [
        { id: 1, name: 'candidate', type: 'single-line-text' as const },
        { id: 2, name: 'capital', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'],
        create: 'all',
        update: ['admin'],
        delete: ['admin'],
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'entry-quiz',
      title: 'Entry quiz',
      submitTo: { table: 'quiz_answers' },
      ...(options.timeLimit === undefined
        ? {}
        : { availability: { timeLimit: options.timeLimit } }),
      ...(options.signedIn === true ? { access: { require: 'authenticated' as const } } : {}),
      ...(options.multiStep === true
        ? {
            layout: 'multi-step' as const,
            steps: [
              { id: 'who', title: 'Who you are', fields: ['candidate'] },
              { id: 'geo', title: 'Geography', fields: ['capital'] },
            ],
          }
        : {}),
      fields: [
        { kind: 'table-field' as const, column: 'candidate', label: 'Your name', required: true },
        {
          kind: 'table-field' as const,
          column: 'capital',
          label: 'What is the capital of Portugal?',
          required: true,
        },
      ],
      ...options.extra,
    },
  ],
  ...(options.signedIn === true
    ? {}
    : {
        pages: [
          {
            name: 'quiz',
            path: '/quiz',
            components: [
              { type: 'text' as const, element: 'h1' as const, content: 'Studio entry quiz' },
              { type: 'form' as const, formRef: 'entry-quiz' },
            ],
          },
        ],
      }),
})
