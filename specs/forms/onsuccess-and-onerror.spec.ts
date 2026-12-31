/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  expect,
  getLatestSubmissionByFormName,
  getSubmittedDataField,
  test,
} from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for Form onSuccess / onError Behaviors
 *
 * User Story: US-FORMS-ON-SUCCESS-ON-ERROR
 *
 * Covers successPage / redirect / reset / toast / message variants;
 * preserveFields on reset; multi-step reset; onError variants; template
 * variable interpolation in URLs and messages.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

// A form sends its visitor only to a web address or a path on this site
// (APP-FORMS-251 to -257, DEC-248). The rule is judged on what the author
// wrote: an `http://` or `https://` address, a path (`/thanks`, `thanks`,
// `?sent=1`, `#done`), or a `$t:` key whose every translation is one of
// those. Anything else is refused by `sovrium validate` and at boot.
const thanksApp = (
  name: string,
  form: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> = {}
) => ({
  name,
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  ...extra,
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
      ...form,
    },
  ],
})

/** The field-level answer a submitter who may read the record holding a taken value gets, naming the field by its label. */
const takenHere = (label: string): string => `${label} is already in use`

const redirectTo = (url: string) => ({ onSuccess: { type: 'redirect', url } })

// Runs `sovrium validate` on a config written to a temporary file.
const validateApp = async (
  app: unknown
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Validate `config` and assert it is refused with every phrase in `mustSay`. */
const expectValidateRefuses = async (
  config: unknown,
  mustSay: readonly string[]
): Promise<void> => {
  const result = await validateApp(config)
  expect(result.exitCode).toBe(1)
  for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
}

// A `$t:` redirect address, translated to a path in English and to `fr` in French.
const translatedThanksApp = (fr: string) =>
  thanksApp('translated-redirect-app', redirectTo('$t:thanksPage'), {
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { thanksPage: '/en/thanks' },
        fr: { thanksPage: fr },
      },
    },
  })

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: onSuccess / onError', () => {
  test(
    'APP-FORMS-061: onSuccess.type: successPage replaces the form with a success screen',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A contact form with onSuccess.type=successPage and a thank-you message
      await startServerWithSchema({
        name: 'success-page-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: {
              type: 'successPage',
              title: 'Thank you!',
              message: 'We received your message.',
            },
          },
        ],
      })

      // WHEN: User fills the form and submits
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('A')
      await page.getByLabel('Email').fill('a@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Success screen replaces the form
      await expect(page.getByText('Thank you!')).toBeVisible()
      await expect(page.getByText('We received your message.')).toBeVisible()
      await expect(page.getByLabel('Name')).toBeHidden()

      // THEN: The submission actually wrote to leads (DB-state assertion)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'a@x.example',
      ])
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-062: onSuccess.type: redirect navigates to its address with $submission.id interpolation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A contact form with onSuccess.type=redirect interpolating $submission.id
      await startServerWithSchema({
        name: 'redirect-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: {
              type: 'redirect',
              url: '/thanks?id=$submission.id',
            } as never,
          },
        ],
      })

      // WHEN: User fills the form and submits
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('A')
      await page.getByLabel('Email').fill('a@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: URL becomes /thanks?id=<uuid>
      await page.waitForURL(/\/thanks\?id=[0-9a-f-]+/i)
      const url = page.url()
      expect(url).toMatch(/\/thanks\?id=[0-9a-f]{8}-[0-9a-f]{4}-/)

      // THEN: The id in the URL matches the actual ledger row id
      // (verifies $submission.id interpolation isn't fabricating a fake UUID)
      const urlId = url.match(/\?id=([0-9a-f-]+)/i)?.[1]
      expect(urlId).toBeDefined()
      const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(ledgerRow.id).toBe(urlId)
    }
  )

  test(
    'APP-FORMS-169: onSuccess.redirect.url interpolates $record.<column> from the submitted row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form bound to `leads` whose redirect url interpolates the
      // submitter-provided `$record.email` into the query string.
      await startServerWithSchema({
        name: 'redirect-record-column-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: {
              type: 'redirect',
              url: '/done?email=$record.email',
            } as never,
          },
        ],
      })

      // WHEN: the user submits with a known email
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('Ada')
      await page.getByLabel('Email').fill('ada@example.com')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the redirect resolves $record.email to the SUBMITTED value.
      await page.waitForURL(/\/done\?email=/)
      // Decode so a browser-encoded `@` (`%40`) compares equal to the raw email.
      expect(decodeURIComponent(page.url())).toContain('email=ada@example.com')

      // Security contract (APP-FORMS-169): only columns the submitter actually
      // supplied are interpolated — privileged / server-computed columns are never
      // exposed through the redirect URL.
    }
  )

  test(
    'APP-FORMS-063: onSuccess.type: reset clears fields; preserveFields keeps listed values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A contact form with onSuccess.type=reset and preserveFields=['email']
      await startServerWithSchema({
        name: 'reset-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: { type: 'reset', preserveFields: ['email'] },
          },
        ],
      })

      // WHEN: User fills name+email and submits
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('Carol')
      await page.getByLabel('Email').fill('preserve@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: name cleared, email preserved
      await expect(page.getByLabel('Name')).toHaveValue('')
      await expect(page.getByLabel('Email')).toHaveValue('preserve@x.example')

      // THEN: The submission actually wrote to leads (DB-state assertion)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'preserve@x.example',
      ])
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-064: onSuccess.type: reset on multi-step returns user to step 1 with preserved fields',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A multi-step contact form with onSuccess.type=reset preserving email
      await startServerWithSchema({
        name: 'multi-reset-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            steps: [
              { id: 'one', fields: ['name'] },
              { id: 'two', fields: ['email'] },
            ],
            onSuccess: { type: 'reset', preserveFields: ['email'] },
          },
        ],
      })

      // WHEN: User completes both steps and submits
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('A')
      await page.getByRole('button', { name: /next/i }).click()
      await page.getByLabel('Email').fill('keep@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Returned to step 1; visiting step 2 shows preserved email
      await expect(page.getByLabel('Name')).toBeVisible()
      await expect(page.getByLabel('Name')).toHaveValue('')
      await page.getByLabel('Name').fill('B')
      await page.getByRole('button', { name: /next/i }).click()
      await expect(page.getByLabel('Email')).toHaveValue('keep@x.example')

      // THEN: The submission actually wrote to leads (DB-state assertion)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'keep@x.example',
      ])
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-065: onSuccess.type: toast (default) shows in-page toast and leaves form populated',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A contact form with onSuccess.type=toast and a "Saved" message
      await startServerWithSchema({
        name: 'toast-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: { type: 'toast', message: 'Saved', variant: 'success' },
          },
        ],
      })

      // WHEN: User fills the form and submits
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('A')
      await page.getByLabel('Email').fill('t@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Toast appears; form values are still present
      await expect(page.getByText('Saved')).toBeVisible()
      await expect(page.getByLabel('Email')).toHaveValue('t@x.example')

      // THEN: The submission actually wrote to leads (DB-state assertion)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        't@x.example',
      ])
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-066: onError + inline field errors on validation failure',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A contact form with onError.type=message and a global "Submission failed." text
      await startServerWithSchema({
        name: 'on-error-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onError: { type: 'message', message: 'Submission failed.' },
          },
        ],
      })

      // WHEN: User skips name (required) and submits a malformed email
      await page.goto('/forms/contact')
      await page.getByLabel('Email').fill('bad-email')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: Both inline field errors AND the global onError message
      await expect(page.getByText(/name.*required/i)).toBeVisible()
      await expect(page.getByText(/valid email/i)).toBeVisible()
      await expect(page.getByText('Submission failed.')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-067: successPage actions[] (reset / navigate) work as their top-level analogs',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A successPage with two actions: "Submit another" (reset) and "Go home" (navigate /)
      await startServerWithSchema({
        name: 'success-actions-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: {
              type: 'successPage',
              title: 'Thanks',
              message: '',
              actions: [
                { label: 'Submit another', action: 'reset' },
                { label: 'Go home', action: 'navigate', url: '/' },
              ],
            } as never,
          },
        ],
      })

      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('A')
      await page.getByLabel('Email').fill('a@x.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // WHEN: User clicks "Submit another"
      await page.getByRole('button', { name: 'Submit another' }).click()

      // THEN: The form is back to the empty state
      await expect(page.getByLabel('Name')).toBeVisible()
      await expect(page.getByLabel('Name')).toHaveValue('')

      // THEN: The original submission actually wrote to leads before reset (DB-state assertion)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'a@x.example',
      ])
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
    }
  )

  test(
    'APP-FORMS-068: $record.* unresolved on table-less forms substitutes empty + warns',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A storeSubmission-only form whose successPage interpolates $record.name
      await startServerWithSchema({
        name: 'no-record-app',
        forms: [
          {
            id: 1,
            name: 'feedback',
            title: 'Feedback',
            submitTo: { storeSubmission: true },
            fields: [
              { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
            ],
            onSuccess: {
              type: 'redirect',
              url: '/done?recId=$record.id',
            } as never,
          },
        ],
      })

      // WHEN: User fills the message and submits
      await page.goto('/forms/feedback')
      await page.getByLabel('Message').fill('Hello')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: redirect URL substitutes empty for the unresolved $record.id
      await page.waitForURL(/\/done\?recId=$/)
      // (the production code should also log a warning — captured in server logs spec)

      // THEN: Despite no bound table, the storeSubmission ledger row landed
      // with the message payload — verifies submission persisted even when
      // $record.* couldn't resolve
      const message = await getSubmittedDataField(executeQuery, 'feedback', 'message')
      expect(message).toBe('Hello')
    }
  )

  test(
    'APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION: successPage and redirect',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      browser,
      executeQuery,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      await test.step('APP-FORMS-061 +APP-FORMS-062 + APP-FORMS-063 + APP-FORMS-065 + APP-FORMS-066 + APP-FORMS-067 + APP-FORMS-068: Boot one form per onSuccess/onError variant over a single table', async () => {
        await startServerWithSchema({
          name: 'os-regression',
          tables: [
            {
              ...leadsTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: { type: 'successPage', title: 'Thanks!', message: 'Got it.' },
            },
            {
              id: 2,
              name: 'redirect-contact',
              title: 'Redirect Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: {
                type: 'redirect',
                url: '/thanks?id=$submission.id',
              } as never,
            },
            {
              id: 3,
              name: 'reset-contact',
              title: 'Reset Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: { type: 'reset', preserveFields: ['email'] },
            },
            {
              id: 4,
              name: 'toast-contact',
              title: 'Toast Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: { type: 'toast', message: 'Saved', variant: 'success' },
            },
            {
              id: 5,
              name: 'error-contact',
              title: 'Error Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onError: { type: 'message', message: 'Submission failed.' },
            },
            {
              id: 6,
              name: 'actions-contact',
              title: 'Actions Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: {
                type: 'successPage',
                title: 'Thanks',
                message: '',
                actions: [
                  { label: 'Submit another', action: 'reset' },
                  { label: 'Go home', action: 'navigate', url: '/' },
                ],
              } as never,
            },
            {
              id: 7,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { storeSubmission: true },
              fields: [
                { kind: 'standalone', name: 'message', inputType: 'long-text', required: true },
              ],
              onSuccess: {
                type: 'redirect',
                url: '/done?recId=$record.id',
              } as never,
            },
          ],
        })
        await page.goto('/forms/contact')
        await expect(page.getByLabel('Name')).toBeVisible()
      })

      await test.step('APP-FORMS-061: a successful submission replaces the form with the success screen and the row lands', async () => {
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Reg')
        await page.getByLabel('Email').fill('reg@x.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText('Thanks!')).toBeVisible()

        const leadsRow = await executeQuery(
          'SELECT count(*)::int AS n FROM leads WHERE email = $1',
          ['reg@x.example']
        )
        expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
      })

      await test.step('APP-FORMS-062: a redirect onSuccess navigates with the real ledger id interpolated', async () => {
        await page.goto('/forms/redirect-contact')
        await page.getByLabel('Name').fill('A')
        await page.getByLabel('Email').fill('redirect@x.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await page.waitForURL(/\/thanks\?id=[0-9a-f-]+/i)
        const url = page.url()
        expect(url).toMatch(/\/thanks\?id=[0-9a-f]{8}-[0-9a-f]{4}-/)
        const urlId = url.match(/\?id=([0-9a-f-]+)/i)?.[1]
        const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'redirect-contact')
        expect(ledgerRow.id).toBe(urlId)
      })

      await test.step('APP-FORMS-063: a reset onSuccess clears the form but keeps the preserved field', async () => {
        await page.goto('/forms/reset-contact')
        await page.getByLabel('Name').fill('Carol')
        await page.getByLabel('Email').fill('preserve@x.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByLabel('Name')).toHaveValue('')
        await expect(page.getByLabel('Email')).toHaveValue('preserve@x.example')

        const leadsRow = await executeQuery(
          'SELECT count(*)::int AS n FROM leads WHERE email = $1',
          ['preserve@x.example']
        )
        expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
      })

      await test.step('APP-FORMS-065: a toast onSuccess shows the message and leaves the form populated', async () => {
        await page.goto('/forms/toast-contact')
        await page.getByLabel('Name').fill('A')
        await page.getByLabel('Email').fill('t@x.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText('Saved')).toBeVisible()
        await expect(page.getByLabel('Email')).toHaveValue('t@x.example')

        const leadsRow = await executeQuery(
          'SELECT count(*)::int AS n FROM leads WHERE email = $1',
          ['t@x.example']
        )
        expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
      })

      await test.step('APP-FORMS-066: a validation failure shows the inline field errors AND the configured global message', async () => {
        await page.goto('/forms/error-contact')
        await page.getByLabel('Email').fill('bad-email')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(page.getByText(/name.*required/i)).toBeVisible()
        await expect(page.getByText(/valid email/i)).toBeVisible()
        await expect(page.getByText('Submission failed.')).toBeVisible()
      })

      await test.step('APP-FORMS-067: a successPage reset action returns an empty form after the row has landed', async () => {
        await page.goto('/forms/actions-contact')
        await page.getByLabel('Name').fill('A')
        await page.getByLabel('Email').fill('actions@x.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await page.getByRole('button', { name: 'Submit another' }).click()
        await expect(page.getByLabel('Name')).toBeVisible()
        await expect(page.getByLabel('Name')).toHaveValue('')

        const leadsRow = await executeQuery(
          'SELECT count(*)::int AS n FROM leads WHERE email = $1',
          ['actions@x.example']
        )
        expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
      })

      await test.step('APP-FORMS-068: an unresolvable $record.* on a table-less form substitutes empty and still persists the submission', async () => {
        await page.goto('/forms/feedback')
        await page.getByLabel('Message').fill('Hello')
        await page.getByRole('button', { name: /submit/i }).click()
        await page.waitForURL(/\/done\?recId=$/)

        const message = await getSubmittedDataField(executeQuery, 'feedback', 'message')
        expect(message).toBe('Hello')
      })

      await test.step('APP-FORMS-169: onSuccess.redirect.url interpolates $record.<column> from the submitted row', async () => {
        await startServerWithSchema({
          name: 'os-regression-record-column',
          tables: [
            {
              ...leadsTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: {
                type: 'redirect',
                url: '/done?email=$record.email',
              } as never,
            },
          ],
        })
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Ada')
        await page.getByLabel('Email').fill('ada@example.com')
        await page.getByRole('button', { name: /submit/i }).click()
        await page.waitForURL(/\/done\?email=/)
        expect(decodeURIComponent(page.url())).toContain('email=ada@example.com')
      })

      await test.step('APP-FORMS-064: a reset on a multi-step form rewinds to step 1 and keeps only the preserved answers', async () => {
        await startServerWithSchema({
          name: 'os-regression-multi-reset',
          tables: [
            {
              ...leadsTable,
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              layout: 'multi-step',
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              steps: [
                { id: 'one', fields: ['name'] },
                { id: 'two', fields: ['email'] },
              ],
              onSuccess: { type: 'reset', preserveFields: ['email'] },
            },
          ],
        })

        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Ada')
        await page.getByRole('button', { name: /next/i }).click()
        await page.getByLabel('Email').fill('rollup-keep@example.com')
        await page.getByRole('button', { name: /submit/i }).click()

        // Rewound to step 1 with the un-preserved answer cleared.
        await expect(page.getByLabel('Name')).toBeVisible()
        await expect(page.getByLabel('Name')).toHaveValue('')

        // The preserved answer still prefills its own (later) step, which is
        // where the server-side draft has to have been re-seeded.
        await page.getByLabel('Name').fill('Grace')
        await page.getByRole('button', { name: /next/i }).click()
        await expect(page.getByLabel('Email')).toHaveValue('rollup-keep@example.com')

        const submitted = await executeQuery(
          'SELECT count(*)::int AS n FROM leads WHERE email = $1',
          ['rollup-keep@example.com']
        )
        expect((submitted.rows[0] as { readonly n: number }).n).toBe(1)
      })

      // ── Story 1: a refused sign-up points at the answer to change

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-2: a refused sign-up points at the answer to change', async () => {
          await startServerWithSchema(workshopSignupApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO signups (name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
          )
        })

        await test.step('APP-FORMS-229: the refusal is drawn under the Email field', async () => {
          await page.goto('/forms/workshop-signup')
          await page.getByLabel('Name').fill('Ada King')
          await page.getByLabel('Email').fill('ada@analytical.example')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect(page.locator('[data-field-error="email"]')).toBeVisible()
        })

        await test.step('APP-FORMS-340: a takenMessage is shown to every submitter whose value is taken', async () => {
          await startServerWithSchema(
            climbingClubApp({ takenMessage: 'This email is already registered — sign in instead' }),
            { freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO climbers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
          )
          const taken = await request.post('/api/forms/join-the-club/submissions', {
            data: { full_name: 'Ada King', email: 'ada@analytical.example' },
          })
          expect(taken.status()).toBe(400)
          expect(((await taken.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'email', message: 'This email is already registered — sign in instead' },
          ])
        })

        await test.step('APP-FORMS-338: a visitor reads the generic refusal, a member who reads the register is told under the field', async () => {
          await startServerWithSchema(climbingClubApp(), { freshDatabase: true })
          await executeQuery(
            "INSERT INTO climbers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
          )
          const ada = { data: { full_name: 'Ada King', email: 'ada@analytical.example' } }
          const asVisitor = await request.post('/api/forms/join-the-club/submissions', ada)
          expect(asVisitor.status()).toBe(422)
          expect(await asVisitor.json()).toEqual(GENERIC_SUBMISSION_REFUSAL)
          await createAuthenticatedMember({ email: 'bruno@climbing-club.example' })
          const asReader = await request.post('/api/forms/join-the-club/submissions', ada)
          expect(asReader.status()).toBe(400)
          expect(((await asReader.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'email', message: takenHere('Email') },
          ])
        })

        await test.step('APP-FORMS-339: a value held in a field the member may not read reads the generic refusal, an admin is told under the field', async () => {
          await startServerWithSchema(volunteerRosterApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO volunteers (full_name, phone) VALUES ('Ines Duval', '+33 6 39 98 56 78')"
          )
          await createAuthenticatedMember({ email: 'tom@volunteer-roster.example' })
          const noah = { data: { full_name: 'Noah Petit', phone: '+33 6 39 98 56 78' } }
          const asMember = await request.post('/api/forms/sign-up-a-volunteer/submissions', noah)
          expect(asMember.status()).toBe(422)
          expect(await asMember.json()).toEqual(GENERIC_SUBMISSION_REFUSAL)
          await createAuthenticatedAdmin({ email: 'coordinator@volunteer-roster.example' })
          const asAdmin = await request.post('/api/forms/sign-up-a-volunteer/submissions', noah)
          expect(asAdmin.status()).toBe(400)
          expect(((await asAdmin.json()) as FieldErrorsBody).fieldErrors).toEqual([
            { name: 'phone', message: takenHere('Phone') },
          ])
        })
      }

      // ── Story 2: a mistyped address is marked on the field a screen reader lands on

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-3: a mistyped address is marked on the field a screen reader lands on', async () => {
          await startServerWithSchema(demoRequestApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-231: the Email input is marked invalid', async () => {
          await page.goto('/forms/demo-request')
          await page.getByLabel('Restaurant').fill('Le Comptoir')
          await page.getByLabel('Email').fill('nadia@lecomptoir')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true')
        })
      }

      // ── Story 3: an author saves a snippet and is told the record token to print it with, as written

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-4: an author saves a snippet and is told the record token to print it with, as written', async () => {
          await startServerWithSchema(snippetFormApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-249: the escaped token prints as written, the unescaped one filled', async () => {
          await page.goto('/forms/new-snippet')
          await page.getByLabel('Name').fill('Greeting')
          await page.getByLabel('Body').fill('Welcome aboard, glad to have you.')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect(page.locator('[data-form-success="new-snippet"] p')).toHaveText(
            'On a page bound to it, write $record.name where "Greeting" should print.'
          )
        })
      }

      // ── Story 4: an author is stopped before a form sends its visitors anywhere but a web page or this site

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-5: an author is stopped before a form sends its visitors anywhere but a web page or this site — APP-FORMS-251: a javascript redirect is refused at its field, the allowed addresses named', async () => {
          const result = await validateApp(
            thanksApp('script-redirect-app', redirectTo('javascript:alert(document.cookie)'))
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('["onSuccess"]["url"]')
          expect(result.stderr).toContain('http:// or https://')
          expect(result.stderr).toContain('a path on this site')
        })

        await test.step('APP-FORMS-252: a disguised scheme and a non-web scheme are refused', async () => {
          const results = await Promise.all(
            ['java\tscript:alert(document.cookie)', 'data:text/html,<script>alert(1)</script>'].map(
              (address) => validateApp(thanksApp('disguised-scheme-app', redirectTo(address)))
            )
          )
          results.forEach((result) => {
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('["onSuccess"]["url"]')
          })
        })

        await test.step('APP-FORMS-253: a protocol-relative address is refused with the https spelling', async () => {
          const result = await validateApp(
            thanksApp('protocol-relative-app', redirectTo('//thanks.example.org/merci'))
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('https://thanks.example.org/merci')
        })

        await test.step('APP-FORMS-254: a token cannot supply the scheme; a token in the path still validates', async () => {
          const [refused, path] = await Promise.all([
            validateApp(thanksApp('token-scheme-app', redirectTo('$record.website'))),
            validateApp(thanksApp('token-path-app', redirectTo('/done?email=$record.email'))),
          ])
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('$record.website')
          expect(path.exitCode, path.stderr).toBe(0)
        })

        await test.step('APP-FORMS-255: a success-page navigate button is held to the rule', async () => {
          const result = await validateApp(
            thanksApp('success-action-app', {
              onSuccess: {
                type: 'successPage',
                title: 'Thanks',
                actions: [
                  {
                    label: 'Back to the shop',
                    action: 'navigate',
                    url: 'javascript:history.back()',
                  },
                ],
              },
            })
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('["onSuccess"]["actions"][0]["url"]')
        })

        await test.step('APP-FORMS-256: a translated address is checked in every language', async () => {
          const result = await validateApp(
            thanksApp('translated-redirect-app', redirectTo('$t:thanksPage'), {
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
                ],
                translations: {
                  en: { thanksPage: '/en/thanks' },
                  fr: { thanksPage: 'javascript:alert(document.cookie)' },
                },
              },
            })
          )
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('thanksPage')
        })

        await test.step('APP-FORMS-257: a script redirect does not boot; an https thank-you page receives the visitor', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'script-redirect-boot-app',
                tables: [leadsTable],
                forms: [
                  {
                    id: 1,
                    name: 'contact',
                    title: 'Contact',
                    submitTo: { table: 'leads' },
                    fields: [
                      { kind: 'table-field', column: 'name', required: true },
                      { kind: 'table-field', column: 'email', required: true },
                    ],
                    onSuccess: {
                      type: 'redirect',
                      url: 'javascript:alert(document.cookie)',
                    },
                  },
                ],
              },
              { freshDatabase: true }
            )
          ).rejects.toThrow(/javascript:alert\(document\.cookie\)/)

          await page.route('https://thanks.example.org/**', (route) =>
            route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: '<!doctype html><html lang="en"><title>Thank you</title><h1>Thank you for writing</h1></html>',
            })
          )
          await startServerWithSchema({
            name: 'external-thanks-app',
            tables: [
              {
                ...leadsTable,
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [
                  { kind: 'table-field', column: 'name', required: true },
                  { kind: 'table-field', column: 'email', required: true },
                ],
                onSuccess: {
                  type: 'redirect',
                  url: 'https://thanks.example.org/merci?ref=$submission.id',
                },
              },
            ],
          })
          await page.goto('/forms/contact')
          await page.getByLabel('Name').fill('Léa Martin')
          await page.getByLabel('Email').fill('lea.martin@example.org')
          await page.getByRole('button', { name: /submit/i }).click()
          await page.waitForURL(/^https:\/\/thanks\.example\.org\/merci\?ref=[0-9a-f-]{36}$/i)
          const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'contact')
          expect(page.url()).toBe(`https://thanks.example.org/merci?ref=${ledgerRow.id}`)
        })
      }

      // ── Story 5: a visitor is thanked by the name she typed, shown as text

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-6: a visitor is thanked by the name she typed, shown as text', async () => {
          await startServerWithSchema(workshopForm, { freshDatabase: true })
        })

        await test.step('APP-FORMS-284: $form.<field> fills the success page, as text, and an unknown field prints nothing', async () => {
          await page.goto('/forms/workshop')
          await page.getByLabel('First name').fill('Margaux <b>B.</b>')
          await page.getByLabel('Email').fill('margaux@reliure.example')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(
            page.getByText('Thank you, Margaux <b>B.</b>', { exact: true })
          ).toBeVisible()
          await expect(
            page.getByText('We will write to margaux@reliure.example.', { exact: true })
          ).toBeVisible()
          await expect(page.getByText('$form.', { exact: false })).toHaveCount(0)
        })
      }

      {
        await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-7: a hosted form tells its visitor in the page notice region — APP-FORMS-311: success and refusal toasts are page notices', async () => {
          await startServerWithSchema(noticeFormApp, { freshDatabase: true })
          await page.goto('/forms/callback')
          await page.locator('[name="name"]').fill('Margaux Blanc')
          await page.locator('[name="email"]').fill('margaux@reliure.example')
          await page.locator('form button[type="submit"]').click()
          await expect(
            page.locator('[data-sonner-toaster] [data-toast]', { hasText: 'We will call you back' })
          ).toBeVisible()
        })
      }

      await test.step('APP-FORMS-652: a sending answered busy keeps every answer, says the wait in the page’s language, focuses Send, and a resend stores once', async () => {
        await startServerWithSchema(
          { ...noticeFormApp, languages: NOTICE_FORM_LANGUAGES },
          { freshDatabase: true }
        )
        await page.goto('/forms/callback?lang=fr')
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
        const submissions = /\/api\/forms\/callback\/submissions(\?|$)/
        const busySends = { count: 0 }
        await page.route(submissions, (route) => {
          busySends.count += 1
          return route.fulfill({
            status: 503,
            headers: { 'Retry-After': '7', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              success: false,
              error: 'busy',
              message: 'This app is busy right now; try again in 7 seconds',
              code: 'SERVICE_UNAVAILABLE',
            }),
          })
        })
        await page.locator('[name="name"]').fill('Élodie Garnier')
        await page.locator('[name="email"]').fill('elodie@atelier-garnier.example')
        const send = page.locator('form button[type="submit"]')
        await send.click()
        await expect.poll(() => busySends.count).toBe(1)
        await expect(
          page.locator('[data-sonner-toaster] [data-toast]', { hasText: /Réessayez dans 7 s/ })
        ).toBeVisible()
        await expect(page.locator('[name="name"]')).toHaveValue('Élodie Garnier')
        await expect(page.locator('[name="email"]')).toHaveValue('elodie@atelier-garnier.example')
        await expect(send).toBeFocused()
        await page.unroute(submissions)
        await send.click()
        await expect(
          page.locator('[data-sonner-toaster] [data-toast]', { hasText: 'We will call you back' })
        ).toBeVisible()
        const stored = (await executeQuery(
          "SELECT count(*)::int AS n FROM leads WHERE email = 'elodie@atelier-garnier.example'"
        )) as { rows: Array<{ n: number }> }
        expect(stored.rows[0]?.n).toBe(1)
      })

      await test.step('APP-FORMS-653: a busy wait is written "N s", at least 1 and at most 60, a date read as 60', async () => {
        const submissions = /\/api\/forms\/callback\/submissions(\?|$)/
        const notice = page.locator('[data-sonner-toaster] [data-toast]')
        const answerBusy = async (retryAfter: string): Promise<void> => {
          await page.unroute(submissions)
          await page.route(submissions, (route) =>
            route.fulfill({
              status: 503,
              headers: { 'Retry-After': retryAfter, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                success: false,
                error: 'busy',
                message: 'This app is busy right now; try again in a moment',
                code: 'SERVICE_UNAVAILABLE',
              }),
            })
          )
        }
        const sendAs = async (name: string, email: string): Promise<void> => {
          await page.locator('[name="name"]').fill(name)
          await page.locator('[name="email"]').fill(email)
          await page.locator('form button[type="submit"]').click()
        }
        await page.goto('/forms/callback?lang=fr')
        await answerBusy('1')
        await sendAs('Élodie Garnier', 'elodie@atelier-garnier.example')
        await expect(notice.filter({ hasText: 'Réessayez dans 1 s.' })).toBeVisible()
        await expect(notice.filter({ hasText: /secondes?/ })).toHaveCount(0)
        await page.goto('/forms/callback')
        await answerBusy('1')
        await sendAs('Margaux Blanc', 'margaux@reliure.example')
        await expect(notice.filter({ hasText: 'Try again in 1 s.' })).toBeVisible()
        await expect(notice.filter({ hasText: /seconds?/ })).toHaveCount(0)
        await page.goto('/forms/callback')
        await answerBusy('3600')
        await sendAs('Margaux Blanc', 'margaux@reliure.example')
        await expect(notice.filter({ hasText: 'Try again in 60 s.' })).toBeVisible()
        await page.goto('/forms/callback')
        await answerBusy('Wed, 09 Dec 2026 10:00:00 GMT')
        await sendAs('Margaux Blanc', 'margaux@reliure.example')
        await expect(notice.filter({ hasText: 'Try again in 60 s.' })).toBeVisible()
        await expect(notice.filter({ hasText: 'Try again in 1 s.' })).toHaveCount(0)
        await page.unroute(submissions)
      })

      await test.step('APP-FORMS-315: a second toast, a toast beside a reset message, and close beside a success page are refused', async () => {
        await expect(
          startServerWithSchema(
            thanksApp('double-toast-app', {
              onSuccess: { type: 'toast', message: 'Sent', toast: { message: 'Sent again' } },
            }),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/toast/)
        await expect(
          startServerWithSchema(
            thanksApp('double-reset-app', {
              onSuccess: { type: 'reset', message: 'Cleared', toast: { message: 'Added' } },
            }),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/reset 'message' and a 'toast'/)
        await expect(
          startServerWithSchema(
            thanksApp('closing-page-app', {
              onSuccess: { type: 'successPage', title: 'Thank you', close: true },
            }),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/'close: true' and type 'successPage'/)
      })

      await test.step('APP-FORMS-ONSUCCESS-AND-ONERROR-REGRESSION-8 + APP-FORMS-312: the toast shows, then the redirect leaves for another site', async () => {
        await startServerWithSchema(offSiteRedirectApp, { freshDatabase: true })
        await answerBookingSite(page)
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Margaux Blanc')
        await page.getByLabel('Email').fill('margaux@reliure.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expect(
          page.locator('[data-sonner-toaster] [data-toast]', { hasText: 'Request received' })
        ).toBeVisible()
        await expect(page).toHaveURL(/\/forms\/contact/)
        await expect(page).toHaveURL(BINDERY_BOOKING_URL, { timeout: 10_000 })
      })

      await test.step('APP-FORMS-642: a redirect within the site leaves at once, its toast on the landing page', async () => {
        await startServerWithSchema(confirmedRedirectApp, { freshDatabase: true })
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Margaux Blanc')
        await page.getByLabel('Email').fill('margaux@reliure.example')
        const accepted = page.waitForResponse(
          (response) => response.url().includes('/api/forms/contact/submissions') && response.ok()
        )
        await page.getByRole('button', { name: /submit/i }).click()
        await accepted
        const acceptedAt = Date.now()
        await expect(page).toHaveURL('/thanks')
        expect(Date.now() - acceptedAt).toBeLessThan(1500)
        await expect(page.locator('[data-toast]', { hasText: 'Request received' })).toBeVisible()
      })

      await test.step('APP-FORMS-643: delaySeconds on a redirect is refused', async () => {
        await expectValidateRefuses(
          thanksApp('delayed-redirect-app', {
            onSuccess: { type: 'redirect', url: '/thanks', delaySeconds: 3 },
          }),
          ['`delaySeconds` has been removed']
        )
      })

      await test.step('APP-FORMS-313: a form writing no table closes its dialog when asked', async () => {
        await startServerWithSchema(feedbackDialogApp, { freshDatabase: true })
        await page.goto('/studio')
        await page.locator('#open-feedback').click()
        const dialog = page.getByRole('dialog', { name: 'Leave a note' })
        await dialog.getByLabel('Note').fill('The east wall needs a second coat.')
        await dialog.getByRole('button', { name: 'Send the note' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Note sent' })).toBeVisible()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-FORMS-314: an add-another dialog stays open, cleared, the supplier kept', async () => {
        await startServerWithSchema(pantryDialogApp, { freshDatabase: true })
        await page.goto('/pantry')
        await page.locator('#open-add-ingredient').click()
        const dialog = page.getByRole('dialog', { name: 'Add an ingredient' })
        await dialog.getByLabel('Name').fill('Smoked paprika')
        await dialog.getByLabel('Supplier').fill('Épicerie Roux')
        await dialog.getByRole('button', { name: 'Add the ingredient' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Ingredient added' })).toBeVisible()
        await expect
          .poll(async () => (await executeQuery('SELECT name FROM ingredients')).rows)
          .toEqual([{ name: 'Smoked paprika' }])
        await expect(dialog).toBeVisible()
        await expect(dialog.getByLabel('Name')).toHaveValue('')
        await expect(dialog.getByLabel('Supplier')).toHaveValue('Épicerie Roux')
      })

      await test.step('APP-FORMS-316: the toast follows the redirect to the thank-you page, once', async () => {
        await startServerWithSchema(confirmedRedirectApp, { freshDatabase: true })
        await page.goto('/forms/contact')
        await page.getByLabel('Name').fill('Margaux Blanc')
        await page.getByLabel('Email').fill('margaux@reliure.example')
        await page.getByRole('button', { name: /submit/i }).click()
        await expectToastFollowsTheRedirect(page)
      })

      await test.step('APP-FORMS-408: a redirect with no delay beside a toast shows the toast once on the page it lands on, the form own page included', async () => {
        await startServerWithSchema(instantRedirectApp as never, { freshDatabase: true })
        await expectInstantRedirectToastsLand(page)
      })

      // ── Story: the journal sign-up names a taken value by its label

      await test.step('APP-FORMS-375: a taken value is named by its label under its field, and the column appears nowhere', async () => {
        await startServerWithSchema(studioJournalApp(journalSuccessPage), { freshDatabase: true })
        await executeQuery(
          "INSERT INTO subscribers (email, slug) VALUES ('ada@analytical.example', 'ada-lovelace')"
        )
        const taken = await request.post('/api/forms/join/submissions?surface=embed&lang=en-US', {
          data: { email: 'ada.king@analytical.example', slug: 'ada-lovelace' },
        })
        expect(taken.status()).toBe(400)
        expect(((await taken.json()) as JournalFieldErrors).fieldErrors).toEqual([
          { name: 'slug', message: 'Address is already in use' },
        ])
        await page.goto('/journal')
        await page.getByLabel('Email').fill('ada.king@analytical.example')
        await page.getByLabel('Address').fill('ada-lovelace')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.locator('[data-field-error="slug"]')).toHaveText(
          'Address is already in use'
        )
        await expect(page.getByLabel('Address')).toHaveAttribute('aria-invalid', 'true')
        await expect(page.locator('body')).not.toContainText(/\bslug\b/)
      })

      await test.step('APP-FORMS-378: the success block is a status message and its heading takes focus', async () => {
        await page.goto('/journal')
        await page.getByLabel('Email').fill('katherine@johnson.example')
        await page.getByLabel('Email').press('Enter')
        const block = page.locator('[data-form-success="join"]')
        await expect(block).toHaveAttribute('role', 'status')
        const heading = block.getByRole('heading', { name: 'You are on the list' })
        await expect(heading).toBeFocused()
        await expect(heading).toHaveAttribute('tabindex', '-1')
      })

      await test.step('APP-FORMS-379: the first action of the success page is the next Tab stop', async () => {
        await startServerWithSchema(
          studioJournalApp({
            ...journalSuccessPage,
            actions: [
              { label: 'Sign up a colleague', action: 'reset' as const },
              { label: 'Back to the studio', action: 'navigate' as const, url: '/journal' },
            ],
          }),
          { freshDatabase: true }
        )
        await page.goto('/journal')
        await page.getByLabel('Email').fill('dorothy@vaughan.example')
        await page.getByLabel('Email').press('Enter')
        await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(page.getByRole('button', { name: 'Sign up a colleague' })).toBeFocused()
      })

      // ── Story: the journal sign-up works in a browser that runs no scripts
      {
        await test.step('APP-FORMS-376, 377: boot the journal sign-up', async () => {
          await startServerWithSchema(studioJournalApp(journalSuccessPage), { freshDatabase: true })
          await page.goto('/journal')
        })

        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        const still = await noScript.newPage()

        await test.step('APP-FORMS-376: a success posted with JavaScript off lands back on its page with the success page in place of the form', async () => {
          await still.goto('/journal')
          await still.getByLabel('Email').fill('grace@hopper.example')
          await still.getByRole('button', { name: 'Submit' }).click()
          await expect(still).toHaveURL(/\/journal(\?|$)/)
          await expect(still.getByRole('heading', { name: 'You are on the list' })).toBeVisible()
          await expect(still.getByLabel('Email')).toHaveCount(0)
        })

        await test.step('APP-FORMS-377: a refused one posted with JavaScript off answers 400 with its page, the refused field marked', async () => {
          await executeQuery("UPDATE subscribers SET slug = 'grace-hopper'")
          await still.goto('/journal')
          await still.getByLabel('Email').fill('g.hopper@navy.example')
          await still.getByLabel('Address').fill('grace-hopper')
          const answer = still.waitForResponse(
            (r) =>
              r.url().includes('/api/forms/join/submissions') && r.request().method() === 'POST'
          )
          await still.getByRole('button', { name: 'Submit' }).click()
          expect((await answer).status()).toBe(400)
          await expect(still.getByText('Notes from the studio, monthly.')).toBeVisible()
          const address = still.getByLabel('Address')
          await expect(address).toHaveAttribute('aria-invalid', 'true')
          await expect(address).toHaveAccessibleDescription(/Address is already in use/)
          await expect(still.getByLabel('Email')).not.toHaveAttribute('aria-invalid', 'true')
          await noScript.close()
        })
      }
    }
  )

  // A submission the database refuses (APP-FORMS-229). Validation errors the
  // runtime or the schema catch are drawn under their field (APP-FORMS-066); a refusal
  // only the database can make — a value already on file in a unique column — is drawn
  // under its field too, so the visitor knows which answer to change.
  const signupsTable = {
    id: 1,
    name: 'signups',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
      { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
    ],
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
  }

  const workshopSignupApp = {
    name: 'workshop-signup-app',
    tables: [signupsTable],
    forms: [
      {
        id: 1,
        name: 'workshop-signup',
        title: 'Sign up for the workshop',
        submitTo: { table: 'signups' },
        fields: [
          { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        ],
      },
    ],
  }

  test(
    'APP-FORMS-229: a submission the database refuses shows its error under the field it refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the workshop sign-up form; ada@analytical.example already signed up
      await startServerWithSchema(workshopSignupApp)
      await executeQuery(
        "INSERT INTO signups (name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
      )

      // WHEN: someone signs up again with the same address
      await page.goto('/forms/workshop-signup')
      await page.getByLabel('Name').fill('Ada King')
      await page.getByLabel('Email').fill('ada@analytical.example')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the page says why, under the Email field — the answer to change
      const fieldError = page.locator('[data-field-error="email"]')
      await expect(fieldError).toBeVisible()
      await expect(fieldError).not.toBeEmpty()

      // AND: the Name field carries no error, and nothing was written
      await expect(page.locator('[data-field-error="name"]')).toHaveCount(0)
      const rows = await executeQuery(
        "SELECT name FROM signups WHERE email = 'ada@analytical.example'"
      )
      expect(rows.rows).toEqual([{ name: 'Ada Lovelace' }])
    }
  )

  // A value already taken is named under its field only to a submitter who
  // may read the record holding it (APP-FORMS-338..340, DEC-680 amendment).
  // The rule: a submitter who may read that record keeps the
  // field-level message; anyone else reads the form's generic refusal, which
  // names no field; an author who wants every submitter told writes the
  // field's `takenMessage`. APP-FORMS-229 keeps its message: an app with no
  // `auth` has no signed-in visitors and keeps every table open.

  /** What a form answers a submission it could not store, for a reason it names no field for. */
  const GENERIC_SUBMISSION_REFUSAL = {
    error: 'submission_invalid',
    message: 'The submission could not be stored.',
  }

  type FieldErrorsBody = {
    readonly error?: string
    readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
  }

  /**
   * A climbing club with sign-in: members read the register, a visitor who is
   * not signed in reads none of it, and anyone may join through the form.
   */
  const climbingClubApp = (emailField: Record<string, unknown> = {}) => ({
    name: 'climbing-club',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'climbers',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'join-the-club',
        title: 'Join the club',
        submitTo: { table: 'climbers' },
        fields: [
          { kind: 'table-field' as const, column: 'full_name', label: 'Name', required: true },
          {
            kind: 'table-field' as const,
            column: 'email',
            label: 'Email',
            required: true,
            ...emailField,
          },
        ],
      },
    ],
  })

  test(
    'APP-FORMS-338: a visitor who is not signed in, sending a value a record she may not read already holds, reads the generic refusal and no field is named, while a member who reads the register is told under the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the climbing club, with Ada Lovelace already on its register
      await startServerWithSchema(climbingClubApp())
      await executeQuery(
        "INSERT INTO climbers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
      )

      // WHEN (control): a visitor who is not signed in sends a malformed address
      const malformed = await request.post('/api/forms/join-the-club/submissions', {
        data: { full_name: 'Ada King', email: 'ada.analytical' },
      })

      // THEN (control): the form still names the field it refused — field
      // errors reach her
      expect(malformed.status()).toBe(400)
      expect(((await malformed.json()) as FieldErrorsBody).fieldErrors?.map((e) => e.name)).toEqual(
        ['email']
      )

      // WHEN: she sends Ada's address, held by a record she may not read
      const taken = await request.post('/api/forms/join-the-club/submissions', {
        data: { full_name: 'Ada King', email: 'ada@analytical.example' },
      })

      // THEN: the generic refusal, which names no field and says nothing of the value
      expect(taken.status()).toBe(422)
      const body = await taken.json()
      expect(body).toEqual(GENERIC_SUBMISSION_REFUSAL)
      expect(JSON.stringify(body)).not.toMatch(/email|already|unique|in use/i)

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT full_name FROM climbers ORDER BY full_name')
      expect(rows).toEqual([{ full_name: 'Ada Lovelace' }])

      // WHEN (control): Bruno, a member who reads the register, sends the same address
      await createAuthenticatedMember({ email: 'bruno@climbing-club.example' })
      const asReader = await request.post('/api/forms/join-the-club/submissions', {
        data: { full_name: 'Ada King', email: 'ada@analytical.example' },
      })

      // THEN (control): he is told under the Email field
      expect(asReader.status()).toBe(400)
      expect(((await asReader.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'email', message: takenHere('Email') },
      ])
    }
  )

  /**
   * A volunteer roster: members sign volunteers up and read the roster, but
   * only an admin reads a volunteer's phone number, which no two may share.
   */
  const volunteerRosterApp = {
    name: 'volunteer-roster',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'volunteers',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'phone', type: 'single-line-text' as const, required: true, unique: true },
        ],
        permissions: {
          read: 'authenticated' as const,
          create: 'authenticated' as const,
          fields: [{ field: 'phone', read: ['admin'], write: ['member', 'admin'] }],
        },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'sign-up-a-volunteer',
        title: 'Sign up a volunteer',
        submitTo: { table: 'volunteers' },
        fields: [
          { kind: 'table-field' as const, column: 'full_name', label: 'Name', required: true },
          { kind: 'table-field' as const, column: 'phone', label: 'Phone', required: true },
        ],
      },
    ],
  }

  test(
    'APP-FORMS-339: a member sending a value held in a field she may not read reads the generic refusal and no field is named, while an admin, who reads it, is told under the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the roster, where Ines Duval's phone number is on file
      await startServerWithSchema(volunteerRosterApp)
      await executeQuery(
        "INSERT INTO volunteers (full_name, phone) VALUES ('Ines Duval', '+33 6 39 98 56 78')"
      )

      // WHEN: Tom, a member who may write a phone number but not read one,
      // signs up a volunteer with Ines's number
      await createAuthenticatedMember({ email: 'tom@volunteer-roster.example' })
      const taken = await request.post('/api/forms/sign-up-a-volunteer/submissions', {
        data: { full_name: 'Noah Petit', phone: '+33 6 39 98 56 78' },
      })

      // THEN: the generic refusal, naming no field
      expect(taken.status()).toBe(422)
      const body = await taken.json()
      expect(body).toEqual(GENERIC_SUBMISSION_REFUSAL)
      expect(JSON.stringify(body)).not.toMatch(/phone|already|unique|in use/i)

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT full_name FROM volunteers ORDER BY full_name')
      expect(rows).toEqual([{ full_name: 'Ines Duval' }])

      // WHEN (control): an admin, who reads phone numbers, sends the same number
      await createAuthenticatedAdmin({ email: 'coordinator@volunteer-roster.example' })
      const asReader = await request.post('/api/forms/sign-up-a-volunteer/submissions', {
        data: { full_name: 'Noah Petit', phone: '+33 6 39 98 56 78' },
      })

      // THEN (control): she is told under the Phone field
      expect(asReader.status()).toBe(400)
      expect(((await asReader.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'phone', message: takenHere('Phone') },
      ])
    }
  )

  test(
    'APP-FORMS-340: a field whose author wrote a takenMessage shows it to every submitter whose value is taken, a visitor who is not signed in included, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the climbing club, whose author chose to tell anyone an address is registered
      await startServerWithSchema(
        climbingClubApp({ takenMessage: 'This email is already registered — sign in instead' })
      )
      await executeQuery(
        "INSERT INTO climbers (full_name, email) VALUES ('Ada Lovelace', 'ada@analytical.example')"
      )

      // WHEN (control): a visitor who is not signed in joins with a free address
      const free = await request.post('/api/forms/join-the-club/submissions', {
        data: { full_name: 'Grace Hopper', email: 'grace@cobol.example' },
      })

      // THEN (control): she joins
      expect(free.status()).toBe(201)

      // WHEN: another visitor joins with Ada's address
      const taken = await request.post('/api/forms/join-the-club/submissions', {
        data: { full_name: 'Ada King', email: 'ada@analytical.example' },
      })

      // THEN: the author's message, under the Email field
      expect(taken.status()).toBe(400)
      expect(((await taken.json()) as FieldErrorsBody).fieldErrors).toEqual([
        { name: 'email', message: 'This email is already registered — sign in instead' },
      ])

      // AND: Ada's address is stored once
      const { rows } = await executeQuery('SELECT full_name FROM climbers ORDER BY full_name')
      expect(rows).toEqual([{ full_name: 'Ada Lovelace' }, { full_name: 'Grace Hopper' }])
    }
  )

  // A refused answer is marked on its input (APP-FORMS-231). An address with no domain
  // passes the browser's own check and the server refuses it: the page prints the
  // reason under the field, marks the input invalid so a screen reader announces it,
  // and names the field by the label "Email" the visitor reads, never by its column
  // (`contact_email`).
  const demoRequestApp = {
    name: 'tablee',
    tables: [
      {
        id: 1,
        name: 'demo_requests',
        fields: [
          { id: 1, name: 'restaurant', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'contact_email', type: 'email' as const, required: true },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'demo-request',
        title: 'Book a 20-minute demo',
        submitTo: { table: 'demo_requests' },
        fields: [
          {
            kind: 'table-field' as const,
            column: 'restaurant',
            label: 'Restaurant',
            required: true,
          },
          { kind: 'table-field' as const, column: 'contact_email', label: 'Email', required: true },
        ],
      },
    ],
  }

  test(
    'APP-FORMS-231: a field the server refuses is marked invalid, described by its error, which names it by its label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the demo request form
      await startServerWithSchema(demoRequestApp)

      // WHEN: a visitor sends an address with no domain — the browser accepts
      // it, the server does not
      await page.goto('/forms/demo-request')
      await page.getByLabel('Restaurant').fill('Le Comptoir')
      await page.getByLabel('Email').fill('nadia@lecomptoir')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the reason is drawn under the Email field (positive control)
      const fieldError = page.locator('[data-field-error="contact_email"]')
      await expect(fieldError).toBeVisible()

      // AND: the input itself is marked invalid, and points at that reason
      const email = page.getByLabel('Email')
      await expect(email).toHaveAttribute('aria-invalid', 'true')
      const describedBy = (await email.getAttribute('aria-describedby')) ?? ''
      const errorId = (await fieldError.getAttribute('id')) ?? ''
      expect(errorId).not.toBe('')
      expect(describedBy.split(/\s+/)).toContain(errorId)

      // AND: the reason names the field as the visitor reads it, not its column
      await expect(fieldError).toContainText('Email')
      await expect(fieldError).not.toContainText('contact_email')

      // AND: the field that was accepted is not marked, and nothing was written
      await expect(page.getByLabel('Restaurant')).not.toHaveAttribute('aria-invalid', 'true')
      const rows = await executeQuery('SELECT count(*)::int AS n FROM demo_requests')
      expect((rows.rows[0] as { readonly n: number }).n).toBe(0)
    }
  )

  // An escaped token in a success message is printed as written (APP-FORMS-249).
  // A backslash directly before a record token prints the token itself,
  // without the backslash, wherever a record fills the text (DEC-241).
  // The snippet form below thanks its author and tells them the token a page writes to
  // print the snippet they just saved.
  const snippetFormApp = {
    name: 'form-success-escaped-token-app',
    tables: [
      {
        id: 1,
        name: 'snippets',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'body', type: 'long-text' as const, required: true },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'new-snippet',
        title: 'New snippet',
        submitTo: { table: 'snippets' },
        fields: [
          { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
          { kind: 'table-field' as const, column: 'body', label: 'Body', required: true },
        ],
        onSuccess: {
          type: 'successPage' as const,
          title: 'Saved $record.name',
          message: 'On a page bound to it, write \\$record.name where "$record.name" should print.',
        },
      },
    ],
  }

  test(
    'APP-FORMS-249: an escaped record token in a success message is printed as the token itself, while an unescaped token beside it is filled',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a snippet form whose success page names the saved snippet and
      // quotes, escaped, the token a page writes to print it
      await startServerWithSchema(snippetFormApp)

      // WHEN: an author saves a snippet called Greeting
      await page.goto('/forms/new-snippet')
      await page.getByLabel('Name').fill('Greeting')
      await page.getByLabel('Body').fill('Welcome aboard, glad to have you.')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the success page is drawn with the unescaped tokens filled
      // (positive control: the message was substituted)
      await expect(page.getByRole('heading', { name: 'Saved Greeting' })).toBeVisible()
      const message = page.locator('[data-form-success="new-snippet"] p')

      // AND: the escaped token prints as the token itself — no backslash, no
      // value.
      await expect(message).toHaveText(
        'On a page bound to it, write $record.name where "Greeting" should print.'
      )
    }
  )

  test(
    'APP-FORMS-251: a redirect address that runs a script is refused by validate, which names the field and the addresses a form may send a visitor to',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a contact form whose redirect address is a `javascript:` URL
      const app = thanksApp('script-redirect-app', redirectTo('javascript:alert(document.cookie)'))

      // WHEN: the author validates the config
      const result = await validateApp(app)

      // THEN: the config is refused, at the field that carries the address
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('Validation failed')
      expect(result.stderr).toContain('["onSuccess"]["url"]')
      // AND: the message quotes the address and says what an address may be
      expect(result.stderr).toContain('javascript:alert(document.cookie)')
      expect(result.stderr).toContain('http:// or https://')
      expect(result.stderr).toContain('a path on this site')
    }
  )

  test(
    'APP-FORMS-252: a scheme disguised by its case, a leading space or a control character, and every scheme other than http and https, are refused the same way',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: the spellings a browser still reads as a scheme once it has
      // folded the case and dropped leading spaces and tabs, and the schemes
      // that are not a web page (a data document, a script, a local file, a
      // mail client)
      const addresses = [
        'JaVaScRiPt:alert(document.cookie)',
        '  javascript:alert(document.cookie)',
        'java\tscript:alert(document.cookie)',
        '\u0001javascript:alert(document.cookie)',
        'data:text/html,<script>alert(document.cookie)</script>',
        'vbscript:msgbox(document.cookie)',
        'file:///etc/passwd',
        'mailto:hello@example.org',
      ]

      // WHEN: each is validated as a redirect address
      const results = await Promise.all(
        addresses.map((address) =>
          validateApp(thanksApp('disguised-scheme-app', redirectTo(address)))
        )
      )

      // THEN: every one is refused at the redirect address
      results.forEach((result, index) => {
        const address = JSON.stringify(addresses[index])
        expect(result.exitCode, address).toBe(1)
        expect(result.stderr, address).toContain('["onSuccess"]["url"]')
      })
    }
  )

  test(
    'APP-FORMS-253: an address starting with two slashes leaves the site without naming its scheme, and is refused with the https address to write instead',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a protocol-relative address, and the backslash spelling a
      // browser reads the same way
      const protocolRelative = thanksApp(
        'protocol-relative-app',
        redirectTo('//thanks.example.org/merci')
      )
      const backslashed = thanksApp('backslash-app', redirectTo('/\\thanks.example.org/merci'))

      // WHEN: each is validated
      const [first, second] = await Promise.all([
        validateApp(protocolRelative),
        validateApp(backslashed),
      ])

      // THEN: both are refused at the redirect address
      expect(first.exitCode).toBe(1)
      expect(first.stderr).toContain('["onSuccess"]["url"]')
      // AND: the author is shown the address to write instead
      expect(first.stderr).toContain('https://thanks.example.org/merci')
      expect(second.exitCode).toBe(1)
      expect(second.stderr).toContain('["onSuccess"]["url"]')
    }
  )

  test(
    'APP-FORMS-254: a template variable cannot supply the scheme, while an address whose path or query it fills still validates',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: an address that is nothing but a submitted value — a visitor
      // who types `javascript:…` in the website field decides where the next
      // visitor's browser goes
      const tokenScheme = thanksApp('token-scheme-app', redirectTo('$record.website'))
      // AND: the two shapes the rule must keep: a path filled from the row,
      // and an external https address filled from the ledger
      const tokenPath = thanksApp('token-path-app', redirectTo('/done?email=$record.email'))
      const tokenQuery = thanksApp(
        'token-query-app',
        redirectTo('https://partners.example.org/merci?ref=$submission.id')
      )

      // WHEN: the three configs are validated
      const [refused, path, external] = await Promise.all([
        validateApp(tokenScheme),
        validateApp(tokenPath),
        validateApp(tokenQuery),
      ])

      // THEN: the token-only address is refused, quoted back
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('["onSuccess"]["url"]')
      expect(refused.stderr).toContain('$record.website')
      // AND: the path and the external address validate (the rule does not
      // overreach onto tokens it has no reason to fear)
      expect(path.exitCode, path.stderr).toBe(0)
      expect(external.exitCode, external.stderr).toBe(0)
    }
  )

  test(
    "APP-FORMS-255: a success page's navigate buttons, its link button and a closed form's link are held to the same rule",
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: the three other places a form names an address for its visitor
      const navigateAction = thanksApp('success-action-app', {
        onSuccess: {
          type: 'successPage',
          title: 'Thanks',
          actions: [
            { label: 'Back to the shop', action: 'navigate', url: 'javascript:history.back()' },
          ],
        },
      })
      const linkButton = thanksApp('success-button-app', {
        onSuccess: {
          type: 'successPage',
          title: 'Thanks',
          buttonLabel: 'Home',
          buttonHref: 'data:text/html,<script>alert(document.cookie)</script>',
        },
      })
      const closedLink = thanksApp('closed-link-app', {
        availability: {
          closesAt: '2020-01-01T00:00:00Z',
          closedPage: {
            title: 'Registrations are closed',
            cta: { label: 'Write to us', href: 'vbscript:msgbox(document.cookie)' },
          },
        },
      })

      // WHEN: each is validated
      const [action, button, closed] = await Promise.all([
        validateApp(navigateAction),
        validateApp(linkButton),
        validateApp(closedLink),
      ])

      // THEN: each is refused at its own field
      expect(action.exitCode).toBe(1)
      expect(action.stderr).toContain('["onSuccess"]["actions"][0]["url"]')
      expect(button.exitCode).toBe(1)
      expect(button.stderr).toContain('["onSuccess"]["buttonHref"]')
      expect(closed.exitCode).toBe(1)
      expect(closed.stderr).toContain('["availability"]["closedPage"]["cta"]["href"]')
    }
  )

  test(
    'APP-FORMS-256: a translated address is held to the rule in every language, and the refusal names the key and the language',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a redirect address given as a `$t:` key, translated per language
      // WHEN: the French translation is a script, and — as a control — a path
      const [script, path] = await Promise.all([
        validateApp(translatedThanksApp('javascript:alert(document.cookie)')),
        validateApp(translatedThanksApp('/fr/merci')),
      ])

      // THEN: the script is refused, naming the key, the language and the value
      expect(script.exitCode).toBe(1)
      expect(script.stderr).toContain('thanksPage')
      expect(script.stderr).toContain('fr')
      expect(script.stderr).toContain('javascript:alert(document.cookie)')
      // AND: the same key translated to paths validates
      expect(path.exitCode, path.stderr).toBe(0)
    }
  )

  test(
    'APP-FORMS-257: a server refuses to start on a script redirect, and a form still sends its visitor to an https thank-you page on another site',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a config whose redirect runs a script
      // WHEN: the server boots on it
      // THEN: it refuses to start, quoting the address
      await expect(
        startServerWithSchema({
          name: 'script-redirect-boot-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: {
                type: 'redirect',
                url: 'javascript:alert(document.cookie)',
              },
            },
          ],
        })
      ).rejects.toThrow(/javascript:alert\(document\.cookie\)/)

      // GIVEN: a form whose thank-you page lives on a partner site
      await page.route('https://thanks.example.org/**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html lang="en"><title>Thank you</title><h1>Thank you for writing</h1></html>',
        })
      )
      await startServerWithSchema({
        name: 'external-thanks-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: {
              type: 'redirect',
              url: 'https://thanks.example.org/merci?ref=$submission.id',
            },
          },
        ],
      })

      // WHEN: a visitor sends the form
      await page.goto('/forms/contact')
      await page.getByLabel('Name').fill('Léa Martin')
      await page.getByLabel('Email').fill('lea.martin@example.org')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the visitor lands on the partner's page, carrying the ledger id
      await page.waitForURL(/^https:\/\/thanks\.example\.org\/merci\?ref=[0-9a-f-]{36}$/i)
      await expect(page.getByRole('heading', { name: 'Thank you for writing' })).toBeVisible()
      const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(page.url()).toBe(`https://thanks.example.org/merci?ref=${ledgerRow.id}`)
    }
  )
})

