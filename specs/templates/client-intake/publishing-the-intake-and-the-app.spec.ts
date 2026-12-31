/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMARA,
  INES,
  INTAKE,
  asStranger,
  listRecords,
  restoreIntake,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './brightwell'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the client-intake template: publishing the intake and the app (area APP)
 *
 * Source: docs/user-stories/template-apps/client-intake/stories.md (US-TEMPLATE-CLIENT-INTAKE-007)
 * Rows: docs/user-stories/template-apps/client-intake/stories.md, APP-01 to APP-12
 *
 * Every criterion asserts what the template does, and the regression replays them all. No mail
 * server is set: the consent email is read from the server log.
 */

const TEAM_PAGES = [
  '/',
  '/review',
  '/patient_intake_responses',
  '/appointments',
  '/appointments/calendar',
] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-CLIENT-INTAKE-068 — APP-01 */
async function expectOneApp(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const nav = page.getByRole('navigation').first()
  // The intake, the queue, the intakes and the visits, each a page of one sidebar
  for (const label of ['Summary', 'To review', 'All intakes', 'Appointments', 'Calendar']) {
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) }), label).toBeVisible()
  }
  await expect(nav.getByRole('link', { name: 'Open the intake form' })).toHaveAttribute(
    'href',
    INTAKE
  )
}

