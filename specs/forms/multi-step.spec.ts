/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { expectAtRest, expectInFlight, holdRequests, pressAgain } from '@/specs/fixtures/in-flight'
import type { FormOnSuccess } from '@/domain/models/app/forms'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Multi-Step Forms
 *
 * User Story: US-FORMS-MULTI-STEP
 *
 * Covers layout: multi-step with steps[], navigation, per-step validation,
 * step skipping (visibleWhen), and goToWhen branching.
 */

const ticketsTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'subject', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'body', type: 'long-text' as const, required: true },
    { id: 4, name: 'priority', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

// ── In-flight state of Next and the final submit ─────────────────────────────
//
// Next asks the server to check a step before the next one appears, and the
// final submit files the answers. Each shows that it is working, and a second press
// sends nothing. Each spec holds the request at a gate.

/** A two-step support form whose final submit carries its own in-flight word. */
const pendingSupportApp = {
  name: 'pending-support-app',
  tables: [ticketsTable],
  forms: [
    {
      id: 1,
      name: 'support',
      title: 'Support',
      submitTo: { table: 'tickets' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'subject', label: 'Subject', required: true },
        { kind: 'table-field' as const, column: 'body', label: 'Body', required: true },
      ],
      steps: [
        { id: 'identify', title: 'Identify', fields: ['email'] },
        { id: 'describe', title: 'Describe', fields: ['subject', 'body'] },
      ],
      display: { submitLabel: 'Open the ticket', pendingLabel: 'Opening the ticket…' },
    },
  ],
}

// The advance carries the page's query (its language, `?from=`), as a step's fetch does. A regex,
// not a trailing `**` glob: the path must end at `/advance`, whatever query follows it.
const SUPPORT_ADVANCE = /\/api\/forms\/support\/steps\/identify\/advance(\?|$)/
// A regex, not a glob: an embedded form posts to `…/submissions?surface=embed`, which a glob ending in `/submissions` does not match.
const SUPPORT_SUBMISSIONS = /\/api\/forms\/support\/submissions(\?|$)/

// ── A required field a reader is never offered ──────────────────────────────

/**
 * A two-step incident report (`APP-FORMS-345`): the first step asks where it
 * happened and, of whoever the form offers it to, the triage note; the second
 * asks what happened. Only an admin reads the incidents or writes the triage
 * note, while a member may file one.
 */
const incidentStepsApp = {
  name: 'incident-steps-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'incidents',
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'account', type: 'long-text' as const },
        { id: 3, name: 'triage_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin'],
        create: ['admin', 'member'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'site', read: ['admin', 'member'], write: ['admin', 'member'] },
          { field: 'account', read: ['admin'], write: ['admin', 'member'] },
          { field: 'triage_note', read: ['admin'], write: ['admin'] },
        ],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'report-incident',
      title: 'Report an incident',
      submitTo: { table: 'incidents' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'site', label: 'Site', required: true },
        {
          kind: 'table-field' as const,
          column: 'triage_note',
          label: 'Triage note',
          required: true,
        },
        { kind: 'table-field' as const, column: 'account', label: 'What happened', required: true },
      ],
      steps: [
        { id: 'where', title: 'Where', fields: ['site', 'triage_note'] },
        { id: 'what', title: 'What happened', fields: ['account'] },
      ],
    },
  ],
}

// ── The step navigation row ──────────────────────────────────────────────────
//
// On a hosted multi-step form, the step navigation follows the record form's footer:
// one row, the way back on the left, the way on at the right, a clear gap above it.
//
// Measured through bounding boxes, never through class names: what counts is what the
// reader sees, and a class that draws nothing would pass a class check.

/** A three-step support form: step 2 has a way back AND a way on, step 3 ends it. */
const threeStepSupportApp = {
  name: 'three-step-support-app',
  tables: [ticketsTable],
  forms: [
    {
      id: 1,
      name: 'support',
      title: 'Support',
      submitTo: { table: 'tickets' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'subject', label: 'Subject', required: true },
        { kind: 'table-field' as const, column: 'body', label: 'Body', required: true },
        { kind: 'table-field' as const, column: 'priority', label: 'Priority' },
      ],
      steps: [
        { id: 'identify', title: 'Identify', fields: ['email'] },
        { id: 'describe', title: 'Describe', fields: ['subject', 'body'] },
        { id: 'prioritize', title: 'Prioritize', fields: ['priority'] },
      ],
      display: { submitLabel: 'Open the ticket' },
    },
  ],
}

type Box = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The element's box, which must exist: a hidden control has none. */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, 'the element is drawn').not.toBeNull()
  return box as Box
}

/**
 * The form's content box: its border box less its border and padding. The
 * standalone form page draws the form as a padded card, and the row ends at
 * the card's inner edge, as every other control in it does.
 */
async function contentBoxOf(locator: Locator): Promise<Box> {
  await boxOf(locator)
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    const left = parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
    const right = parseFloat(style.borderRightWidth) + parseFloat(style.paddingRight)
    const top = parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
    const bottom = parseFloat(style.borderBottomWidth) + parseFloat(style.paddingBottom)
    return {
      x: rect.x + left,
      y: rect.y + top,
      width: rect.width - left - right,
      height: rect.height - top - bottom,
    }
  })
}

/** Walk the three-step form to its second step. */
async function openDescribeStep(page: Page): Promise<void> {
  await page.goto('/forms/support')
  await page.getByLabel('Email').fill('carol@acme.example')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByLabel('Subject')).toBeVisible()
}

