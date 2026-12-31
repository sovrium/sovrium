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
  ANA,
  JO,
  MARCO,
  SEED_PASSWORD,
  apiAs,
  expectDrawerToShow,
  listRecords,
  loanOf,
  openedDrawer,
  recordBy,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: pages and portals (area APP)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-007)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, APP-01 to APP-16
 *
 * The pages over the database are the app its people open. A criterion asserts what the template
 * does; one marked `test.fixme` asserts what it does not do yet, and the regression replays the
 * others.
 *
 * The app boots with mail pointed at the shared mail catcher.
 */

const mailpit = new MailpitHelper()

/** The studio's own website, the one site allowed to show the hire catalogue in a frame. */
const STUDIO_WEBSITE = 'https://www.fieldnote.example'

const primaryColour = (page: Page): Promise<string> =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
  )

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-040 — APP-01 */
async function expectOverviewOpensALoanInPlace(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  // A request it lists opens in the sheet on the Overview itself
  await page
    .getByRole('region', { name: 'Requests to approve' })
    .getByText('Mirrorless camera body B')
    .first()
    .click()
  await expect(page).toHaveURL(/\/overview\?record=/)
  await expectDrawerToShow(openedDrawer(page), 'Car commercial, exterior shots')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-041 — APP-02 */
async function expectPageSetsShareSignInAndDesign(page: Page, url: string): Promise<void> {
  // Ana moves from her own loans to the assistant and the kit with one sign-in, one design
  await signIn(page, url, ANA)
  const colours: string[] = []
  for (const [path, heading] of [
    ['/my-loans', 'My loans'],
    ['/assistant', 'Assistant'],
    ['/equipment', 'Equipment'],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('heading', { level: 1, name: heading }), path).toBeVisible()
    colours.push(await primaryColour(page))
  }
  expect(new Set(colours).size).toBe(1)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-042 — APP-03 */
async function expectBehindSignIn(base: string): Promise<void> {
  for (const path of [
    '/overview',
    '/my-loans',
    '/assistant',
    '/equipment',
    '/loans',
    '/crew',
    '/locations',
  ]) {
    // A stranger is sent to sign in, whatever page they ask for
    const response = await fetch(`${base}${path}`, { redirect: 'manual' })
    expect(response.status, path).toBeGreaterThanOrEqual(300)
    expect(response.headers.get('location') ?? '', path).toContain('/sign-in')
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-043 — APP-05 */
async function expectOwnSignInPage(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page).toHaveTitle('Sign in · Fieldnote Studios')
  await expect(page.getByText('Fieldnote Studios').first()).toBeVisible()
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByLabel(/email/i).fill(ANA)
  await page.getByLabel(/password/i).fill(SEED_PASSWORD)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(`${url}/overview`)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-044 — APP-07 */
async function expectBrandColour(page: Page, url: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}/loans`)
  expect(await primaryColour(page)).toBe('oklch(0.48 0.11 238)')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-045 — APP-08 */
async function expectLinkPreviews(base: string): Promise<void> {
  // A shared link to the app previews with its own title and description
  const html = await (await fetch(`${base}/sign-in`)).text()
  expect(html).toContain('<title>Sign in · Fieldnote Studios</title>')
  expect(html).toMatch(/<meta name="description" content="Sign in to Fieldnote Studios\.?"/)
  expect(html).toMatch(/<link rel="icon"[^>]*favicon\.svg/)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-046 — APP-09 */
async function expectNoVendorBadge(page: Page, url: string): Promise<void> {
  // The studio's own app carries no "Built with Sovrium" link, signed in or not
  await page.goto(`${url}/equipment`)
  await expect(page.getByRole('heading', { level: 1, name: 'Equipment' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Built with Sovrium/ })).toHaveCount(0)
  const signIn = await (await fetch(`${url}/sign-in`)).text()
  expect(signIn).not.toMatch(/Built with Sovrium/)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-047 — APP-04 */
async function expectPublicHireCatalogue(page: Page, base: string): Promise<void> {
  // Anyone reads the hire catalogue: the kit an outside production may hire, with its day rate
  await page.context().clearCookies()
  const catalogue = await page.goto(`${base}/hire`)
  expect(catalogue?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Hire our kit' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Field recorder')
  await expect(page.locator('main')).toContainText(/€\s?45/)
  // The site's own address takes a stranger somewhere she can read
  const home = await fetch(`${base}/`)
  expect(home.status).toBe(200)
  // A renter opens an account herself, and it is a client account
  const email = `renter-${Date.now()}@example.org`
  const signUp = await page.request.post(`${base}/api/auth/sign-up/email`, {
    data: { email, password: 'Renter-Password-1', name: 'Rosa Lindqvist' },
  })
  expect(signUp.ok()).toBe(true)
  const session = (await (await page.request.get(`${base}/api/auth/get-session`)).json()) as {
    user: { role?: string }
  }
  expect(session.user.role).toBe('client')
  // She lands on a page she can read, and reads no loan of the studio's crew
  const landed = await page.goto(`${base}/`)
  expect(landed?.status()).toBe(200)
  expect(page.url()).not.toContain('/sign-in')
  expect(await listRecords(page.request, base, 'loans')).toHaveLength(0)

  // Signed in, the catalogue's header knows who is reading it
  for (const [email, own, gone] of [
    [JO, 'My hires', ['Sign in', 'Open an account']],
    [MARCO, 'Open the app', ['Sign in', 'Open an account', 'My hires']],
  ] as const) {
    await page.context().clearCookies()
    await signIn(page, base, email)
    await page.goto(`${base}/hire`)
    await expect(page.getByRole('link', { name: own }), email).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign out' }), email).toBeVisible()
    for (const name of gone) {
      await expect(page.getByRole('link', { name, exact: true }), `${email} ${name}`).toHaveCount(0)
    }
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-048 — APP-06 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('BASE_URL')
  expect(notes).toMatch(/own domain/i)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-049 — APP-10 */
async function expectOwnInvitationEmail(page: Page, url: string): Promise<void> {
  const address = mailpit.email('runner')
  const invited = await page.request.post(`${url}/api/auth/admin/invite-user`, {
    data: { email: address, name: 'Priya Nair', role: 'member' },
  })
  expect(invited.status()).toBeLessThan(300)
  // The studio's own invitation, signed with the inviter's full name
  // (`$inviterName` carries the name on his account)
  const mail = await mailpit.waitForEmail((e) => e.To[0]?.Address === address)
  expect(mail.Subject).toBe('Marco Bellini invites you to Fieldnote Studios')
  expect(mail.From.Name).toBe('Fieldnote Studios')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-050 — APP-11 */
async function expectHireCatalogueEmbeddable(url: string): Promise<void> {
  // The scaffold notes say how to show the hire catalogue on the studio's own website
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_FRAME_ANCESTORS')
  expect(notes).toContain('/hire')
  // With the studio's website named, the catalogue lets that site, and that site only, frame it
  const policy = (await fetch(`${url}/hire`)).headers.get('content-security-policy') ?? ''
  expect(policy).toContain(`frame-ancestors ${STUDIO_WEBSITE}`)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-051 — APP-12 */
async function expectHomeScreenInstall(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).not.toBeNull()
  const manifest = (await (
    await page.request.get(new URL(String(href), url).toString())
  ).json()) as {
    name?: string
  }
  expect(manifest.name).toBe('Fieldnote Studios')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-052 — APP-13 */
async function expectPageVisitsCounted(page: Page, url: string): Promise<void> {
  // Ana visits the catalogue in a browser (its tracking script counts the visit); Marco reads
  // the pages counted over today, and a member reads nothing
  // A range whose end is a date includes that whole day, so today reads today's visits
  const today = new Date().toISOString().slice(0, 10)
  await signIn(page, url, ANA)
  await page.goto(`${url}/equipment/catalogue`)
  const ana = await apiAs(url, ANA)
  const marco = await apiAs(url, MARCO)
  try {
    expect((await ana.get(`/api/analytics/pages?from=${today}&to=${today}`)).status()).toBe(404)
    await expect
      .poll(
        async () => {
          const response = await marco.get(`/api/analytics/pages?from=${today}&to=${today}`)
          return response.status() === 200 ? JSON.stringify(await response.json()) : ''
        },
        { timeout: 30_000 }
      )
      .toContain('/equipment/catalogue')
  } finally {
    await ana.dispose()
    await marco.dispose()
  }
}

const pdfFiles = (files: unknown): readonly Record<string, unknown>[] =>
  (Array.isArray(files) ? (files as Record<string, unknown>[]) : []).filter((file) =>
    /\.pdf$/i.test(String(file['key'] ?? ''))
  )

/** APP-TEMPLATE-EQUIPMENT-LOANS-053 — APP-15 */
async function expectLoanSlipPdf(page: Page, url: string): Promise<void> {
  const loan = await loanOf(page.request, url, 'Cinema camera kit')
  const slipName = `loan-${String(loan.fields['ref'])}.pdf`
  try {
    // Print loan slip, at the foot of the loan's sheet, lays the loan out on a page
    await page.goto(`${url}/loans?record=${loan.id}`)
    await openedDrawer(page).getByRole('button', { name: 'Print loan slip', exact: true }).click()
    // A PDF named after the loan's number is filed with the loan
    const slip = async (): Promise<Record<string, unknown> | undefined> =>
      pdfFiles((await loanOf(page.request, url, 'Cinema camera kit')).fields['slip']).find((file) =>
        String(file['key']).endsWith(slipName)
      )
    await expect.poll(async () => (await slip()) !== undefined, { timeout: 60_000 }).toBe(true)
    const link = String((await slip())?.['signedUrl'] ?? '')
    expect(link).not.toBe('')
    const body = await (await page.request.get(new URL(link, url).toString())).body()
    expect(body.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  } finally {
    await page.request.patch(`${url}/api/tables/loans/records/${loan.id}`, {
      data: { fields: { slip: loan.fields['slip'] ?? [] } },
    })
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-054 — APP-16 */
async function expectItemQrCode(page: Page, url: string): Promise<void> {
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  await page.goto(`${url}/equipment?record=${item.id}`)
  // A QR code of the item's link, for the sticker on the case, named for its asset tag
  await expect(
    openedDrawer(page).getByRole('img', { name: 'QR code for FN-AUD-002' })
  ).toBeVisible()
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-007: Pages and portals', () => {
  const app = useSeededTemplate(() => ({
    ...mailpit.getSmtpEnv('kit@fieldnote.example', { fromName: 'Fieldnote Studios' }),
    SOVRIUM_FRAME_ANCESTORS: STUDIO_WEBSITE,
  }))

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-040: APP-01 · the Overview is the landing page, and a request it lists opens in the sheet on the Overview itself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco, signed in
      // WHEN: he opens the app and clicks the camera request
      // THEN: the Overview is there, and the request opens over it
      await expectOverviewOpensALoanInPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-041: APP-02 · My loans, the Assistant and the kit pages share one sign-in and one design',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, signed in once
      // WHEN: she opens My loans, the Assistant and the equipment
      // THEN: each opens without another sign-in, in the same colours
      await expectPageSetsShareSignInAndDesign(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-042: APP-03 · every page of the app is for the team, a stranger sent to sign in',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: a stranger without a session
      // WHEN: they ask for each page
      // THEN: each sends them to sign in
      await expectBehindSignIn(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-043: APP-05 · the sign-in page is the studio own, named and titled for it, and signs the crew in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the sign-in page
      // WHEN: Ana signs in on it
      // THEN: it names Fieldnote Studios and lands her on the Overview
      await expectOwnSignInPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-044: APP-07 · every page takes the blue of the studio design',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the loans grid, in light mode
      // WHEN: the page loads
      // THEN: its primary colour is the design's blue
      await expectBrandColour(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-045: APP-08 · a link to the app previews with its own title, description and icon',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the sign-in page, as a link preview fetches it
      // WHEN: its head is read
      // THEN: the studio's title, description and favicon
      await expectLinkPreviews(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-046: APP-09 · the app carries no Built with Sovrium link, on the equipment grid or the sign-in page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Marco on the equipment grid, and the sign-in page a stranger opens
      // WHEN: each page loads
      // THEN: neither shows a Built with Sovrium link
      await expectNoVendorBadge(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-047: APP-04 · a stranger reads the Hire catalogue at /hire with its day rates, opens an account herself as a client, and lands on a page she can read that shows her none of the crew loans; signed in, the catalogue offers a client My hires and the team Open the app, each with Sign out',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor who is not signed in
      // WHEN: she opens /hire and /, then signs up with her email
      // THEN: the catalogue lists the field recorder with a day rate, / answers 200, her account is a client's, and the loans API lists nothing to her
      await expectPublicHireCatalogue(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-048: APP-06 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: its notes are read
      // THEN: it names BASE_URL and the app's own domain
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-049: APP-10 · the template writes its own invitation email, in the studio name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares its invitation email
      // WHEN: Marco invites Priya Nair
      // THEN: Priya receives "Marco Bellini invites you to Fieldnote Studios", sent as Fieldnote Studios
      await expectOwnInvitationEmail(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-050: APP-11 · the scaffold notes say how to show the Hire catalogue on the studio website with SOVRIUM_FRAME_ANCESTORS, and with it set /hire lets that site frame it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the app started with SOVRIUM_FRAME_ANCESTORS naming the studio website
      // WHEN: the scaffold notes are read and /hire is fetched
      // THEN: the notes name the variable and /hire, and the page answers frame-ancestors with that site
      await expectHireCatalogueEmbeddable(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-051: APP-12 · the template lets the crew add the app to a phone home screen, under the studio name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares an installable app
      // WHEN: the Overview's manifest is read
      // THEN: it names Fieldnote Studios
      await expectHomeScreenInstall(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-052: APP-13 · a visit to the catalogue is counted, and the admin reads it among the pages visited while a member is answered 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which turns analytics on
      // WHEN: Ana opens the catalogue, then she and Marco ask for the pages visited
      // THEN: Ana gets a 404, Marco's list names /equipment/catalogue
      await expectPageVisitsCounted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-053: APP-15 · Print loan slip at the foot of a loan sheet lays the loan out on a page and files it with the loan as loan-<number>.pdf',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera loan, opened in its sheet
      // WHEN: Marco presses Print loan slip
      // THEN: loan-<number>.pdf joins the loan's Slip files, and it is a PDF
      await expectLoanSlipPdf(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-054: APP-16 · the item sheet shows a QR code of the item link, named for its asset tag, for the sticker on its case',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the item sheet shows a QR code of the item's link
      // WHEN: Marco opens the field recorder
      // THEN: a QR code named for FN-AUD-002 is shown in its sheet
      await expectItemQrCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-APP-REGRESSION: the pages of the app the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-049: writes its own invitation email, in the studio name', async () => {
        await expectOwnInvitationEmail(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-053: Print loan slip at the foot of a loan sheet lays the loan out on a page and files it with the loan as loan-<number>.pdf', async () => {
        await expectLoanSlipPdf(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-054: the item sheet shows a QR code of the item link, named for its asset tag, for the sticker on its case', async () => {
        await expectItemQrCode(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-051: lets the crew add the app to a phone home screen, under the studio name', async () => {
        await expectHomeScreenInstall(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-046: the app carries no Built with Sovrium link, on the equipment grid or the sign-in page', async () => {
        await expectNoVendorBadge(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-050: the scaffold notes say how to show the Hire catalogue on the studio website with SOVRIUM_FRAME_ANCESTORS, and with it set /hire lets that site frame it', async () => {
        await expectHireCatalogueEmbeddable(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-040: the Overview opens a request in place', async () => {
        await expectOverviewOpensALoanInPlace(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-042: behind sign-in', async () => {
        await expectBehindSignIn(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-044: the studio blue', async () => {
        await expectBrandColour(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-045: link previews', async () => {
        await expectLinkPreviews(url)
      })

      // Last two: they sign Ana in on this page
      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-041: one sign-in, one design', async () => {
        await expectPageSetsShareSignInAndDesign(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-043: the studio sign-in page', async () => {
        await expectOwnSignInPage(page, url)
      })

      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EQUIPMENT-LOANS-048

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-047: a stranger reads the Hire catalogue at /hire with its day rates, opens an account herself as a client, and lands on a page she can read that shows her none of the crew loans', async () => {
        await expectPublicHireCatalogue(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-052: a visit to the catalogue is counted, and the admin reads it among the pages visited while a member is answered 404', async () => {
        await expectPageVisitsCounted(page, url)
      })
    }
  )
})
