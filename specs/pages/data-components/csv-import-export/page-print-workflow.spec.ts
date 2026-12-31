/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdRequests, recordToasts } from '@/specs/fixtures/in-flight'
import type { AppEncoded } from '@/domain/models/app'
import type { HeldRequests } from '@/specs/fixtures/in-flight'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Page Print Workflow (a page printed as the reader sees it)
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 * User Story: US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-004
 * Schema: src/domain/models/app/pages/components/action-client.ts → PrintActionSchema
 *   src/domain/models/app/pages/components/visibility.ts → VisibilitySchema.media
 *
 * A button or a menu item declares `{ type: print }`. The press waits until the
 * page's charts and other data parts have finished drawing, then opens the
 * browser's print dialog, whose "Save as PDF" is the PDF. A platform print
 * sheet leaves the page's navigation, sidebars and buttons off paper.
 *
 * `print-workflow.spec.ts` holds the other print story: a view printed from a print document the
 * server draws, with a fixture of its own (orders, masks, export grants).
 *
 * HOW A PRINT IS OBSERVED WITHOUT A PRINTER. `window.print` is replaced before
 * the page's scripts run by a stub that records, at the moment it is called,
 * how many marks each chart holds: a print that did not wait for a chart would
 * record none. What is on paper is asserted in print media (`emulateMedia`),
 * through visibility and computed styles; the declared paper is read back from
 * a PDF Chromium prints with the page's own `@page` size, as the view print's
 * spec does. A chart is kept loading by holding its code at a gate
 * (`holdRequests`), so the wait is observed, never timed.
 */

/** Margaux runs the clinics; Hugo is a clerk who files intakes. */
const MANAGER = { email: 'margaux@clinique-rhone.example', password: 'Rhone2026!', name: 'Margaux' }
const CLERK = { email: 'hugo@clinique-rhone.example', password: 'Rhone2026!', name: 'Hugo' }

type Person = typeof MANAGER

/** The test ids of the charts a print stub counts the marks of. */
const CHART_IDS = ['by-channel', 'by-clinic', 'public-chart'] as const

/** The chart island's code, the part a chart still loads once the page has arrived. */
const CHART_CODE = /\/chart-island-[^/]*\.js(\?|$)/

/**
 * Hold the charts, still loading, until `release()`. A chart's first answer
 * arrives with the page itself, in its data block, so what a chart still loads
 * after the page has arrived is its drawing code: until it lands every chart
 * shows its loading placeholder, as on a slow connection. Holding the code
 * keeps the charts loading for as long as the spec needs, and the press is
 * observed waiting, never timed.
 */
const holdChartLoading = (page: Page): Promise<HeldRequests> =>
  holdRequests(page, CHART_CODE, { method: 'GET' })

/** The words a press says when a part is still loading after ten seconds. */
const NOT_READY = 'Some parts of the page are still loading. Try again in a moment.'

/** Six intakes over three channels and two clinics. */
const INTAKES_SEED = `INSERT INTO intakes (patient, channel, clinic) VALUES
  ('Léa Martin', 'Web form', 'Lyon'),
  ('Karim Haddad', 'Web form', 'Lyon'),
  ('Chloé Bernard', 'Web form', 'Grenoble'),
  ('Paul Girard', 'Phone', 'Lyon'),
  ('Inès Morel', 'Phone', 'Grenoble'),
  ('Yanis Petit', 'Walk-in', 'Lyon')`

/** Four answers to the public survey: three yes, one no. */
const ANSWERS_SEED = `INSERT INTO answers (choice) VALUES ('Yes'), ('Yes'), ('Yes'), ('No')`

/** A chart of the intakes counted by `groupBy`. */
const intakeChart = (testId: string, label: string, chartType: 'pie' | 'bar', groupBy: string) => ({
  type: 'chart' as const,
  props: { 'data-testid': testId, 'aria-label': label },
  dataSource: { table: 'intakes' },
  chartType,
  chartAggregate: { function: 'count' as const, groupBy },
})

/**
 * A clinic network's intake summary: a sidebar, figures and two charts (the
 * second far below the fold), three print controls, a print-only and a
 * screen-only line, and a note only managers see.
 */