test.describe('US-FORMS-MULTI-STEP: Multi-Step Forms', () => {
  test(
    'APP-FORMS-036: layout: multi-step requires non-empty steps[]',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: layout: multi-step but steps[] omitted
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'no-steps-app',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [{ kind: 'table-field', column: 'email' }],
              // steps[] missing -> validation must fail
            },
          ],
        })
      ).rejects.toThrow(/multi-step.*steps/)
    }
  )

  test(
    'APP-FORMS-037: each step.fields lists names that exist in the form fields[]',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A step references "ghost_field" not declared in fields[]
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'unknown-step-field-app',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email' },
                { kind: 'table-field', column: 'subject' },
              ],
              steps: [
                { id: 'identify', fields: ['email'] },
                { id: 'describe', fields: ['ghost_field'] }, // typo
              ],
            },
          ],
        })
      ).rejects.toThrow(/describe.*ghost_field/)
      // THEN: Error names the step id and the missing field
    }
  )

  test(
    'APP-FORMS-038: step ids must be unique within steps[]',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two steps share id "stage-1"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'dup-step-id-app',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email' },
                { kind: 'table-field', column: 'subject' },
              ],
              steps: [
                { id: 'stage-1', fields: ['email'] },
                { id: 'stage-1', fields: ['subject'] }, // duplicate
              ],
            },
          ],
        })
      ).rejects.toThrow(/stage-1.*duplicate|stage-1.*steps\[0\].*steps\[1\]/)
      // THEN: Error names the duplicate id and both occurrences
    }
  )

  test(
    'APP-FORMS-039: renderer displays one step at a time with progress + Next/Previous',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A 2-step support form
      await startServerWithSchema({
        name: 'rendering-app',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'body', required: true },
            ],
            steps: [
              { id: 'identify', title: 'Identify yourself', fields: ['email'] },
              { id: 'describe', title: 'Describe the issue', fields: ['subject', 'body'] },
            ],
          },
        ],
      })

      // WHEN: Rendering the form
      const response = await request.get('/forms/support')
      const html = await response.text()

      // THEN: Step 1 is shown, step 2 fields are NOT visible in initial HTML
      expect(html).toContain('Identify yourself')
      // Progress indicator: step 1 of 2
      expect(html).toMatch(/1[^0-9]+(of|\/)\s*2/i)
      // Next button visible, Previous button absent (or disabled) on step 1
      expect(html).toMatch(/\bNext\b/i)
      // Subject field input is NOT in step 1's HTML
      expect(html).not.toMatch(/<input[^>]+name="subject"/)
    }
  )

  test(
    'APP-FORMS-040: Next-button click validates current step required+visible fields',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A multi-step form whose step 1 requires email
      await startServerWithSchema({
        name: 'next-validate-app',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
            ],
            steps: [
              { id: 'identify', fields: ['email'] },
              { id: 'describe', fields: ['subject'] },
            ],
          },
        ],
      })

      // WHEN: Submit step-advance request without filling email
      const advance = await request.post('/api/forms/support/steps/identify/advance', {
        data: { email: '' }, // empty
      })

      // THEN: 400 with error mentioning "email" required
      expect(advance.status()).toBe(400)
      const body = await advance.json()
      expect(JSON.stringify(body)).toMatch(/email.*required/i)
    }
  )

  test(
    'APP-FORMS-041: Previous click skips revalidation and preserves entered values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A 2-step form where the user has typed a value in step 1
      await startServerWithSchema({
        name: 'prev-app',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
            ],
            steps: [
              { id: 'identify', fields: ['email'] },
              { id: 'describe', fields: ['subject'] },
            ],
          },
        ],
      })

      // WHEN: Submitter advances past step 1, then navigates back
      await request.post('/api/forms/support/steps/identify/advance', {
        data: { email: 'r@x.example' },
      })

      const back = await request.get('/api/forms/support/steps/identify')

      // THEN: Step 1 returns the previously entered email value
      expect(back.status()).toBe(200)
      const html = await back.text()
      expect(html).toContain('r@x.example')
    }
  )

  test(
    'APP-FORMS-042: step with visibleWhen=false is skipped entirely',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A 3-step form whose middle "priority" step is conditional on a Yes answer
      await startServerWithSchema({
        name: 'skip-step-app',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'body', required: true },
              { kind: 'table-field', column: 'priority' },
              {
                kind: 'standalone',
                name: 'wantsPriority',
                inputType: 'checkbox',
              },
            ],
            steps: [
              { id: 'identify', fields: ['email', 'subject', 'body', 'wantsPriority'] },
              {
                id: 'priority-step',
                fields: ['priority'],
                visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
              },
              // Review step references an already-collected field for its
              // recap header. The user story requires step.fields[] to be
              // non-empty (minItems 1); a review step that re-displays a
              // prior step's value is the canonical way to land on a final
              // non-empty step.
              { id: 'review', fields: ['email'] },
            ],
          },
        ],
      })

      // WHEN: User opts out of priority and submits the whole form
      const submission = await request.post('/api/forms/support/submissions', {
        data: {
          email: 'skip@x.example',
          subject: 'No priority',
          body: 'Routine question; no priority handling needed.',
          wantsPriority: false,
        },
      })
      expect(submission.status()).toBe(201)

      // THEN: tickets row exists but priority is null (step skipped, no validation)
      const result = await executeQuery('SELECT priority FROM tickets WHERE email = $1', [
        'skip@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly priority: string | null }>
      expect(rows[0]?.priority).toBeNull()
    }
  )

  test(
    'APP-FORMS-043: goToWhen rules evaluated in order; first match wins',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form whose step 1 branches to either "billing-step" or "tech-step"
      await startServerWithSchema({
        name: 'branching-app',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              {
                kind: 'standalone',
                name: 'category',
                inputType: 'select',
                options: [
                  { value: 'billing', label: 'Billing' },
                  { value: 'technical', label: 'Technical' },
                ],
              },
              { kind: 'table-field', column: 'body', required: true },
            ],
            steps: [
              {
                id: 'identify',
                fields: ['email', 'category'],
                goToWhen: [
                  {
                    when: { field: 'category', operator: 'eq', value: 'billing' },
                    goTo: 'billing-step',
                  },
                ],
              },
              { id: 'tech-step', fields: ['subject', 'body'] },
              { id: 'billing-step', fields: ['subject', 'body'] },
            ],
          },
        ],
      })

      // WHEN: User chooses category=billing and advances
      const advance = await request.post('/api/forms/support/steps/identify/advance', {
        data: { email: 'b@x.example', category: 'billing' },
      })

      // THEN: The next-step pointer is "billing-step", not the linear next ("tech-step")
      expect(advance.status()).toBe(200)
      const body = await advance.json()
      expect(body.nextStepId).toBe('billing-step')
    }
  )

  test(
    'APP-FORMS-044: goToWhen.goTo referencing unknown step id fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A goToWhen pointing to "ghost-step" not present in steps[]
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-goto-app',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email' },
                { kind: 'table-field', column: 'subject' },
              ],
              steps: [
                {
                  id: 'identify',
                  fields: ['email'],
                  goToWhen: [
                    {
                      when: { field: 'email', operator: 'notEmpty' },
                      goTo: 'ghost-step', // unknown
                    },
                  ],
                },
                { id: 'describe', fields: ['subject'] },
              ],
            },
          ],
        })
      ).rejects.toThrow(/ghost-step/)
    }
  )

  test(
    'APP-FORMS-181: a multi-step form completed in a browser stores every step\u2019s answer, including one corrected on the way back',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // The only spec in this file that drives a REAL BROWSER. Every sibling
      // walks the flow through `request.post(.../advance)` and then posts a
      // COMPLETE payload to the submissions endpoint, which is a shape no
      // visitor can produce: a multi-step form REPLACES the previous step in
      // the DOM rather than hiding it, so the browser's submit carries only the
      // last step's inputs. A submission that lost the earlier steps' answers would be
      // rejected for a required field the visitor has in fact filled in, and only a
      // browser shows it.

      // GIVEN: A three-step ticket form whose every step holds a required field
      await startServerWithSchema({
        name: 'multi-step-browser-submit',
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'email', label: 'Email', required: true },
              { kind: 'table-field', column: 'subject', label: 'Subject', required: true },
              { kind: 'table-field', column: 'body', label: 'Body', required: true },
            ],
            steps: [
              { id: 'identify', title: 'Identify', fields: ['email'] },
              { id: 'describe', title: 'Describe', fields: ['subject'] },
              { id: 'detail', title: 'Detail', fields: ['body'] },
            ],
          },
        ],
      })

      // WHEN: A visitor answers step 1 and step 2, then walks on to step 3
      await page.goto('/forms/support')
      await page.getByLabel('Email').fill('carol@acme.example')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Subject').fill('Printer offline')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Body')).toBeVisible()

      // WHEN: They go back and correct step 2, then return and finish
      await page.getByRole('button', { name: 'Previous' }).click()
      await expect(page.getByLabel('Subject')).toHaveValue('Printer offline')
      await page.getByLabel('Subject').fill('Printer offline since Monday')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Body').fill('It stopped responding overnight.')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: One row exists — which alone proves the earlier steps arrived,
      // since a payload missing `email` or `subject` is refused outright — and
      // each column holds the visitor's own words.
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT count(*)::int AS n FROM tickets')
          return (result.rows[0] as { readonly n: number }).n
        })
        .toBe(1)

      const stored = await executeQuery('SELECT email, subject, body FROM tickets')
      const rows = stored.rows as ReadonlyArray<{
        readonly email: string
        readonly subject: string
        readonly body: string
      }>
      // Step 1, never revisited: the plain carry-through across two steps.
      expect(rows[0]?.email).toBe('carol@acme.example')
      // Step 2, answered then corrected on the way back: advancing again must
      // overwrite that key in the draft rather than leave the first answer
      // standing, so the correction is the version that lands.
      //
      // NOT asserted here, deliberately: the merge ALSO gives the submitted
      // body precedence over the draft key-for-key. No browser spec can pin
      // that rule, because no browser can reach it — the body is only ever the
      // LAST step's inputs, and a last step's field never enters the draft.
      // Advancing is what writes a draft, the last step submits instead of
      // advancing, and Previous re-fetches the earlier step without saving
      // anything. Inverting the two spreads in `mergeStepDraftIntoBody` leaves
      // every assertion below green.
      expect(rows[0]?.subject).toBe('Printer offline since Monday')
      // Step 3, the only step actually present in the submitted DOM.
      expect(rows[0]?.body).toBe('It stopped responding overnight.')
    }
  )

  test(
    'APP-FORMS-611: a multi-step form forgets the answers of its earlier steps once it is submitted, whatever carried its step draft, so a second submission from the same browser inherits none of them and is refused for the first required answer it lacks',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a food bank's two-step volunteer sign-up, walked by a client that
      // keeps the draft cookie and sends no draft token (a browser without the
      // form's script, or a kiosk shared by several volunteers)
      await startServerWithSchema(
        {
          name: 'food-bank',
          tables: [
            {
              id: 1,
              name: 'volunteers',
              fields: [
                { id: 1, name: 'full_name', type: 'single-line-text' as const },
                { id: 2, name: 'email', type: 'email' as const },
                { id: 3, name: 'shift', type: 'single-line-text' as const },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'volunteer-signup',
              title: 'Volunteer with us',
              layout: 'multi-step' as const,
              submitTo: { table: 'volunteers' },
              steps: [
                { id: 'about', fields: ['full_name', 'email'] },
                { id: 'shift', fields: ['shift'] },
              ],
              fields: [
                {
                  kind: 'table-field' as const,
                  column: 'full_name',
                  label: 'Full name',
                  required: true,
                },
                { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
                { kind: 'table-field' as const, column: 'shift', label: 'Shift', required: true },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )

      // WHEN: the first volunteer sends her first step, then files her shift
      const advanced = await request.post('/api/forms/volunteer-signup/steps/about/advance', {
        data: { full_name: 'Amina Diallo', email: 'amina.diallo@example.org' },
      })
      expect(advanced.status()).toBe(200)
      const first = await request.post('/api/forms/volunteer-signup/submissions', {
        data: { shift: 'Saturday morning' },
      })

      // THEN (control): it is accepted, the first step's answers carried by the draft
      expect(first.status()).toBe(201)

      // WHEN: the next submission from the same client sends only a shift
      const second = await request.post('/api/forms/volunteer-signup/submissions', {
        data: { shift: 'Sunday evening' },
      })

      // THEN: it is refused for the name it lacks, inheriting nothing of the first volunteer
      expect(second.status()).toBe(400)
      const body = (await second.json()) as {
        fieldErrors?: ReadonlyArray<{ readonly name: string }>
      }
      expect(body.fieldErrors?.map(({ name }) => name)).toContain('full_name')

      // AND: the table holds the first volunteer's row alone
      expect(
        (await executeQuery('SELECT full_name, email, shift FROM volunteers ORDER BY id')).rows
      ).toEqual([
        {
          full_name: 'Amina Diallo',
          email: 'amina.diallo@example.org',
          shift: 'Saturday morning',
        },
      ])
    }
  )

  test(
    'APP-FORMS-MULTI-STEP-REGRESSION: full multi-step form with branching',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      page,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // The step titles below spell out the ids they ASSERT. The setup step is
      // deliberately unnamed by id: it boots, it does not assert, and a range
      // title ("APP-FORMS-036..044") would claim nine criteria while covering one.
      await test.step('Setup: boot a 3-step support form with branching on category', async () => {
        await startServerWithSchema({
          name: 'multi-step-regression',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'subject', required: true },
                { kind: 'table-field', column: 'body', required: true },
                { kind: 'table-field', column: 'priority' },
                {
                  kind: 'standalone',
                  name: 'category',
                  inputType: 'select',
                  options: [
                    { value: 'billing', label: 'Billing' },
                    { value: 'technical', label: 'Technical' },
                  ],
                },
              ],
              steps: [
                {
                  id: 'identify',
                  title: 'Identify',
                  fields: ['email', 'category'],
                  goToWhen: [
                    {
                      when: { field: 'category', operator: 'eq', value: 'billing' },
                      goTo: 'billing-step',
                    },
                  ],
                },
                { id: 'tech-step', title: 'Technical details', fields: ['subject', 'body'] },
                {
                  id: 'billing-step',
                  title: 'Billing details',
                  fields: ['subject', 'body', 'priority'],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-FORMS-039: the renderer shows one step at a time with progress and a Next control', async () => {
        const html = await (await request.get('/forms/support')).text()
        expect(html).toContain('Identify')
        expect(html).toMatch(/1[^0-9]+(of|\/)\s*3/i)
        expect(html).toMatch(/\bNext\b/i)
        // The later step's field must NOT be in the first step's markup —
        // otherwise "one step at a time" is only a visual claim.
        expect(html).not.toMatch(/<input[^>]+name="subject"/)
      })

      await test.step("APP-FORMS-040: advancing validates the current step's required fields", async () => {
        const advance = await request.post('/api/forms/support/steps/identify/advance', {
          data: { category: 'technical' },
        })
        expect(advance.status()).toBe(400)
        expect(JSON.stringify(await advance.json())).toMatch(/email.*required/i)
      })

      await test.step('APP-FORMS-043: goToWhen rules are evaluated in order and the first match wins', async () => {
        // `billing` matches the single rule; `technical` matches nothing and
        // must fall through to the next declared step. Asserting both is what
        // separates "the rule fired" from "every answer goes to billing".
        const billing = await request.post('/api/forms/support/steps/identify/advance', {
          data: { email: 'billing@x.example', category: 'billing' },
        })
        expect(billing.status()).toBe(200)
        expect((await billing.json()).nextStepId).toBe('billing-step')

        const technical = await request.post('/api/forms/support/steps/identify/advance', {
          data: { email: 'tech@x.example', category: 'technical' },
        })
        expect(technical.status()).toBe(200)
        expect((await technical.json()).nextStepId).toBe('tech-step')
      })

      await test.step('APP-FORMS-041: going back preserves the values already entered', async () => {
        await request.post('/api/forms/support/steps/identify/advance', {
          data: { email: 'preserved@x.example', category: 'technical' },
        })
        const back = await request.get('/api/forms/support/steps/identify')
        expect(back.status()).toBe(200)
        expect(await back.text()).toContain('preserved@x.example')
      })

      await test.step('Final submission lands one row in tickets table', async () => {
        const r = await request.post('/api/forms/support/submissions', {
          data: {
            email: 'tech@x.example',
            category: 'technical',
            subject: 'Need help',
            body: 'Cannot login',
          },
        })
        expect(r.status()).toBe(201)

        const result = await executeQuery('SELECT subject FROM tickets WHERE email = $1', [
          'tech@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly subject: string }>
        expect(rows[0]?.subject).toBe('Need help')
      })

      await test.step('APP-FORMS-611: a submission forgets the earlier steps, so the next one from the same client inherits none of them', async () => {
        const advanced = await request.post('/api/forms/support/steps/identify/advance', {
          data: { email: 'kiosk@x.example', category: 'technical' },
        })
        expect(advanced.status()).toBe(200)
        const first = await request.post('/api/forms/support/submissions', {
          data: { subject: 'Printer jam', body: 'Tray 2' },
        })
        expect(first.status()).toBe(201)
        const second = await request.post('/api/forms/support/submissions', {
          data: { subject: 'Scanner', body: 'Offline' },
        })
        expect(second.status()).toBe(400)
        const body = (await second.json()) as {
          fieldErrors?: ReadonlyArray<{ readonly name: string }>
        }
        expect(body.fieldErrors?.map(({ name }) => name)).toContain('email')
      })

      await test.step('APP-FORMS-042: a step whose visibleWhen is false is skipped entirely', async () => {
        // Its own boot: the criterion is a step-level `visibleWhen`, which the
        // form above does not declare.
        await startServerWithSchema({
          name: 'multi-step-visible-when',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'subject', required: true },
                { kind: 'table-field', column: 'body', required: true },
                { kind: 'table-field', column: 'priority' },
                { kind: 'standalone', name: 'wantsPriority', inputType: 'checkbox' },
              ],
              steps: [
                { id: 'identify', title: 'Identify', fields: ['email', 'wantsPriority'] },
                { id: 'describe', title: 'Describe', fields: ['subject', 'body'] },
                {
                  id: 'priority-step',
                  title: 'Priority',
                  fields: ['priority'],
                  visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
                },
              ],
            },
          ],
        } as never)

        const submission = await request.post('/api/forms/support/submissions', {
          data: {
            email: 'skipped@x.example',
            wantsPriority: false,
            subject: 'No priority',
            body: 'Body',
          },
        })
        expect(submission.status()).toBe(201)

        // The hidden step's field never collected a value, so its column stays
        // empty even though the row was written.
        const result = await executeQuery('SELECT priority FROM tickets WHERE email = $1', [
          'skipped@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly priority: string | null }>
        expect(rows).toHaveLength(1)
        expect(rows[0]?.priority).toBeNull()
      })

      await test.step('APP-FORMS-181: a visitor completes the whole flow in a browser and every answer lands', async () => {
        await startServerWithSchema({
          name: 'multi-step-regression-browser',
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'email', label: 'Email', required: true },
                { kind: 'table-field', column: 'subject', label: 'Subject', required: true },
                { kind: 'table-field', column: 'body', label: 'Body', required: true },
              ],
              steps: [
                { id: 'identify', title: 'Identify', fields: ['email'] },
                { id: 'describe', title: 'Describe', fields: ['subject'] },
                { id: 'detail', title: 'Detail', fields: ['body'] },
              ],
            },
          ],
        })

        await page.goto('/forms/support')
        await page.getByLabel('Email').fill('dana@acme.example')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Subject').fill('Badge reader rejects my card')
        await page.getByRole('button', { name: 'Next' }).click()
        await page.getByLabel('Body').fill('Since the door firmware update.')
        await page.getByRole('button', { name: /submit/i }).click()

        // Scoped by email: earlier steps in this rollup left their own rows in
        // `tickets`, and the boot between steps does not clear them.
        await expect
          .poll(async () => {
            const counted = await executeQuery(
              'SELECT count(*)::int AS n FROM tickets WHERE email = $1',
              ['dana@acme.example']
            )
            return (counted.rows[0] as { readonly n: number }).n
          })
          .toBe(1)
        const stored = await executeQuery(
          'SELECT email, subject, body FROM tickets WHERE email = $1',
          ['dana@acme.example']
        )
        const rows = stored.rows as ReadonlyArray<{
          readonly email: string
          readonly subject: string
          readonly body: string
        }>
        expect(rows[0]?.email).toBe('dana@acme.example')
        expect(rows[0]?.subject).toBe('Badge reader rejects my card')
        expect(rows[0]?.body).toBe('Since the door firmware update.')
      })

      // The four configuration refusals run LAST: each one's boot must FAIL, so
      // there is no usable server afterwards.
      await test.step('APP-FORMS-036: layout multi-step without steps[] is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'multi-step-no-steps',
            tables: [ticketsTable],
            forms: [
              {
                id: 1,
                name: 'support',
                title: 'Support',
                submitTo: { table: 'tickets' },
                layout: 'multi-step',
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
          } as never)
        ).rejects.toThrow(/multi-step.*steps/)
      })

      await test.step('APP-FORMS-037: a step naming a field that does not exist is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'multi-step-ghost-field',
            tables: [ticketsTable],
            forms: [
              {
                id: 1,
                name: 'support',
                title: 'Support',
                submitTo: { table: 'tickets' },
                layout: 'multi-step',
                fields: [{ kind: 'table-field', column: 'email' }],
                steps: [
                  { id: 'identify', fields: ['email'] },
                  { id: 'describe', fields: ['ghost_field'] },
                ],
              },
            ],
          } as never)
        ).rejects.toThrow(/describe.*ghost_field/)
      })

      await test.step('APP-FORMS-038: duplicate step ids are refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'multi-step-duplicate-id',
            tables: [ticketsTable],
            forms: [
              {
                id: 1,
                name: 'support',
                title: 'Support',
                submitTo: { table: 'tickets' },
                layout: 'multi-step',
                fields: [
                  { kind: 'table-field', column: 'email' },
                  { kind: 'table-field', column: 'subject' },
                ],
                steps: [
                  { id: 'stage-1', fields: ['email'] },
                  { id: 'stage-1', fields: ['subject'] },
                ],
              },
            ],
          } as never)
        ).rejects.toThrow(/stage-1.*duplicate|stage-1.*steps\[0\].*steps\[1\]/)
      })

      await test.step('APP-FORMS-044: a goToWhen target that names no step is refused', async () => {
        await expect(
          startServerWithSchema({
            name: 'multi-step-ghost-target',
            tables: [ticketsTable],
            forms: [
              {
                id: 1,
                name: 'support',
                title: 'Support',
                submitTo: { table: 'tickets' },
                layout: 'multi-step',
                fields: [{ kind: 'table-field', column: 'email' }],
                steps: [
                  {
                    id: 'identify',
                    fields: ['email'],
                    goToWhen: [
                      { when: { field: 'email', operator: 'notEmpty' }, goTo: 'ghost-step' },
                    ],
                  },
                ],
              },
            ],
          } as never)
        ).rejects.toThrow(/ghost-step/)
      })

      {
        // APP-FORMS-MULTI-STEP-PENDING-REGRESSION: the in-flight state, on its own app
        await test.step('APP-FORMS-MULTI-STEP-PENDING-REGRESSION: boot the two-step support form', async () => {
          await startServerWithSchema(pendingSupportApp, { freshDatabase: true })
          await page.goto('/forms/support')
        })

        await test.step('APP-FORMS-305: Next is in flight while its step is checked, and checks it once', async () => {
          const advance = await holdRequests(page, SUPPORT_ADVANCE)
          const next = page.getByRole('button', { name: /Next|Sending/ })
          await page.getByLabel('Email').fill('carol@acme.example')
          await next.click()
          await expectInFlight(next, 'Sending…')
          await pressAgain(page, next)
          await advance.reached(1)
          advance.release()
          await expect(page.getByLabel('Subject')).toBeVisible()
          expect(advance.count()).toBe(1)
        })

        await test.step('APP-FORMS-306: the final submit reads its pendingLabel and sends one submission', async () => {
          const submissions = await holdRequests(page, SUPPORT_SUBMISSIONS)
          const submit = page.locator('form button[type="submit"]')
          await page.getByLabel('Subject').fill('Printer offline')
          await page.getByLabel('Body').fill('It stopped responding overnight.')
          await submit.click()
          await expectInFlight(submit, 'Opening the ticket…')
          await pressAgain(page, submit)
          await submissions.reached(1)
          submissions.release()
          await expect
            .poll(async () => {
              const result = await executeQuery('SELECT count(*)::int AS n FROM tickets')
              return (result.rows[0] as { readonly n: number }).n
            })
            .toBe(1)
          await expectAtRest(submit, 'Open the ticket')
          expect(submissions.count()).toBe(1)
        })

        await test.step('APP-FORMS-310: Enter on a step that is not the last moves on and never sends the form', async () => {
          const submitted = countSubmissions(page)
          await page.goto('/forms/support')
          await page.getByLabel('Email').fill('dana@acme.example')
          await page.getByLabel('Email').press('Enter')
          await expect(page.getByLabel('Subject')).toBeVisible()
          expect(submitted()).toBe(0)
        })
      }

      {
        // APP-FORMS-MULTI-STEP-NAV-REGRESSION, on the same boot
        await test.step('APP-FORMS-MULTI-STEP-NAV-REGRESSION: boot its app', async () => {
          await startServerWithSchema(threeStepSupportApp, { freshDatabase: true })
        })

        const form = page.locator('form[data-layout="multi-step"]')

        await test.step('APP-FORMS-321: on the first step Next alone sits at the right edge', async () => {
          await page.goto('/forms/support')
          const formBox = await contentBoxOf(form)
          const nextBox = await boxOf(page.getByRole('button', { name: 'Next' }))
          expect(
            Math.abs(formBox.x + formBox.width - (nextBox.x + nextBox.width))
          ).toBeLessThanOrEqual(2)
        })

        await test.step('APP-FORMS-320: on a middle step Previous and Next share one row below a 16 to 24 px gap', async () => {
          await openDescribeStep(page)
          const previousBox = await boxOf(page.getByRole('button', { name: 'Previous' }))
          const nextBox = await boxOf(page.getByRole('button', { name: 'Next' }))
          const bodyBox = await boxOf(page.locator('.form-field', { has: page.getByLabel('Body') }))
          const subjectBox = await boxOf(
            page.locator('.form-field', { has: page.getByLabel('Subject') })
          )
          expect(Math.abs(previousBox.y - nextBox.y)).toBeLessThanOrEqual(1)
          expect(previousBox.x + previousBox.width).toBeLessThan(nextBox.x)
          const gap = previousBox.y - (bodyBox.y + bodyBox.height)
          expect(gap).toBeGreaterThanOrEqual(16)
          expect(gap).toBeLessThanOrEqual(24)
          expect(bodyBox.y - (subjectBox.y + subjectBox.height)).toBeGreaterThanOrEqual(8)
        })

        await test.step('APP-FORMS-321: on the last step Previous and the final submit share one row', async () => {
          await page.getByLabel('Subject').fill('Printer offline')
          await page.getByLabel('Body').fill('It stopped responding overnight.')
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(page.getByLabel('Priority')).toBeVisible()
          const formBox = await contentBoxOf(form)
          const previousBox = await boxOf(page.getByRole('button', { name: 'Previous' }))
          const submitBox = await boxOf(page.getByRole('button', { name: 'Open the ticket' }))
          expect(Math.abs(previousBox.y - submitBox.y)).toBeLessThanOrEqual(1)
          expect(
            Math.abs(formBox.x + formBox.width - (submitBox.x + submitBox.width))
          ).toBeLessThanOrEqual(2)
        })
      }

      // ── Story: a step checks only the fields the form offers its reader
      {
        await test.step('APP-FORMS-345: a step whose required field is never offered to its reader lets her move on and file the form, and still requires that field of the reader it is offered to', async () => {
          await startServerWithSchema(incidentStepsApp as never, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'ines@site-ops.example', name: 'Ines' })
          const adminAdvance = await request.post(
            '/api/forms/report-incident/steps/where/advance',
            { data: { site: 'Hangar 2, Fos-sur-Mer' } }
          )
          expect(adminAdvance.status()).toBe(400)
          expect(JSON.stringify(await adminAdvance.json())).toMatch(/triage_note.*required/i)
          await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })
          const memberAdvance = await request.post(
            '/api/forms/report-incident/steps/where/advance',
            { data: { site: 'Quai 4, Port-Saint-Louis' } }
          )
          expect(memberAdvance.status()).toBe(200)
          expect(await memberAdvance.json()).toEqual({ nextStepId: 'what' })
          const submitted = await request.post('/api/forms/report-incident/submissions', {
            data: { account: 'A forklift clipped the loading ramp at 06:40.' },
          })
          expect(submitted.status()).toBe(201)
          const rows = await executeQuery('SELECT site, account, triage_note FROM incidents')
          expect(rows.rows).toHaveLength(1)
          expect(rows.rows[0]).toMatchObject({
            site: 'Quai 4, Port-Saint-Louis',
            account: 'A forklift clipped the loading ramp at 06:40.',
          })
          expect(rows.rows[0].triage_note ?? '').toBe('')
        })
      }

      // ── Story: every answer survives the walk through a French three-step form
      {
        await test.step('APP-FORMS-401: a required select left empty refuses the step in French under the field, on the labelled control', async () => {
          await startServerWithSchema(frenchStepsApp, { freshDatabase: true })
          await page.goto('/forms/steps-repro')
          const type = page.getByRole('combobox', { name: 'Type' })
          await expect(type).toBeEnabled()
          await page.getByRole('button', { name: 'Suivant' }).click()
          const reason = page.locator('[data-field-error="kind"]')
          await expect(reason).toHaveText('Ce champ est obligatoire')
          await expect(type).toHaveAttribute('aria-invalid', 'true')
          await expect(reason).toHaveAttribute('id', /.+/)
          const reasonId = await reason.getAttribute('id')
          expect((await type.getAttribute('aria-describedby'))?.split(/\s+/)).toContain(reasonId)
          await expect(page.getByText(/is required/i)).toHaveCount(0)
        })

        await test.step('APP-FORMS-399: a radio left unchecked on a step that is not the last is not sent when the step moves on', async () => {
          const advances = captureAdvances(page, 'steps-repro')
          await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Alpha')
          await expect(page.getByRole('radio', { name: 'Dernier' })).not.toBeChecked()
          await page.getByRole('button', { name: 'Suivant' }).click()
          await expect(page.getByRole('combobox', { name: 'Étiquettes' })).toBeVisible()
          expect(advances()).toHaveLength(1)
          expect(advances()[0]?.kind).toBe('a')
          expect(advances()[0]?.choice ?? null).toBeNull()
        })

        await test.step('APP-FORMS-400: answers given on a step survive Previous and the way back', async () => {
          const tags = page.getByRole('combobox', { name: 'Étiquettes' })
          await tags.click()
          await page.getByRole('option', { name: 'X-ray' }).click()
          await page.getByRole('option', { name: 'Zulu' }).click()
          await page.keyboard.press('Escape')
          await page.getByLabel('Option deux').check()
          await page.getByRole('button', { name: 'Précédent' }).click()
          await expect(page.getByRole('combobox', { name: 'Type' })).toBeVisible()
          await page.getByRole('button', { name: 'Suivant' }).click()
          await expect(page.getByLabel('Option deux')).toBeChecked()
        })

        await test.step('APP-FORMS-398: a multi-select answered on a step that is not the last files every option chosen', async () => {
          await page.getByRole('button', { name: 'Suivant' }).click()
          await page.getByLabel('E-mail').fill('ana@exemple.example')
          await page.locator('form button[type="submit"]').click()
          await expect.poll(() => storedTags(executeQuery)).toEqual(['x', 'z'])
          const { rows } = await executeQuery('SELECT kind, opt_two FROM requests')
          expect(rows[0]).toMatchObject({ kind: 'a', opt_two: true })
        })

        await test.step('APP-FORMS-399: a required radio left unchecked refuses the step', async () => {
          await page.goto('/forms/required-choice')
          await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Bravo')
          await page.getByRole('button', { name: 'Suivant' }).click()
          await expect(page.getByRole('radio', { name: 'Premier' })).toBeVisible()
          await expect(page.getByLabel('E-mail')).toHaveCount(0)
        })
      }

      {
        // ── Story: the path a respondent actually walks (-413 .. -415, -421, -622)
        await test.step('APP-FORMS-413: a step after which none follows answers that none follows, and names the next one when it does', async () => {
          await startServerWithSchema(panelApp, { freshDatabase: true })
          const alone = await request.post('/api/forms/panel/steps/about/advance', {
            data: { role: 'Product designer', wants_interview: false },
          })
          expect(alone.ok()).toBe(true)
          expect(((await alone.json()) as { nextStepId?: string }).nextStepId ?? null).toBeNull()
          const onward = await request.post('/api/forms/panel/steps/about/advance', {
            data: { role: 'Product designer', wants_interview: true },
          })
          expect(((await onward.json()) as { nextStepId?: string }).nextStepId).toBe('interview')
        })

        await test.step('APP-FORMS-622: a step after which no visible step follows offers the send button, not Next, as she answers', async () => {
          const before = (await panelRows(executeQuery)).length
          await page.goto('/forms/panel')
          await page.getByLabel('Your role').fill('Researcher')
          const step = page.locator('.form-step[data-step-active="true"]')
          await expect(step.getByRole('button', { name: 'Submit' })).toBeVisible()
          await expect(step.getByRole('button', { name: 'Next' })).toHaveCount(0)
          await page.getByLabel('I would take a 30-minute interview').check()
          await expect(step.getByRole('button', { name: 'Next' })).toBeVisible()
          await expect(step.getByRole('button', { name: 'Submit' })).toHaveCount(0)
          await page.getByLabel('I would take a 30-minute interview').uncheck()
          await step.getByRole('button', { name: 'Submit' }).click()
          await expect(page.getByText('Thank you, your answers are in')).toBeVisible()
          await expect.poll(() => panelRows(executeQuery)).toHaveLength(before + 1)
        })

        await test.step('APP-FORMS-414: a file input on a later step is wired and sent', async () => {
          await page.goto('/forms/portfolio')
          await page.getByLabel('Your role').fill('Illustrator')
          await page.getByRole('button', { name: 'Next' }).click()
          await page.locator('input[type="file"][name="portfolio"]').setInputFiles({
            name: 'portfolio.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4 portfolio of Léa Marchand'),
          })
          await expect(page.locator('[data-testid="file-chip-portfolio.pdf"]')).toBeVisible()
          await page.locator('form button[type="submit"]').click()
          await expect(page.getByText('Thank you, your work is in')).toBeVisible()
          await expect.poll(() => panelRows(executeQuery)).toHaveLength(2)
          const stored = (await panelRows(executeQuery))[1]?.portfolio
          expect(String(typeof stored === 'string' ? stored : JSON.stringify(stored))).toContain(
            'portfolio.pdf'
          )
        })

        await test.step('APP-FORMS-421: a file picked on the first step is sent after its step has gone', async () => {
          await page.goto('/forms/application')
          await page.locator('input[type="file"][name="portfolio"]').setInputFiles({
            name: 'first-step.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4 portfolio picked on the first step'),
          })
          await page.getByRole('button', { name: 'Next' }).click()
          await page.getByLabel('Your role').fill('Photographer')
          await page.locator('form button[type="submit"]').click()
          await expect(page.getByText('Thank you, your application is in')).toBeVisible()
          await expect.poll(() => panelRows(executeQuery)).toHaveLength(3)
          const stored = (await panelRows(executeQuery))[2]?.portfolio
          expect(String(typeof stored === 'string' ? stored : JSON.stringify(stored))).toContain(
            'first-step.pdf'
          )
        })

        await test.step('APP-FORMS-415: the progress line follows the path, and is gone once sent', async () => {
          await page.goto('/forms/team')
          const progress = page.locator('[data-form-progress]')
          await expect(progress).toHaveText('Step 1 of 3')
          await page.getByLabel('Observer').check()
          await page.getByRole('button', { name: 'Next' }).click()
          await expect(progress).toHaveText('Step 2 of 2')
          await page.getByLabel('Email').fill('observer@panel.example')
          await page.locator('form button[type="submit"]').click()
          await expect(page.getByText('Thank you, we will be in touch')).toBeVisible()
          await expect(progress).toHaveCount(0)
        })

        await test.step('APP-FORMS-629: $form names an answer from the first step and one from the last, in a success page, a toast and a redirect address', async () => {
          await startServerWithSchema(
            supportWithSuccess({
              type: 'successPage',
              title: 'Ticket opened',
              message: 'We will write to $form.email about $form.subject.',
            }),
            { freshDatabase: true }
          )
          await sendSupportTicket(page)
          await expect(
            page.getByText('We will write to lea.martin@example.org about Invoice 2026-114.')
          ).toBeVisible()
          await startServerWithSchema(
            supportWithSuccess({ type: 'toast', message: 'Sent from $form.email: $form.subject' }),
            { freshDatabase: true }
          )
          await sendSupportTicket(page)
          await expect(
            page.getByText('Sent from lea.martin@example.org: Invoice 2026-114')
          ).toBeVisible()
          await startServerWithSchema(
            supportWithSuccess({
              type: 'redirect',
              url: '/thanks?to=$form.email&about=$form.subject',
            }),
            { freshDatabase: true }
          )
          await sendSupportTicket(page)
          await expect
            .poll(() => new URL(page.url()).searchParams.get('to'))
            .toBe('lea.martin@example.org')
          expect(new URL(page.url()).searchParams.get('about')).toBe('Invoice 2026-114')
        })
      }

      // ── Story: a foundation's grant application ends on a review page
      {
        await test.step('APP-FORMS-REVIEW-005: a review on a single-page form is refused when the config is read', async () => {
          await expect(startServerWithSchema(grantApp({ layout: 'single-page' }))).rejects.toThrow(
            /grant-application[\s\S]*review/
          )
        })

        await test.step('APP-FORMS-REVIEW-001: the last step opens a focused review listing each answer as read', async () => {
          // Reboot: the foundation's grant application, on a fresh database
          await startServerWithSchema(grantApp(), { freshDatabase: true })
          await page.goto('/forms/grant-application')
          await walkToReview(page, { fullName: 'Amina Dialo', email: 'amina.diallo@example.org' })
          await expect(page.getByRole('heading', { name: 'Review your answers' })).toBeFocused()
          const review = page.getByRole('region', { name: 'Review your answers' })
          await expect(review).toContainText('Arts and culture')
          await expect(review).toContainText('Not answered')
        })

        await test.step('APP-FORMS-REVIEW-002: Change reopens a step, Back to review returns, and Send files the answers', async () => {
          await page.getByRole('button', { name: /^Change.*Full name/ }).click()
          await page.getByLabel('Full name').fill('Amina Diallo')
          await page.getByRole('button', { name: 'Back to review' }).click()
          const review = page.getByRole('region', { name: 'Review your answers' })
          await expect(review).toContainText('Amina Diallo')
          await review.getByRole('button', { name: 'Send application' }).click()
          await expect
            .poll(async () =>
              Number((await executeQuery(`SELECT COUNT(*) AS count FROM applications`)).count)
            )
            .toBe(1)
        })

        await test.step('APP-FORMS-REVIEW-003: a refusal after Send reopens the step holding the field, the reason on it', async () => {
          await page.goto('/forms/grant-application')
          await walkToReview(page, { fullName: 'A. Diallo', email: 'amina.diallo@example.org' })
          await page
            .getByRole('region', { name: 'Review your answers' })
            .getByRole('button', { name: 'Send application' })
            .click()
          const email = page.getByLabel('Email')
          await expect(email).toHaveAttribute('aria-invalid', 'true')
          await expect(email).toBeFocused()
        })

        await test.step('APP-FORMS-REVIEW-004: the review speaks French on a phone', async () => {
          await page.setViewportSize({ width: 320, height: 640 })
          await page.goto('/forms/grant-application?lang=fr')
          await page.getByLabel('Full name').fill('Lina Haddad')
          await page.getByLabel('Email').fill('lina.haddad@example.org')
          await page.getByRole('button', { name: 'Suivant' }).click()
          await page.getByRole('radio', { name: 'Science' }).check()
          await page.getByRole('button', { name: 'Vérifier mes réponses' }).click()
          const review = page.getByRole('region', { name: 'Vérifiez vos réponses' })
          await expect(review).toContainText('Sans réponse')
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
          )
          expect(overflow).toBeLessThanOrEqual(0)
        })

        await test.step('APP-FORMS-REVIEW-007: a step that cannot be reopened leaves the review, the focus on Change and a status saying why', async () => {
          await failStepRequests(page, 'network')
          const change = page.getByRole('button', { name: /^Modifier.*Full name/ })
          await change.click()
          await expect(page.getByRole('region', { name: 'Vérifiez vos réponses' })).toBeVisible()
          await expect(change).toBeFocused()
          await expect(
            page.getByRole('status').filter({
              hasText: 'Cette étape n’a pas pu s’ouvrir. Vérifiez votre connexion, puis réessayez.',
            })
          ).toBeVisible()
          await page.unrouteAll()
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.goto('/forms/grant-application')
          await walkToReview(page, { fullName: 'Amina Diallo', email: 'amina.diallo@example.org' })
          await failStepRequests(page, 404)
          await page.getByRole('button', { name: /^Change.*Full name/ }).click()
          await expect(
            page.getByRole('status').filter({ hasText: 'This form is no longer available.' })
          ).toBeVisible()
          await page.unrouteAll()
        })

        await test.step('APP-FORMS-REVIEW-006: a signature reads as signed, drawn or under the name typed', async () => {
          // Reboot: the application asking for a signed pledge
          await startServerWithSchema(grantApp({ withSignature: true }), { freshDatabase: true })
          await page.goto('/forms/grant-application')
          await page.getByLabel('Full name').fill('Amina Diallo')
          await page.getByLabel('Email').fill('amina.diallo@example.org')
          await page.getByRole('button', { name: 'Next' }).click()
          await page.getByRole('radio', { name: 'Arts and culture' }).check()
          const pad = page.getByRole('group', { name: 'Sign the pledge' })
          await drawSignature(page, pad)
          await expect
            .poll(() =>
              pad
                .locator('input[type="file"]')
                .evaluate((input: HTMLInputElement) => input.files?.length ?? 0)
            )
            .toBe(1)
          await page.getByRole('button', { name: 'Review answers' }).click()
          const pledge = page
            .getByRole('region', { name: 'Review your answers' })
            .getByRole('listitem')
            .filter({ hasText: 'Sign the pledge' })
          await expect(pledge).toContainText('Signed')
          await expect(pledge).not.toContainText('signature.png')
          await page.getByRole('button', { name: /^Change.*Sign the pledge/ }).click()
          await pad.getByRole('button', { name: 'Type your name instead' }).click()
          await pad.getByLabel('Full name').fill('Amina Diallo')
          await page.getByRole('button', { name: 'Review answers' }).click()
          await expect(pledge).toContainText('Signed as Amina Diallo')
        })

        await test.step('APP-FORMS-REVIEW-008: Back to review shows a step the change opened, and the review then lists it', async () => {
          // Reboot: the application whose science projects name their lab on a step of its own
          await startServerWithSchema(grantApp({ withLab: true }), { freshDatabase: true })
          await page.goto('/forms/grant-application')
          await page.getByLabel('Full name').fill('Amina Diallo')
          await page.getByLabel('Email').fill('amina.diallo@example.org')
          await page.getByRole('radio', { name: 'Arts and culture' }).check()
          await page.getByRole('button', { name: 'Next' }).click()
          await page.getByRole('button', { name: 'Review answers' }).click()
          const review = page.getByRole('region', { name: 'Review your answers' })
          await expect(review).not.toContainText('Lab name')
          await page.getByRole('button', { name: /^Change.*Category/ }).click()
          await page.getByRole('radio', { name: 'Science' }).check()
          // The step Back to review reached does not come back: the review says why
          await failStepRequests(page, 'network')
          await page.getByRole('button', { name: 'Back to review' }).click()
          await expect(review).toBeVisible()
          await expect(page.getByRole('heading', { name: 'Review your answers' })).toBeFocused()
          await expect(
            page.getByRole('status').filter({
              hasText: 'This step could not be opened. Check your connection, then try again.',
            })
          ).toBeVisible()
          await page.unrouteAll()
          await page.getByRole('button', { name: /^Change.*Category/ }).click()
          await page.getByRole('button', { name: 'Back to review' }).click()
          await expect(page.getByLabel('Lab name')).toBeVisible()
          await expect(review).toBeHidden()
          await page.getByLabel('Lab name').fill('Laboratoire Lumière')
          await page.getByRole('button', { name: 'Next' }).click()
          await page.getByRole('button', { name: 'Review answers' }).click()
          await expect(review).toContainText('Laboratoire Lumière')
        })
      }
    }
  )

  test(
    'APP-FORMS-345: a step whose required field is never offered to its reader lets her move on and file the form, and still requires that field of the reader it is offered to',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the two-step incident report, whose first step requires the
      // triage note
      await startServerWithSchema(incidentStepsApp as never)

      // AND (control): Ines, an admin, is offered the triage note, and the
      // first step will not let her move on without one
      await createAuthenticatedAdmin({ email: 'ines@site-ops.example', name: 'Ines' })
      const adminAdvance = await request.post('/api/forms/report-incident/steps/where/advance', {
        data: { site: 'Hangar 2, Fos-sur-Mer' },
      })
      expect(adminAdvance.status()).toBe(400)
      expect(JSON.stringify(await adminAdvance.json())).toMatch(/triage_note.*required/i)

      // WHEN: Malik, a member who is never offered the triage note, answers
      // the first step with the place alone
      await createAuthenticatedMember({ email: 'malik@site-ops.example', name: 'Malik' })
      const memberAdvance = await request.post('/api/forms/report-incident/steps/where/advance', {
        data: { site: 'Quai 4, Port-Saint-Louis' },
      })

      // THEN: he moves on to the second step
      expect(memberAdvance.status()).toBe(200)
      expect(await memberAdvance.json()).toEqual({ nextStepId: 'what' })

      // WHEN: he answers the second step and files the form
      const submitted = await request.post('/api/forms/report-incident/submissions', {
        data: { account: 'A forklift clipped the loading ramp at 06:40.' },
      })

      // THEN: his report is filed with the place from the first step and no triage note
      expect(submitted.status()).toBe(201)
      const rows = await executeQuery('SELECT site, account, triage_note FROM incidents')
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0]).toMatchObject({
        site: 'Quai 4, Port-Saint-Louis',
        account: 'A forklift clipped the loading ramp at 06:40.',
      })
      expect(rows.rows[0].triage_note ?? '').toBe('')
    }
  )
})

