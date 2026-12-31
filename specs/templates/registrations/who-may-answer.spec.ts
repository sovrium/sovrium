/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  FORM,
  PRIYA,
  RESPONSES,
  asStranger,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './riverside'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: who may answer (area ACC)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-007)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, ACC-01 to ACC-04
 *
 * Every row in scope is wired by the template, so each criterion asserts what
 * it does today, and the regression folds them. Each starts from a stranger
 * with no session. The app boots with the group registration's password and
 * with mail pointed at the shared mail catcher, for the sign-in link.
 */

const mailpit = new MailpitHelper()

/** The group registration's shared password, given to the boot as an operator sets it. */
const GROUP_PASSWORD = 'riverside-groups-autumn-2026'

/** An attendee of the seed: she came to a workshop, and reads no registration. */
const JO = 'jo.okoye@mail.example'

/** The ids of the messages the mail catcher holds for `address`, newest first. */
const mailsTo = async (address: string): Promise<readonly string[]> =>
  (await mailpit.searchMessages(`to:${address}`)).map((mail) => mail.ID)

/**
 * The sign-in link this booted copy mailed to `address`, in a message that was
 * not there `before`. The mail catcher is shared by every test, and the address
 * is the seed's, so the link is also told apart by the copy it leads back to.
 */
async function mailedLink(
  url: string,
  address: string,
  before: readonly string[]
): Promise<string> {
  const found: { link: string | undefined } = { link: undefined }
  await expect
    .poll(
      async () => {
        for (const id of (await mailsTo(address)).filter((one) => !before.includes(one))) {
          const { Text } = await mailpit.getEmailById(id)
          found.link ??= Text.match(/https?:\/\/\S+/g)?.find((link) => link.startsWith(`${url}/`))
        }
        return found.link !== undefined
      },
      { message: `a sign-in link mailed to ${address}`, timeout: 30_000 }
    )
    .toBe(true)
  return found.link ?? ''
}

/** The team's pages, each behind a sign-in. */
const TEAM_PAGES = ['/', '/workshop_registration_responses', '/workshops', '/workshops/calendar']

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-049 — ACC-01 */
async function expectFormOpenSheetClosed(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  // Anyone with the link answers the form
  expect((await page.goto(`${url}${FORM}`))?.status()).toBe(200)
  // The sheet and the workshops ask for an account
  for (const path of TEAM_PAGES) {
    await page.goto(`${url}${path}`)
    await expect(page, path).toHaveURL(/\/sign-in/)
  }
  expect((await fetch(`${url}/api/tables/${RESPONSES}/records`)).ok).toBe(false)
}

/** APP-TEMPLATE-REGISTRATIONS-050 — ACC-02 */
async function expectMembersOnlyForm(page: Page, url: string): Promise<void> {
  // A stranger is sent to sign in
  await page.context().clearCookies()
  await page.goto(`${url}/forms/members-evening`)
  await expect(page).toHaveURL(/\/sign-in/)
  // A member signed in with her confirmed riverside-makers.example address answers it
  await signIn(page, url, PRIYA)
  const opened = await page.goto(`${url}/forms/members-evening`)
  expect(opened?.status()).toBe(200)
  await expect(page.locator('form[data-form-name="members-evening"]')).toBeVisible()
  await page.context().clearCookies()
}