const clinicApp: AppEncoded = {
  name: 'clinique-du-rhone',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'manager', level: 50 },
      { name: 'clerk', level: 10 },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'intakes',
      fields: [
        { id: 1, name: 'patient', type: 'single-line-text' },
        { id: 2, name: 'channel', type: 'single-line-text' },
        { id: 3, name: 'clinic', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'summary',
      path: '/summary',
      access: 'authenticated',
      meta: { lang: 'en-US', title: 'Intake summary', description: 'Intakes across the clinics' },
      components: [
        {
          type: 'sidebar',
          props: { 'data-testid': 'clinic-nav' },
          groups: [
            {
              label: 'Clinics',
              items: [
                { label: 'Summary', href: '/summary', icon: 'file-text' },
                { label: 'Patients', href: '/patients', icon: 'users' },
              ],
            },
          ],
        },
        { type: 'text', element: 'h1', content: 'Intake summary' },
        {
          type: 'text',
          props: { 'data-testid': 'screen-hint' },
          content: 'Press Download PDF, then choose Save as PDF.',
          visibility: { media: 'screen' },
        },
        {
          type: 'text',
          props: { 'data-testid': 'paper-footer' },
          content: 'Printed from the Clinique du Hérisson Poli intake app.',
          visibility: { media: 'print' },
        },
        {
          type: 'text',
          props: { 'data-testid': 'manager-note' },
          content: 'Manager note: Grenoble is short of two nurses this week.',
          visibility: { roles: ['manager'] },
        },
        {
          type: 'button',
          content: 'Download PDF',
          action: { type: 'print', paper: 'a5', orientation: 'landscape', margins: 'narrow' },
        },
        { type: 'button', content: 'Print on A3', action: { type: 'print', paper: 'a3' } },
        {
          type: 'button',
          content: 'Approve all',
          action: { type: 'toast', message: 'Intakes approved' },
        },
        {
          type: 'dropdown-menu',
          triggerLabel: 'More',
          menuItems: [{ label: 'Print summary', action: { type: 'print' } }],
        },
        {
          type: 'kpi',
          label: 'Intakes',
          props: { 'data-testid': 'intake-count' },
          dataSource: { table: 'intakes' },
          kpiAggregate: { function: 'count' },
        },
        intakeChart('by-channel', 'Intakes by channel', 'pie', 'channel'),
        {
          type: 'container',
          props: { className: 'min-h-[150vh]', 'data-testid': 'fold' },
          children: [{ type: 'text', element: 'h2', content: 'By clinic' }],
        },
        intakeChart('by-clinic', 'Intakes by clinic', 'bar', 'clinic'),
      ],
    },
  ],
}

/**
 * A satisfaction survey's public results, on an app with no sign-in: every
 * visitor is a guest, and the answers are open to all. (On an app with sign-in
 * every table read asks for a session first, so a public chart there draws
 * nothing for a visitor whatever its print does.)
 */
