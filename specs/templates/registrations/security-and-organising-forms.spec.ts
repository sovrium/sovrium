/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  FORM,
  PRIYA,
  RESPONSES,
  SAM,
  SEED_PASSWORD,
  apiAs,
  listRecords,
  removeRegistrations,
  scaffoldFile,
  scaffoldNotes,
  sendRegistration,
  signIn,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: security and organising forms (area ADM)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-008)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, ADM-01 to ADM-07
 *
 * ADM-02 to ADM-07 assert what the template does, and the regression replays them; ADM-01 is a
 * `host` row (below), and its criterion is `test.fixme`. The criteria on what the scaffold says
 * read the scaffold; the others use a booted copy, as Sam unless the criterion names someone else.
 */

/** The six forms of the app, as the page of its forms links them. */
const FORMS = [
  FORM,
  '/forms/safety-check',
  '/forms/members-evening',
  '/forms/group-registration',
  '/forms/workshop-feedback',
  '/forms/junior-workshops',
] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/**
 * APP-TEMPLATE-REGISTRATIONS-051 — ADM-01. The row is tagged `host:secrets` (DEC-1564): an
 * operator keeps the key and scans files the same way on any instance, so no template wires it and
 * the criterion stays `test.fixme` by rule.
 */
async function expectProtectionExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_ENCRYPTION_KEY')
  expect(notes).toMatch(/malware/i)
}

/** APP-TEMPLATE-REGISTRATIONS-052 — ADM-03 */
async function expectSecondFormExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/(another|a second) form/i)
}

/** APP-TEMPLATE-REGISTRATIONS-061 — ADM-02 */
async function expectFileQuestionsSwitchExplained(page: Page, url: string): Promise<void> {
  // The operator's switch for file questions, and the card numbers the answers refuse
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_FORM_FILE_UPLOADS=off')
  expect(notes).toMatch(/dataProtection/)
  // The engine's .env.example names the variable already: the template's own line says
  // what turning it off costs this app, its project photo question
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('# SOVRIUM_FORM_FILE_UPLOADS=on')
  expect(env).toMatch(/project photo/)
  // And the registrations table refuses a card number pasted into the accessibility note
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const refused = await sendRegistration(url, {
    email: 'card.paste@mail.example',
    full_name: 'Remy Card',
    track: 'Electronics',
    session: session.id,
    accessibility_needs: 'My card for the deposit is 4242 4242 4242 4242',
  })
  // Refused on the field, without repeating the value
  expect(refused.status).toBe(400)
  const body = (await refused.json()) as {
    readonly error?: string
    readonly fieldErrors?: ReadonlyArray<{ readonly name: string }>
  }
  expect(body.error).toBe('validation_failed')
  expect(body.fieldErrors?.map((error) => error.name)).toContain('accessibility_needs')
  expect(JSON.stringify(body)).not.toContain('4242 4242 4242 4242')
  expect(
    (await listRecords(page.request, url, RESPONSES)).filter(
      (r) => r.fields['email'] === 'card.paste@mail.example'
    )
  ).toHaveLength(0)
}

/** APP-TEMPLATE-REGISTRATIONS-081 — ADM-04 */
async function expectTwoStepSignIn(url: string): Promise<void> {
  const priya = await apiAs(url, PRIYA)
  // As her own page asks it, from the address of the app
  const asked = { data: { password: SEED_PASSWORD }, headers: { origin: url } }
  try {
    const enabled = await priya.post(`${url}/api/auth/two-factor/enable`, asked)
    expect(enabled.status()).toBe(200)
    // What her authenticator app scans
    expect(JSON.stringify(await enabled.json())).toContain('otpauth://')
  } finally {
    await priya.post(`${url}/api/auth/two-factor/disable`, asked)
    await priya.dispose()
  }
}

/** APP-TEMPLATE-REGISTRATIONS-082 — ADM-05 */
async function expectTwoYearRetention(): Promise<void> {
  const table = await scaffoldFile('config/tables/workshop_registration_responses.yaml')
  const declared = Bun.YAML.parse(table) as {
    readonly retention?: { readonly field?: string; readonly days?: number }
  }
  expect(declared.retention).toEqual({ field: 'submitted', days: 730 })
}

