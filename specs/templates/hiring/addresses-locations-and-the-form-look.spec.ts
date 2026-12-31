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
  activeStep,
  nextTo,
  pickAvailability,
  pressSend,
  recordBy,
  removeApplication,
  scaffoldFile,
  signIn,
  useSeededTemplate,
} from './harbor'
import type { Browser, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the hiring template: addresses, locations and the look of a form
 * (area FRM)
 *
 * Source: docs/user-stories/template-apps/hiring/stories.md (US-TEMPLATE-HIRING-016)
 * Rows: docs/user-stories/template-apps/hiring/stories.md, FRM-06, FRM-14, FRM-19, FRM-38, FRM-51
 *
 * This file holds the application's address, the place an applicant travels from, the time and the
 * dates she gives, and the application's own look. Each criterion asserts what the template does,
 * and the regression replays them all. Every stranger answers in a fresh browser context: no
 * session, no draft.
 */

/** Run `run` in a fresh browser context, as a stranger with no session. */
async function asStranger(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    await run(await context.newPage())
  } finally {
    await context.close()
  }
}

/** Open the application, past its welcome screen when it has one. */
async function openApplication(page: Page, url: string, query = ''): Promise<Locator> {
  await page.goto(`${url}${APPLICATION}${query}`)
  const start = page.getByRole('button', { name: 'Start', exact: true })
  if (await start.isVisible()) await start.click()
  return activeStep(page)
}

/** A computed corner radius in pixels; a pill reads as a radius far wider than the box. */
const radiusOf = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius))

/** APP-TEMPLATE-HIRING-110 — FRM-38 */
async function expectApplicationOwnShape(browser: Browser, url: string) {
  await asStranger(browser, async (page) => {
    const step = await openApplication(page, url, '?role=Barista')
    // The answer boxes are square, drawn by the application's own classes
    expect(await radiusOf(step.locator('input[name="full_name"]'))).toBe(0)
    await step.locator('[name="full_name"]').fill('Hana Kim')
    await step.locator('[name="email"]').fill('hana.kim@mailbox.example')
    await step.locator('input[type="file"][name="cv"]').setInputFiles({
      name: 'cv.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
    })
    await nextTo(page, 'role')
    await pickAvailability(page, ['Weekends'])
    await nextTo(page, 'experience')
    await nextTo(page, 'reference')
    await activeStep(page).locator('[name="referee_name"]').fill('Paulo Reis')
    await activeStep(page).locator('[name="referee_email"]').fill('paulo.reis@barnorte.example')
    await activeStep(page).getByRole('button', { name: 'Review answers' }).click()
    // And the button that sends the application is a pill
    const send = page.getByRole('button', { name: 'Send my application' })
    await expect(send).toBeVisible()
    expect(await radiusOf(send)).toBeGreaterThan(1000)
  })
}

/** APP-TEMPLATE-HIRING-111 — FRM-51 */
async function expectHomeAddressSuggested(browser: Browser, url: string) {
  // The operator names the geocoder the suggestions come from: the template's own entry,
  // not the engine's commented default every .env.example carries
  expect(await scaffoldFile('.env.example')).toContain(
    'GEOCODER_URL=https://geocoder.harborandco.example/search'
  )
  await asStranger(browser, async (page) => {
    const step = await openApplication(page, url)
    // Where the applicant lives is one address, in its parts with their autofill hints
    const home = step.getByRole('group', { name: /Where do you live/ })
    await expect(home.getByLabel('Street', { exact: true })).toHaveAttribute(
      'autocomplete',
      'address-line1'
    )
    await expect(home.getByLabel('City', { exact: true })).toHaveAttribute(
      'autocomplete',
      'address-level2'
    )
    await expect(home.getByLabel('Postal code', { exact: true })).toHaveAttribute(
      'autocomplete',
      'postal-code'
    )
  })
}

/** APP-TEMPLATE-HIRING-112 — FRM-19 */
async function expectStartingPointLocated(browser: Browser, url: string) {
  // An applicant whose device is at the Old Port of Marseille
  const context = await browser.newContext({
    geolocation: { latitude: 43.2965, longitude: 5.3698, accuracy: 25 },
    permissions: ['geolocation'],
  })
  try {
    const step = await openApplication(await context.newPage(), url)
    // The place she travels from is a location her device fills
    const start = step.getByRole('group', { name: /Where will you travel from/ })
    await start.getByRole('button', { name: 'Use my location' }).click()
    await expect(start.getByLabel('Latitude', { exact: true })).toHaveValue('43.2965')
    await expect(start.getByLabel('Longitude', { exact: true })).toHaveValue('5.3698')
  } finally {
    await context.close()
  }
}

/** APP-TEMPLATE-HIRING-115 — FRM-14 */
async function expectHomeAddressInParts(admin: Page, browser: Browser, url: string) {
  const email = 'clara.moreira@mailbox.example'
  try {
    await asStranger(browser, async (page) => {
      const step = await openApplication(page, url, '?role=Barista')
      await step.locator('[name="full_name"]').fill('Clara Moreira')
      await step.locator('[name="email"]').fill(email)
      await step.locator('input[type="file"][name="cv"]').setInputFiles({
        name: 'cv.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
      })
      // Where she lives is one question in its parts: street, city, region, postal code, country
      const home = step.getByRole('group', { name: 'Where do you live?' })
      await home.getByLabel('Street', { exact: true }).fill('14 Quai du Poisson Rêveur')
      await home.getByLabel('City', { exact: true }).fill('Marseille')
      await home.getByLabel('Region', { exact: true }).fill('Provence-Alpes-Côte d’Azur')
      await home.getByLabel('Postal code', { exact: true }).fill('13002')
      await home.getByLabel('Country', { exact: true }).fill('France')
      await nextTo(page, 'role')
      await pickAvailability(page, ['Weekends'])
      await nextTo(page, 'experience')
      await nextTo(page, 'reference')
      await activeStep(page).locator('[name="referee_name"]').fill('Paulo Reis')
      await activeStep(page).locator('[name="referee_email"]').fill('paulo.reis@barnorte.example')
      await pressSend(page, 'Send my application')
      await expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    })
    // The application keeps the parts together as one answer
    const stored = await recordBy(admin.request, url, 'application_responses', ['email', email])
    expect(stored.fields['home_address']).toMatchObject({
      street: '14 Quai du Poisson Rêveur',
      city: 'Marseille',
      region: 'Provence-Alpes-Côte d’Azur',
      postalCode: '13002',
      country: 'France',
    })
  } finally {
    await removeApplication(admin.request, url, email)
  }
}