/** APP-TEMPLATE-CLIENT-INTAKE-069 — APP-04 */
async function expectTeamPagesPrivate(url: string): Promise<void> {
  // The team's pages answer a signed-in account only
  for (const path of TEAM_PAGES) {
    const response = await fetch(`${url}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.status, path).toBeLessThan(400)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }
  // While the intake answers anyone
  expect((await fetch(`${url}${INTAKE}`)).status).toBe(200)
}

/** APP-TEMPLATE-CLIENT-INTAKE-070 — APP-07 */
async function expectShareLink(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // The address to share with patients, a click away on the Summary and in the sidebar
  const links = page.getByRole('link', { name: 'Open the intake form' })
  await expect(links).toHaveCount(2)
  for (const index of [0, 1]) await expect(links.nth(index)).toHaveAttribute('href', INTAKE)
}

/** APP-TEMPLATE-CLIENT-INTAKE-071 — APP-12 */
async function expectConsentSent(page: Page, url: string, output: () => string): Promise<void> {
  // An undecided intake carrying the consent PDF, never sent for signature yet
  const undecided = (await listRecords(page.request, url, 'patient_intake_responses')).filter(
    (r) =>
      r.fields['status'] === 'Waiting for review' &&
      (r.fields['consent_status'] ?? null) === null &&
      r.fields['consent_form'] !== null
  )
  const intake = undecided[0]
  expect(intake, 'an undecided intake whose consent was never sent').toBeDefined()
  const id = intake?.id ?? ''
  try {
    await restoreIntake(page.request, url, id, { status: 'Approved' })
    // The consent PDF goes to the patient for signature, and the intake says it was sent
    await expect
      .poll(
        async () =>
          (await listRecords(page.request, url, 'patient_intake_responses')).find(
            (r) => r.id === id
          )?.fields['consent_status'],
        { timeout: 30_000 }
      )
      .toBe('sent')
    await expect
      .poll(() => output().includes(`To: ${String(intake?.fields['email'])}`), { timeout: 30_000 })
      .toBe(true)
    expect(output()).toContain('/consent/')
  } finally {
    // The consent status is kept by the signing flow; only the review status goes back
    await restoreIntake(page.request, url, id, { status: 'Waiting for review' })
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-072 — APP-02 */
async function expectInstallable(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // A manifest with the clinic's name and an icon, for a phone home screen
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).not.toBeNull()
  const manifest = (await (await page.request.get(new URL(href ?? '', url).toString())).json()) as {
    name?: string
    icons?: readonly unknown[]
  }
  expect(manifest.name).toBe('Brightwell Clinic')
  expect(manifest.icons?.length ?? 0).toBeGreaterThan(0)
}

/** APP-TEMPLATE-CLIENT-INTAKE-073 — APP-05 */
async function expectIntakeBoard(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/board`)
  const board = page.locator('[data-component-type="kanban"]')
  // A column per status, the intakes as cards
  await expect(board.locator('[data-column="Approved"] [data-card]')).toHaveCount(2)
  await expect(board.locator('[data-column="Waiting for review"] [data-card]')).toHaveCount(3)
}

/** The clinic's own website, the one site the spec names as allowed to show the intake. */
const CLINIC_SITE = 'https://www.brightwell.example'

/** APP-TEMPLATE-CLIENT-INTAKE-074 — APP-08 */
async function expectEmbedExplained(url: string): Promise<void> {
  // The notes give the snippet that places the intake on the clinic's website
  const notes = await scaffoldNotes()
  expect(notes).toContain('/forms/embed.js')
  expect(notes).toContain('data-sovrium-form="patient-intake"')
  expect(notes).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
  // The .env.example names the sites allowed, with the clinic's own
  expect(await scaffoldFile('.env.example')).toContain(`SOVRIUM_FORM_EMBED_ORIGINS=${CLINIC_SITE}`)
  // The intake opts in: the site the operator names may frame it
  const intake = await fetch(`${url}${INTAKE}`)
  expect(intake.headers.get('content-security-policy') ?? '').toContain(
    `frame-ancestors 'self' ${CLINIC_SITE}`
  )
  // While a form that does not opt in is framed by no one
  const referral = await fetch(`${url}/forms/gp-referral`)
  expect(referral.headers.get('content-security-policy') ?? '').toContain("frame-ancestors 'none'")
}

/** APP-TEMPLATE-CLIENT-INTAKE-075 — APP-09 */
async function expectRoomChecksFollowedUp(page: Page, browser: Browser, url: string) {
  const amaraContext = await browser.newContext()
  try {
    // The organiser's page lists who has answered this month's room check, and who has not
    await page.goto(`${url}/follow-ups`)
    await expect(page.getByRole('heading', { level: 1, name: 'Follow-ups' })).toBeVisible()
    const waiting = page.getByRole('region', { name: 'Not answered yet', exact: true })
    const answered = page.getByRole('region', { name: 'Answered', exact: true })
    await expect(waiting).toContainText('Amara Osei')
    await expect(answered).toContainText('Tomas Berg')
    await expect(answered).not.toContainText('Amara Osei')
    // A member is not shown the page
    const amara = await amaraContext.newPage()
    await signIn(amara, url, AMARA)
    expect((await amara.goto(`${url}/follow-ups`))?.status()).toBe(404)
    // Amara answers the form assigned to her
    const sent = await amara.request.post(`${url}/api/forms/room-safety-check/submissions`, {
      data: { findings: 'Treatment room 2: the couch lift squeaks when lowered.' },
    })
    expect(sent.ok(), await sent.text()).toBe(true)
    // And the organiser's page moves her to Answered
    await expect
      .poll(
        async () => {
          await page.goto(`${url}/follow-ups`)
          return page.getByRole('region', { name: 'Answered', exact: true }).innerText()
        },
        { timeout: 30_000 }
      )
      .toContain('Amara Osei')
    await expect(
      page.getByRole('region', { name: 'Not answered yet', exact: true })
    ).not.toContainText('Amara Osei')
  } finally {
    await amaraContext.close()
    // Put Amara's assignment back to unanswered, as the admin
    const assignment = (await listRecords(page.request, url, 'assignments')).find((row) =>
      JSON.stringify(row.fields['person']).includes('Amara')
    )
    if (assignment !== undefined) {
      await page.request.patch(`${url}/api/tables/assignments/records/${assignment.id}`, {
        data: { fields: { answered_at: null } },
      })
    }
  }
}

/** APP-TEMPLATE-CLIENT-INTAKE-076 — APP-10 */
async function expectClinicBrand(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    for (const path of ['/sign-in', INTAKE]) {
      await page.goto(`${url}${path}`)
      // The clinic's name, in the tab of an app page and on the logo above a form (whose tab
      // carries the form's own title), its own icon, and never Sovrium's badge
      if (path === INTAKE) {
        await expect(page.getByRole('img', { name: /Brightwell Clinic/ }).first()).toBeVisible()
      } else {
        expect(await page.title(), path).toContain('Brightwell Clinic')
      }
      const icon = await page.locator('link[rel~="icon"]').first().getAttribute('href')
      expect(icon ?? '', path).toMatch(/brightwell|favicon/)
      await expect(page.locator('[data-sovrium-badge]'), path).toHaveCount(0)
    }
  })
  // Signed in, the team pages carry no badge either
  await asStranger(browser, async (page) => {
    await signIn(page, url, INES)
    await page.goto(`${url}/`)
    await expect(page.locator('[data-sovrium-badge]')).toHaveCount(0)
  })
}

