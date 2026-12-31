/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { asStranger, scaffoldFile, scaffoldNotes, SURVEY, useSeededTemplate } from './northlight'
import type { Browser } from '@playwright/test'

/**
 * E2E Tests for the survey template: sharing and embedding the survey (area APP)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-006)
 * Rows: docs/user-stories/template-apps/survey/stories.md, APP-01 to APP-08
 *
 * Every criterion asserts what the template does, and the regression replays them all. APP-07
 * opens a check-in from a link in an email, its first answer kept.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** Northlight's own website, the one site the spec names as allowed to show the survey. */
const NORTHLIGHT_SITE = 'https://www.northlight.example'

/** APP-TEMPLATE-SURVEY-056 — APP-01 */
async function expectEmbedExplained(url: string): Promise<void> {
  // The notes give the snippet that places the survey on another site
  const notes = await scaffoldNotes()
  expect(notes).toContain('/forms/embed.js')
  expect(notes).toContain('data-sovrium-form="research-survey"')
  expect(notes).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
  // The .env.example names the sites allowed, with Northlight's own
  expect(await scaffoldFile('.env.example')).toContain(
    `SOVRIUM_FORM_EMBED_ORIGINS=${NORTHLIGHT_SITE}`
  )
  // The survey opts in: the site the operator names may frame it
  const survey = await fetch(`${url}${SURVEY}`)
  expect(survey.headers.get('content-security-policy') ?? '').toContain(
    `frame-ancestors 'self' ${NORTHLIGHT_SITE}`
  )
  // While a form that does not opt in is framed by no one
  const checkIn = await fetch(`${url}/forms/interview-check-in`)
  expect(checkIn.headers.get('content-security-policy') ?? '').toContain("frame-ancestors 'none'")
}

/** APP-TEMPLATE-SURVEY-057 — APP-02 */
async function expectPopupExplained(url: string): Promise<void> {
  const notes = await scaffoldNotes()
  // The launcher opens the survey as a popup, a slider, a side tab or a full page
  expect(notes).toContain('data-sovrium-form="research-survey"')
  for (const mode of ['popup', 'slider', 'side-tab', 'full-page']) {
    expect(notes, mode).toContain(`data-sovrium-mode="${mode}"`)
  }
  // The launcher script is served by the app
  const launcher = await fetch(`${url}/forms/embed.js`)
  expect(launcher.status).toBe(200)
  expect(launcher.headers.get('content-type') ?? '').toContain('javascript')
  // And the survey opts in, so the launcher's frame answers for the site the operator names
  const framed = await fetch(`${url}${SURVEY}?embed=true`)
  expect(framed.status).toBe(200)
  expect(framed.headers.get('content-security-policy') ?? '').toContain(NORTHLIGHT_SITE)
}

/** APP-TEMPLATE-SURVEY-058 — APP-03 */
async function expectLinkPreview(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    await page.goto(`${url}${SURVEY}`)
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\S/)
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'How does your team run research?'
    )
  })
}

/** APP-TEMPLATE-SURVEY-059 — APP-04 */
async function expectShortLink(url: string): Promise<void> {
  // A short address of its own, leading to the survey
  const response = await fetch(`${url}/survey`, { redirect: 'manual' })
  if (response.status >= 300 && response.status < 400) {
    expect(response.headers.get('location') ?? '').toContain(SURVEY)
  } else {
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('How does your team run research?')
  }
}

/** APP-TEMPLATE-SURVEY-060 — APP-05 */
async function expectOwnDomainExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('https://research.northlight.example')
}

/** APP-TEMPLATE-SURVEY-061 — APP-06 */
async function expectLandingPage(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    const response = await page.goto(`${url}/study`)
    expect(response?.status()).toBe(200)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Help us understand product research' })
    ).toBeVisible()
    // The survey, placed on the page
    await expect(page.locator('form')).toHaveCount(1)
  })
}

/** APP-TEMPLATE-SURVEY-062 — APP-08 */
async function expectSurveyIndexed(url: string): Promise<void> {
  // The study page that places the survey is listed for search engines, in English and in
  // French, each naming the other; a hosted form itself is never listed
  const sitemap = await fetch(`${url}/sitemap.xml`)
  expect(sitemap.status).toBe(200)
  const xml = await sitemap.text()
  expect(xml).toContain('/en/study')
  expect(xml).toContain('/fr/study')
  expect(xml).toMatch(/hreflang="fr-FR"/)
  expect(xml).not.toContain(SURVEY)
}