/** APP-TEMPLATE-HIRING-114 — FRM-06 */
async function expectStartTimeAndAwayDates(page: Page, browser: Browser, url: string) {
  const email = 'ines.marques@mailbox.example'
  try {
    await asStranger(browser, async (stranger) => {
      const first = await openApplication(stranger, url, '?role=Barista')
      await first.locator('[name="full_name"]').fill('Ines Marques')
      await first.locator('[name="email"]').fill(email)
      await first.locator('input[type="file"][name="cv"]').setInputFiles({
        name: 'cv.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% curriculum vitae\n%%EOF\n'),
      })
      await nextTo(stranger, 'role')
      await pickAvailability(stranger, ['Weekends'])
      const step = activeStep(stranger)
      // A time of day, picked as a time
      const startTime = step.getByLabel('What time can you start on your first day?')
      await expect(startTime).toHaveAttribute('type', 'time')
      await startTime.fill('07:30')
      // And a range of dates, a start and an end in one question
      const away = step.getByRole('group', { name: 'Dates you are away this summer' })
      await away.getByLabel('Start', { exact: true }).fill('2027-07-12')
      await away.getByLabel('End', { exact: true }).fill('2027-07-25')
      await nextTo(stranger, 'experience')
      await nextTo(stranger, 'reference')
      await activeStep(stranger).locator('[name="referee_name"]').fill('Paulo Reis')
      await activeStep(stranger)
        .locator('[name="referee_email"]')
        .fill('paulo.reis@barnorte.example')
      await pressSend(stranger, 'Send my application')
      await expect(stranger.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    })
    // The application keeps the time and both ends of the range
    const stored = await recordBy(page.request, url, 'application_responses', ['email', email])
    expect(String(stored.fields['start_time'])).toMatch(/^07:30/)
    expect(stored.fields['away_from']).toBe('2027-07-12')
    expect(stored.fields['away_until']).toBe('2027-07-25')
  } finally {
    await removeApplication(page.request, url, email)
  }
}

test.describe('US-TEMPLATE-HIRING-016: Addresses, locations and the form look', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), ELISE)
  })

  test(
    'APP-TEMPLATE-HIRING-110: FRM-38 · the template draws the application in a shape of its own through its classes, its send button a pill and its answer boxes square',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the application carries classes of its own
      // WHEN: a stranger fills the application and reaches its review page
      // THEN: the name box is square, and the button sending it from the review is a pill
      await expectApplicationOwnShape(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-111: FRM-51 · the template asks where the applicant lives as an address in its parts, suggested by the geocoder its .env.example names in GEOCODER_URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the home question is an address asking suggestions
      // WHEN: its .env.example is read and a stranger opens the application
      // THEN: GEOCODER_URL is listed, and the street, city and postal code are parts of one address
      await expectHomeAddressSuggested(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-112: FRM-19 · the template asks on the first step where the applicant will travel from to the cafés, as a location her device fills with Use my location',
    { tag: ['@spec', '@domain:templates'] },
    async ({ browser }) => {
      // GIVEN: the template, where the application asks a starting point as a location
      // WHEN: an applicant in Marseille opens it and uses her location
      // THEN: the latitude and longitude are filled from her device
      await expectStartingPointLocated(browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-114: FRM-06 · the template asks on the role step the time the applicant can start on her first day, as a time, and the dates she is away this summer, as one range, and keeps both with the application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the application, whose role step asks a time and a date range
      // WHEN: Ines Marques starts at 07:30 and is away from 12 to 25 July 2027, and sends it
      // THEN: a time control and a Start and End range, and the application holding 07:30, 2027-07-12 and 2027-07-25
      await expectStartTimeAndAwayDates(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-115: FRM-14 · the template asks where the applicant lives as one address question in its parts, street, city, region, postal code and country, and keeps the parts together with the application',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the application, where Where do you live? is an address question, with no geocoder named
      // WHEN: Clara Moreira gives her street, city, region, postal code and country, and sends it
      // THEN: the five boxes of one question, and the application holding them as one answer
      await expectHomeAddressInParts(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-HIRING-PLACES-REGRESSION: the application asks an address, a location and wears its own look as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      const url = app.url()

      await test.step('APP-TEMPLATE-HIRING-114: a start time and the dates away', async () => {
        await expectStartTimeAndAwayDates(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-115: the home address kept in its parts', async () => {
        await expectHomeAddressInParts(page, browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-110: the application in its own shape', async () => {
        await expectApplicationOwnShape(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-111: the home address in its parts', async () => {
        await expectHomeAddressSuggested(browser, url)
      })

      await test.step('APP-TEMPLATE-HIRING-112: the starting point from the device', async () => {
        await expectStartingPointLocated(browser, url)
      })
    }
  )
})
