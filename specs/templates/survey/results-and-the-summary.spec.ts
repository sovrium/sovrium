/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  CONFIG_PATH,
  IRIS,
  createRecord,
  dataGrid,
  expectDrawerToShow,
  kpiCard,
  openedDrawer,
  recordRows,
  removeResponses,
  responseFields,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './northlight'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the survey template: results and the summary (area VEW)
 *
 * Source: docs/user-stories/template-apps/survey/stories.md (US-TEMPLATE-SURVEY-002)
 * Rows: docs/user-stories/template-apps/survey/stories.md, VEW-01 to VEW-06
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-SURVEY-011 — VEW-01 */
async function expectResponsesBrowsed(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/research_survey_responses`)
  const grid = dataGrid(page)
  // The six responses as a table
  await expect(recordRows(grid)).toHaveCount(6)
  // One by one, a row opening its response in a drawer
  // Clicked again while the grid's island has not attached its handler yet
  await expect(async () => {
    if (!/[?&]record=/.test(page.url())) {
      await recordRows(grid).first().locator('td[data-field="role"]').click({ timeout: 2000 })
    }
    await expect(page).toHaveURL(/[?&]record=/, { timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await expectDrawerToShow(openedDrawer(page), 'Biggest pain')
  await expect(page).toHaveURL(/[?&]record=/)
  // And downloaded, a row each
  await page.goto(`${url}/research_survey_responses`)
  const exportCsv = page
    .getByRole('group', { name: 'Response controls' })
    .getByRole('button', { name: 'Export CSV' })
  let downloaded = ''
  await expect(async () => {
    const download = page.waitForEvent('download', { timeout: 3000 })
    await exportCsv.click({ timeout: 2000 })
    downloaded = (await (await download).path()) ?? ''
  }).toPass({ timeout: 30_000 })
  const csv = await readFile(downloaded, 'utf8')
  expect(csv.trim().split(/\r?\n/)).toHaveLength(7)
}

/** APP-TEMPLATE-SURVEY-012 — VEW-02 */
async function expectSummaryPerQuestion(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  await expect(kpiCard(page, 'Responses')).toContainText('6')
  // A chart per question worth counting
  for (const region of [
    'Responses by role',
    'Responses by team size',
    'Likely to recommend, 0 to 10',
    'Where respondents came from',
  ]) {
    await expect(
      page.getByRole('region', { name: region }).locator('[data-component-type="chart"]'),
      region
    ).toHaveCount(1)
  }
  // Someone whose role is none of the five the demo holds answers too, so every role has a bar
  const pain = 'Nobody owns the research calendar.'
  try {
    await createRecord(
      page.request,
      url,
      'research_survey_responses',
      responseFields(pain, { role: 'Other' })
    )
    // Responses by role spans the page: at 1280 px each of the six roles is named under its bar
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${url}/`)
    const byRole = page.getByRole('region', { name: 'Responses by role' })
    await expect(byRole.locator('.recharts-bar-rectangle').first()).toBeVisible()
    for (const role of ROLES) {
      await expect(byRole.locator('svg text').getByText(role, { exact: true }), role).toBeVisible()
    }
    // And its bars stand out from the card they are drawn on, 3:1 at least, in light and in dark
    expect(await barContrast(byRole)).toBeGreaterThanOrEqual(3)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    expect(await barContrast(byRole)).toBeGreaterThanOrEqual(3)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** The six roles the survey offers, in its order. */
const ROLES = [
  'Product designer',
  'UX researcher',
  'Product manager',
  'Engineer',
  'Founder',
  'Other',
] as const