const resultsApp: AppEncoded = {
  name: 'clinique-du-rhone-avis',
  tables: [
    {
      id: 1,
      name: 'answers',
      fields: [{ id: 1, name: 'choice', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'results',
      path: '/results',
      access: 'all',
      meta: { lang: 'en-US', title: 'Survey results', description: 'Would you come back?' },
      components: [
        { type: 'text', element: 'h1', content: 'Would you come back?' },
        { type: 'button', content: 'Download PDF', action: { type: 'print' } },
        {
          type: 'chart',
          props: { 'data-testid': 'public-chart', 'aria-label': 'Answers' },
          dataSource: { table: 'answers' },
          chartType: 'pie',
          chartAggregate: { function: 'count', groupBy: 'choice' },
        },
      ],
    },
  ],
}

/** The intake summary with `component` added to its page, for the load refusals. */
const clinicWith = (component: Record<string, unknown>) =>
  ({
    ...clinicApp,
    pages: [
      {
        name: 'refused',
        path: '/refused',
        meta: { lang: 'en-US', title: 'Refused', description: 'A print where none runs' },
        components: [component],
      },
    ],
  }) as never

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface SignInFixtures {
  readonly createAuthenticatedUser: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}

/** Create `person` with `role` and sign her in on the page's context. */
const signInAs = async (fixtures: SignInFixtures, person: Person, role: string): Promise<void> => {
  const { user } = await fixtures.createAuthenticatedUser(person)
  await fixtures.executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', [role, user.id])
  await fixtures.signIn({ email: person.email, password: person.password })
}

/** What one call to the stubbed `window.print` saw: each chart's slices and bars. */
interface PrintCall {
  readonly charts: Readonly<Record<string, { readonly arcs: number; readonly bars: number }>>
}

/**
 * Replace `window.print`, before any script of the page runs, by a stub that
 * records each call and how many marks each chart holds at that moment.
 */
const stubPrint = async (page: Page): Promise<void> => {
  await page.addInitScript((ids: readonly string[]) => {
    const calls: unknown[] = []
    Object.assign(window, { __printCalls: calls })
    window.print = () => {
      const charts: Record<string, { arcs: number; bars: number }> = {}
      for (const id of ids) {
        const chart = document.querySelector(`[data-testid="${id}"]`)
        if (chart === null) continue
        charts[id] = {
          arcs: chart.querySelectorAll('svg path[data-arc-key]').length,
          bars: chart.querySelectorAll('svg rect[data-bar-key]').length,
        }
      }
      calls.push({ charts })
    }
  }, CHART_IDS)
}

/** Every call the print stub has recorded so far. */
const printCalls = (page: Page): Promise<readonly PrintCall[]> =>
  page.evaluate(
    () => (window as unknown as { __printCalls?: PrintCall[] }).__printCalls ?? ([] as PrintCall[])
  )

/** The `size` and `margin` of every `@page` rule the document holds, adopted sheets included. */
const pageRules = (page: Page): Promise<readonly { size: string; margin: string }[]> =>
  page.evaluate(() =>
    [...Array.from(document.styleSheets), ...document.adoptedStyleSheets]
      .flatMap((sheet) => {
        try {
          return Array.from(sheet.cssRules)
        } catch {
          return []
        }
      })
      .filter((rule): rule is CSSPageRule => rule instanceof CSSPageRule)
      .map((rule) => ({
        size: rule.style.getPropertyValue('size'),
        margin: rule.style.getPropertyValue('margin'),
      }))
  )

/**
 * The colours an element paints, as red, green and blue channels: the first
 * painted background behind it (walking up to the root), its text, and its
 * SVG fill. Read through a canvas, so a token written in `oklch()` compares
 * like any other colour.
 */
const paintOf = (page: Page, selector: string) =>
  page.evaluate((target) => {
    const context = document.createElement('canvas').getContext('2d')
    const rgb = (colour: string): readonly number[] => {
      if (context === null) return []
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = colour
      context.fillRect(0, 0, 1, 1)
      return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3))
    }
    const element = document.querySelector(target)
    if (element === null) throw new Error(`nothing matches ${target}`)
    let background = getComputedStyle(document.documentElement).backgroundColor
    for (let el: Element | null = element; el !== null; el = el.parentElement) {
      const colour = getComputedStyle(el).backgroundColor
      if (colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent') {
        background = colour
        break
      }
    }
    const style = getComputedStyle(element)
    return { background: rgb(background), text: rgb(style.color), fill: rgb(style.fill) }
  }, selector)

/** Wait until both charts of the summary have drawn their marks. */
const waitForSummaryCharts = async (page: Page): Promise<void> => {
  await expect(page.locator('[data-testid="by-channel"] svg path[data-arc-key]')).toHaveCount(3)
  await expect(page.locator('[data-testid="by-clinic"] svg rect[data-bar-key]')).toHaveCount(2)
}

// ---------------------------------------------------------------------------
// Criteria, each one shared by its @spec test and its regression step
// ---------------------------------------------------------------------------