/** APP-TEMPLATE-SURVEY-081 — APP-07 */
async function expectCheckInFromTheEmail(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (page) => {
    // A score link from the email opens the check-in, nothing stored yet
    await page.goto(`${url}/forms/interview-check-in?first-answer=4`)
    // The score is kept and the second question is asked
    await expect(
      page.getByRole('status').filter({ hasText: 'Your answer “4” was kept.' })
    ).toBeVisible()
    await expect(page.getByLabel('What should we change for the next interview?')).toBeVisible()
  })
}

test.describe('US-TEMPLATE-SURVEY-006: Sharing and embedding the survey', () => {
  const app = useSeededTemplate({ SOVRIUM_FORM_EMBED_ORIGINS: NORTHLIGHT_SITE })

  test(
    'APP-TEMPLATE-SURVEY-056: APP-01 · the template lets the survey show on another site: the survey opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with SOVRIUM_FORM_EMBED_ORIGINS naming Northlight's site, where the survey declares embed.enabled
      // WHEN: its scaffold notes and .env.example are read, and the survey and the check-in are fetched
      // THEN: the snippet and the variable; the survey framed by that site, the check-in by none
      await expectEmbedExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-057: APP-02 · the template tells, in the scaffold notes, how the launcher opens the survey over another site as a popup, a slider, a side tab or a full page, the launcher served and the survey framed for the named site',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template booted with SOVRIUM_FORM_EMBED_ORIGINS, where the survey opts in and the notes give the launcher modes
      // WHEN: its notes are read, and /forms/embed.js and the survey's frame are fetched
      // THEN: the four modes, the script served, and the frame allowed for Northlight's site
      await expectPopupExplained(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-058: APP-03 · the template gives the survey a share image and title, read in the page Open Graph tags',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the survey, whose meta declares a share image
      // WHEN: a visitor opens it
      // THEN: an og:image and its title as og:title
      await expectLinkPreview(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-059: APP-04 · the template gives the survey a short address of its own, /survey',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares /survey
      // WHEN: a visitor opens it
      // THEN: the survey, or a redirect to it
      await expectShortLink(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-060: APP-05 · the template tells, in the scaffold notes, how to serve the survey at its own address, research.northlight.example',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the domain note
      // WHEN: its notes are read
      // THEN: https://research.northlight.example
      await expectOwnDomainExplained()
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-061: APP-06 · the template adds a public landing page at /study introducing the study above the survey',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, which declares /study open to anyone
      // WHEN: a visitor opens it
      // THEN: the study's heading and the survey on the page
      await expectLandingPage(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-062: APP-08 · the template lists the study page that places the survey in its sitemap for search engines, in English and in French',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, its study page placing the survey, offered in English and French
      // WHEN: its sitemap is read
      // THEN: /en/study and /fr/study, each with its language alternate, and no hosted form
      await expectSurveyIndexed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-081: APP-07 · the template adds a two-question check-in at /forms/interview-check-in whose emailed score links open it on the second question, the score kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where a check-in form opts in to being drawn inside an email
      // WHEN: a participant follows the email's link for a score of 4
      // THEN: the check-in opens on its second question with the score kept
      await expectCheckInFromTheEmail(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-APP-REGRESSION: the survey is shared and embedded as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-SURVEY-056: embedded in a frame', async () => {
        await expectEmbedExplained(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-057: a popup', async () => {
        await expectPopupExplained(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-058: a link preview', async () => {
        await expectLinkPreview(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-059: a short link', async () => {
        await expectShortLink(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-060: its own address', async () => {
        await expectOwnDomainExplained()
      })

      await test.step('APP-TEMPLATE-SURVEY-061: a landing page', async () => {
        await expectLandingPage(browser, url)
      })

      await test.step('APP-TEMPLATE-SURVEY-062: indexed', async () => {
        await expectSurveyIndexed(url)
      })

      await test.step('APP-TEMPLATE-SURVEY-081: a check-in from an email', async () => {
        await expectCheckInFromTheEmail(browser, url)
      })
    }
  )
})
