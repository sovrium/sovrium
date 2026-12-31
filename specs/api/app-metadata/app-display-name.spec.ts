/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for the App Display Name Property
 *
 * Source: src/domain/models/app/display-name.ts
 * Source: src/domain/models/app/display-name-service.ts
 *
 * `name` is an identifier — lowercase, URL-safe, the root of the hosted
 * address. `displayName` is the name people read. The surfaces that print the
 * app's name print the display name when one is declared, and EXACTLY what
 * they printed before when none is: `-002` is that half, the control `-001` is
 * measured against.
 */

test(
  'APP-DISPLAY-NAME-001: the default home page heading and title print the declared display name',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app whose people-facing name is not its identifier
    await startServerWithSchema(
      { name: 'acme-crm', displayName: 'Acme CRM' },
      { useDatabase: false }
    )

    // WHEN: a visitor opens the default home page
    await page.goto('/')

    // THEN: the heading and the document title carry the display name
    await expect(page.getByTestId('app-name-heading')).toHaveText('Acme CRM')
    await expect(page).toHaveTitle('Acme CRM - Powered by Sovrium')

    // AND: the identifier is printed nowhere a reader looks
    await expect(page.getByTestId('app-name-heading')).not.toHaveText('acme-crm')
  }
)

test(
  'APP-DISPLAY-NAME-002: without a display name the home page prints the name exactly as declared',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an app declaring no display name
    await startServerWithSchema({ name: 'acme-crm' }, { useDatabase: false })

    // WHEN: a visitor opens the default home page
    await page.goto('/')

    // THEN: the slug is printed verbatim — not title-cased into "Acme Crm"
    await expect(page.getByTestId('app-name-heading')).toHaveText('acme-crm')
    await expect(page).toHaveTitle('acme-crm - Powered by Sovrium')
  }
)

test(
  'APP-DISPLAY-NAME-003: a display name spanning two lines is refused at boot',
  { tag: ['@spec', '@domain:schema'] },
  async ({ startServerWithSchema }) => {
    // GIVEN/WHEN: a display name with a line break, which one line of chrome
    // cannot hold
    const boot = startServerWithSchema(
      { name: 'acme-crm', displayName: 'Acme\nCRM' },
      { useDatabase: false }
    )

    // THEN: the server refuses to start, naming the rule
    await expect(boot).rejects.toThrow(/single line/)
  }
)

/** The workshop's identifier, and the name its people read. */
const WORKSHOP_NAME = 'atelier-orders'
const WORKSHOP_DISPLAY_NAME = 'Atelier Marceau'

test(
  'APP-DISPLAY-NAME-004: the account emails an app sends speak under its display name, in their subject, their text and their sender name, never under its identifier',
  { tag: ['@spec', '@domain:schema'] },
  async ({ request, startServerWithSchema, mailpit }) => {
    // GIVEN: a workshop named for its people, whose addresses must be confirmed
    await startServerWithSchema({
      name: WORKSHOP_NAME,
      displayName: WORKSHOP_DISPLAY_NAME,
      auth: {
        allowSignUp: true,
        strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
      },
    })
    const camille = mailpit.email('camille.roux')

    // WHEN: Camille signs up
    const signedUp = await request.post('/api/auth/sign-up/email', {
      data: { name: 'Camille Roux', email: camille, password: 'Reliure-Camille-2026!' },
    })
    expect(signedUp.status()).toBe(200)

    // THEN: the confirmation email names the workshop by its display name
    const verification = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
    expect(verification.Subject).toBe(`Verify your ${WORKSHOP_DISPLAY_NAME} email address`)
    expect(verification.Text).toContain(`Welcome to ${WORKSHOP_DISPLAY_NAME}!`)
    expect(verification.From.Name).not.toBe(WORKSHOP_NAME)
    expect(`${verification.Subject} ${verification.Text}`).not.toContain(WORKSHOP_NAME)

    // WHEN: she asks for a reset link
    const asked = await request.post('/api/auth/request-password-reset', {
      data: { email: camille, redirectTo: '/reset-password/new' },
    })
    expect(asked.status()).toBe(200)

    // THEN: the reset email names it by its display name too
    const reset = await mailpit.waitForEmail(
      (e) => e.To[0]?.Address === camille && e.ID !== verification.ID
    )
    expect(reset.Subject).toBe(`Reset your ${WORKSHOP_DISPLAY_NAME} password`)
    expect(reset.From.Name).not.toBe(WORKSHOP_NAME)
    expect(`${reset.Subject} ${reset.Text}`).not.toContain(WORKSHOP_NAME)
  }
)