test.describe('US-FORMS-MULTI-STEP: Next and the final submit while their request is on its way', () => {
  test(
    'APP-FORMS-305: Next is disabled, busy, spinning and reads Sending… while its step is checked, and a second press checks it once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the support form, with the check of its first step held open
      await startServerWithSchema(pendingSupportApp)
      const advance = await holdRequests(page, SUPPORT_ADVANCE)
      await page.goto('/forms/support')
      const next = page.getByRole('button', { name: /Next|Sending/ })

      // WHEN: a visitor answers step 1, presses Next, then presses it again
      await page.getByLabel('Email').fill('carol@acme.example')
      await next.click()
      await expectInFlight(next, 'Sending…')
      await pressAgain(page, next)

      // THEN: the step is checked once
      await advance.reached(1)

      // WHEN: the check is answered
      advance.release()

      // THEN: the next step appears, and its controls are usable
      await expect(page.getByLabel('Subject')).toBeVisible()
      expect(advance.count()).toBe(1)
    }
  )

  test(
    'APP-FORMS-306: the final submit of a multi-step form reads its pendingLabel while in flight and sends one submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the support form, walked to its last step, with the submission held
      await startServerWithSchema(pendingSupportApp)
      await page.goto('/forms/support')
      await page.getByLabel('Email').fill('carol@acme.example')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Subject').fill('Printer offline')
      await page.getByLabel('Body').fill('It stopped responding overnight.')
      const submissions = await holdRequests(page, SUPPORT_SUBMISSIONS)
      const submit = page.locator('form button[type="submit"]')

      // WHEN: the visitor opens the ticket, then presses again
      await submit.click()

      // THEN: the submit reads the configured word, and a second press sends nothing
      await expectInFlight(submit, 'Opening the ticket…')
      await pressAgain(page, submit)
      await submissions.reached(1)

      // AND: once answered, one ticket exists
      submissions.release()
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT count(*)::int AS n FROM tickets')
          return (result.rows[0] as { readonly n: number }).n
        })
        .toBe(1)
      await expectAtRest(submit, 'Open the ticket')
      expect(submissions.count()).toBe(1)
    }
  )

  test(
    'APP-FORMS-310: Enter on a step that is not the last moves on as Next does and never sends the form, and sends nothing while the step is checked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the two-step support form
      await startServerWithSchema(pendingSupportApp)
      const submitted = countSubmissions(page)

      // WHEN: a visitor answers step 1 and presses Enter in its field
      await page.goto('/forms/support')
      await page.getByLabel('Email').fill('carol@acme.example')
      await page.getByLabel('Email').press('Enter')

      // THEN: the form moves on to step 2, as Next would, and no submission was sent
      await expect(page.getByLabel('Subject')).toBeVisible()
      expect(submitted()).toBe(0)

      // GIVEN: the same first step, its check held open
      const advance = await holdRequests(page, SUPPORT_ADVANCE)
      await page.goto('/forms/support')
      await page.getByLabel('Email').fill('dana@acme.example')
      const next = page.getByRole('button', { name: /Next|Sending/ })

      // WHEN: the visitor presses Next, then Enter in the field while it is checked
      await next.click()
      await expectInFlight(next, 'Sending…')
      await page.getByLabel('Email').press('Enter')

      // THEN: nothing more was sent — no second check and no submission
      expect(advance.count()).toBe(1)
      expect(submitted()).toBe(0)
      advance.release()
      await expect(page.getByLabel('Subject')).toBeVisible()
      const tickets = await executeQuery('SELECT count(*)::int AS n FROM tickets')
      expect((tickets.rows[0] as { readonly n: number }).n).toBe(0)
    }
  )
})