/** APP-TEMPLATE-CLIENT-INTAKE-077 — APP-11 */
async function expectSideTabExplained(url: string): Promise<void> {
  const notes = await scaffoldNotes()
  // The launcher opens the intake from a side tab, or as a popup, on the clinic's website
  expect(notes).toContain('data-sovrium-form="patient-intake"')
  expect(notes).toContain('data-sovrium-mode="side-tab"')
  expect(notes).toContain('data-sovrium-label="Book your first visit"')
  expect(notes).toContain('data-sovrium-mode="popup"')
  // The launcher script is served by the app
  const launcher = await fetch(`${url}/forms/embed.js`)
  expect(launcher.status).toBe(200)
  expect(launcher.headers.get('content-type') ?? '').toContain('javascript')
  // And the launcher's frame of the intake answers for the site the operator names
  const framed = await fetch(`${url}${INTAKE}?embed=true`)
  expect(framed.status).toBe(200)
  expect(framed.headers.get('content-security-policy') ?? '').toContain(CLINIC_SITE)
}

/** APP-TEMPLATE-CLIENT-INTAKE-107 — APP-07 */
async function expectIntakeSharedManyWays(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const share = page.getByRole('region', { name: 'Share the intake' })
  // A QR code of the intake's address, to print in the waiting room
  await expect(share.getByRole('img', { name: 'QR code of the intake form' })).toBeVisible()
  // An email invitation, ready to send, carrying the intake's address
  const invite = share.getByRole('link', { name: 'Invite by email' })
  const mailto = (await invite.getAttribute('href')) ?? ''
  expect(mailto).toMatch(/^mailto:/)
  expect(decodeURIComponent(mailto)).toContain(INTAKE)
  // And a share on social media, carrying it too
  const social = share.getByRole('link', { name: 'Share on Facebook' })
  const shared = (await social.getAttribute('href')) ?? ''
  expect(shared).toMatch(/^https:\/\/www\.facebook\.com\/sharer\/sharer\.php\?u=/)
  expect(decodeURIComponent(shared)).toContain(INTAKE)
}

