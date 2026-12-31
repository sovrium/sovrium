/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  APPLICATION,
  ELISE,
  expectDrawerToShow,
  linksSentFor,
  openedDrawer,
  recordBy,
  scaffoldFile,
  scaffoldNotes,
  setStage,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: sharing and publishing forms (area APP)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-006)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, APP-01 to APP-08
 *
 * Each criterion asserts what the template does. The regression folds each one.
 */

/** A fresh, signed-out browser for a visitor, closed once `run` is done. */
async function asVisitor(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-HIRING-067 — APP-01 */
async function expectCandidatesBoard(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/candidates/board`)
  await expect(page.getByRole('heading', { level: 1, name: 'Board' })).toBeVisible()
  const board = page.locator('[data-component-type="kanban"]')
  // A column per stage still in play, Hired and Declined folded
  for (const [stage, count] of [
    ['New', 1],
    ['Screening', 1],
    ['Interview', 2],
    ['Reference check', 1],
    ['Offer', 1],
  ] as const) {
    await expect(board.locator(`[data-column="${stage}"] [data-card]`), stage).toHaveCount(count)
  }
  await expect(board.locator('[data-column="Hired"] [data-card]')).toHaveCount(0)
  // A card opens its candidate in the drawer
  await board.locator('[data-card]').filter({ hasText: 'Noor Haddad' }).click()
  await expectDrawerToShow(openedDrawer(page), 'Noor Haddad')
}

/** APP-TEMPLATE-HIRING-068 — APP-07 */
async function expectFormEmailedToReferee(
  page: Page,
  url: string,
  output: () => string
): Promise<void> {
  const noor = await recordBy(page.request, url, 'candidates', ['full_name', 'Noor Haddad'])
  try {
    await setStage(page.request, url, noor.id, 'Reference check')
    // The referee is greeted by name and sent the reference form for Noor
    await expect
      .poll(() => output().includes('A reference for Noor Haddad'), { timeout: 30_000 })
      .toBe(true)
    const log = output()
    const message = log.slice(log.lastIndexOf('To: jules.perrin@saltandsteam.example'))
    expect(message).toContain('Hello Jules Perrin')
    // The link opens the reference form and carries Noor's key, which names her
    expect(message).toContain('/forms/reference?')
    const key = /\/forms\/reference\?token=([\w-]+)/.exec(message)?.[1] ?? ''
    expect(
      (await linksSentFor(page.request, url, String(noor.id))).map((link) => String(link.id))
    ).toContain(key)
  } finally {
    await setStage(page.request, url, noor.id, 'Interview')
  }
}

/** APP-TEMPLATE-HIRING-069 — APP-02 */
async function expectCareersPage(browser: Browser, url: string): Promise<void> {
  await asVisitor(browser, async (page) => {
    const response = await page.goto(`${url}/careers`)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: 'Work with us' })).toBeVisible()
    // Each opening links to the application with its role in the link
    for (const role of ['Barista', 'Kitchen%20porter', 'Shift%20lead', 'Weekend%20server']) {
      await expect(page.locator(`a[href="${APPLICATION}?role=${role}"]`), role).toHaveCount(1)
    }
  })
}

/** The cafés' own website, the one site the spec names as allowed to open the application. */
const CAFES_SITE = 'https://www.harborandco.example'

/** APP-TEMPLATE-HIRING-070 — APP-03 */
async function expectEmbedExplained(url: string): Promise<void> {
  // The notes give the launcher snippet for the application, and the variable naming the sites
  const notes = await scaffoldNotes()
  expect(notes).toContain('/forms/embed.js')
  expect(notes).toContain('data-sovrium-form="application"')
  expect(notes).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
  // The .env.example names it with the cafés' site, not only the engine's commented default
  expect(await scaffoldFile('.env.example')).toContain(`SOVRIUM_FORM_EMBED_ORIGINS=${CAFES_SITE}`)
  // The application opts in: the site the operator names may frame it
  const application = await fetch(`${url}${APPLICATION}`)
  expect(application.headers.get('content-security-policy') ?? '').toContain(
    `frame-ancestors 'self' ${CAFES_SITE}`
  )
  // While a form that does not opt in is framed by no one
  const reference = await fetch(`${url}/forms/reference`)
  expect(reference.headers.get('content-security-policy') ?? '').toContain("frame-ancestors 'none'")
}

/** APP-TEMPLATE-HIRING-071 — APP-04 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  // The forms at the cafés' own address
  expect(notes).toContain('https://jobs.harborandco.example')
}

/** APP-TEMPLATE-HIRING-072 — APP-05 */
async function expectShareImage(browser: Browser, url: string): Promise<void> {
  await asVisitor(browser, async (page) => {
    await page.goto(`${url}${APPLICATION}`)
    // A share image and title for the application's link
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\S/)
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'Apply to Harbor & Co'
    )
  })
}

/** APP-TEMPLATE-HIRING-073 — APP-06 */
async function expectQrCodeOnSummary(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // A QR code of the application link, to print for the café windows
  const qr = page.getByRole('img', { name: 'QR code of the application form' })
  await expect(qr).toBeVisible()
  // Drawn from the form's own QR code, served as an SVG
  const src = (await qr.getAttribute('src')) ?? ''
  expect(src).toContain('/forms/application/qr.svg')
  const served = await page.request.get(new URL(src, url).toString())
  expect(served.status()).toBe(200)
  expect(served.headers()['content-type']).toContain('image/svg+xml')
}

/** APP-TEMPLATE-HIRING-074 — APP-08 */
async function expectCookieNotice(browser: Browser, url: string): Promise<void> {
  await asVisitor(browser, async (page) => {
    await page.goto(`${url}/careers`)
    // A cookie notice on the public careers page, refusing as easy as accepting
    const notice = page.locator('[data-consent-banner]')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('button', { name: 'Accept all' })).toBeVisible()
    await expect(notice.getByRole('button', { name: 'Refuse all' })).toBeVisible()
    // A choice made, the notice goes and stays gone on the next page
    await notice.getByRole('button', { name: 'Refuse all' }).click()
    await expect(notice).toBeHidden()
    await page.reload()
    await expect(page.locator('[data-consent-banner]')).toBeHidden()
  })
}

test.describe('US-TEMPLATE-HIRING-006: Sharing and publishing forms', () => {
  const app = useSeededTemplate({ SOVRIUM_FORM_EMBED_ORIGINS: CAFES_SITE })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-067: APP-01 · the board shows the candidates in a column per stage, Hired and Declined folded, and a card opens its candidate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded candidates, Elise signed in
      // WHEN: she opens the board and clicks Noor Haddad
      // THEN: a column per stage with its candidates, and Noor in the drawer
      await expectCandidatesBoard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-068: APP-07 · the reference request emails the referee by name with a link to the reference form for that candidate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Noor Haddad at Interview, no mail server
      // WHEN: Elise moves her to Reference check
      // THEN: an email greeting Jules Perrin, linking the form with Noor's id
      await expectFormEmailedToReferee(page, app.url(), app.output)
    }
  )

  test(
    'APP-TEMPLATE-HIRING-069: APP-02 · the template adds a public Careers page at /careers listing each opening with a link to its application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares /careers open to anyone
      // WHEN: a visitor opens it
      // THEN: Work with us, and a link to the application per role
      await expectCareersPage(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-070: APP-03 · the template lets the application open on the cafés own website: the application opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with SOVRIUM_FORM_EMBED_ORIGINS naming the cafés' site, where the application declares embed.enabled
      // WHEN: its scaffold notes and .env.example are read, and the application and the reference are fetched
      // THEN: the launcher snippet and the variable; the application framed by that site, the reference by none
      await expectEmbedExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-071: APP-04 · the template tells, in the scaffold notes, how to serve the forms at the cafés own address, jobs.harborandco.example',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: its notes are read
      // THEN: it names https://jobs.harborandco.example
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-HIRING-072: APP-05 · the template gives the application a share image and title, read in the page Open Graph tags',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the application, whose meta declares a share image
      // WHEN: a visitor opens it
      // THEN: an og:image and the og:title Apply to Harbor & Co
      await expectShareImage(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-073: APP-06 · the template adds the QR code of the application link to the Summary, drawn from the form own QR code, to print for the café windows',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Summary, which holds the QR code
      // WHEN: Elise opens it
      // THEN: the QR code of the application form
      await expectQrCodeOnSummary(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-074: APP-08 · the template shows a cookie notice on its public pages, with Accept all and Refuse all, and remembers the choice',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares its consent purposes
      // WHEN: a visitor opens the careers page and refuses, then reloads it
      // THEN: the notice with its two buttons, gone once she chose
      await expectCookieNotice(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-APP-REGRESSION: the forms are shared and the pipeline published as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-074: the cookie notice', async () => {
        await expectCookieNotice(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-069: the careers page', async () => {
        await expectCareersPage(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-070: the application embedded', async () => {
        await expectEmbedExplained(app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-071: the own domain explained', async () => {
        await expectOwnDomainExplained()
      })

      await test.step('APP-TEMPLATE-HIRING-072: the share image', async () => {
        await expectShareImage(browser, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-073: the QR code', async () => {
        await expectQrCodeOnSummary(page, app.url())
      })

      await test.step('APP-TEMPLATE-HIRING-067: the board', async () => {
        await expectCandidatesBoard(page, url)
      })

      await test.step('APP-TEMPLATE-HIRING-068: the form emailed to the referee', async () => {
        await expectFormEmailedToReferee(page, url, app.output)
      })
    }
  )
})