/** The relative luminance of an sRGB colour (WCAG 2.1). */
const luminance = (rgb: readonly number[] = [0, 0, 0]): number => {
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The contrast ratio of a chart's first bar against the card the chart sits on (WCAG 1.4.11). */
async function barContrast(card: Locator): Promise<number> {
  const bar = card.locator('.recharts-bar-rectangle').first()
  const [fill, background] = await Promise.all([
    // The bar is a path, drawn in the group recharts names for it
    bar.evaluate((el) => getComputedStyle(el.querySelector('path, rect') ?? el).fill),
    card.evaluate((el) => getComputedStyle(el).backgroundColor),
  ])
  // Any CSS colour (oklch included) read back as sRGB through a one-pixel canvas
  const [barRgb, cardRgb] = await card.evaluate(
    (_, colours) =>
      colours.map((colour) => {
        const ctx = document.createElement('canvas').getContext('2d')
        if (ctx === null) return [0, 0, 0]
        ctx.fillStyle = colour
        ctx.fillRect(0, 0, 1, 1)
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]
      }),
    [fill, background]
  )
  const [hi, lo] = [luminance(barRgb), luminance(cardRgb)].sort((a, b) => b - a)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

/** APP-TEMPLATE-SURVEY-013 — VEW-03 */
async function expectFormPerformance(page: Page, url: string): Promise<void> {
  const pain = 'Our findings never reach the roadmap meeting.'
  try {
    // One answer sent through the survey itself, as a respondent sends it
    const sent = await fetch(`${url}/api/forms/research-survey/submissions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(responseFields(pain)),
    })
    expect(sent.status, await sent.text()).toBeLessThan(300)
    // The survey's own analytics count it and give its completion rate; views and starts
    // are not measured, so nothing reads them
    const read = await page.request.get(`${url}/api/admin/forms/research-survey/analytics`)
    expect(read.status()).toBe(200)
    const body = (await read.json()) as {
      readonly totalCount: number
      readonly completionRate: number
    }
    expect(body.totalCount).toBeGreaterThanOrEqual(1)
    expect(body.completionRate).toBeGreaterThan(0)
    expect(body.completionRate).toBeLessThanOrEqual(1)
  } finally {
    await removeResponses(page.request, url, pain)
  }
}

/** APP-TEMPLATE-SURVEY-014 — VEW-04 */
async function expectDropOffByStep(page: Page, url: string): Promise<void> {
  // Drop-off is read per step of the multi-step survey, never per question
  const read = await page.request.get(`${url}/api/admin/forms/research-survey/analytics`)
  expect(read.status()).toBe(200)
  const body = (await read.json()) as {
    readonly dropOffByStep: readonly { readonly stepName: string }[] | null
  }
  expect(body.dropOffByStep?.map((step) => step.stepName)).toEqual([
    'role',
    'team-size',
    'frequency',
    'methods',
    'pain',
    'satisfaction',
    'recommend',
    'panel',
  ])
}

/** APP-TEMPLATE-SURVEY-015 — VEW-06 */
async function expectResponseToInterview(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  // From the survey to the panel to the interviews done, across both tables
  const funnel = page.getByRole('region', { name: 'From response to interview' })
  const figure = (label: string) =>
    funnel.locator('[data-component-type="kpi"]').filter({ hasText: label })
  await expect(figure('Answered the survey')).toContainText('6')
  await expect(figure('On the panel')).toContainText('4')
  await expect(figure('Panelists marked Done')).toContainText('1')
}

/** APP-TEMPLATE-SURVEY-083 — VEW-05 */
async function expectFormTipsExplained(): Promise<void> {
  // The advisors read the survey as it is written
  const advised = await captureCliCommand('advise', [CONFIG_PATH, '--json'], { timeout: 60_000 })
  expect(advised.exitCode, advised.stderr).toBe(0)
  const report = JSON.parse(advised.stdout) as {
    readonly findings: readonly { readonly category: string }[]
  }
  expect(report.findings.filter((finding) => finding.category === 'forms')).toEqual([])
  // And the notes say when to run them
  expect(await scaffoldNotes()).toContain('sovrium advise')
}

test.describe('US-TEMPLATE-SURVEY-002: Results and the summary', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), IRIS)
  })

  test(
    'APP-TEMPLATE-SURVEY-011: VEW-01 · the six responses read as a table, one by one in a drawer, and downloaded a row each',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Iris signed in
      // WHEN: she opens the Responses, a response, then Export CSV
      // THEN: six rows, a drawer, and a CSV of six rows
      await expectResponsesBrowsed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-012: VEW-02 · the Summary counts the responses and charts each question worth counting, Responses by role across the page so at 1280 px each of the six roles is named under its bar, the bars 3:1 against their card in light and in dark',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, then one more answer from someone in another role
      // WHEN: Iris opens the Summary, at 1280 px, then in the dark scheme
      // THEN: 6 responses, a chart per counted question, the six role names under their bars, and bars at 3:1 or more against the card in both schemes
      await expectSummaryPerQuestion(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-SURVEY-013: VEW-03 · the survey own analytics, read by an admin, count the answers sent through it and give its completion rate',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Iris signed in, and one answer sent through the survey
      // WHEN: she reads the survey's analytics
      // THEN: at least one answer counted, and a completion rate between 0 and 1
      await expectFormPerformance(page, app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-SURVEY-014: VEW-04 · the survey own analytics, read by an admin, give its drop-off for each of its eight steps',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded template, Iris signed in
      // WHEN: she reads the survey's analytics
      // THEN: one drop-off entry per step, in the survey's order
      await expectDropOffByStep(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-015: VEW-06 · the template adds a From response to interview section to the Summary, the responses, the volunteers and the interviews done side by side',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the Summary, which reads both tables in one section
      // WHEN: Iris opens it
      // THEN: 6 responses, 4 on the panel and 1 interview done
      await expectResponseToInterview(page, app.url())
    }
  )

  test(
    "APP-TEMPLATE-SURVEY-083: VEW-05 · the template's notes say to run sovrium advise after a question is changed, and it gives the survey no form tip",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, whose template.yaml writes the advisors note
      // WHEN: sovrium advise reads the survey, and the scaffold's notes are read
      // THEN: no form tip, and the notes name sovrium advise
      await expectFormTipsExplained()
    }
  )

  test(
    'APP-TEMPLATE-SURVEY-VEW-REGRESSION: the results and the summary the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-SURVEY-011: the responses', async () => {
        await expectResponsesBrowsed(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-012: the summary per question', async () => {
        await expectSummaryPerQuestion(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-015: from response to interview', async () => {
        await expectResponseToInterview(page, app.url())
      })

      await test.step('APP-TEMPLATE-SURVEY-083: the advisors note', async () => {
        await expectFormTipsExplained()
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-SURVEY-013 and 014
    }
  )
})