/** APP-PRINT-PAGE-001: a press opens the print dialog once, a second press while waiting does not, and a menu row prints too. */
const expectPressOpensPrintOnce = async (page: Page): Promise<void> => {
  await stubPrint(page)
  await page.goto('/summary')
  await waitForSummaryCharts(page)

  // A real button, named by its text, pressed by keyboard
  const download = page.getByRole('button', { name: 'Download PDF', exact: true })
  await download.focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)

  // A second press while the page is still drawing is not a second print
  const held = await holdChartLoading(page)
  await page.reload()
  await expect(download).toBeEnabled()
  await download.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => held.count()).toBeGreaterThan(0)
  // The keyboard, so a button that disables itself while it waits is pressed all the same
  await page.keyboard.press('Enter')
  expect(await printCalls(page)).toHaveLength(0)
  held.release()
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)
  await page.waitForTimeout(500)
  expect(await printCalls(page)).toHaveLength(1)
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // The More menu's row prints the same page
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Print summary' }).click()
  await expect.poll(async () => (await printCalls(page)).length).toBe(2)
  // The row is carried as the print it is, never under another action's name
  expect(await page.content()).not.toContain('openImport')
}

/** APP-PRINT-PAGE-002: on paper the sidebar and every button are left off, the content stays. */
const expectChromeLeftOffPaper = async (page: Page): Promise<void> => {
  await page.goto('/summary')
  await waitForSummaryCharts(page)
  const sidebar = page.getByTestId('clinic-nav')
  const buttons = ['Download PDF', 'Print on A3', 'Approve all', 'More'].map((name) =>
    page.getByRole('button', { name, exact: true })
  )

  // On screen: the chrome is there (the control for every absence below)
  await expect(sidebar).toBeVisible()
  for (const button of buttons) await expect(button).toBeVisible()

  await page.emulateMedia({ media: 'print' })
  await expect(sidebar).toBeHidden()
  for (const button of buttons) await expect(button).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Intake summary' })).toBeVisible()
  await expect(page.getByTestId('intake-count')).toContainText('6')
  await expect(page.getByTestId('by-channel')).toBeVisible()
  await expect(page.getByTestId('by-clinic')).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
}

/** APP-PRINT-PAGE-003: the print waits for a chart still loading, so each chart holds its marks when it starts; a chart is never split. */
const expectChartsDrawnWhenPrinted = async (page: Page): Promise<void> => {
  await stubPrint(page)
  const held = await holdChartLoading(page)
  await page.goto('/summary')
  const download = page.getByRole('button', { name: 'Download PDF', exact: true })
  await expect(download).toBeEnabled()

  // The charts are still loading: a press now cannot print yet
  await download.click()
  await expect.poll(() => held.count()).toBeGreaterThan(0)
  expect(await printCalls(page)).toHaveLength(0)

  // Once they have loaded, the print starts, every chart already drawn
  held.release()
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)
  const [call] = await printCalls(page)
  expect(call?.charts['by-channel']?.arcs).toBe(3)
  expect(call?.charts['by-clinic']?.bars).toBe(2)

  // On paper each chart is one block, kept whole
  await page.emulateMedia({ media: 'print' })
  for (const id of ['by-channel', 'by-clinic']) {
    const frame = page.getByTestId(id)
    expect(await frame.evaluate((el) => getComputedStyle(el).breakInside), id).toBe('avoid')
    const surface = frame.locator('svg[role="img"]').first()
    expect(await surface.evaluate((el) => getComputedStyle(el).maxWidth), id).toBe('100%')
  }
  await page.emulateMedia({ media: 'screen' })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
}

/** APP-PRINT-PAGE-004: a part still loading after ten seconds prints nothing and says so; once loaded, a press prints. */
const expectStillLoadingRefused = async (page: Page): Promise<void> => {
  await stubPrint(page)
  const held = await holdChartLoading(page)
  await page.goto('/summary')
  const toasts = await recordToasts(page)
  const download = page.getByRole('button', { name: 'Download PDF', exact: true })
  await expect(download).toBeEnabled()

  // The charts never finish loading: after ten seconds, no print and a message
  await download.click()
  await expect.poll(toasts, { timeout: 15_000 }).toContain(NOT_READY)
  expect(await printCalls(page)).toHaveLength(0)
  await expect(download).toBeEnabled()

  // They load: the next press prints the drawn charts
  held.release()
  await waitForSummaryCharts(page)
  await download.click()
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)
  await page.unrouteAll({ behavior: 'ignoreErrors' })
}

