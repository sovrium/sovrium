/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  FORM,
  SAM,
  activeStep,
  answerAboutYou,
  asStranger,
  nextTo,
  pickChoice,
  removeRegistrations,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
  workshopNamed,
} from './riverside'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the registrations template: sharing and embedding the form (area APP)
 *
 * Source: docs/user-stories/template-apps/registrations/stories.md (US-TEMPLATE-REGISTRATIONS-006)
 * Rows: docs/user-stories/template-apps/registrations/stories.md, APP-01 to APP-05
 *
 * APP-01, APP-02 and APP-05 assert what the template does, and the regression replays them. APP-03
 * and APP-04 wait on the engine: it answers the time a visit took, and the visits each step lost,
 * as a constant zero, so their criteria stay `test.fixme` until it measures them (DEC-1584).
 */

/** The registration form's figures, as the console's form analytics read answers them. */
interface FormAnalytics {
  readonly totalCount?: number
  readonly completionRate?: number
  readonly averageCompletionTime?: number
  readonly dropOffByStep?:
    readonly { readonly stepName: string; readonly droppedCount: number }[] | null
}

async function registrationAnalytics(page: Page, url: string): Promise<FormAnalytics> {
  const response = await page.request.get(
    `${url}/api/admin/forms/workshop-registration/analytics?window=24h`
  )
  expect(response.status()).toBe(200)
  return (await response.json()) as FormAnalytics
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-REGISTRATIONS-047 — APP-01 */
async function expectEmbeddingExplained(): Promise<void> {
  // The notes name the operator's variable, the launcher script and the form it opens
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_FORM_EMBED_ORIGINS')
  expect(notes).toContain('/forms/embed.js')
  expect(notes).toContain('data-sovrium-form="workshop-registration"')
  expect(notes).toContain(FORM)
  // And the .env.example gives the variable the makerspace's own site, not the engine's sample
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('# SOVRIUM_FORM_EMBED_ORIGINS=https://www.riverside-makers.example')
}

/** APP-TEMPLATE-REGISTRATIONS-048 — APP-02 */
async function expectShortLink(url: string): Promise<void> {
  const response = await fetch(`${url}/register`, { redirect: 'manual' })
  expect([301, 302, 307, 308]).toContain(response.status)
  expect(response.headers.get('location')).toMatch(/\/forms\/workshop-registration$/)
}

/** APP-TEMPLATE-REGISTRATIONS-078 — APP-03 */
async function expectVisitsMeasured(page: Page, browser: Browser, url: string): Promise<void> {
  await signIn(page, url, SAM)
  const soldering = await workshopNamed(page.request, url, 'Soldering for beginners · 28 Nov')
  const email = 'lea.hoffmann@mail.example'
  try {
    // A visitor walks the form through to the end
    await asStranger(browser, async (visitor) => {
      await visitor.goto(`${url}${FORM}`)
      await answerAboutYou(visitor, { email, name: 'Lea Hoffmann', track: 'Electronics' })
      await nextTo(visitor, 'electronics')
      await nextTo(visitor, 'date')
      await pickChoice(visitor, 'session', String(soldering.fields['choice_label']))
      await activeStep(visitor).getByRole('button', { name: 'Register', exact: true }).click()
      await expect(visitor.getByRole('heading', { name: 'You are registered' })).toBeVisible()
    })
    // The form's own figures, read where the console reads them
    const figures = await registrationAnalytics(page, url)
    expect(figures.totalCount ?? 0).toBeGreaterThanOrEqual(1)
    expect(figures.completionRate ?? 0).toBeGreaterThan(0)
    // The time a visit took to complete the form is measured
    expect(figures.averageCompletionTime ?? 0).toBeGreaterThan(0)
  } finally {
    await removeRegistrations(page.request, url, email)
  }
}

/** APP-TEMPLATE-REGISTRATIONS-079 — APP-04 */
async function expectDropOffByStep(page: Page, browser: Browser, url: string): Promise<void> {
  await signIn(page, url, SAM)
  // A visitor answers the first step, then leaves on the electronics step
  await asStranger(browser, async (visitor) => {
    await visitor.goto(`${url}${FORM}`)
    await answerAboutYou(visitor, {
      email: 'oskar.lund@mail.example',
      name: 'Oskar Lund',
      track: 'Electronics',
    })
    await nextTo(visitor, 'electronics')
  })
  // Each of the form's four steps, in order, with the visits it lost
  const steps = (await registrationAnalytics(page, url)).dropOffByStep ?? []
  expect(steps.map((step) => step.stepName)).toEqual([
    'about-you',
    'woodworking',
    'electronics',
    'date',
  ])
  expect(steps.find((step) => step.stepName === 'electronics')?.droppedCount ?? 0).toBeGreaterThan(
    0
  )
}

/** APP-TEMPLATE-REGISTRATIONS-080 — APP-05 */
async function expectLinkPreview(browser: Browser, url: string): Promise<void> {
  await asStranger(browser, async (visitor) => {
    await visitor.goto(`${url}${FORM}`)
    await expect(visitor.locator('meta[property="og:title"]')).toHaveAttribute(
      'content',
      'Register for a workshop'
    )
    const image = visitor.locator('meta[property="og:image"]')
    await expect(image).toHaveAttribute('content', /\/workshop-card\.png$/)
    // And the picture is there for whoever draws the preview
    const card = await fetch(`${url}/workshop-card.png`)
    expect(card.status).toBe(200)
    expect(card.headers.get('content-type')).toContain('image/png')
  })
}

test.describe('US-TEMPLATE-REGISTRATIONS-006: Sharing and embedding the form', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-REGISTRATIONS-047: APP-01 · the template tells, in the scaffold notes and its .env.example, how to embed the form in the makerspace website with SOVRIUM_FORM_EMBED_ORIGINS and the embed script',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, where the form declares embed and its template.yaml writes the embedding note
      // WHEN: its notes and .env.example are read
      // THEN: they name SOVRIUM_FORM_EMBED_ORIGINS with the makerspace site, the embed script and the form
      await expectEmbeddingExplained()
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-048: APP-02 · the template adds a short link, /register, that leads to the form',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, which declares the redirect
      // WHEN: a stranger follows /register
      // THEN: they are sent to the registration form
      await expectShortLink(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-078: APP-03 · the analytics count, for the registration form, the visits completed and the time a visit took',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the seeded template, Sam signed in
      // WHEN: a visitor walks the registration form to the end, and Sam reads its analytics
      // THEN: the visit is counted, completed, and the time it took is measured
      await expectVisitsMeasured(page, browser, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-REGISTRATIONS-079: APP-04 · the analytics show the step where people give up, over the four steps of the registration form',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the seeded template, Sam signed in
      // WHEN: a visitor answers About you, then leaves on the electronics step, and Sam reads the analytics
      // THEN: the four steps are listed in order, and the electronics step has lost a visit
      await expectDropOffByStep(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-080: APP-05 · a link to the form shared in a message or a post shows its title and its picture',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the registration form, with its card picture
      // WHEN: its link is opened as the tool that draws a preview opens it
      // THEN: the page names Register for a workshop and its picture, which is served
      await expectLinkPreview(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-REGISTRATIONS-APP-REGRESSION: the form is shared by a short link and embedded where people are',
    { tag: ['@regression', '@domain:templates'] },
    async ({ browser }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-REGISTRATIONS-047: embedding', async () => {
        await expectEmbeddingExplained()
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-048: a short link', async () => {
        await expectShortLink(app.url())
      })

      await test.step('APP-TEMPLATE-REGISTRATIONS-080: the preview of a shared link', async () => {
        await expectLinkPreview(browser, app.url())
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-REGISTRATIONS-078 and 079
    }
  )
})