/** APP-TEMPLATE-REGISTRATIONS-076 — ACC-03 */
async function expectGroupFormBehindAPassword(browser: Browser, url: string): Promise<void> {
  // The scaffold names the variable that holds the password, never a password
  const env = await scaffoldFile('.env.example')
  expect(env).toMatch(/^#?\s*GROUP_REGISTRATION_PASSWORD=/m)
  expect(env).not.toContain(GROUP_PASSWORD)
  await asStranger(browser, async (page) => {
    // A visitor sees a password prompt and nothing of the form
    await page.goto(`${url}/forms/group-registration`)
    await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password')
    expect(await page.content()).not.toContain('Register a group')
    expect(await page.content()).not.toContain('School or association')
    // A wrong password opens nothing
    await page.getByLabel('Password').fill('not-the-password')
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(page.getByLabel('Password')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Register a group' })).toHaveCount(0)
    // The right one opens the group registration, at its own address
    await page.getByLabel('Password').fill(GROUP_PASSWORD)
    await page.getByRole('button', { name: 'Unlock' }).click()
    await expect(page.getByRole('heading', { name: 'Register a group' })).toBeVisible()
    await expect(page.getByLabel('School or association')).toBeVisible()
    await expect(page).toHaveURL(/\/forms\/group-registration/)
  })
}

/** APP-TEMPLATE-REGISTRATIONS-087 — ACC-04 */
async function expectFeedbackAfterAMailedLink(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    // Someone who is not signed in is sent to ask for a link
    await page.goto(`${url}/forms/workshop-feedback`)
    await expect(page).toHaveURL(/\/sign-in\/link/)
    await expect(page.getByRole('heading', { level: 1, name: 'Get a sign-in link' })).toBeVisible()
    // Jo types the address she registered with, and the link arrives there
    await waitForIslandReady(page, '[data-island="auth-form"]')
    const before = await mailsTo(JO)
    await page.getByLabel(/email/i).fill(JO)
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await expect(page.getByText('Check your inbox')).toBeVisible()
    // Opening it signs her in, and the feedback form is hers to answer
    await page.goto(await mailedLink(url, JO, before))
    await page.goto(`${url}/forms/workshop-feedback`)
    await expect(page.getByRole('heading', { name: 'How was your workshop?' })).toBeVisible()
    await expect(page.getByText('Which workshop did you join?').first()).toBeVisible()
    // Her home holds that form and nothing of the team's summary
    await page.goto(`${url}/`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Thanks for coming to Riverside Makers' })
    ).toBeVisible()
    await expect(page.locator('form[data-form-name="workshop-feedback"]')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Summary' })).toHaveCount(0)
    await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(0)
    // And she reads no registration
    const registrations = await page.request.get(`${url}/api/tables/${RESPONSES}/records`)
    expect(registrations.status()).toBe(404)
  })
}

test.describe('US-TEMPLATE-REGISTRATIONS-007: Who may answer', () => {
  // The copy knows its own address, so the sign-in link it mails leads back to it
  const app = useSeededTemplate(
    () => ({
      ...mailpit.getSmtpEnv('noreply@sovrium.example'),
      GROUP_REGISTRATION_PASSWORD: GROUP_PASSWORD,
    }),
    { ownAddress: true }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-049: ACC-01 · anyone with its link answers the form, while the sheet and the workshops ask for an account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a stranger with no session
      // WHEN: they open the form, then each team page and the responses API
      // THEN: the form answers, every team page sends them to sign in, and the API gives nothing
      await expectFormOpenSheetClosed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-050: ACC-02 · the template adds a members evening form that only signed-in members with a riverside-makers.example address may answer',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /forms/members-evening asks for a member and the makerspace email domain
      // WHEN: a stranger opens it, then Priya signed in
      // THEN: the stranger is sent to sign in, and Priya is given the form
      await expectMembersOnlyForm(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-076: ACC-03 · the group registration opens only with the shared password the team gave, read from GROUP_REGISTRATION_PASSWORD',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template booted with a password in GROUP_REGISTRATION_PASSWORD
      // WHEN: a visitor opens /forms/group-registration, types a wrong password, then the right one
      // THEN: only the prompt shows until the right one opens the form, and .env.example names the variable
      await expectGroupFormBehindAPassword(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-087: ACC-04 · someone who came to a workshop signs in with a mailed link to give feedback, and reads no registration',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: Jo, an attendee of the seed, not signed in
      // WHEN: she opens the feedback form, asks for a link at her address, and follows it
      // THEN: the feedback form is hers to answer, her home holds only that form, and the registrations answer 404
      await expectFeedbackAfterAMailedLink(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-ACC-REGRESSION: the form is open, the answers are not',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-050: the template adds a members evening form that only', async () => {
        await expectMembersOnlyForm(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-049: open form, closed sheet', async () => {
        await expectFormOpenSheetClosed(page, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-076: the group form behind its password', async () => {
        await expectGroupFormBehindAPassword(browser, app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-087: feedback after a mailed link', async () => {
        await expectFeedbackAfterAMailedLink(browser, app.url())
      })
    }
  )
})