test.describe('US-TEMPLATE-CLIENT-INTAKE-007: Publishing the intake and the app', () => {
  const app = useSeededTemplate({ SOVRIUM_FORM_EMBED_ORIGINS: CLINIC_SITE })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-068: APP-01 · the intake, the review queue, the intakes and the visits come as one app, each a page of its sidebar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Ines signed in
      // WHEN: she reads the sidebar
      // THEN: every page of the clinic and the intake form
      await expectOneApp(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-069: APP-04 · the team pages answer a signed-in account only, while the intake answers anyone',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a caller with no session
      // WHEN: she asks for each team page and for the intake
      // THEN: each team page sends her to sign in, the intake answers
      await expectTeamPagesPrivate(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-070: APP-07 · the Summary links to the intake form, the address to share with patients',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template
      // WHEN: Ines opens the Summary
      // THEN: Open the intake form, linking /forms/patient-intake
      await expectShareLink(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-071: APP-12 · approving an intake that carries the consent PDF sends it to the patient for signature, the intake marked as sent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Felix Brandt's intake, carrying the consent PDF
      // WHEN: it is approved
      // THEN: the consent is sent, a signing link mailed to him
      await expectConsentSent(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-072: APP-02 · the template makes the clinic app installable on a phone home screen, with its name and icon',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares its install manifest
      // WHEN: the Summary is read
      // THEN: a manifest named Brightwell Clinic, with an icon
      await expectInstallable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-073: APP-05 · the template adds a Board page at /board laying the intakes in a column per status',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /board
      // WHEN: Ines opens it
      // THEN: two approved cards, three waiting
      await expectIntakeBoard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-074: APP-08 · the template lets the intake show on the clinic website: the intake opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS, named in its .env.example',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with SOVRIUM_FORM_EMBED_ORIGINS naming the clinic site, where the intake declares embed.enabled
      // WHEN: its scaffold notes and .env.example are read, and the intake and the referral form are fetched
      // THEN: the snippet and the variable; the intake framed by that site, the referral form by none
      await expectEmbedExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-075: APP-09 · the template assigns the monthly room safety check to the practitioners and follows who answered: a Follow-ups page only the admin opens lists who has answered and who has not, and an answer moves its practitioner',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the template, which declares an assignments table, the room-safety-check form for the member role, an automation stamping answered_at, and /follow-ups for the admin; Tomas has answered, Amara has not
      // WHEN: Ines opens Follow-ups, Amara opens it, then Amara answers the form
      // THEN: Amara under Not answered yet and Tomas under Answered; 404 for Amara; then Amara under Answered
      await expectRoomChecksFollowedUp(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-076: APP-10 · the template carries the clinic brand alone: the sign-in page, the intake and the team pages show the clinic name and icon, and no Sovrium badge',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which turns the badge off and gives every page the clinic's title and icon
      // WHEN: a visitor opens the sign-in page and the intake, then Ines the Summary
      // THEN: Brightwell Clinic in the tab, the clinic's icon, and no badge anywhere
      await expectClinicBrand(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-077: APP-11 · the template gives the clinic website a Book your first visit side tab that opens the intake, the launcher snippet in the scaffold notes and its script served by the app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with SOVRIUM_FORM_EMBED_ORIGINS naming the clinic site, where the intake declares embed.enabled and the notes give the launcher
      // WHEN: the scaffold notes are read, the launcher script and the intake's frame are fetched
      // THEN: the side tab and popup snippets; the launcher served; the frame allowed for the clinic site
      await expectSideTabExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-107: APP-07 · the template shares the intake from the Summary by a QR code, an email invitation and a share on social media, each carrying the intake address',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Summary, which declares a Share the intake region
      // WHEN: Ines reads it
      // THEN: the intake's QR code, an Invite by email mail link and a Share on Facebook link, both carrying the intake's address
      await expectIntakeSharedManyWays(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-CLIENT-INTAKE-APP-REGRESSION: the intake and the clinic app are published as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-068: one app', async () => {
        await expectOneApp(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-069: private team pages', async () => {
        await expectTeamPagesPrivate(url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-070: the share link', async () => {
        await expectShareLink(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-071: the consent sent', async () => {
        await expectConsentSent(page, url, app.output)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-073: the intake board', async () => {
        await expectIntakeBoard(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-074: the embed explained', async () => {
        await expectEmbedExplained(url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-077: the side tab explained', async () => {
        await expectSideTabExplained(url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-107: shared many ways', async () => {
        await expectIntakeSharedManyWays(page, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-076: the clinic brand alone', async () => {
        await expectClinicBrand(browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-075: room checks followed up', async () => {
        await expectRoomChecksFollowedUp(page, browser, url)
      })

      await test.step('APP-TEMPLATE-CLIENT-INTAKE-072: installable on a phone', async () => {
        await expectInstallable(page, url)
      })
    }
  )
})