test.describe('US-FORMS-MULTI-STEP: the way back and the way on share one row', () => {
  test(
    'APP-FORMS-320: on a middle step, Previous and Next sit on one row below a gap of 16 to 24 px, Previous on the left and Next at the right edge, and the fields of the step are spaced apart',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the three-step support form, walked to its second step
      await startServerWithSchema(threeStepSupportApp)
      await openDescribeStep(page)

      // WHEN: the reader looks at the step
      const form = page.locator('form[data-layout="multi-step"]')
      const previous = page.getByRole('button', { name: 'Previous' })
      const next = page.getByRole('button', { name: 'Next' })
      const subjectField = page.locator('.form-field', { has: page.getByLabel('Subject') })
      const bodyField = page.locator('.form-field', { has: page.getByLabel('Body') })
      const [formBox, previousBox, nextBox, subjectBox, bodyBox] = await Promise.all([
        contentBoxOf(form),
        boxOf(previous),
        boxOf(next),
        boxOf(subjectField),
        boxOf(bodyField),
      ])

      // THEN: Previous and Next share one row — the same top edge
      expect(Math.abs(previousBox.y - nextBox.y)).toBeLessThanOrEqual(1)

      // AND: Previous is on the left and Next ends at the inner right edge of the form
      expect(previousBox.x + previousBox.width).toBeLessThan(nextBox.x)
      expect(Math.abs(formBox.x + formBox.width - (nextBox.x + nextBox.width))).toBeLessThanOrEqual(
        2
      )

      // AND: the row sits 16 to 24 px below the last field, never on its edge
      const gap = previousBox.y - (bodyBox.y + bodyBox.height)
      expect(gap).toBeGreaterThanOrEqual(16)
      expect(gap).toBeLessThanOrEqual(24)

      // AND: the two fields of the step do not touch either
      expect(bodyBox.y - (subjectBox.y + subjectBox.height)).toBeGreaterThanOrEqual(8)
    }
  )

  test(
    'APP-FORMS-321: on the last step, Previous and the final submit sit on the same row, the submit at the right edge, and on the first step Next alone sits at the right edge',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the three-step support form
      await startServerWithSchema(threeStepSupportApp)
      const form = page.locator('form[data-layout="multi-step"]')

      // WHEN: the reader is on the first step
      await page.goto('/forms/support')

      // THEN: Next, alone, ends at the inner right edge of the form
      const firstFormBox = await contentBoxOf(form)
      const firstNextBox = await boxOf(page.getByRole('button', { name: 'Next' }))
      expect(
        Math.abs(firstFormBox.x + firstFormBox.width - (firstNextBox.x + firstNextBox.width))
      ).toBeLessThanOrEqual(2)

      // WHEN: the reader walks on to the last step
      await page.getByLabel('Email').fill('carol@acme.example')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Subject').fill('Printer offline')
      await page.getByLabel('Body').fill('It stopped responding overnight.')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(page.getByLabel('Priority')).toBeVisible()

      // THEN: Previous and the final submit share one row, the submit at the right edge
      const formBox = await contentBoxOf(form)
      const previousBox = await boxOf(page.getByRole('button', { name: 'Previous' }))
      const submitBox = await boxOf(page.getByRole('button', { name: 'Open the ticket' }))
      expect(Math.abs(previousBox.y - submitBox.y)).toBeLessThanOrEqual(1)
      expect(previousBox.x + previousBox.width).toBeLessThan(submitBox.x)
      expect(
        Math.abs(formBox.x + formBox.width - (submitBox.x + submitBox.width))
      ).toBeLessThanOrEqual(2)

      // AND: no Next is left on the last step
      await expect(page.getByRole('button', { name: 'Next' })).toHaveCount(0)
    }
  )
})