/**
 * `$form.<field>` in a success page
 *
 * User Story: US-FORMS-ONSUCCESS-AND-ONERROR
 * Source: src/domain/models/app/forms/ (`onSuccess.type: successPage`)
 *
 * `$record.<column>` reaches only the columns a submission wrote to its bound
 * table. `$form.<field>` reads what the visitor typed into ANY field of the
 * form, standalone fields included, so a form that stores nothing in a table
 * can still thank the visitor by name. The value is printed as text: markup a
 * visitor types is shown, never run.
 */

const workshopForm = {
  name: 'atelier-reliure',
  forms: [
    {
      id: 1,
      name: 'workshop',
      title: 'Book a bookbinding workshop',
      submitTo: { storeSubmission: true },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'first_name',
          label: 'First name',
          inputType: 'short-text' as const,
          required: true,
        },
        {
          kind: 'standalone' as const,
          name: 'email',
          label: 'Email',
          inputType: 'email' as const,
          required: true,
        },
      ],
      onSuccess: {
        type: 'successPage' as const,
        title: 'Thank you, $form.first_name',
        message: 'We will write to $form.email.$form.nickname',
      },
    },
  ],
}

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: form values on the success page', () => {
  test(
    'APP-FORMS-284: a success page title or message prints what the visitor typed into a field of the form through $form.<field>, as text, and an unknown field as nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a workshop form that stores no table row, thanking the visitor by name
      await startServerWithSchema(workshopForm)

      // WHEN: Margaux books, with markup in her first name
      await page.goto('/forms/workshop')
      await page.getByLabel('First name').fill('Margaux <b>B.</b>')
      await page.getByLabel('Email').fill('margaux@reliure.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the success page names her and her address, the markup shown as text
      await expect(page.getByText('Thank you, Margaux <b>B.</b>', { exact: true })).toBeVisible()
      await expect(page.locator('b', { hasText: 'B.' })).toHaveCount(0)

      // AND: the field the form does not have prints nothing — never the token
      await expect(
        page.getByText('We will write to margaux@reliure.example.', { exact: true })
      ).toBeVisible()
      await expect(page.getByText('$form.', { exact: false })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-311: a hosted form shows its success and its refusal toast in the page notice region a button uses, not as loose text after the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a call-back request form hosted on its own page
      await startServerWithSchema(noticeFormApp)

      // WHEN: a visitor sends it
      await page.goto('/forms/callback')
      await page.locator('[name="name"]').fill('Margaux Blanc')
      await page.locator('[name="email"]').fill('margaux@reliure.example')
      await page.locator('form button[type="submit"]').click()

      // THEN: the success toast is a page notice, in the shared notice region
      // every toast of the page is drawn in, announced as a status
      // (the toast is its own live region, so it is announced once — the
      // container is none: APP-ACCESSIBILITY-CRITERIA-011)
      const notices = page.locator('[data-sonner-toaster]')
      const notice = notices.locator('[data-toast]', { hasText: 'We will call you back' })
      await expect(notice).toBeVisible()
      await expect(notice).toHaveAttribute('role', 'status')

      // WHEN: the server refuses the next request
      // A regex, not a glob: a query string on the submission URL must not slip past the stub.
      await page.route(/\/api\/forms\/callback\/submissions(\?|$)/, (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Our phone line is closed today' }),
        })
      )
      await page.goto('/forms/callback')
      await page.locator('[name="name"]').fill('Paul Martin')
      await page.locator('[name="email"]').fill('paul@boulangerie-martin.example')
      await page.locator('form button[type="submit"]').click()

      // THEN: the refusal is a page notice too
      await expect(
        page.locator('[data-sonner-toaster] [data-toast]', {
          hasText: 'Our phone line is closed today',
        })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-652: a hosted form whose sending is answered busy keeps every answer the visitor typed, says in the page’s language how many seconds to wait, puts the focus on its send button, and sending it again stores the submission once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the call-back request form, in English and French, hosted on
      // its own page, opened in French
      await startServerWithSchema({ ...noticeFormApp, languages: NOTICE_FORM_LANGUAGES })
      await page.goto('/forms/callback?lang=fr')
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      // AND: the instance is past its capacity: it answers the sending busy,
      // asking the visitor to come back in seven seconds
      const busySends = { count: 0 }
      await page.route(/\/api\/forms\/callback\/submissions(\?|$)/, (route) => {
        busySends.count += 1
        return route.fulfill({
          status: 503,
          headers: { 'Retry-After': '7', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            success: false,
            error: 'busy',
            message: 'This app is busy right now; try again in 7 seconds',
            code: 'SERVICE_UNAVAILABLE',
          }),
        })
      })

      // WHEN: a visitor fills the form and sends it
      await page.locator('[name="name"]').fill('Élodie Garnier')
      await page.locator('[name="email"]').fill('elodie@atelier-garnier.example')
      const send = page.locator('form button[type="submit"]')
      await send.click()

      // THEN: the sending reached the server once and was answered busy
      await expect.poll(() => busySends.count).toBe(1)
      // AND: the form says, in French, how many seconds to wait
      await expect(
        page.locator('[data-sonner-toaster] [data-toast]', { hasText: /Réessayez dans 7 s/ })
      ).toBeVisible()
      // AND: every answer the visitor typed is still there
      await expect(page.locator('[name="name"]')).toHaveValue('Élodie Garnier')
      await expect(page.locator('[name="email"]')).toHaveValue('elodie@atelier-garnier.example')
      // AND: the focus is on the send button, so sending again is one key away
      await expect(send).toBeFocused()

      // WHEN: the instance is free again and the visitor sends the form again
      await page.unroute(/\/api\/forms\/callback\/submissions(\?|$)/)
      await send.click()

      // THEN: the form thanks her, and her request is stored once
      await expect(
        page.locator('[data-sonner-toaster] [data-toast]', { hasText: 'We will call you back' })
      ).toBeVisible()
      const stored = (await executeQuery(
        "SELECT count(*)::int AS n FROM leads WHERE email = 'elodie@atelier-garnier.example'"
      )) as { rows: Array<{ n: number }> }
      expect(stored.rows[0]?.n).toBe(1)
    }
  )

  test(
    'APP-FORMS-653: a hosted form answered busy writes its wait with the unit symbol, never a plural noun: one second reads « 1 s » in French and "1 s" in English, and a wait longer than a minute, or given as a date, is shown as 60 s',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the call-back request form, in English and French, hosted on
      // its own page
      await startServerWithSchema({ ...noticeFormApp, languages: NOTICE_FORM_LANGUAGES })
      const submissions = /\/api\/forms\/callback\/submissions(\?|$)/
      const notice = page.locator('[data-sonner-toaster] [data-toast]')
      // AND: the instance answers every sending busy, asking to wait `retryAfter`
      const answerBusy = async (retryAfter: string): Promise<void> => {
        await page.unroute(submissions)
        await page.route(submissions, (route) =>
          route.fulfill({
            status: 503,
            headers: { 'Retry-After': retryAfter, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              success: false,
              error: 'busy',
              message: 'This app is busy right now; try again in a moment',
              code: 'SERVICE_UNAVAILABLE',
            }),
          })
        )
      }
      const sendAs = async (name: string, email: string): Promise<void> => {
        await page.locator('[name="name"]').fill(name)
        await page.locator('[name="email"]').fill(email)
        await page.locator('form button[type="submit"]').click()
      }

      // WHEN: a visitor reading in French sends the form and is asked to wait one second
      await page.goto('/forms/callback?lang=fr')
      await answerBusy('1')
      await sendAs('Élodie Garnier', 'elodie@atelier-garnier.example')
      // THEN: the notice says « 1 s », never « 1 secondes »
      await expect(notice.filter({ hasText: 'Réessayez dans 1 s.' })).toBeVisible()
      await expect(notice.filter({ hasText: /secondes?/ })).toHaveCount(0)

      // WHEN: a visitor reading in English is asked to wait one second
      await page.goto('/forms/callback')
      await answerBusy('1')
      await sendAs('Margaux Blanc', 'margaux@reliure.example')
      // THEN: the notice says "1 s", never "1 seconds"
      await expect(notice.filter({ hasText: 'Try again in 1 s.' })).toBeVisible()
      await expect(notice.filter({ hasText: /seconds?/ })).toHaveCount(0)

      // WHEN: a proxy in front of the instance asks to wait an hour
      await page.goto('/forms/callback')
      await answerBusy('3600')
      await sendAs('Margaux Blanc', 'margaux@reliure.example')
      // THEN: the notice says a minute, the longest wait it states
      await expect(notice.filter({ hasText: 'Try again in 60 s.' })).toBeVisible()

      // WHEN: a proxy asks to wait until a date
      await page.goto('/forms/callback')
      await answerBusy('Wed, 09 Dec 2026 10:00:00 GMT')
      await sendAs('Margaux Blanc', 'margaux@reliure.example')
      // THEN: the notice says a minute too, never one second
      await expect(notice.filter({ hasText: 'Try again in 60 s.' })).toBeVisible()
      await expect(notice.filter({ hasText: 'Try again in 1 s.' })).toHaveCount(0)
    }
  )
})