test(
  'APP-DISPLAY-NAME-005: the password prompt of a form and the notice of compulsory two-step enrolment name the app by its display name',
  { tag: ['@spec', '@domain:schema'] },
  async ({ page, startServerWithSchema, signUp }) => {
    // GIVEN: a workshop named for its people, whose suppliers' survey is behind a shared password
    await startServerWithSchema(
      {
        name: WORKSHOP_NAME,
        displayName: WORKSHOP_DISPLAY_NAME,
        env: [
          {
            key: 'SUPPLIER_SURVEY_PASSWORD',
            description: 'Supplier survey password',
            required: true,
          },
        ],
        tables: [
          {
            id: 1,
            name: 'supplier_answers',
            fields: [{ id: 1, name: 'company', type: 'single-line-text', required: true }],
            permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'supplier-survey',
            title: 'Supplier survey',
            submitTo: { table: 'supplier_answers' },
            access: { require: 'all', password: '$env.SUPPLIER_SURVEY_PASSWORD' },
            fields: [{ kind: 'table-field', column: 'company', required: true }],
          },
        ],
      },
      { env: { SUPPLIER_SURVEY_PASSWORD: 'linen-harbour-58' } }
    )

    // WHEN: a supplier opens the survey
    await page.goto('/forms/supplier-survey')

    // THEN: the prompt names the workshop by its display name, never by its identifier
    await expect(
      page.getByText(
        `${WORKSHOP_DISPLAY_NAME} protects this address. Type the password you were given to open it.`
      )
    ).toBeVisible()
    expect(await page.locator('main').innerText()).not.toContain(WORKSHOP_NAME)

    // GIVEN: the workshop requiring two-step verification of every account, and Margot signed in
    await startServerWithSchema(
      {
        name: WORKSHOP_NAME,
        displayName: WORKSHOP_DISPLAY_NAME,
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }],
          twoFactor: { required: { enrolPage: '/security' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-GB', title: 'Orders', description: 'The workshop order book' },
            components: [{ type: 'text', element: 'h1', content: 'Order book' }],
          },
          {
            name: 'security',
            path: '/security',
            meta: {
              lang: 'en-GB',
              title: 'Security',
              description: 'Turn on two-step verification',
            },
            components: [
              {
                type: 'form',
                props: { id: 'turn-on-two-step' },
                action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Turn on' },
              },
            ],
          },
        ],
      },
      { freshDatabase: true }
    )
    await signUp({
      name: 'Margot Lefebvre',
      email: 'margot.lefebvre@atelier-marceau.example',
      password: 'Reliure-Margot-2026!',
    })
    await page.context().clearCookies()
    const signedIn = await page.request.post('/api/auth/sign-in/email', {
      data: { email: 'margot.lefebvre@atelier-marceau.example', password: 'Reliure-Margot-2026!' },
    })
    expect(signedIn.status()).toBe(200)

    // WHEN: she opens the order book and is sent to enrol
    await page.goto('/')
    await expect(page).toHaveURL(/\/security(\?|$)/)

    // THEN: the notice names the workshop by its display name
    await expect(page.getByRole('status')).toHaveText(
      `${WORKSHOP_DISPLAY_NAME} requires two-step verification for your account. Turn it on to continue.`
    )
  }
)

// ============================================================================
// REGRESSION TEST (@regression)
// ============================================================================

test(
  'APP-DISPLAY-NAME-REGRESSION: an app prints its declared display name, prints its name verbatim without one, and refuses a two-line display name',
  { tag: ['@regression', '@domain:schema'] },
  async ({ page, request, startServerWithSchema, mailpit }) => {
    await test.step('APP-DISPLAY-NAME-001: the home page prints the display name', async () => {
      await startServerWithSchema(
        { name: 'acme-crm', displayName: 'Acme CRM' },
        { useDatabase: false }
      )
      await page.goto('/')
      await expect(page.getByTestId('app-name-heading')).toHaveText('Acme CRM')
      await expect(page).toHaveTitle('Acme CRM - Powered by Sovrium')
    })

    await test.step('APP-DISPLAY-NAME-002: without one it prints the name verbatim', async () => {
      await startServerWithSchema({ name: 'acme-crm' }, { useDatabase: false })
      await page.goto('/')
      await expect(page.getByTestId('app-name-heading')).toHaveText('acme-crm')
      await expect(page).toHaveTitle('acme-crm - Powered by Sovrium')
    })

    await test.step('APP-DISPLAY-NAME-003: a two-line display name is refused', async () => {
      await expect(
        startServerWithSchema(
          { name: 'acme-crm', displayName: 'Acme\nCRM' },
          { useDatabase: false }
        )
      ).rejects.toThrow(/single line/)
    })

    await test.step('APP-DISPLAY-NAME-004: the account emails speak under the display name', async () => {
      await startServerWithSchema({
        name: WORKSHOP_NAME,
        displayName: WORKSHOP_DISPLAY_NAME,
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        },
      })
      const camille = mailpit.email('camille.roux')
      const signedUp = await request.post('/api/auth/sign-up/email', {
        data: { name: 'Camille Roux', email: camille, password: 'Reliure-Camille-2026!' },
      })
      expect(signedUp.status()).toBe(200)
      const verification = await mailpit.waitForEmail((e) => e.To[0]?.Address === camille)
      expect(verification.Subject).toBe(`Verify your ${WORKSHOP_DISPLAY_NAME} email address`)
      expect(verification.From.Name).not.toBe(WORKSHOP_NAME)
      expect(`${verification.Subject} ${verification.Text}`).not.toContain(WORKSHOP_NAME)
    })

    await test.step('APP-DISPLAY-NAME-005: the password prompt names the app by its display name', async () => {
      await startServerWithSchema(
        {
          name: WORKSHOP_NAME,
          displayName: WORKSHOP_DISPLAY_NAME,
          env: [{ key: 'SURVEY_PASSWORD', description: 'Survey password', required: true }],
          tables: [
            {
              id: 1,
              name: 'supplier_answers',
              fields: [{ id: 1, name: 'company', type: 'single-line-text', required: true }],
              permissions: { read: ['admin'], create: 'all', update: ['admin'], delete: ['admin'] },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'supplier-survey',
              title: 'Supplier survey',
              submitTo: { table: 'supplier_answers' },
              access: { require: 'all', password: '$env.SURVEY_PASSWORD' },
              fields: [{ kind: 'table-field', column: 'company', required: true }],
            },
          ],
        },
        { env: { SURVEY_PASSWORD: 'linen-harbour-58' }, freshDatabase: true }
      )
      await page.goto('/forms/supplier-survey')
      await expect(
        page.getByText(
          `${WORKSHOP_DISPLAY_NAME} protects this address. Type the password you were given to open it.`
        )
      ).toBeVisible()
      expect(await page.locator('main').innerText()).not.toContain(WORKSHOP_NAME)
    })
  }
)