// ── Answers that must survive the walk through the steps ─────────────────────
//
// On a French three-step request form, a multi-select keeps every option, a radio left
// unchecked sends nothing, Previous keeps the answers of the step it leaves, and a
// refused step answers in French, by the field's label. Every spec here walks the form
// in a browser: only a browser runs the step serialisation.

/** A French three-step request form (`APP-FORMS-398` to `APP-FORMS-401`). */
const frenchStepsApp = {
  name: 'french-steps-app',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
  },
  tables: [
    {
      id: 1,
      name: 'requests',
      fields: [
        {
          id: 1,
          name: 'kind',
          type: 'single-select' as const,
          required: true,
          options: [
            { value: 'a', label: 'Alpha' },
            { value: 'b', label: 'Bravo' },
            { value: 'c', label: 'Charlie' },
          ],
        },
        {
          id: 2,
          name: 'tags',
          type: 'multi-select' as const,
          options: [
            { value: 'x', label: 'X-ray' },
            { value: 'y', label: 'Yankee' },
            { value: 'z', label: 'Zulu' },
          ],
        },
        { id: 3, name: 'opt_one', type: 'checkbox' as const, default: false },
        { id: 4, name: 'opt_two', type: 'checkbox' as const, default: false },
        { id: 5, name: 'email', type: 'email' as const, required: true },
        { id: 6, name: 'choice', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'steps-repro',
      title: 'Trois étapes',
      layout: 'multi-step' as const,
      access: { require: 'all' as const },
      submitTo: { table: 'requests', storeSubmission: true },
      fields: [
        { kind: 'table-field' as const, column: 'kind', label: 'Type', required: true },
        { kind: 'table-field' as const, column: 'tags', label: 'Étiquettes' },
        { kind: 'table-field' as const, column: 'opt_one', label: 'Option un' },
        { kind: 'table-field' as const, column: 'opt_two', label: 'Option deux' },
        {
          kind: 'standalone' as const,
          name: 'choice',
          inputType: 'radio' as const,
          label: 'Choix',
          options: [
            { value: 'first', label: 'Premier' },
            { value: 'last', label: 'Dernier' },
          ],
        },
        { kind: 'table-field' as const, column: 'email', label: 'E-mail', required: true },
      ],
      steps: [
        { id: 'one', title: 'Un', fields: ['kind', 'choice'] },
        { id: 'two', title: 'Deux', fields: ['tags', 'opt_one', 'opt_two'] },
        { id: 'three', title: 'Trois', fields: ['email'] },
      ],
      onSuccess: { type: 'message' as const, message: 'Merci' },
    },
    {
      id: 2,
      name: 'required-choice',
      title: 'Choix obligatoire',
      layout: 'multi-step' as const,
      access: { require: 'all' as const },
      submitTo: { table: 'requests' },
      fields: [
        { kind: 'table-field' as const, column: 'kind', label: 'Type', required: true },
        {
          kind: 'standalone' as const,
          name: 'choice',
          inputType: 'radio' as const,
          label: 'Choix',
          required: true,
          options: [
            { value: 'first', label: 'Premier' },
            { value: 'last', label: 'Dernier' },
          ],
        },
        { kind: 'table-field' as const, column: 'email', label: 'E-mail', required: true },
      ],
      steps: [
        { id: 'one', title: 'Un', fields: ['kind', 'choice'] },
        { id: 'two', title: 'Deux', fields: ['email'] },
      ],
    },
  ],
}

/** Choose a Select's option by its label, in the list the trigger opens. */
async function pickOption(page: Page, trigger: Locator, label: string): Promise<void> {
  await expect(trigger).toBeEnabled()
  await trigger.click()
  await page.getByRole('listbox').getByRole('option', { name: label, exact: true }).click()
}

/** The JSON body of every step advance of `form` that leaves the page, from now on. */
function captureAdvances(page: Page, form: string): () => ReadonlyArray<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = []
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname.startsWith(`/api/forms/${form}/steps/`) &&
      new URL(request.url()).pathname.endsWith('/advance')
    ) {
      bodies.push((request.postDataJSON() ?? {}) as Record<string, unknown>)
    }
  })
  return () => bodies
}