/** The call-back form's languages: English by default, and French. */
const NOTICE_FORM_LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
} as const

/** A call-back request form whose success and refusal are toasts. */
const noticeFormApp = {
  name: 'callback-app',
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'callback',
      title: 'Request a call back',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
      onSuccess: { type: 'toast' as const, message: 'We will call you back' },
      onError: { type: 'toast' as const, message: 'Your request could not be sent' },
    },
  ],
}

// ── A toast and a close beside the success type ─────────────────────────────
//
// `type` is a form's one primary success effect. Beside it every variant may
// add a `toast` (not `type: toast`, which already is one) and `close`, which
// decides whether the dialog the form sits in closes: unset follows what the form does
// (a table write closes it, a form writing no table leaves it open), `true` always
// closes it, `false` never does. They run in one order: the toast, the close, then the
// primary effect.

/** A studio page whose dialog holds a note form that writes no table. */
const feedbackDialogApp = {
  name: 'studio-feedback',
  forms: [
    {
      id: 1,
      name: 'feedback-note',
      title: 'Leave a note',
      submitTo: { storeSubmission: true },
      display: { submitLabel: 'Send the note' },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'note',
          inputType: 'long-text' as const,
          label: 'Note',
          required: true,
        },
      ],
      onSuccess: { type: 'toast' as const, message: 'Note sent', close: true },
    },
  ],
  pages: [
    {
      name: 'studio',
      path: '/studio',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-feedback',
            label: 'Leave a note',
            interactions: { click: { modal: 'feedback-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'feedback-dialog', title: 'Leave a note' },
          formRef: 'feedback-note',
        },
      ],
    },
  ],
}