/** APP-PRINT-PAGE-005: a print-only line is on paper only, a screen-only line on screen only, both in the page. */
const expectMediaParts = async (page: Page): Promise<void> => {
  await page.goto('/summary')
  const hint = page.getByTestId('screen-hint')
  const footer = page.getByTestId('paper-footer')

  // Both are in the page: media removes nothing
  await expect(hint).toHaveCount(1)
  await expect(footer).toHaveCount(1)

  await expect(hint).toBeVisible()
  await expect(footer).toBeHidden()
  await page.emulateMedia({ media: 'print' })
  await expect(hint).toBeHidden()
  await expect(footer).toBeVisible()
  await expect(footer).toHaveText('Printed from the Clinique du Hérisson Poli intake app.')
  await page.emulateMedia({ media: 'screen' })
}

/** APP-PRINT-PAGE-006: a part hidden from the reader by a role gate is absent on screen and on paper; present on both for a reader it admits. */
const expectPaperFollowsScreen = async (page: Page, fixtures: SignInFixtures): Promise<void> => {
  const note = 'Manager note: Grenoble is short of two nurses this week.'

  // Hugo, a clerk: not in the page he is sent, so on neither medium
  await page.request.post('/api/auth/sign-out')
  await signInAs(fixtures, CLERK, 'clerk')
  const sent = await page.goto('/summary')
  expect(await sent?.text()).not.toContain(note)
  await expect(page.getByTestId('manager-note')).toHaveCount(0)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('manager-note')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'Intake summary' })).toBeVisible()
  await page.emulateMedia({ media: 'screen' })

  // Margaux, a manager: on both
  await page.request.post('/api/auth/sign-out')
  await fixtures.signIn({ email: MANAGER.email, password: MANAGER.password })
  await page.goto('/summary')
  await expect(page.getByTestId('manager-note')).toHaveText(note)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByTestId('manager-note')).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
}

/** APP-PRINT-PAGE-007: a button's declared paper, orientation and margins apply to its print, each button its own. */
const expectDeclaredPaperApplied = async (page: Page): Promise<void> => {
  // window.print is stubbed, so nothing fires afterprint but the test itself:
  // the rule is read while the print is open, between the call and afterprint
  await stubPrint(page)
  await page.goto('/summary')
  await waitForSummaryCharts(page)
  expect(await pageRules(page)).toEqual([])

  // Download PDF declares A5, landscape, narrow margins
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)
  // A page size keyword is case-insensitive, and the browser reads it back in lower case
  expect(await pageRules(page)).toEqual([{ size: 'a5 landscape', margin: '0.25in' }])

  // After the dialog closes the rule is gone
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect.poll(() => pageRules(page)).toEqual([])

  // Print on A3 declares only A3: no orientation and no margin of its own
  await page.getByRole('button', { name: 'Print on A3', exact: true }).click()
  await expect.poll(async () => (await printCalls(page)).length).toBe(2)
  expect(await pageRules(page)).toEqual([{ size: 'a3', margin: '' }])
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await expect.poll(() => pageRules(page)).toEqual([])
}

/** APP-PRINT-PAGE-008: in dark mode the paper is white, the text dark, the chart marks coloured. */
const expectLightPaper = async (page: Page): Promise<void> => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/summary')
  await waitForSummaryCharts(page)

  // On screen the page is dark (the control)
  const screen = await paintOf(page, 'h1')
  expect(Math.max(...screen.background)).toBeLessThan(80)

  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  const paper = await paintOf(page, 'h1')
  expect(paper.background).toEqual([255, 255, 255])
  expect(Math.max(...paper.text)).toBeLessThan(80)
  const bar = await paintOf(page, '[data-testid="by-clinic"] svg rect[data-bar-key]')
  expect(bar.fill).toHaveLength(3)
  expect(bar.fill).not.toEqual([255, 255, 255])
  expect(bar.fill).not.toEqual([0, 0, 0])
  await page.emulateMedia({ media: 'screen', colorScheme: 'light' })
}

/** APP-PRINT-PAGE-009: a visitor of a public page prints it, its chart drawn. */
const expectVisitorPrints = async (page: Page): Promise<void> => {
  await stubPrint(page)
  await page.goto('/results')
  await expect(page.locator('[data-testid="public-chart"] svg path[data-arc-key]')).toHaveCount(2)
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  await expect.poll(async () => (await printCalls(page)).length).toBe(1)
  const [call] = await printCalls(page)
  expect(call?.charts['public-chart']?.arcs).toBe(2)
}