/** The stored multi-select values of the only request, sorted. */
async function storedTags(
  executeQuery: (sql: string) => Promise<{ readonly rows: ReadonlyArray<Record<string, unknown>> }>
): Promise<ReadonlyArray<string> | undefined> {
  const { rows } = await executeQuery('SELECT tags FROM requests')
  const stored = rows[0]?.tags
  const values = typeof stored === 'string' ? (JSON.parse(stored) as string[]) : stored
  return (values as string[] | undefined)?.toSorted()
}

test.describe('US-FORMS-MULTI-STEP: every answer survives the walk through the steps', () => {
  test(
    'APP-FORMS-398: a multi-select answered on a step that is not the last files every option chosen, not only the last one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French three-step request form, its first step answered
      await startServerWithSchema(frenchStepsApp)
      await page.goto('/forms/steps-repro')
      await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Alpha')
      await page.getByRole('button', { name: 'Suivant' }).click()

      // WHEN: on the second step the visitor picks X-ray and Zulu, then moves on and files the form
      const tags = page.getByRole('combobox', { name: 'Étiquettes' })
      await expect(tags).toBeVisible()
      await tags.click()
      await page.getByRole('option', { name: 'X-ray' }).click()
      await page.getByRole('option', { name: 'Zulu' }).click()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await page.getByLabel('E-mail').fill('ana@exemple.example')
      await page.locator('form button[type="submit"]').click()

      // THEN: the filed request holds both options
      await expect.poll(() => storedTags(executeQuery)).toEqual(['x', 'z'])
    }
  )

  test(
    'APP-FORMS-399: a radio left unchecked on a step that is not the last is not sent when the step moves on, and a required radio left unchecked refuses the step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French three-step request form
      await startServerWithSchema(frenchStepsApp)
      const advances = captureAdvances(page, 'steps-repro')
      await page.goto('/forms/steps-repro')

      // WHEN: the visitor picks a type, leaves « Choix » unchecked and moves on
      await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Alpha')
      await expect(page.getByRole('radio', { name: 'Dernier' })).not.toBeChecked()
      await page.getByRole('button', { name: 'Suivant' }).click()
      await expect(page.getByRole('combobox', { name: 'Étiquettes' })).toBeVisible()

      // THEN: the step was checked once, with the type and no choice at all
      expect(advances()).toHaveLength(1)
      expect(advances()[0]?.kind).toBe('a')
      expect(advances()[0]?.choice ?? null).toBeNull()

      // GIVEN: a form whose first step requires the choice
      await page.goto('/forms/required-choice')

      // WHEN: the visitor picks a type, leaves the required choice unchecked and moves on
      await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Bravo')
      await page.getByRole('button', { name: 'Suivant' }).click()

      // THEN: the step is refused: the choice is still offered and the next step never shows
      await expect(page.getByRole('radio', { name: 'Premier' })).toBeVisible()
      await expect(page.getByLabel('E-mail')).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-400: answers given on a step survive Previous and the way back, and are the ones filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the French three-step request form, walked to its second step
      await startServerWithSchema(frenchStepsApp)
      await page.goto('/forms/steps-repro')
      await pickOption(page, page.getByRole('combobox', { name: 'Type' }), 'Charlie')
      await page.getByRole('button', { name: 'Suivant' }).click()

      // WHEN: the visitor ticks « Option deux », goes back to the first step, then returns
      await page.getByLabel('Option deux').check()
      await page.getByRole('button', { name: 'Précédent' }).click()
      await expect(page.getByRole('combobox', { name: 'Type' })).toBeVisible()
      await page.getByRole('button', { name: 'Suivant' }).click()

      // THEN: « Option deux » is still ticked
      await expect(page.getByLabel('Option deux')).toBeChecked()

      // WHEN: the visitor moves on and files the form
      await page.getByRole('button', { name: 'Suivant' }).click()
      await page.getByLabel('E-mail').fill('bruno@exemple.example')
      await page.locator('form button[type="submit"]').click()

      // THEN: the filed request holds the option ticked before the way back
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT kind, opt_two FROM requests')
          return rows[0]
        })
        .toMatchObject({ kind: 'c', opt_two: true })
    }
  )

  test(
    'APP-FORMS-401: a required select left empty on a French form refuses the step in French under the field, on the labelled control, and never names the column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French three-step request form
      await startServerWithSchema(frenchStepsApp)
      await page.goto('/forms/steps-repro')
      const type = page.getByRole('combobox', { name: 'Type' })
      await expect(type).toBeEnabled()

      // WHEN: the visitor leaves « Type » empty and presses « Suivant »
      await page.getByRole('button', { name: 'Suivant' }).click()

      // THEN: the step is refused with the French message under the field
      // (a required field's message does not repeat its label, APP-FORMS-393)
      const reason = page.locator('[data-field-error="kind"]')
      await expect(reason).toHaveText('Ce champ est obligatoire')

      // AND: the control the label « Type » names is the one marked invalid and pointing at it
      await expect(type).toHaveAttribute('aria-invalid', 'true')
      await expect(reason).toHaveAttribute('id', /.+/)
      const reasonId = await reason.getAttribute('id')
      expect((await type.getAttribute('aria-describedby'))?.split(/\s+/)).toContain(reasonId)

      // AND: the next step never shows, and nothing names the column or speaks English
      await expect(page.getByRole('combobox', { name: 'Étiquettes' })).toHaveCount(0)
      await expect(page.getByText(/\bkind\b/)).toHaveCount(0)
      await expect(page.getByText(/is required/i)).toHaveCount(0)
    }
  )
})

/** Count, from now on, every submission of the support form that leaves the page. */
function countSubmissions(page: Page): () => number {
  let sent = 0
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/forms/support/submissions')) {
      sent += 1
    }
  })
  return () => sent
}

// ── The path a respondent actually walks ──────────────────────────────────────
//
// A step hidden by its `visibleWhen` or passed over by a `goToWhen` is not on
// the respondent's path. The last step on the path carries the send button, a file
// input is wired on whatever step it sits, and the progress line counts the
// respondent's own steps.

/** A panel-recruitment survey: who answers, then (only if they want one) the interview slot. */
const panelResponsesTable = {
  id: 1,
  name: 'panel_responses',
  fields: [
    { id: 1, name: 'role', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const },
    { id: 3, name: 'wants_interview', type: 'checkbox' as const, default: false },
    { id: 4, name: 'portfolio', type: 'single-attachment' as const, bucket: 'uploads' },
    { id: 5, name: 'team_size', type: 'integer' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const panelApp = {
  name: 'panel-survey-app',
  buckets: [{ name: 'uploads' as const }],
  tables: [panelResponsesTable],
  forms: [
    {
      id: 1,
      name: 'panel',
      title: 'Join our research panel',
      submitTo: { table: 'panel_responses' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'role', label: 'Your role', required: true },
        {
          kind: 'table-field' as const,
          column: 'wants_interview',
          label: 'I would take a 30-minute interview',
        },
        { kind: 'table-field' as const, column: 'email', label: 'Email for the invitation' },
      ],
      steps: [
        { id: 'about', title: 'About you', fields: ['role', 'wants_interview'] },
        {
          id: 'interview',
          title: 'The interview',
          fields: ['email'],
          visibleWhen: { field: 'wants_interview', operator: 'eq' as const, value: true },
        },
      ],
      onSuccess: { type: 'message' as const, message: 'Thank you, your answers are in' },
    },
    {
      id: 2,
      name: 'portfolio',
      title: 'Share your work',
      submitTo: { table: 'panel_responses' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'role', label: 'Your role', required: true },
        { kind: 'table-field' as const, column: 'portfolio', label: 'Portfolio' },
      ],
      steps: [
        { id: 'about', title: 'About you', fields: ['role'] },
        { id: 'work', title: 'Your work', fields: ['portfolio'] },
      ],
      onSuccess: { type: 'message' as const, message: 'Thank you, your work is in' },
    },
    {
      id: 3,
      name: 'team',
      title: 'Your team',
      // The role is a standalone choice; the mapping files it in the role column.
      submitTo: { table: 'panel_responses', mapping: { role: 'role' } },
      layout: 'multi-step' as const,
      fields: [
        {
          kind: 'standalone' as const,
          name: 'role',
          label: 'Your role',
          inputType: 'radio' as const,
          required: true,
          options: [
            { value: 'Manager', label: 'Manager' },
            { value: 'Observer', label: 'Observer' },
          ],
        },
        { kind: 'table-field' as const, column: 'team_size', label: 'People in your team' },
        { kind: 'table-field' as const, column: 'email', label: 'Email' },
      ],
      steps: [
        {
          id: 'about',
          title: 'About you',
          fields: ['role'],
          goToWhen: [
            {
              when: { field: 'role', operator: 'eq' as const, value: 'Observer' },
              goTo: 'contact',
            },
          ],
        },
        { id: 'team', title: 'Your team', fields: ['team_size'] },
        { id: 'contact', title: 'Contact', fields: ['email'] },
      ],
      onSuccess: { type: 'message' as const, message: 'Thank you, we will be in touch' },
    },
    {
      id: 4,
      name: 'application',
      title: 'Apply to the panel',
      submitTo: { table: 'panel_responses' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'portfolio', label: 'Portfolio' },
        { kind: 'table-field' as const, column: 'role', label: 'Your role', required: true },
      ],
      steps: [
        { id: 'work', title: 'Your work', fields: ['portfolio'] },
        { id: 'about', title: 'About you', fields: ['role'] },
      ],
      onSuccess: { type: 'message' as const, message: 'Thank you, your application is in' },
    },
  ],
}

/** The stored rows of the panel table, oldest first. */
async function panelRows(
  executeQuery: (sql: string) => Promise<{ readonly rows: ReadonlyArray<Record<string, unknown>> }>
): Promise<ReadonlyArray<Record<string, unknown>>> {
  return (await executeQuery('SELECT role, email, portfolio FROM panel_responses ORDER BY id')).rows
}