/** A kitchen page whose "Add an ingredient" dialog resets for the next entry and stays open. */
const pantryDialogApp = {
  name: 'kitchen-pantry',
  tables: [
    {
      id: 1,
      name: 'ingredients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'supplier', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'add-ingredient',
      title: 'Add an ingredient',
      submitTo: { table: 'ingredients' },
      display: { submitLabel: 'Add the ingredient' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'supplier' },
      ],
      onSuccess: {
        type: 'reset' as const,
        preserveFields: ['supplier'],
        toast: { message: 'Ingredient added' },
        close: false,
      },
    },
  ],
  pages: [
    {
      name: 'pantry',
      path: '/pantry',
      components: [
        {
          type: 'button',
          props: {
            id: 'open-add-ingredient',
            label: 'Add an ingredient',
            interactions: { click: { modal: 'add-ingredient-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'add-ingredient-dialog', title: 'Add an ingredient' },
          formRef: 'add-ingredient',
        },
      ],
    },
  ],
}

/**
 * The thank-you page shows the contact form's toast as it loads, a page that
 * raises no toast of its own — and a reload of it does not show it again.
 */
const expectToastFollowsTheRedirect = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL('/thanks')
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: 'Request received' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: 'Request received' })).toHaveCount(0)
}

/** The bindery's own booking site, on another host, which the off-site redirect leaves for. */
const BINDERY_BOOKING_URL = 'https://booking.reliure-blanc.example/confirmed'