/** APP-TEMPLATE-REGISTRATIONS-083 — ADM-06 */
async function expectAllFormsPage(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/all-forms`)
  await expect(page.getByRole('heading', { level: 1, name: 'All forms' })).toBeVisible()
  // Every form of the app has a card with its link
  for (const form of FORMS) {
    await expect(page.locator(`section[aria-label] a[href="${form}"]`), form).toHaveCount(1)
  }
  // The registration form's card counts its registrations
  const registrations = page
    .getByRole('region', { name: 'Workshop registration', exact: true })
    .locator('[data-component-type="kpi"]')
    .filter({ hasText: 'Registrations' })
  await expect(registrations).toContainText('7')
  // The count is read from the registrations, never written on the page
  const email = 'noor.haddad@mail.example'
  const session = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  try {
    const sent = await sendRegistration(url, {
      email,
      full_name: 'Noor Haddad',
      track: 'Electronics',
      session: session.id,
    })
    expect(sent.status).toBe(201)
    await page.reload()
    await expect(registrations).toContainText('8')
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-086 — ADM-07 */
async function expectJuniorDraft(page: Page, url: string): Promise<void> {
  // Not published yet: to a visitor the draft does not exist, as an unknown form does not
  const draft = await fetch(`${url}/forms/junior-workshops`, { redirect: 'manual' })
  const unknown = await fetch(`${url}/forms/no-such-form`, { redirect: 'manual' })
  expect(unknown.status).toBe(404)
  expect(draft.status).toBe(404)
  expect(await draft.text()).not.toContain('Workshops for 12 to 16 year olds')
  // Sam, an admin, previews it under the draft notice
  await page.goto(`${url}/forms/junior-workshops`)
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workshops for 12 to 16 year olds' })
  ).toBeVisible()
  await expect(page.getByText('Draft: only admins see this form.')).toBeVisible()
}

test.describe('US-TEMPLATE-REGISTRATIONS-008: Security and organising forms', () => {
  // The copy knows its own address, which a change to an account is checked against
  const app = useSeededTemplate({}, { ownAddress: true })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-051: ADM-01 · the template tells, in the scaffold notes, how the answers are encrypted with SOVRIUM_ENCRYPTION_KEY and how to check uploaded files for malware',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the security note
      // WHEN: its notes are read
      // THEN: it names SOVRIUM_ENCRYPTION_KEY and malware
      await expectProtectionExplained()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-052: ADM-03 · the template tells, in the scaffold notes, how to keep another form beside this one, with a sheet of its own',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the second-form note
      // WHEN: its notes are read
      // THEN: it says how to add another form
      await expectSecondFormExplained()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-061: ADM-02 · the template tells, in the scaffold notes and its .env.example, how to turn file questions off with SOVRIUM_FORM_FILE_UPLOADS=off, and its dataProtection rule refuses a card number in an answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template scaffolded and booted, whose template.yaml writes the data-loss note and the table declares the rule
      // WHEN: its notes and .env.example are read, and a registration pastes a card number in its note
      // THEN: they name the switch and the rule, and the registration is refused with nothing stored
      await expectFileQuestionsSwitchExplained(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-081: ADM-04 · a member of the team can protect the account with an authenticator app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted, and Priya signed in with her password
      // WHEN: she turns two-step sign-in on for her account
      // THEN: she receives the code her authenticator app scans
      await expectTwoStepSignIn(app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-082: ADM-05 · the template keeps a registration for two years after it was submitted, then removes it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded
      // WHEN: the registrations table is read
      // THEN: it keeps a registration 730 days, counted from the day it was submitted
      await expectTwoYearRetention()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-083: ADM-06 · the All forms page lists every form with its link, and counts the registrations',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template and Sam signed in
      // WHEN: he opens /all-forms, then one more person registers
      // THEN: the six forms are listed with their links, and the count of registrations goes from 7 to 8
      await expectAllFormsPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-086: ADM-07 · the form for younger makers stays a draft: a visitor finds no form there, and an admin previews it under the draft notice',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the form for younger makers, kept as a draft
      // WHEN: a visitor opens its address, then Sam does
      // THEN: the visitor gets the answer of an unknown form, and Sam the form under its draft notice
      await expectJuniorDraft(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-ADM-REGRESSION: the answers are protected, and the forms kept in order',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      // APP-TEMPLATE-REGISTRATIONS-051 stays test.fixme: a host, secrets row no template can wire.

      await test.step('APP-TEMPLATE-REGISTRATIONS-052: another form', async () => {
        await expectSecondFormExplained()
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-061: data loss prevention', async () => {
        await expectFileQuestionsSwitchExplained(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-081: two-step sign-in', async () => {
        await expectTwoStepSignIn(app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-082: two years of registrations', async () => {
        await expectTwoYearRetention()
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-083: the page of the forms', async () => {
        await expectAllFormsPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-086: the draft for younger makers', async () => {
        await expectJuniorDraft(page, app.url())
      })
    }
  )
})