test.describe('US-FORMS-MULTI-STEP: the path a respondent actually walks', () => {
  test(
    'APP-FORMS-413: when no visible step follows the current one, its advance answers that none follows, so a Next pressed before the page saw the answer files the form; when one follows, it names it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the panel survey, whose last step is shown only to a respondent who wants an interview
      await startServerWithSchema(panelApp)

      // WHEN: the first step is advanced with the interview left unticked, as a
      // Next pressed before the page re-judged the path would send it
      const alone = await request.post('/api/forms/panel/steps/about/advance', {
        data: { role: 'Product designer', wants_interview: false },
      })

      // THEN: the step is accepted and no step follows, so the page files the form
      expect(alone.ok()).toBe(true)
      expect(((await alone.json()) as { nextStepId?: string }).nextStepId ?? null).toBeNull()

      // WHEN: it is advanced with the interview ticked
      const onward = await request.post('/api/forms/panel/steps/about/advance', {
        data: { role: 'Product designer', wants_interview: true },
      })

      // THEN: the interview step is named as the next one
      expect(onward.ok()).toBe(true)
      expect(((await onward.json()) as { nextStepId?: string }).nextStepId).toBe('interview')
    }
  )

  test(
    'APP-FORMS-622: a step after which no visible step follows offers the send button, not Next, judged on the answers so far and as she answers the step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the panel survey, whose last step is shown only to a respondent who wants an interview
      await startServerWithSchema(panelApp)
      await page.goto('/forms/panel')
      await page.getByLabel('Your role').fill('Product designer')

      // THEN: with the interview unticked no step follows, so the step offers the send button
      const step = page.locator('.form-step[data-step-active="true"]')
      await expect(step.getByRole('button', { name: 'Submit' })).toBeVisible()
      await expect(step.getByRole('button', { name: 'Next' })).toHaveCount(0)

      // WHEN: she ticks the interview
      await page.getByLabel('I would take a 30-minute interview').check()

      // THEN: a step now follows, so the step offers Next and not the send button
      await expect(step.getByRole('button', { name: 'Next' })).toBeVisible()
      await expect(step.getByRole('button', { name: 'Submit' })).toHaveCount(0)

      // WHEN: she unticks it again and sends
      await page.getByLabel('I would take a 30-minute interview').uncheck()
      await step.getByRole('button', { name: 'Submit' }).click()

      // THEN: the answers are filed once, and the success message shows
      await expect(page.getByText('Thank you, your answers are in')).toBeVisible()
      await expect.poll(() => panelRows(executeQuery)).toHaveLength(1)
    }
  )

  test(
    'APP-FORMS-414: a file input on a step after the first is wired as the step arrives, and the form is sent with the file',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the portfolio form, which asks for the file on its second step
      await startServerWithSchema(panelApp)
      await page.goto('/forms/portfolio')
      await page.getByLabel('Your role').fill('Illustrator')
      await page.getByRole('button', { name: 'Next' }).click()

      // WHEN: on the second step the respondent picks her portfolio
      const input = page.locator('input[type="file"][name="portfolio"]')
      await expect(input).toBeAttached()
      await input.setInputFiles({
        name: 'portfolio.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 portfolio of Léa Marchand'),
      })

      // THEN: the file shows as attached on that step
      await expect(page.locator('[data-testid="file-chip-portfolio.pdf"]')).toBeVisible()

      // WHEN: she sends the form
      await page.locator('form button[type="submit"]').click()
      await expect(page.getByText('Thank you, your work is in')).toBeVisible()

      // THEN: the response holds the file she picked, stored in the bucket
      await expect.poll(() => panelRows(executeQuery)).toHaveLength(1)
      const [row] = await panelRows(executeQuery)
      const stored = typeof row?.portfolio === 'string' ? JSON.parse(row.portfolio) : row?.portfolio
      expect(stored).toMatchObject({ name: 'portfolio.pdf', mimeType: 'application/pdf' })
      expect((stored as { readonly url?: string } | undefined)?.url).toMatch(/uploads\//)
    }
  )

  test(
    'APP-FORMS-421: a file a signed-out visitor picks on the first step is sent with the final submit, after the step that held it has gone',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the application form, which asks for the portfolio on its FIRST step
      await startServerWithSchema(panelApp)
      await page.goto('/forms/application')

      // WHEN: a signed-out visitor picks her portfolio, moves on and answers the last step
      await page.locator('input[type="file"][name="portfolio"]').setInputFiles({
        name: 'first-step.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 portfolio picked on the first step'),
      })
      await expect(page.locator('[data-testid="file-chip-first-step.pdf"]')).toBeVisible()
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Your role').fill('Photographer')
      await expect(page.locator('input[type="file"][name="portfolio"]')).toHaveCount(0)
      await page.locator('form button[type="submit"]').click()

      // THEN: the form is accepted, and the response holds the file she picked, stored in the bucket
      await expect(page.getByText('Thank you, your application is in')).toBeVisible()
      await expect.poll(() => panelRows(executeQuery)).toHaveLength(1)
      const [row] = await panelRows(executeQuery)
      expect(row?.role).toBe('Photographer')
      const stored = typeof row?.portfolio === 'string' ? JSON.parse(row.portfolio) : row?.portfolio
      expect(stored).toMatchObject({ name: 'first-step.pdf', mimeType: 'application/pdf' })
      expect((stored as { readonly url?: string } | undefined)?.url).toMatch(/uploads\//)
    }
  )

  test(
    'APP-FORMS-415: the progress line counts the steps on the path the answers take, and is gone once the form is sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the team form, whose Observer answer jumps over the team step
      await startServerWithSchema(panelApp)
      await page.goto('/forms/team')
      const progress = page.locator('[data-form-progress]')
      await expect(progress).toHaveText('Step 1 of 3')

      // WHEN: the respondent answers Observer and moves on
      await page.getByLabel('Observer').check()
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: she is on the contact step, the second and last of her path
      await expect(page.getByLabel('Email')).toBeVisible()
      await expect(progress).toHaveText('Step 2 of 2')

      // WHEN: she sends the form
      await page.getByLabel('Email').fill('observer@panel.example')
      await page.locator('form button[type="submit"]').click()

      // THEN: the success message shows, and no progress line stays above it
      await expect(page.getByText('Thank you, we will be in touch')).toBeVisible()
      await expect(progress).toHaveCount(0)
    }
  )

  // ============================================================================
  // Review before sending (APP-FORMS-REVIEW-001 to APP-FORMS-REVIEW-005).
  // ============================================================================

  test(
    'APP-FORMS-REVIEW-001: the last step opens a focused review listing each answer on the path as the respondent read it, and Send files every answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A grant application in two steps that ends on a review
      await startServerWithSchema(grantApp())

      // WHEN: Amina answers both steps, leaving the optional question empty, and asks to review
      await page.goto('/forms/grant-application')
      await walkToReview(page, { fullName: 'Amina Diallo', email: 'amina.diallo@example.org' })

      // THEN: The review is headed and focused, and lists each answer as she read it
      const heading = page.getByRole('heading', { name: 'Review your answers' })
      await expect(heading).toBeVisible()
      await expect(heading).toBeFocused()
      const review = page.getByRole('region', { name: 'Review your answers' })
      await expect(review).toContainText('Full name')
      await expect(review).toContainText('Amina Diallo')
      await expect(review).toContainText('Arts and culture')
      await expect(review).not.toContainText(/\barts\b/)
      await expect(review).toContainText('Anything else?')
      await expect(review).toContainText('Not answered')

      // THEN: The fields themselves are no longer on screen
      await expect(page.getByLabel('Full name')).toBeHidden()

      // WHEN: She sends it from the review
      await review.getByRole('button', { name: 'Send application' }).click()

      // THEN: Her answers are filed
      await expect
        .poll(
          async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM applications`)).count
        )
        .toBe(1)
      const row = await executeQuery(`SELECT full_name, email FROM applications`)
      expect(row.full_name).toBe('Amina Diallo')
      expect(row.email).toBe('amina.diallo@example.org')
    }
  )

  test(
    'APP-FORMS-REVIEW-002: a Change button named after its question reopens its step with the answers kept, Back to review returns with the new answer, and Send files it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Amina on the review of her grant application
      await startServerWithSchema(grantApp())
      await page.goto('/forms/grant-application')
      await walkToReview(page, { fullName: 'Amina Dialo', email: 'amina.diallo@example.org' })

      // WHEN: She presses the Change button of her name
      await page.getByRole('button', { name: /^Change.*Full name/ }).click()

      // THEN: Her first step is back, every answer of it kept
      await expect(page.getByLabel('Full name')).toHaveValue('Amina Dialo')
      await expect(page.getByLabel('Email')).toHaveValue('amina.diallo@example.org')

      // WHEN: She corrects the typo and goes back to the review
      await page.getByLabel('Full name').fill('Amina Diallo')
      await page.getByRole('button', { name: 'Back to review' }).click()

      // THEN: The review shows the corrected name, and the other step's answer still
      const review = page.getByRole('region', { name: 'Review your answers' })
      await expect(review).toContainText('Amina Diallo')
      await expect(review).not.toContainText('Amina Dialo')
      await expect(review).toContainText('Arts and culture')

      // WHEN: She sends it
      await review.getByRole('button', { name: 'Send application' }).click()

      // THEN: The corrected name is the one filed
      await expect
        .poll(
          async () => (await executeQuery(`SELECT COUNT(*)::int AS count FROM applications`)).count
        )
        .toBe(1)
      expect((await executeQuery(`SELECT full_name FROM applications`)).full_name).toBe(
        'Amina Diallo'
      )
    }
  )

  test(
    'APP-FORMS-REVIEW-003: a refusal from the server after Send reopens the step holding the refused field, marked invalid and described by the reason shown once, the focus on it, and nothing is filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A grant application whose address has already applied
      await startServerWithSchema(grantApp())
      await executeQuery(
        `INSERT INTO applications (full_name, email) VALUES ('Amina Diallo', 'amina.diallo@example.org')`
      )

      // WHEN: Someone applies again with that address and sends from the review
      await page.goto('/forms/grant-application')
      await walkToReview(page, { fullName: 'A. Diallo', email: 'amina.diallo@example.org' })
      await page
        .getByRole('region', { name: 'Review your answers' })
        .getByRole('button', { name: 'Send application' })
        .click()

      // THEN: The step holding the address is back, the field invalid, focused and described once
      const email = page.getByLabel('Email')
      await expect(email).toBeVisible()
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      await expect(email).toBeFocused()
      const describedBy = (await email.getAttribute('aria-describedby')) ?? ''
      expect(describedBy).not.toBe('')
      const reason = (await page.locator(`[id="${describedBy.split(' ')[0]}"]`).innerText()).trim()
      expect(reason.length).toBeGreaterThan(0)
      await expect(page.getByText(reason, { exact: true })).toHaveCount(1)

      // THEN: Nothing more is filed
      expect((await executeQuery(`SELECT COUNT(*)::int AS count FROM applications`)).count).toBe(1)
    }
  )

  test(
    'APP-FORMS-REVIEW-004: the review is drawn in a frame and on a page, speaks French with « Vérifier mes réponses », « Modifier » and « Sans réponse », and at 320 px has no sideways scroll and buttons at least 24 px tall',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The grant application, placed on the foundation's page too
      await startServerWithSchema(grantApp())

      for (const address of ['/forms/grant-application?embed=true', '/apply']) {
        // WHEN: An applicant walks it in a frame, then on the page
        await page.goto(address)
        await walkToReview(page, { fullName: 'Amina Diallo', email: 'amina.diallo@example.org' })

        // THEN: The review is drawn there too
        await expect(
          page.getByRole('region', { name: 'Review your answers' }),
          address
        ).toBeVisible()
      }

      // WHEN: A French applicant walks it on a phone 320 px wide
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/forms/grant-application?lang=fr')
      await page.getByLabel('Full name').fill('Amina Diallo')
      await page.getByLabel('Email').fill('amina.diallo@example.org')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await page.getByRole('radio', { name: 'Arts and culture' }).check()
      await page.getByRole('button', { name: 'Vérifier mes réponses' }).click()

      // THEN: The review speaks French
      const review = page.getByRole('region', { name: 'Vérifiez vos réponses' })
      await expect(review).toBeVisible()
      await expect(review.getByRole('button', { name: /^Modifier/ }).first()).toBeVisible()
      await expect(review).toContainText('Sans réponse')

      // THEN: Nothing scrolls sideways, and every button is at least 24 px tall
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
      for (const button of await review.getByRole('button').all()) {
        const box = await button.boundingBox()
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(24)
      }
    }
  )

  // This criterion covers the refusal of `review` on a single-page form.
  test(
    'APP-FORMS-REVIEW-005: review on a single-page form is refused when the config is read, naming the form, while the same review on a multi-step form validates',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The grant application as one page, still asking for a review
      // WHEN: The config is read
      // THEN: It is refused, naming the form and the key
      await expect(startServerWithSchema(grantApp({ layout: 'single-page' }))).rejects.toThrow(
        /grant-application[\s\S]*review/
      )

      // GIVEN (control): The same review on the multi-step application
      await startServerWithSchema(grantApp())

      // THEN: It boots and serves the form
      expect((await request.get('/forms/grant-application')).status()).toBe(200)
    }
  )

  test(
    'APP-FORMS-REVIEW-006: a signature reads on the review as signed, drawn as Signed and typed as Signed as the typed name, in French Signé and Signé par, never a file name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The grant application asking the applicant to sign its pledge on the second step
      await startServerWithSchema(grantApp({ withSignature: true }))

      // WHEN: Amina answers, draws her signature and asks to review
      await page.goto('/forms/grant-application')
      await page.getByLabel('Full name').fill('Amina Diallo')
      await page.getByLabel('Email').fill('amina.diallo@example.org')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByRole('radio', { name: 'Arts and culture' }).check()
      const drawnPad = page.getByRole('group', { name: 'Sign the pledge' })
      await drawSignature(page, drawnPad)
      await expect
        .poll(() =>
          drawnPad
            .locator('input[type="file"]')
            .evaluate((input: HTMLInputElement) => input.files?.length ?? 0)
        )
        .toBe(1)
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: The pledge reads Signed, with no file name and not as unanswered
      const review = page.getByRole('region', { name: 'Review your answers' })
      const pledgeRow = review.getByRole('listitem').filter({ hasText: 'Sign the pledge' })
      await expect(pledgeRow).toContainText('Signed')
      await expect(pledgeRow).not.toContainText('signature.png')
      await expect(pledgeRow).not.toContainText('Not answered')

      // WHEN: She changes it to her typed name and returns to the review
      await page.getByRole('button', { name: /^Change.*Sign the pledge/ }).click()
      const pad = page.getByRole('group', { name: 'Sign the pledge' })
      await pad.getByRole('button', { name: 'Type your name instead' }).click()
      await pad.getByLabel('Full name').fill('Amina Diallo')
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: The pledge reads as signed under the name she typed
      await expect(
        page
          .getByRole('region', { name: 'Review your answers' })
          .getByRole('listitem')
          .filter({ hasText: 'Sign the pledge' })
      ).toContainText('Signed as Amina Diallo')

      // WHEN: A French applicant types her name on the pledge and asks to review
      await page.goto('/forms/grant-application?lang=fr')
      await page.getByLabel('Full name').fill('Lina Haddad')
      await page.getByLabel('Email').fill('lina.haddad@example.org')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await page.getByRole('radio', { name: 'Science' }).check()
      const frenchPad = page.getByRole('group', { name: 'Sign the pledge' })
      await frenchPad.getByRole('button', { name: 'Saisir mon nom plutôt' }).click()
      await frenchPad.getByLabel('Nom complet').fill('Lina Haddad')
      await page.getByRole('button', { name: 'Vérifier mes réponses' }).click()

      // THEN: The review says it in French
      await expect(
        page
          .getByRole('region', { name: 'Vérifiez vos réponses' })
          .getByRole('listitem')
          .filter({ hasText: 'Sign the pledge' })
      ).toContainText('Signé par Lina Haddad')
    }
  )

  test(
    'APP-FORMS-REVIEW-007: when a step cannot be reopened from the review, the review stays with the focus on its Change button and a status says why, for a lost connection, time up or a form gone, in English and in French',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Amina on the review of her grant application
      await startServerWithSchema(grantApp())
      await page.goto('/forms/grant-application')
      await walkToReview(page, { fullName: 'Amina Diallo', email: 'amina.diallo@example.org' })
      const review = page.getByRole('region', { name: 'Review your answers' })
      const change = page.getByRole('button', { name: /^Change.*Full name/ })

      for (const failure of [
        {
          answer: 'network' as const,
          says: 'This step could not be opened. Check your connection, then try again.',
        },
        { answer: 403 as const, says: 'Time is up. Your answers could not be sent.' },
        { answer: 404 as const, says: 'This form is no longer available.' },
      ]) {
        // WHEN: She presses Change and the step does not come back
        await page.unrouteAll()
        await failStepRequests(page, failure.answer)
        await change.click()

        // THEN: The review is still on screen, the button keeps the focus, and a status says why
        await expect(review, String(failure.answer)).toBeVisible()
        await expect(change).toBeFocused()
        await expect(page.getByRole('status').filter({ hasText: failure.says })).toBeVisible()
        await expect(page.getByText('{"error"')).toHaveCount(0)
      }

      // WHEN: A French applicant's step cannot be reopened for want of a connection
      await page.unrouteAll()
      await page.goto('/forms/grant-application?lang=fr')
      await page.getByLabel('Full name').fill('Lina Haddad')
      await page.getByLabel('Email').fill('lina.haddad@example.org')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await page.getByRole('radio', { name: 'Science' }).check()
      await page.getByRole('button', { name: 'Vérifier mes réponses' }).click()
      await failStepRequests(page, 'network')
      await page.getByRole('button', { name: /^Modifier.*Full name/ }).click()

      // THEN: The status says it in French, in « vous »
      await expect(page.getByRole('region', { name: 'Vérifiez vos réponses' })).toBeVisible()
      await expect(
        page.getByRole('status').filter({
          hasText: 'Cette étape n’a pas pu s’ouvrir. Vérifiez votre connexion, puis réessayez.',
        })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-REVIEW-008: when a changed answer opens a step with an unanswered required question, Back to review shows that step instead of the review, and the review then lists its answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The grant application where a science project asks for its lab on a step of its own
      await startServerWithSchema(grantApp({ withLab: true }))

      // WHEN: Amina applies for an arts project and reaches the review
      await page.goto('/forms/grant-application')
      await page.getByLabel('Full name').fill('Amina Diallo')
      await page.getByLabel('Email').fill('amina.diallo@example.org')
      await page.getByRole('radio', { name: 'Arts and culture' }).check()
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByRole('button', { name: 'Review answers' }).click()
      const review = page.getByRole('region', { name: 'Review your answers' })
      await expect(review).toBeVisible()
      await expect(review).not.toContainText('Lab name')

      // WHEN: She changes the category to science and goes back to the review
      await page.getByRole('button', { name: /^Change.*Category/ }).click()
      await page.getByRole('radio', { name: 'Science' }).check()
      await page.getByRole('button', { name: 'Back to review' }).click()

      // THEN: The lab step is shown, its required question waiting, and not the review
      await expect(page.getByLabel('Lab name')).toBeVisible()
      await expect(review).toBeHidden()

      // WHEN: She names her lab and reviews again
      await page.getByLabel('Lab name').fill('Laboratoire Lumière')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByRole('button', { name: 'Review answers' }).click()

      // THEN: The review lists the lab with her answer
      await expect(review).toContainText('Lab name')
      await expect(review).toContainText('Laboratoire Lumière')
    }
  )
})

/**
 * A foundation's grant application for the review page (APP-FORMS-REVIEW-001
 * to -008): two steps, a choice that is not stored in the table, an optional note, and a review before sending. The
 * applicant's address is unique, so a second application is refused.
 */
const grantApp = (
  options: {
    readonly layout?: 'multi-step' | 'single-page' | 'one-question'
    readonly withSignature?: boolean
    readonly withLab?: boolean
  } = {}
) => {
  const layout = options.layout ?? 'multi-step'
  const projectFields =
    options.withSignature === true ? ['category', 'notes', 'pledge'] : ['category', 'notes']
  const steps =
    options.withLab === true
      ? [
          { id: 'about', title: 'About you', fields: ['full_name', 'email', 'category'] },
          {
            id: 'lab',
            title: 'Your lab',
            fields: ['lab_name'],
            visibleWhen: { field: 'category', operator: 'eq' as const, value: 'science' },
          },
          { id: 'project', title: 'Your project', fields: ['notes'] },
        ]
      : [
          { id: 'about', title: 'About you', fields: ['full_name', 'email'] },
          { id: 'project', title: 'Your project', fields: projectFields },
        ]
  return {
    name: 'fondation-lumiere',
    tables: [
      {
        id: 1,
        name: 'applications',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const },
          { id: 2, name: 'email', type: 'email' as const, unique: true },
          { id: 3, name: 'notes', type: 'long-text' as const },
          ...(options.withSignature === true
            ? [{ id: 4, name: 'pledge_mark', type: 'signature' as const }]
            : []),
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'grant-application',
        title: 'Grant application',
        layout,
        submitTo: { table: 'applications' },
        display: { submitLabel: 'Send application' },
        ...(layout === 'one-question' ? {} : { review: { enabled: true } }),
        ...(layout === 'multi-step' ? { steps } : {}),
        fields: [
          { kind: 'table-field' as const, column: 'full_name', label: 'Full name', required: true },
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
          {
            kind: 'standalone' as const,
            name: 'category',
            label: 'Category',
            inputType: 'radio' as const,
            required: true,
            options: [
              { value: 'arts', label: 'Arts and culture' },
              { value: 'science', label: 'Science' },
            ],
          },
          { kind: 'table-field' as const, column: 'notes', label: 'Anything else?' },
          ...(options.withSignature === true
            ? [
                {
                  kind: 'signature' as const,
                  name: 'pledge',
                  label: 'Sign the pledge',
                  statement: 'I will report on how the grant was spent.',
                  bind: { column: 'pledge_mark' },
                },
              ]
            : []),
          ...(options.withLab === true
            ? [
                {
                  kind: 'standalone' as const,
                  name: 'lab_name',
                  label: 'Lab name',
                  inputType: 'short-text' as const,
                  required: true,
                },
              ]
            : []),
        ],
      },
    ],
    pages: [
      {
        name: 'apply',
        path: '/apply',
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Apply to the foundation' },
          { type: 'form' as const, formRef: 'grant-application' },
        ],
      },
    ],
  }
}

/** Answer both steps of the grant application, leaving the note empty, and ask to review. */
async function walkToReview(
  page: Page,
  answers: { readonly fullName: string; readonly email: string }
): Promise<void> {
  await page.getByLabel('Full name').fill(answers.fullName)
  await page.getByLabel('Email').fill(answers.email)
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('radio', { name: 'Arts and culture' }).check()
  await page.getByRole('button', { name: 'Review answers' }).click()
}

/** Draw a stroke across a signature well. */
async function drawSignature(page: Page, pad: Locator): Promise<void> {
  await expect(pad.locator('[data-island="signature-pad-form"][data-island-ready]')).toHaveCount(1)
  const box = await pad.locator('canvas').boundingBox()
  if (box === null) throw new Error('the signature well has no box')
  await page.mouse.move(box.x + 12, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 6 })
  await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
}

/** Make every request for a step's fragment fail: no connection, or the given status. */
async function failStepRequests(page: Page, answer: 'network' | 403 | 404): Promise<void> {
  await page.route('**/api/forms/grant-application/steps/**', async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    if (answer === 'network') return route.abort('internetdisconnected')
    return route.fulfill({
      status: answer,
      contentType: 'application/json',
      body: JSON.stringify(answer === 403 ? { error: 'time is up' } : { error: 'Not found' }),
    })
  })
}

/** The two-step support form, its success worded with what was typed on each step. */
const supportWithSuccess = (onSuccess: FormOnSuccess) => ({
  name: 'support-success-app',
  tables: [ticketsTable],
  forms: [
    {
      id: 1,
      name: 'support',
      title: 'Support',
      submitTo: { table: 'tickets' },
      layout: 'multi-step' as const,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'subject', label: 'Subject', required: true },
        { kind: 'table-field' as const, column: 'body', label: 'Body', required: true },
      ],
      steps: [
        { id: 'identify', title: 'Identify', fields: ['email'] },
        { id: 'describe', title: 'Describe', fields: ['subject', 'body'] },
      ],
      display: { submitLabel: 'Open the ticket' },
      onSuccess,
    },
  ],
})

/** Opens the support form, answers both steps, and sends it. */
async function sendSupportTicket(page: Page): Promise<void> {
  await page.goto('/forms/support')
  await page.getByLabel('Email').fill('lea.martin@example.org')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByLabel('Subject').fill('Invoice 2026-114')
  await page.getByLabel('Body').fill('The amount is counted twice.')
  await page.getByRole('button', { name: 'Open the ticket' }).click()
}

test.describe('US-FORMS-MULTI-STEP: what was typed on every step reaches the success', () => {
  test(
    'APP-FORMS-629: on a multi-step form, $form names an answer from the first step and one from the last, in a success page, a toast and a redirect address',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the support form ending on a success page quoting both steps
      await startServerWithSchema(
        supportWithSuccess({
          type: 'successPage',
          title: 'Ticket opened',
          message: 'We will write to $form.email about $form.subject.',
        })
      )

      // WHEN: Léa answers both steps and sends the ticket
      await sendSupportTicket(page)

      // THEN: the success page names her address from step 1 and her subject from step 2
      await expect(
        page.getByText('We will write to lea.martin@example.org about Invoice 2026-114.')
      ).toBeVisible()

      // GIVEN: the same form ending on a toast
      await startServerWithSchema(
        supportWithSuccess({
          type: 'toast',
          message: 'Sent from $form.email: $form.subject',
        }),
        { freshDatabase: true }
      )

      // WHEN: she sends it again
      await sendSupportTicket(page)

      // THEN: the toast names both answers
      await expect(
        page.getByText('Sent from lea.martin@example.org: Invoice 2026-114')
      ).toBeVisible()

      // GIVEN: the same form ending on a redirect carrying both answers
      await startServerWithSchema(
        supportWithSuccess({
          type: 'redirect',
          url: '/thanks?to=$form.email&about=$form.subject',
        }),
        { freshDatabase: true }
      )

      // WHEN: she sends it again
      await sendSupportTicket(page)

      // THEN: the address it goes to carries both answers, encoded
      await expect
        .poll(() => new URL(page.url()).searchParams.get('to'))
        .toBe('lea.martin@example.org')
      expect(new URL(page.url()).searchParams.get('about')).toBe('Invoice 2026-114')
    }
  )
})