/** Answer the bindery's booking site from the test, so the redirect never leaves the machine. */
const answerBookingSite = (page: Page): Promise<unknown> =>
  page.route('https://booking.reliure-blanc.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Booking confirmed</h1>' })
  )

/** The contact form, redirecting to the bindery's booking site beside a toast. */
const offSiteRedirectApp = thanksApp('off-site-redirect-app', {
  onSuccess: {
    type: 'redirect',
    url: BINDERY_BOOKING_URL,
    toast: { message: 'Request received', variant: 'success' },
  },
})

/** The contact form, redirecting to a thank-you page beside a toast. */
const confirmedRedirectApp = thanksApp(
  'confirmed-redirect-app',
  {
    onSuccess: {
      type: 'redirect',
      url: '/thanks',
      toast: { message: 'Request received', variant: 'success' },
    },
  },
  {
    pages: [
      {
        name: 'thanks',
        path: '/thanks',
        components: [{ type: 'text', element: 'h1', content: 'Thank you' }],
      },
    ],
  }
)

const instantRedirectAppBase = thanksApp('instant-redirect-app', {
  onSuccess: {
    type: 'redirect',
    url: '/thanks',
    toast: { message: 'Request received', variant: 'success' },
  },
})

/** The contact form redirecting at once to a thank-you page, and a lead form redirecting at once to its own page, each beside a toast (APP-FORMS-408). */
const instantRedirectApp = {
  ...instantRedirectAppBase,
  forms: [
    ...instantRedirectAppBase.forms,
    {
      id: 2,
      name: 'quick-add',
      title: 'Add a lead',
      submitTo: { table: 'leads' },
      onSuccess: {
        type: 'redirect',
        url: '/leads',
        toast: { message: 'Lead added', variant: 'success' },
      },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Lead name', required: true },
        {
          kind: 'table-field' as const,
          column: 'email',
          label: 'Lead email',
          required: true,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'thanks',
      path: '/thanks',
      components: [{ type: 'text', element: 'h1', content: 'Thank you' }],
    },
    {
      name: 'leads',
      path: '/leads',
      components: [
        { type: 'text', element: 'h1', content: 'New leads' },
        { type: 'form', formRef: 'quick-add' },
      ],
    },
  ],
}

/** Each instant redirect shows its toast once on the page it lands on, the form's own page included (APP-FORMS-408). */
const expectInstantRedirectToastsLand = async (page: Page): Promise<void> => {
  // WHEN: a visitor sends the contact form
  await page.goto('/forms/contact')
  await page.getByLabel('Name').fill('Margaux Blanc')
  await page.getByLabel('Email').fill('margaux@reliure.example')
  await page.getByRole('button', { name: /submit/i }).click()

  // THEN: the thank-you page shows the confirmation once, and a reload does not repeat it
  await expectToastFollowsTheRedirect(page)

  // WHEN: a visitor adds a lead from the form embedded in the leads page,
  // which redirects back to the leads page
  await page.goto('/leads')
  const form = page.locator('form', { has: page.getByLabel('Lead name') })
  await form.getByLabel('Lead name').fill('Hugo Lambert')
  await form.getByLabel('Lead email').fill('hugo@atelier.example')
  await form.locator('button[type="submit"]').click()

  // THEN: the leads page, drawn again in place at once (DEC-1667), shows the confirmation
  await expect(page).toHaveURL('/leads')
  await expect(page.getByRole('heading', { name: 'New leads' })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: 'Lead added' })).toBeVisible()

  // AND: a reload of the leads page does not show it again
  await page.reload()
  await expect(page.getByRole('heading', { name: 'New leads' })).toBeVisible()
  await expect(page.locator('[data-toast]', { hasText: 'Lead added' })).toHaveCount(0)
}

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: a toast and a close beside the success type', () => {
  test(
    'APP-FORMS-312: a redirect to another site beside a toast shows the toast for two seconds before the redirect leaves the page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form that confirms with a toast, then sends the visitor
      // to the bindery's booking site, on another host
      await startServerWithSchema(offSiteRedirectApp)
      await answerBookingSite(page)
      await page.goto('/forms/contact')

      // WHEN: the visitor sends it
      await page.getByLabel('Name').fill('Margaux Blanc')
      await page.getByLabel('Email').fill('margaux@reliure.example')
      const accepted = page.waitForResponse(
        (response) => response.url().includes('/api/forms/contact/submissions') && response.ok()
      )
      await page.getByRole('button', { name: /submit/i }).click()
      await accepted
      const acceptedAt = Date.now()

      // THEN: the toast is shown on the form page, which another site could not show
      await expect(
        page.locator('[data-sonner-toaster] [data-toast]', { hasText: 'Request received' })
      ).toBeVisible()
      await expect(page).toHaveURL(/\/forms\/contact/)

      // AND: two seconds later the redirect leaves for the booking site
      await expect(page).toHaveURL(BINDERY_BOOKING_URL, { timeout: 10_000 })
      expect(Date.now() - acceptedAt).toBeGreaterThanOrEqual(1500)
    }
  )

  test(
    'APP-FORMS-642: a redirect within the site leaves as soon as the answer is accepted, its toast shown on the page it lands on',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form that confirms with a toast, then redirects to the
      // site's own thank-you page
      await startServerWithSchema(confirmedRedirectApp)
      await page.goto('/forms/contact')

      // WHEN: the visitor sends it
      await page.getByLabel('Name').fill('Margaux Blanc')
      await page.getByLabel('Email').fill('margaux@reliure.example')
      const accepted = page.waitForResponse(
        (response) => response.url().includes('/api/forms/contact/submissions') && response.ok()
      )
      await page.getByRole('button', { name: /submit/i }).click()
      await accepted
      const acceptedAt = Date.now()

      // THEN: the thank-you page is reached at once, with no wait first
      await expect(page).toHaveURL('/thanks')
      expect(Date.now() - acceptedAt).toBeLessThan(1500)

      // AND: the toast is shown there
      await expect(page.locator('[data-toast]', { hasText: 'Request received' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-643: delaySeconds on a redirect is refused when the config is read, naming the redirect that leaves at once',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a contact form that waits three seconds before leaving
      const config = thanksApp('delayed-redirect-app', {
        onSuccess: { type: 'redirect', url: '/thanks', delaySeconds: 3 },
      })

      // WHEN: the config is validated
      // THEN: it is refused, naming the key and what replaces it
      await expectValidateRefuses(config, ['`delaySeconds` has been removed', 'at once'])
    }
  )

  test(
    'APP-FORMS-313: a form that writes no table, in a dialog with onSuccess.close true, closes the dialog once sent',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio page, its note dialog open — the note is stored, no table written
      await startServerWithSchema(feedbackDialogApp)
      await page.goto('/studio')
      await page.locator('#open-feedback').click()
      const dialog = page.getByRole('dialog', { name: 'Leave a note' })
      await expect(dialog).toBeVisible()

      // WHEN: the visitor sends a note
      await dialog.getByLabel('Note').fill('The east wall needs a second coat.')
      await dialog.getByRole('button', { name: 'Send the note' }).click()

      // THEN: the note is confirmed and the dialog closes
      await expect(page.locator('[data-toast]', { hasText: 'Note sent' })).toBeVisible()
      await expect(dialog).toBeHidden()
    }
  )

  test(
    'APP-FORMS-314: a table-writing form in a dialog that resets with close false stays open with its fields cleared and confirms with its toast',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the pantry page, its Add an ingredient dialog open
      await startServerWithSchema(pantryDialogApp)
      await page.goto('/pantry')
      await page.locator('#open-add-ingredient').click()
      const dialog = page.getByRole('dialog', { name: 'Add an ingredient' })
      await expect(dialog).toBeVisible()

      // WHEN: the cook adds an ingredient
      await dialog.getByLabel('Name').fill('Smoked paprika')
      await dialog.getByLabel('Supplier').fill('Épicerie Roux')
      await dialog.getByRole('button', { name: 'Add the ingredient' }).click()

      // THEN: the addition is confirmed and written
      await expect(page.locator('[data-toast]', { hasText: 'Ingredient added' })).toBeVisible()
      await expect
        .poll(async () => (await executeQuery('SELECT name, supplier FROM ingredients')).rows)
        .toEqual([{ name: 'Smoked paprika', supplier: 'Épicerie Roux' }])

      // AND: the dialog is still open, cleared for the next entry, the supplier kept
      await expect(dialog).toBeVisible()
      await expect(dialog.getByLabel('Name')).toHaveValue('')
      await expect(dialog.getByLabel('Supplier')).toHaveValue('Épicerie Roux')
    }
  )

  test(
    'APP-FORMS-315: a toast on type toast, a toast beside a reset message, and close true beside a success page are refused, each naming the keys',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a toast success that adds a second toast
      // THEN: refused — the variant is already a toast
      await expect(
        startServerWithSchema(
          thanksApp('double-toast-app', {
            onSuccess: { type: 'toast', message: 'Sent', toast: { message: 'Sent again' } },
          })
        )
      ).rejects.toThrow(/toast/)

      // GIVEN/WHEN: a reset that confirms with its own message and a toast
      // THEN: refused, naming both
      await expect(
        startServerWithSchema(
          thanksApp('double-reset-app', {
            onSuccess: { type: 'reset', message: 'Cleared', toast: { message: 'Added' } },
          })
        )
      ).rejects.toThrow(/reset 'message' and a 'toast'/)

      // GIVEN/WHEN: a success page that would close the dialog it is drawn in
      // THEN: refused, naming both
      await expect(
        startServerWithSchema(
          thanksApp('closing-page-app', {
            onSuccess: { type: 'successPage', title: 'Thank you', close: true },
          })
        )
      ).rejects.toThrow(/'close: true' and type 'successPage'/)

      // GIVEN/WHEN (control): a reset that confirms with a toast and stays open
      // THEN: it boots
      await startServerWithSchema(
        thanksApp('add-another-app', {
          onSuccess: { type: 'reset', toast: { message: 'Added' }, close: false },
        })
      )
    }
  )

  test(
    'APP-FORMS-316: a redirect beside a toast shows the toast again on the page it lands on, once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form that confirms with a toast, then redirects to a thank-you page
      await startServerWithSchema(confirmedRedirectApp)
      await page.goto('/forms/contact')

      // WHEN: the visitor sends it
      await page.getByLabel('Name').fill('Margaux Blanc')
      await page.getByLabel('Email').fill('margaux@reliure.example')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the thank-you page shows the confirmation as it loads
      await expectToastFollowsTheRedirect(page)
    }
  )

  test(
    'APP-FORMS-408: a redirect with no delay beside a toast shows the toast once on the page it lands on, the form\u2019s own page included',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a contact form that redirects at once to a thank-you page, and a
      // sign-up embedded in its own page that redirects back to that same page
      // at once, each beside a toast
      await startServerWithSchema(instantRedirectApp as never)

      // WHEN: a visitor sends each form
      // THEN: each toast shows once on the page its redirect lands on, and a reload does not repeat it
      await expectInstantRedirectToastsLand(page)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A taken value named by its label; the native post; the announced success
// (APP-FORMS-375..379)
//
// A taken value is named by the label the visitor reads; a form posted with scripts off
// is answered with the page itself, the success or the reasons in place; and the
// success block is a live region that takes the focus.
// ─────────────────────────────────────────────────────────────────────────────

/** A design studio's journal page, with its newsletter sign-up embedded under the intro. */
/** What a form answers a successful submission with. */
type JournalOnSuccess = NonNullable<NonNullable<AppEncoded['forms']>[number]['onSuccess']>

const studioJournalApp = (onSuccess: JournalOnSuccess) => ({
  name: 'studio-journal',
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const, unique: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'Get the journal',
      submitTo: { table: 'subscribers' },
      onSuccess,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'slug', label: 'Address' },
      ],
    },
  ],
  pages: [
    {
      name: 'journal',
      path: '/journal',
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          content: 'Notes from the studio, monthly.',
        },
        { type: 'form' as const, formRef: 'join' },
      ],
    },
  ],
})