/** APP-PRINT-PAGE-010: a print action where none runs stops the server, naming the place. */
const expectPrintOutsideButtonsRefused = async (
  startServerWithSchema: (app: never) => Promise<unknown>
): Promise<void> => {
  const print = { type: 'print' }
  // A table's action column
  await expect(
    startServerWithSchema(
      clinicWith({
        type: 'table',
        dataSource: { table: 'intakes' },
        columns: [
          { field: 'patient', label: 'Patient' },
          { type: 'actions', actions: [{ label: 'Print', action: print }] },
        ],
      })
    )
  ).rejects.toThrow(/print action.*button or a menu item/i)
  // A badge, which is not a button
  await expect(
    startServerWithSchema(clinicWith({ type: 'badge', content: 'Print', action: print }))
  ).rejects.toThrow(/print action.*button or a menu item/i)
  // A dropdown's sub-menu, where no row is pressed
  await expect(
    startServerWithSchema(
      clinicWith({
        type: 'dropdown-menu',
        triggerLabel: 'More',
        menuItems: [{ label: 'Export', children: [{ label: 'Print summary', action: print }] }],
      })
    )
  ).rejects.toThrow(/print action.*button or a menu item/i)
  // A menubar's menu, which runs no row action
  await expect(
    startServerWithSchema(
      clinicWith({
        type: 'menubar',
        props: {
          id: 'clinic-menubar',
          menus: [{ label: 'File', items: [{ label: 'Print summary', action: print }] }],
        },
      })
    )
  ).rejects.toThrow(/print action.*button or a menu item/i)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-004: Page Print Workflow', () => {
  test(
    "APP-PRINT-PAGE-001: a print button, pressed by keyboard, opens the browser's print dialog once, a second press while the page is still drawing does not print twice, and a menu row declaring print opens it too",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the intake summary, for Margaux, a manager
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she presses Download PDF by keyboard, presses it twice while the charts are still loading, then chooses Print summary in the More menu
      // THEN: the print dialog is asked for once per print, never twice for one
      await expectPressOpensPrintOnce(page)
    }
  )

  test(
    "APP-PRINT-PAGE-002: on paper the page's sidebar and every button are left off, and its heading, figures and charts stay",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the intake summary with a sidebar, four buttons, a figure and two charts
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: the page is printed
      // THEN: the sidebar and the buttons are hidden on paper, the content is not
      await expectChromeLeftOffPaper(page)
    }
  )

  test(
    'APP-PRINT-PAGE-003: a press while the charts are still loading waits for them, so when the print starts each chart, the one far below the fold included, holds its slices or bars, and on paper no chart is split or wider than the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the intake summary, whose charts are still loading
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux presses Download PDF, then the charts finish loading
      // THEN: nothing prints while they load, and the print starts with three slices and two bars drawn
      await expectChartsDrawnWhenPrinted(page)
    }
  )

  test(
    'APP-PRINT-PAGE-004: when a part of the page is still loading ten seconds after the press, nothing is printed and the reader is told to try again, and once it has loaded the next press prints',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      test.setTimeout(60_000)
      // GIVEN: the intake summary, whose charts never finish loading
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux presses Download PDF, then again once the charts have loaded
      // THEN: the first press prints nothing and says the page is still loading, the second prints
      await expectStillLoadingRefused(page)
    }
  )

  test(
    'APP-PRINT-PAGE-005: a component shown on print only appears on paper and not on screen, one shown on screen only appears on screen and not on paper, and both are in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a screen-only hint and a print-only footer line on the intake summary
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux reads the page, then prints it
      // THEN: the hint is on screen only and the footer line on paper only
      await expectMediaParts(page)
    }
  )

  test(
    'APP-PRINT-PAGE-006: a component a role gate hides from the reader is in neither her page nor her paper, and a reader the gate admits has it on both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a note on the intake summary only managers see, Margaux a manager
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      const fixtures = { createAuthenticatedUser, executeQuery, signIn }
      await signInAs(fixtures, MANAGER, 'manager')

      // WHEN: Hugo, a clerk, then Margaux read and print the page
      // THEN: Hugo's page and paper hold no note, Margaux's both do
      await expectPaperFollowsScreen(page, fixtures)
    }
  )

  test(
    'APP-PRINT-PAGE-007: a print button declaring A5 paper in landscape with narrow margins sets an A5 landscape page with 0.25 inch margins while its print is open and removes it when the print dialog closes, and a second button declaring A3 sets an A3 page with no margin of its own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: two print buttons on the intake summary, one declaring A5 landscape and narrow margins, one declaring A3
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux presses each in turn, the print dialog closing between them
      // THEN: each open print holds its own button's page rule, and each rule leaves with its dialog
      await expectDeclaredPaperApplied(page)
    }
  )

  test(
    'APP-PRINT-PAGE-008: a reader in dark mode prints the page on white with dark text, and the chart marks keep their colours',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the intake summary, read by Margaux in dark mode
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: the page is printed
      // THEN: the paper behind the heading is white, the heading dark, a bar still coloured
      await expectLightPaper(page)
    }
  )

  test(
    'APP-PRINT-PAGE-009: a visitor of a public page of survey results presses its print button and the print starts with its chart drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public page of results on an app with no sign-in, its chart of four answers
      await startServerWithSchema(resultsApp)
      await executeQuery(ANSWERS_SEED)

      // WHEN: a visitor presses Download PDF
      // THEN: the print starts with the chart's two slices drawn
      await expectVisitorPrints(page)
    }
  )

  test(
    "APP-PRINT-PAGE-010: a print action in a table's action column, on a badge, in a dropdown's sub-menu or in a menubar stops the server, saying a print action runs from a button or a menu item",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a page holding a print where none runs
      // WHEN: the server starts
      // THEN: it refuses the config, naming the print action and where it runs
      await expectPrintOutsideButtonsRefused(startServerWithSchema)
    }
  )

  // The file's one regression: one step per criterion of the story.
  test(
    'APP-PRINT-PAGE-REGRESSION: a manager prints the intake summary with its charts drawn and its chrome left off, a clerk prints only what she sees, and a visitor prints public results',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      test.setTimeout(120_000)
      // GIVEN: one boot serves the summary's steps; the public results and the load refusals come last
      await startServerWithSchema(clinicApp)
      await executeQuery(INTAKES_SEED)
      const fixtures = { createAuthenticatedUser, executeQuery, signIn }
      await signInAs(fixtures, MANAGER, 'manager')

      await test.step('APP-PRINT-PAGE-001: a press prints once, a menu row too', async () => {
        await expectPressOpensPrintOnce(page)
      })

      await test.step('APP-PRINT-PAGE-002: the chrome is left off paper', async () => {
        await expectChromeLeftOffPaper(page)
      })

      await test.step('APP-PRINT-PAGE-003: the print waits for the charts', async () => {
        await expectChartsDrawnWhenPrinted(page)
      })

      await test.step('APP-PRINT-PAGE-004: still loading, nothing printed', async () => {
        await expectStillLoadingRefused(page)
      })

      await test.step('APP-PRINT-PAGE-005: print-only and screen-only parts', async () => {
        await expectMediaParts(page)
      })

      await test.step('APP-PRINT-PAGE-007: each button its own paper', async () => {
        await expectDeclaredPaperApplied(page)
      })

      await test.step('APP-PRINT-PAGE-008: white paper in dark mode', async () => {
        await expectLightPaper(page)
      })

      await test.step('APP-PRINT-PAGE-006: paper follows the screen', async () => {
        await expectPaperFollowsScreen(page, fixtures)
      })

      await test.step('APP-PRINT-PAGE-009: a visitor prints public results', async () => {
        // Another app: one with no sign-in, where a visitor reads the answers
        await startServerWithSchema(resultsApp, { freshDatabase: true })
        await executeQuery(ANSWERS_SEED)
        await expectVisitorPrints(page)
      })

      await test.step('APP-PRINT-PAGE-010: a print where none runs is refused', async () => {
        await expectPrintOutsideButtonsRefused(startServerWithSchema)
      })
    }
  )
})