const journalSuccessPage = {
  type: 'successPage',
  title: 'You are on the list',
  message: 'The next issue lands on the first Monday of the month.',
} as const

type JournalFieldErrors = {
  readonly error?: string
  readonly fieldErrors?: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: a taken value is named by its label', () => {
  test(
    'APP-FORMS-375: a taken value is answered 400 with one field error naming the field by its label, drawn under that field, and the column name appears nowhere',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, page, executeQuery }) => {
      // GIVEN: the journal sign-up, where the address `ada-lovelace` is already taken
      await startServerWithSchema(studioJournalApp(journalSuccessPage))
      await executeQuery(
        "INSERT INTO subscribers (email, slug) VALUES ('ada@analytical.example', 'ada-lovelace')"
      )

      // WHEN: a script posts the taken address
      const taken = await request.post('/api/forms/join/submissions?surface=embed&lang=en-US', {
        data: { email: 'ada.king@analytical.example', slug: 'ada-lovelace' },
      })

      // THEN: one field error, named by the label the visitor reads
      expect(taken.status()).toBe(400)
      const body = (await taken.json()) as JournalFieldErrors
      expect(body.error).toBe('validation_failed')
      expect(body.fieldErrors).toEqual([{ name: 'slug', message: 'Address is already in use' }])

      // WHEN: a visitor sends the same address from the journal page
      await page.goto('/journal')
      await page.getByLabel('Email').fill('ada.king@analytical.example')
      await page.getByLabel('Address').fill('ada-lovelace')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the reason is drawn under the Address field, which is marked invalid
      await expect(page.locator('[data-field-error="slug"]')).toHaveText(
        'Address is already in use'
      )
      await expect(page.getByLabel('Address')).toHaveAttribute('aria-invalid', 'true')

      // AND: the column name reaches the visitor nowhere
      await expect(page.locator('body')).not.toContainText(/\bslug\b/)

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT slug FROM subscribers')
      expect(rows).toEqual([{ slug: 'ada-lovelace' }])
    }
  )
})

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: a form posted without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test(
    'APP-FORMS-376: a successPage form posted with JavaScript off lands back on its page with the success title and message in place of the form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the journal page with its sign-up, in a browser that runs no scripts
      await startServerWithSchema(studioJournalApp(journalSuccessPage))

      // WHEN: a visitor signs up and the browser posts the form itself
      await page.goto('/journal')
      await page.getByLabel('Email').fill('grace@hopper.example')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: she is back on the journal page
      await expect(page).toHaveURL(/\/journal(\?|$)/)
      await expect(page.getByText('Notes from the studio, monthly.')).toBeVisible()

      // AND: the success title and message stand where the form was
      await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeVisible()
      await expect(
        page.getByText('The next issue lands on the first Monday of the month.')
      ).toBeVisible()
      await expect(page.getByLabel('Email')).toHaveCount(0)

      // AND: her sign-up was stored once
      const { rows } = await executeQuery('SELECT email FROM subscribers')
      expect(rows).toEqual([{ email: 'grace@hopper.example' }])
    }
  )

  test(
    'APP-FORMS-377: a refused submission posted with JavaScript off is answered 400 with its page, the refused field marked invalid and pointing at its reason',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the journal sign-up, where the address `grace-hopper` is taken
      await startServerWithSchema(studioJournalApp(journalSuccessPage))
      await executeQuery(
        "INSERT INTO subscribers (email, slug) VALUES ('grace@hopper.example', 'grace-hopper')"
      )

      // WHEN: a visitor without scripts sends the taken address
      await page.goto('/journal')
      await page.getByLabel('Email').fill('g.hopper@navy.example')
      await page.getByLabel('Address').fill('grace-hopper')
      const answer = page.waitForResponse(
        (r) => r.url().includes('/api/forms/join/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the answer is a 400 carrying the journal page itself, not a bare error page
      expect((await answer).status()).toBe(400)
      await expect(page.getByText('Notes from the studio, monthly.')).toBeVisible()

      // AND: the Address field is marked invalid and points at its reason
      const address = page.getByLabel('Address')
      await expect(address).toHaveAttribute('aria-invalid', 'true')
      await expect(address).toHaveAccessibleDescription(/Address is already in use/)

      // AND: the Email field, which was fine, is not marked
      await expect(page.getByLabel('Email')).not.toHaveAttribute('aria-invalid', 'true')

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT email FROM subscribers')
      expect(rows).toEqual([{ email: 'grace@hopper.example' }])
    }
  )
})

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: the success block is announced', () => {
  test(
    'APP-FORMS-378: after a successful submission the success block is a status message and its heading takes focus',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the journal sign-up, which answers with a success page
      await startServerWithSchema(studioJournalApp(journalSuccessPage))

      // WHEN: a keyboard user fills her email and presses Enter
      await page.goto('/journal')
      await page.getByLabel('Email').fill('katherine@johnson.example')
      await page.getByLabel('Email').press('Enter')

      // THEN: the success block is announced as a status message
      const block = page.locator('[data-form-success="join"]')
      await expect(block).toContainText('The next issue lands on the first Monday of the month.')
      const announced = await block.evaluate(
        (element) =>
          element.getAttribute('role') === 'status' ||
          element.getAttribute('aria-live') === 'polite'
      )
      expect(announced).toBe(true)

      // AND: focus is on its heading, which a script can focus and Tab never stops on
      const heading = block.getByRole('heading', { name: 'You are on the list' })
      await expect(heading).toBeFocused()
      await expect(heading).toHaveAttribute('tabindex', '-1')
    }
  )

  test(
    'APP-FORMS-379: after a successful submission whose success page offers actions, the first action is the next Tab stop',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the journal sign-up, whose success page offers to sign up a colleague or go home
      await startServerWithSchema(
        studioJournalApp({
          ...journalSuccessPage,
          actions: [
            { label: 'Sign up a colleague', action: 'reset' as const },
            { label: 'Back to the studio', action: 'navigate' as const, url: '/journal' },
          ],
        })
      )

      // WHEN: a keyboard user signs up, then presses Tab once
      await page.goto('/journal')
      await page.getByLabel('Email').fill('dorothy@vaughan.example')
      await page.getByLabel('Email').press('Enter')
      await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeFocused()
      await page.keyboard.press('Tab')

      // THEN: focus is on the first action
      await expect(page.getByRole('button', { name: 'Sign up a colleague' })).toBeFocused()
    }
  )
})

// ============================================================================
// Endings chosen by the answers, and a copy by email (APP-FORMS-583 to -588,
// -596, -597, DEC-1439 amended by DEC-1451). A tasting club asks its guests for a score: a low score ends on an
// apology, a high one on a thank-you, anything else on the form's own success.
// The server chooses from what it stored; the browser only draws the ending it
// is told. A signed-in guest whose address is confirmed may ask for a copy of
// her answers, mailed to that address.
// ============================================================================

/** The success a tasting guest who scored 2 or less is shown. */
const SORRY_ENDING = {
  when: { field: 'score', operator: 'lte', value: 2 },
  onSuccess: {
    type: 'successPage',
    title: 'We are sorry',
    message: 'Our host will call you this week.',
  },
} as const

/** The success a tasting guest who scored 4 or more is shown. */
const DELIGHTED_ENDING = {
  when: { field: 'score', operator: 'gte', value: 4 },
  onSuccess: { type: 'message', message: 'Thank you, we hope to see you at the next tasting!' },
} as const

const tastingFeedbackTable = {
  id: 1,
  name: 'tasting_feedback',
  fields: [
    { id: 1, name: 'guest_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'score', type: 'integer' as const, required: true },
    { id: 4, name: 'comment', type: 'long-text' as const },
    { id: 5, name: 'table_number', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The tasting form's questions: a name, an email, a score, a comment and a hidden table number. */
const TASTING_FIELDS = [
  { kind: 'table-field' as const, column: 'guest_name', label: 'Your name', required: true },
  { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
  { kind: 'table-field' as const, column: 'score', label: 'Score out of 5', required: true },
  { kind: 'table-field' as const, column: 'comment', label: 'Anything to add?' },
  {
    kind: 'table-field' as const,
    column: 'table_number',
    hidden: true,
    defaultValue: 'Table 12',
  },
]

/** A matrix asking how each dish was seasoned, one choice per dish. */
const SEASONING_MATRIX = {
  kind: 'standalone' as const,
  name: 'dish_seasoning',
  label: 'How was each dish seasoned?',
  inputType: 'matrix' as const,
  matrix: {
    rows: [
      { value: 'tagine', label: 'Lamb tagine' },
      { value: 'salad', label: 'Orange salad' },
    ],
    columns: [
      { value: 'bland', label: 'Too bland' },
      { value: 'right', label: 'Just right' },
      { value: 'sweet', label: 'Too sweet' },
    ],
  },
}

/** The tasting club's sign-in: guests have accounts, so a copy can reach their own address. */
const TASTING_AUTH = { strategies: [{ type: 'emailAndPassword' as const }] as const }

const TASTING_LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
}

/** Rate both dishes on the seasoning matrix. */
const seasonDishes = async (page: Page): Promise<void> => {
  await page
    .getByRole('radiogroup', { name: 'Lamb tagine' })
    .getByRole('radio', { name: 'Just right', exact: true })
    .click()
  await page
    .getByRole('radiogroup', { name: 'Orange salad' })
    .getByRole('radio', { name: 'Too sweet', exact: true })
    .click()
}

/** Sign an account up, mark its address confirmed or not, and sign it in again so the session says so. */
const confirmedRespondent = async (
  fixtures: {
    readonly createAuthenticatedUser: (data: {
      email: string
      password: string
      name: string
    }) => Promise<unknown>
    readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
    readonly signOut: () => Promise<unknown>
    readonly executeQuery: (sql: string) => Promise<unknown>
  },
  account: { readonly email: string; readonly password: string; readonly name: string },
  confirmed: boolean
): Promise<void> => {
  await fixtures.createAuthenticatedUser({ ...account })
  await fixtures.executeQuery(
    `UPDATE auth.user SET email_verified = ${String(confirmed)} WHERE lower(email) = '${account.email.toLowerCase()}'`
  )
  await fixtures.signOut()
  await fixtures.signIn({ email: account.email, password: account.password })
}

/** The tasting club's feedback form, with its two endings unless `form` replaces them. */
const tastingApp = (
  name: string,
  form: Readonly<Record<string, unknown>> = {},
  extra: Readonly<Record<string, unknown>> = {}
) => ({
  name,
  tables: [tastingFeedbackTable],
  ...extra,
  forms: [
    {
      id: 1,
      name: 'tasting-feedback',
      title: 'How was the tasting?',
      submitTo: { table: 'tasting_feedback' },
      fields: TASTING_FIELDS,
      endings: [SORRY_ENDING, DELIGHTED_ENDING],
      onSuccess: { type: 'message', message: 'Thank you for your answers.' } as const,
      ...form,
    },
  ],
})

/** Fill the tasting form on the page and send it. */
const sendTasting = async (
  page: Page,
  answers: { readonly name: string; readonly email: string; readonly score: number },
  comment?: string
): Promise<void> => {
  await page.getByLabel('Your name').fill(answers.name)
  // Exact: the copy box's label, « Email me a copy of my answers », also starts with the word.
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(answers.email)
  await page.getByLabel('Score out of 5').fill(String(answers.score))
  if (comment !== undefined) await page.getByLabel('Anything to add?').fill(comment)
  await page.getByRole('button', { name: 'Submit' }).click()
}

/** APP-FORMS-583: each score meets its ending, and a middle score the form's own success. */
const expectEndingsChosenByScore = async (page: Page): Promise<void> => {
  await page.goto('/forms/tasting-feedback')
  await sendTasting(page, { name: 'Bastien Roche', email: 'bastien@roche.example', score: 1 })
  await expect(page.getByRole('heading', { name: 'We are sorry' })).toBeVisible()
  await expect(page.getByText('Our host will call you this week.')).toBeVisible()
  await expect(page.getByText('Thank you for your answers.')).toHaveCount(0)

  await page.goto('/forms/tasting-feedback')
  await sendTasting(page, { name: 'Camille Durand', email: 'camille@durand.example', score: 5 })
  await expect(page.getByText('Thank you, we hope to see you at the next tasting!')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'We are sorry' })).toHaveCount(0)

  await page.goto('/forms/tasting-feedback')
  await sendTasting(page, { name: 'Diane Leroy', email: 'diane@leroy.example', score: 3 })
  await expect(page.getByText('Thank you for your answers.')).toBeVisible()
  await expect(page.getByText('Thank you, we hope to see you at the next tasting!')).toHaveCount(0)
}

/** The answer a native post without JavaScript gets, from a page that cannot run scripts. */
const sendTastingWithoutScript = async (
  browser: Browser,
  origin: string,
  address: string,
  answers: { readonly name: string; readonly email: string; readonly score: number }
): Promise<Page> => {
  const noScript = await browser.newContext({ baseURL: origin, javaScriptEnabled: false })
  const still = await noScript.newPage()
  await still.goto(address)
  await sendTasting(still, answers)
  return still
}

test.describe('US-FORMS-ONSUCCESS-AND-ONERROR: endings chosen by the answers, and a copy by email', () => {
  test(
    'APP-FORMS-583: a form with endings shows the first ending its answers meet, and its own onSuccess when none is met',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The tasting form, an apology for a score of 2 or less, a thank-you for 4 or more
      await startServerWithSchema(tastingApp('tasting-endings-app'))

      // WHEN: Three guests score the tasting 1, 5 and 3
      // THEN: Each sees the ending her score meets, and the middle score the form's own success
      await expectEndingsChosenByScore(page)

      // THEN: Every answer is stored, whichever ending was shown
      const rows = await executeQuery('SELECT guest_name, score FROM tasting_feedback ORDER BY id')
      expect(rows.rows.map((row: { guest_name: string }) => row.guest_name)).toEqual([
        'Bastien Roche',
        'Camille Durand',
        'Diane Leroy',
      ])
    }
  )

  test(
    'APP-FORMS-584: the server chooses the ending from the answers it stored, a calculation included, and names its position; nothing the browser sends chooses another',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A form scoring the food and the service, averaged by a calculation the endings read
      await startServerWithSchema({
        name: 'tasting-average-app',
        tables: [
          {
            id: 1,
            name: 'service_reviews',
            fields: [{ id: 1, name: 'guest_name', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'service-review',
            title: 'Rate our service',
            submitTo: { table: 'service_reviews' },
            fields: [
              { kind: 'table-field' as const, column: 'guest_name', label: 'Your name' },
              {
                kind: 'standalone' as const,
                name: 'food',
                inputType: 'number' as const,
                label: 'Food',
              },
              {
                kind: 'standalone' as const,
                name: 'service',
                inputType: 'number' as const,
                label: 'Service',
              },
              {
                kind: 'calculation' as const,
                name: 'overall',
                label: 'Overall',
                formula: '{{divide (add food service) 2}}',
              },
            ],
            endings: [
              {
                when: { field: 'overall', operator: 'lte', value: 2 },
                onSuccess: { type: 'message', message: 'We will do better.' },
              },
              {
                when: { field: 'overall', operator: 'gte', value: 4 },
                onSuccess: { type: 'message', message: 'Glad you enjoyed it.' },
              },
            ],
          },
        ],
      })

      // WHEN: A guest rates the food 1 and the service 2, and claims the second ending
      const low = await request.post('/api/forms/service-review/submissions', {
        data: {
          guest_name: 'Élise Martin',
          food: 1,
          service: 2,
          overall: 1.5,
          ending: 2,
          _ending: 2,
        },
      })

      // THEN: The server's average (1.5) meets the first ending, and it says so
      expect(low.status()).toBe(201)
      expect(((await low.json()) as { ending?: number }).ending).toBe(1)

      // WHEN: Another rates 5 and 4
      const high = await request.post('/api/forms/service-review/submissions', {
        data: { guest_name: 'Farid Benali', food: 5, service: 4, overall: 4.5 },
      })

      // THEN: The second ending is chosen
      expect(((await high.json()) as { ending?: number }).ending).toBe(2)

      // WHEN: A third rates 3 and 3, meeting no ending
      const middle = await request.post('/api/forms/service-review/submissions', {
        data: { guest_name: 'Gaëlle Petit', food: 3, service: 3, overall: 3 },
      })

      // THEN: No ending is named: the form's own success applies
      expect(middle.status()).toBe(201)
      expect(((await middle.json()) as { ending?: number }).ending).toBeUndefined()
    }
  )

  test(
    'APP-FORMS-585: posted without JavaScript the chosen ending answers, a page or a redirect, and a multi-step form and a page placing the form show the same ending',
    { tag: ['@spec', '@domain:forms'] },
    async ({ browser, page, startServerWithSchema }) => {
      // GIVEN: The tasting form, whose delighted ending sends the guest to the review page
      await startServerWithSchema(
        tastingApp('tasting-native-app', {
          endings: [
            SORRY_ENDING,
            {
              when: DELIGHTED_ENDING.when,
              onSuccess: { type: 'redirect', url: '/thank-you/review' },
            },
          ],
        })
      )
      await page.goto('/forms/tasting-feedback')
      const origin = new URL(page.url()).origin

      // WHEN: An unhappy guest posts with JavaScript off
      const sorry = await sendTastingWithoutScript(browser, origin, '/forms/tasting-feedback', {
        name: 'Hugo Blanc',
        email: 'hugo@blanc.example',
        score: 2,
      })

      // THEN: The apology page answers in place of the form
      await expect(sorry.getByRole('heading', { name: 'We are sorry' })).toBeVisible()
      await expect(sorry.getByLabel('Your name')).toHaveCount(0)

      // WHEN: A delighted guest posts with JavaScript off
      const delighted = await sendTastingWithoutScript(browser, origin, '/forms/tasting-feedback', {
        name: 'Iris Caron',
        email: 'iris@caron.example',
        score: 5,
      })

      // THEN: She is sent to the review page the ending names
      await expect(delighted).toHaveURL(/\/thank-you\/review$/)

      // GIVEN: The same endings on a two-step form placed in a page
      await startServerWithSchema(
        tastingApp(
          'tasting-steps-app',
          {
            layout: 'multi-step',
            steps: [
              { id: 'you', title: 'About you', fields: ['guest_name', 'email', 'table_number'] },
              { id: 'tasting', title: 'The tasting', fields: ['score', 'comment'] },
            ],
          },
          {
            pages: [
              {
                name: 'feedback',
                path: '/feedback',
                meta: {
                  lang: 'en-US',
                  title: 'Feedback',
                  description: 'Tell us about the tasting',
                },
                components: [{ type: 'form', formRef: 'tasting-feedback' }],
              },
            ],
          }
        ),
        { freshDatabase: true }
      )

      // WHEN: An unhappy guest answers both steps on the page
      await page.goto('/feedback')
      await page.getByLabel('Your name').fill('Jules Faure')
      await page.getByLabel('Email').fill('jules@faure.example')
      await page.getByRole('button', { name: 'Next' }).click()
      await page.getByLabel('Score out of 5').fill('1')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: The apology ending is shown there too
      await expect(page.getByRole('heading', { name: 'We are sorry' })).toBeVisible()
    }
  )

  test(
    'APP-FORMS-586: an ending naming an unknown field or a section, more than twenty endings, and an ending breaking the onSuccess rules are refused when the config is read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Endings that cannot be honoured
      const unknownField = tastingApp('ending-unknown-field-app', {
        endings: [
          {
            when: { field: 'wine_pairing', operator: 'eq', value: 'red' },
            onSuccess: { type: 'message', message: 'Cheers.' },
          },
        ],
      })
      const onSection = tastingApp('ending-section-app', {
        fields: [
          { kind: 'section' as const, heading: 'About the tasting' },
          { kind: 'table-field' as const, column: 'guest_name', required: true },
          { kind: 'table-field' as const, column: 'email', required: true },
          { kind: 'table-field' as const, column: 'score', required: true },
        ],
        endings: [
          {
            when: { field: 'About the tasting', operator: 'notEmpty' },
            onSuccess: { type: 'message', message: 'Cheers.' },
          },
        ],
      })
      const closedPage = tastingApp('ending-close-app', {
        endings: [
          {
            when: SORRY_ENDING.when,
            onSuccess: { ...SORRY_ENDING.onSuccess, close: true },
          },
        ],
      })
      const tooMany = tastingApp('ending-too-many-app', {
        endings: Array.from(
          { length: 21 },
          (_, score) =>
            ({
              when: { field: 'score', operator: 'eq', value: score },
              onSuccess: { type: 'message', message: `You gave ${score}.` },
            }) as const
        ),
      })

      // WHEN: Each is booted
      // THEN: Each is refused, naming the form, the ending and what is wrong
      await expect(startServerWithSchema(unknownField)).rejects.toThrow(
        /tasting-feedback[\s\S]*ending 1[\s\S]*wine_pairing/
      )
      await expect(startServerWithSchema(onSection)).rejects.toThrow(
        /tasting-feedback[\s\S]*ending 1[\s\S]*About the tasting/
      )
      await expect(startServerWithSchema(closedPage)).rejects.toThrow(
        /tasting-feedback[\s\S]*ending 1[\s\S]*close/
      )
      await expect(startServerWithSchema(tooMany)).rejects.toThrow(/endings/)
    }
  )

  test(
    "APP-FORMS-587: a signed-in respondent whose address is confirmed ticks the copy box and receives one mail at her account's address, never at the address she typed, listing what she was shown by its labels, a matrix row included, never a hidden field or a token link, written as text; unticked, nothing is mailed",
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      mailpit,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The tasting form offering a copy, with a matrix asking how each dish was seasoned
      await startServerWithSchema(
        tastingApp(
          'tasting-copy-app',
          {
            answerCopy: true,
            editAfterSubmit: { window: '7d' },
            fields: [...TASTING_FIELDS, SEASONING_MATRIX],
          },
          { auth: TASTING_AUTH }
        )
      )
      const ines = mailpit.email('ines.moreau')
      const typed = mailpit.email('ines.elsewhere')
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: ines, password: 'InesTasting2026!', name: 'Inès Moreau' },
        true
      )

      // WHEN: Inès, signed in, ticks the box, rates the dishes and sends a comment holding markup,
      // typing another address in the form's email question
      await page.goto('/forms/tasting-feedback')
      const box = page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      await expect(box).not.toBeChecked()
      await box.check()
      await seasonDishes(page)
      await sendTasting(
        page,
        { name: 'Inès Moreau', email: typed, score: 4 },
        '<b>Loved the tagine</b>'
      )

      // THEN: The page tells her, as a status, that the copy is on its way
      await expect(page.getByRole('status')).toContainText(
        'A copy of your answers is on its way to your email address.'
      )

      // THEN: One mail reaches her account's address, listing what she answered by its label
      const copy = await mailpit.waitForEmail(
        (email) =>
          email.To[0]?.Address === ines && email.Subject === 'Your answers to How was the tasting?'
      )
      expect(copy.Text).toContain('Your name')
      expect(copy.Text).toContain('Inès Moreau')
      expect(copy.Text).toContain('Score out of 5')
      expect(copy.HTML).toContain('&lt;b&gt;Loved the tagine&lt;/b&gt;')
      expect(copy.HTML).not.toContain('<b>Loved the tagine</b>')

      // THEN: The matrix is listed row by row, as the review page shows it
      expect(copy.Text).toContain('How was each dish seasoned?')
      expect(copy.Text).toContain('Lamb tagine: Just right')
      expect(copy.Text).toContain('Orange salad: Too sweet')

      // THEN: The hidden table number and the edit link stay out of it, and it loads nothing
      expect(copy.Text).not.toContain('Table 12')
      expect(copy.HTML).not.toContain('Table 12')
      expect(copy.HTML).not.toMatch(/[?&](edit|token|resume)=/)
      expect(copy.HTML).not.toMatch(/<img\b/i)

      // WHEN: She sends the form again without ticking the box
      await page.goto('/forms/tasting-feedback')
      await seasonDishes(page)
      await sendTasting(page, { name: 'Inès Moreau', email: typed, score: 5 })
      await expect(
        page.getByText('Thank you, we hope to see you at the next tasting!')
      ).toBeVisible()

      // THEN: Exactly one copy was mailed, and none to the address typed in the form
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter((email) =>
              email.Subject.startsWith('Your answers to')
            ).length
        )
        .toBe(1)
      expect((await mailpit.getEmails()).some((email) => email.To[0]?.Address === typed)).toBe(
        false
      )
    }
  )

  test(
    'APP-FORMS-588: for a signed-in respondent whose address is confirmed the copy box sits on the last step, labelled, at least 24 px, in French too; answerCopy naming an email question is refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: A copy pointed at the form's email question
      // WHEN: It is booted
      // THEN: It is refused, naming the form and answerCopy
      await expect(
        startServerWithSchema(
          tastingApp(
            'copy-email-field-app',
            { answerCopy: { emailField: 'email' } },
            { auth: TASTING_AUTH }
          )
        )
      ).rejects.toThrow(/tasting-feedback[\s\S]*answerCopy/)

      // GIVEN: The copy on a two-step tasting form, in English and French, and Karim signed in
      await startServerWithSchema(
        tastingApp(
          'copy-steps-app',
          {
            layout: 'multi-step',
            answerCopy: true,
            steps: [
              { id: 'you', title: 'About you', fields: ['guest_name', 'email', 'table_number'] },
              { id: 'tasting', title: 'The tasting', fields: ['score', 'comment'] },
            ],
          },
          { auth: TASTING_AUTH, languages: TASTING_LANGUAGES }
        )
      )
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: 'karim@haddad.example', password: 'KarimTasting2026!', name: 'Karim Haddad' },
        true
      )

      // WHEN: He opens the first step
      await page.goto('/forms/tasting-feedback')

      // THEN: The box is not there yet
      await expect(
        page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      ).toHaveCount(0)

      // WHEN: He moves to the last step
      await page.getByLabel('Your name').fill('Karim Haddad')
      await page.getByLabel('Email').fill('karim@haddad.example')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: The box is there, labelled, its target at least 24 px high
      const box = page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      await expect(box).toBeVisible()
      const label = page.locator('label', { hasText: 'Email me a copy of my answers' })
      const target = (await label.boundingBox())?.height ?? 0
      expect(target).toBeGreaterThanOrEqual(24)

      // THEN: A French page names it in French
      await page.goto('/forms/tasting-feedback?lang=fr')
      await page.getByLabel('Your name').fill('Karim Haddad')
      await page.getByLabel('Email').fill('karim@haddad.example')
      await page.getByRole('button', { name: 'Suivant' }).click()
      await expect(
        page.getByRole('checkbox', { name: "M'envoyer une copie de mes réponses par e-mail" })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-596: the copy box is not drawn, and a posted tick mails nothing, to a signed-out visitor, to an account whose address is not confirmed and on an instance with no mail transport; no line the server prints carries the address a copy went to',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      mailpit,
      serverOutput,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The tasting form offering a copy, on an instance that sends mail
      await startServerWithSchema(
        tastingApp('tasting-copy-audience-app', { answerCopy: true }, { auth: TASTING_AUTH }),
        { mode: 'spawn' }
      )
      const stranger = mailpit.email('lucie.stranger')

      // WHEN: A visitor who is not signed in opens the form
      await page.goto('/forms/tasting-feedback')

      // THEN: No copy is offered
      await expect(page.getByLabel('Your name')).toBeVisible()
      await expect(
        page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      ).toHaveCount(0)

      // WHEN: She posts the answers with a tick, naming another person's address
      const anonymous = await page.request.post('/api/forms/tasting-feedback/submissions', {
        data: {
          guest_name: 'Lucie Arnaud',
          email: stranger,
          score: 5,
          comment: 'Visit https://deals.example/now',
          _answerCopy: true,
        },
      })

      // THEN: The answers are kept, no copy is named, and nothing is mailed
      expect(anonymous.status()).toBe(201)
      expect(((await anonymous.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()

      // WHEN: An account whose address is not confirmed opens the form and posts a tick
      const unconfirmed = mailpit.email('noah.unconfirmed')
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: unconfirmed, password: 'NoahTasting2026!', name: 'Noah Petit' },
        false
      )
      await page.goto('/forms/tasting-feedback')
      await expect(page.getByLabel('Your name')).toBeVisible()

      // THEN: No copy is offered to it either, and its tick mails nothing
      await expect(
        page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      ).toHaveCount(0)
      const notConfirmed = await page.request.post('/api/forms/tasting-feedback/submissions', {
        data: { guest_name: 'Noah Petit', email: unconfirmed, score: 4, _answerCopy: true },
      })
      expect(notConfirmed.status()).toBe(201)
      expect(((await notConfirmed.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()

      // WHEN: A confirmed account asks for a copy (the positive control for the mail catcher)
      const olivia = mailpit.email('olivia.confirmed')
      await signOut()
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: olivia, password: 'OliviaTasting2026!', name: 'Olivia Roux' },
        true
      )
      const confirmed = await page.request.post('/api/forms/tasting-feedback/submissions', {
        data: { guest_name: 'Olivia Roux', email: olivia, score: 5, _answerCopy: true },
      })
      expect(((await confirmed.json()) as { answerCopy?: string }).answerCopy).toBe('sent')
      await mailpit.waitForEmail((email) => email.To[0]?.Address === olivia)

      // THEN: Only that copy was mailed: none to the stranger, none to the unconfirmed address
      const copies = (await mailpit.getEmails()).filter((email) =>
        email.Subject.startsWith('Your answers to')
      )
      expect(copies.map((email) => email.To[0]?.Address)).toEqual([olivia])

      // THEN: The server printed its boot line, and no line naming the address a copy went to
      const output = serverOutput()
      expect(output).toContain('[CLI] App: tasting-copy-audience-app')
      expect(output).not.toContain(olivia)

      // GIVEN: The same form on an instance with no mail transport, Olivia signed in again
      await signOut()
      await startServerWithSchema(
        tastingApp('tasting-copy-no-mail-app', { answerCopy: true }, { auth: TASTING_AUTH }),
        { mode: 'spawn', freshDatabase: true, env: { SMTP_HOST: '' } }
      )
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: olivia, password: 'OliviaTasting2026!', name: 'Olivia Roux' },
        true
      )

      // WHEN: She opens the form
      await page.goto('/forms/tasting-feedback')
      await expect(page.getByLabel('Your name')).toBeVisible()

      // THEN: No copy is offered, and a tick she posts is not answered as sent
      await expect(
        page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
      ).toHaveCount(0)
      const noTransport = await page.request.post('/api/forms/tasting-feedback/submissions', {
        data: { guest_name: 'Olivia Roux', email: olivia, score: 5, _answerCopy: true },
      })
      expect(noTransport.status()).toBe(201)
      expect(((await noTransport.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()
    }
  )

  test(
    'APP-FORMS-597: a copied answer longer than 500 characters is cut after its 500th character and followed by an ellipsis',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      page,
      startServerWithSchema,
      mailpit,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      // GIVEN: The tasting form offering a copy, and Manon signed in with a confirmed address
      await startServerWithSchema(
        tastingApp('tasting-copy-length-app', { answerCopy: true }, { auth: TASTING_AUTH })
      )
      const manon = mailpit.email('manon.long')
      await confirmedRespondent(
        { createAuthenticatedUser, signIn, signOut, executeQuery },
        { email: manon, password: 'ManonTasting2026!', name: 'Manon Lefort' },
        true
      )

      // WHEN: She asks for a copy of a comment of 3,000 characters whose tail differs from its head
      const head = 'The tagine was tender and the spices were balanced. '.repeat(10).slice(0, 500)
      const tail = ' TAIL-OF-THE-COMMENT'.repeat(125)
      const sent = await page.request.post('/api/forms/tasting-feedback/submissions', {
        data: {
          guest_name: 'Manon Lefort',
          email: manon,
          score: 5,
          comment: `${head}${tail}`,
          _answerCopy: true,
        },
      })
      expect(sent.status()).toBe(201)

      // THEN: The copy holds the first 500 characters and an ellipsis, and nothing after them
      const copy = await mailpit.waitForEmail((email) => email.To[0]?.Address === manon)
      expect(copy.Text).toContain(`${head}…`)
      expect(copy.Text).not.toContain('TAIL-OF-THE-COMMENT')
      expect(copy.HTML).not.toContain('TAIL-OF-THE-COMMENT')
    }
  )

  // REGRESSION-SPLIT: suite-perf 30s — the onSuccess regression already boots a dozen configs; the endings need the tasting config and a page without scripts, so they boot here instead of growing that regression.
  test(
    'APP-FORMS-ONSUCCESS-AND-ONERROR-ENDINGS-REGRESSION: a tasting club thanks a delighted guest and apologises to an unhappy one',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      mailpit,
      serverOutput,
      createAuthenticatedUser,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const accounts = { createAuthenticatedUser, signIn, signOut, executeQuery }
      await startServerWithSchema(tastingApp('tasting-regression-app'))

      await test.step("APP-FORMS-583: each score meets its ending, a middle score the form's own success", async () => {
        await expectEndingsChosenByScore(page)
      })

      await test.step('APP-FORMS-585: posted without JavaScript, the apology page answers', async () => {
        await page.goto('/forms/tasting-feedback')
        const still = await sendTastingWithoutScript(
          browser,
          new URL(page.url()).origin,
          '/forms/tasting-feedback',
          { name: 'Hugo Blanc', email: 'hugo@blanc.example', score: 2 }
        )
        await expect(still.getByRole('heading', { name: 'We are sorry' })).toBeVisible()
      })

      await test.step('APP-FORMS-584: the server names the ending its stored answers chose, whatever the browser claims', async () => {
        const low = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: { guest_name: 'Élise Martin', email: 'elise@martin.example', score: 1, ending: 2 },
        })
        expect(low.status()).toBe(201)
        expect(((await low.json()) as { ending?: number }).ending).toBe(1)
      })

      await test.step('APP-FORMS-586: an ending naming a field the form does not have is refused', async () => {
        await expect(
          startServerWithSchema(
            tastingApp('ending-unknown-field-regression-app', {
              endings: [
                {
                  when: { field: 'wine_pairing', operator: 'eq', value: 'red' },
                  onSuccess: { type: 'message', message: 'Cheers.' },
                },
              ],
            })
          )
        ).rejects.toThrow(/tasting-feedback[\s\S]*ending 1[\s\S]*wine_pairing/)
      })

      // The copy of the answers: the club's guests have accounts.
      await startServerWithSchema(
        tastingApp(
          'tasting-copy-regression-app',
          { answerCopy: true, fields: [...TASTING_FIELDS, SEASONING_MATRIX] },
          { auth: TASTING_AUTH }
        )
      )

      await test.step("APP-FORMS-587: a confirmed guest's ticked copy reaches her account's address, never the one she typed, the matrix row by row, the hidden table number left out", async () => {
        const ines = mailpit.email('ines.regression')
        const typed = mailpit.email('ines.typed.regression')
        await confirmedRespondent(
          accounts,
          { email: ines, password: 'InesTasting2026!', name: 'Inès Moreau' },
          true
        )
        await page.goto('/forms/tasting-feedback')
        await page.getByRole('checkbox', { name: 'Email me a copy of my answers' }).check()
        await seasonDishes(page)
        await sendTasting(
          page,
          { name: 'Inès Moreau', email: typed, score: 4 },
          '<b>Loved the tagine</b>'
        )
        await expect(page.getByRole('status')).toContainText(
          'A copy of your answers is on its way to your email address.'
        )
        const copy = await mailpit.waitForEmail(
          (email) =>
            email.To[0]?.Address === ines &&
            email.Subject === 'Your answers to How was the tasting?'
        )
        expect(copy.Text).toContain('Lamb tagine: Just right')
        expect(copy.HTML).toContain('&lt;b&gt;Loved the tagine&lt;/b&gt;')
        expect(copy.Text).not.toContain('Table 12')
        expect((await mailpit.getEmails()).some((email) => email.To[0]?.Address === typed)).toBe(
          false
        )
      })

      await test.step('APP-FORMS-597: a copied answer longer than 500 characters is cut there, with an ellipsis', async () => {
        const manon = mailpit.email('manon.regression')
        await confirmedRespondent(
          accounts,
          { email: manon, password: 'ManonTasting2026!', name: 'Manon Lefort' },
          true
        )
        const head = 'The tagine was tender and the spices were balanced. '.repeat(10).slice(0, 500)
        const sent = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: {
            guest_name: 'Manon Lefort',
            email: manon,
            score: 5,
            comment: `${head}${' TAIL-OF-THE-COMMENT'.repeat(125)}`,
            _answerCopy: true,
          },
        })
        expect(sent.status()).toBe(201)
        const copy = await mailpit.waitForEmail((email) => email.To[0]?.Address === manon)
        expect(copy.Text).toContain(`${head}…`)
        expect(copy.Text).not.toContain('TAIL-OF-THE-COMMENT')
      })

      await test.step('APP-FORMS-588: the copy box sits on the last step, at least 24 px, in French too; a copy naming an email question is refused', async () => {
        await expect(
          startServerWithSchema(
            tastingApp(
              'copy-email-field-regression-app',
              { answerCopy: { emailField: 'email' } },
              { auth: TASTING_AUTH }
            )
          )
        ).rejects.toThrow(/tasting-feedback[\s\S]*answerCopy/)
        await startServerWithSchema(
          tastingApp(
            'copy-steps-regression-app',
            {
              layout: 'multi-step',
              answerCopy: true,
              steps: [
                { id: 'you', title: 'About you', fields: ['guest_name', 'email', 'table_number'] },
                { id: 'tasting', title: 'The tasting', fields: ['score', 'comment'] },
              ],
            },
            { auth: TASTING_AUTH, languages: TASTING_LANGUAGES }
          )
        )
        await confirmedRespondent(
          accounts,
          {
            email: 'karim.regression@haddad.example',
            password: 'KarimTasting2026!',
            name: 'Karim',
          },
          true
        )
        await page.goto('/forms/tasting-feedback')
        await expect(
          page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
        ).toHaveCount(0)
        await page.getByLabel('Your name').fill('Karim Haddad')
        await page.getByLabel('Email').fill('karim.regression@haddad.example')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(
          page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
        ).toBeVisible()
        const label = page.locator('label', { hasText: 'Email me a copy of my answers' })
        expect((await label.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24)
        await page.goto('/forms/tasting-feedback?lang=fr')
        await page.getByLabel('Your name').fill('Karim Haddad')
        await page.getByLabel('Email').fill('karim.regression@haddad.example')
        await page.getByRole('button', { name: 'Suivant' }).click()
        await expect(
          page.getByRole('checkbox', { name: "M'envoyer une copie de mes réponses par e-mail" })
        ).toBeVisible()
      })

      await test.step('APP-FORMS-596: no box and no mail for a visitor, an unconfirmed account or an instance without mail; no printed line carries the address', async () => {
        await signOut()
        await startServerWithSchema(
          tastingApp(
            'tasting-copy-audience-regression-app',
            { answerCopy: true },
            { auth: TASTING_AUTH }
          ),
          { mode: 'spawn', freshDatabase: true }
        )
        const stranger = mailpit.email('lucie.stranger.regression')
        await page.goto('/forms/tasting-feedback')
        await expect(page.getByLabel('Your name')).toBeVisible()
        await expect(
          page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
        ).toHaveCount(0)
        const anonymous = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: { guest_name: 'Lucie Arnaud', email: stranger, score: 5, _answerCopy: true },
        })
        expect(anonymous.status()).toBe(201)
        expect(((await anonymous.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()

        const unconfirmed = mailpit.email('noah.unconfirmed.regression')
        await confirmedRespondent(
          accounts,
          { email: unconfirmed, password: 'NoahTasting2026!', name: 'Noah Petit' },
          false
        )
        const notConfirmed = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: { guest_name: 'Noah Petit', email: unconfirmed, score: 4, _answerCopy: true },
        })
        expect(((await notConfirmed.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()

        const olivia = mailpit.email('olivia.confirmed.regression')
        await signOut()
        await confirmedRespondent(
          accounts,
          { email: olivia, password: 'OliviaTasting2026!', name: 'Olivia Roux' },
          true
        )
        const confirmed = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: { guest_name: 'Olivia Roux', email: olivia, score: 5, _answerCopy: true },
        })
        expect(((await confirmed.json()) as { answerCopy?: string }).answerCopy).toBe('sent')
        await mailpit.waitForEmail((email) => email.To[0]?.Address === olivia)
        const recipients = (await mailpit.getEmails())
          .filter((email) => email.Subject.startsWith('Your answers to'))
          .map((email) => email.To[0]?.Address)
        expect(recipients).not.toContain(stranger)
        expect(recipients).not.toContain(unconfirmed)
        expect(serverOutput()).not.toContain(olivia)

        await signOut()
        await startServerWithSchema(
          tastingApp(
            'tasting-copy-no-mail-regression-app',
            { answerCopy: true },
            { auth: TASTING_AUTH }
          ),
          { mode: 'spawn', freshDatabase: true, env: { SMTP_HOST: '' } }
        )
        await confirmedRespondent(
          accounts,
          { email: olivia, password: 'OliviaTasting2026!', name: 'Olivia Roux' },
          true
        )
        await page.goto('/forms/tasting-feedback')
        await expect(page.getByLabel('Your name')).toBeVisible()
        await expect(
          page.getByRole('checkbox', { name: 'Email me a copy of my answers' })
        ).toHaveCount(0)
        const noTransport = await page.request.post('/api/forms/tasting-feedback/submissions', {
          data: { guest_name: 'Olivia Roux', email: olivia, score: 5, _answerCopy: true },
        })
        expect(((await noTransport.json()) as { answerCopy?: string }).answerCopy).toBeUndefined()
      })
    }
  )
})
