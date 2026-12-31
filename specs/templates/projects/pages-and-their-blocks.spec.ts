/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templatePath } from '@/specs/fixtures/templates'
import {
  AMA,
  LEO,
  apiAs,
  dataGrid,
  listRecords,
  openProject,
  recordRows,
  signIn,
  useSeededTemplate,
  workspaceNav,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: pages and their blocks (area REC)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-004)
 * Rows: docs/user-stories/template-apps/projects/stories.md, REC-01 to REC-14
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each of them as one step.
 */

const article = (page: Page) => page.locator('main article').first()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-042 — REC-01 */
async function expectBlocksOnAPage(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  // A heading, paragraphs, a callout and a toggle, and a page nested under it
  await expect(article(page).getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible()
  await expect(
    article(page).getByRole('heading', { level: 2, name: 'Your first week' })
  ).toBeVisible()
  await expect(
    page.getByRole('alert').or(page.locator('[data-component-type="alert"]')).first()
  ).toContainText('paired with someone from another team')
  await expect(page.locator('[data-component-type="collapsible"] details')).toHaveCount(1)
  await expect(workspaceNav(page).getByRole('link', { name: 'Tools we use' })).toBeVisible()
  await page.goto(`${url}/wiki/onboarding/tools`)
  await expect(page.getByRole('heading', { level: 1, name: 'Tools we use' })).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-043 — REC-02 */
async function expectPageStyling(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  // Where things live sits in two columns on a wide screen
  const tools = page.getByRole('link', { name: 'Tools we use' }).last()
  const rituals = page.getByRole('link', { name: 'Team rituals' }).last()
  const [a, b] = [await tools.boundingBox(), await rituals.boundingBox()]
  expect(a && b && Math.abs(a.y - b.y) < 8 && b.x > a.x).toBe(true)
  // Each page of the sidebar carries its icon
  await expect(
    workspaceNav(page).getByRole('link', { name: 'Glossary' }).locator('svg')
  ).toHaveCount(1)
}

/** APP-TEMPLATE-PROJECTS-044 — REC-04 */
async function expectLinksAndBacklinks(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  await article(page).getByRole('link', { name: 'Team rituals' }).click()
  await expect(page).toHaveURL(`${url}/wiki/rituals`)
  // A project lists what links to it
  const drawer = await openProject(page, url, 'Website refresh')
  await expect(drawer.getByRole('heading', { name: 'Linked from' })).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-045 — REC-06 */
async function expectCodeBlocks(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/connect-ai`)
  const code = page.locator('pre')
  await expect(code).toHaveCount(2)
  await expect(code.first()).toContainText('MCP_ENABLED=true')
  await expect(code.last()).toContainText('mcpServers')
}

/** APP-TEMPLATE-PROJECTS-046 — REC-12 */
async function expectSidePeek(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const drawer = await openProject(page, url, 'Website refresh')
  // The item opens beside the table, at an address of its own
  await expect(page).toHaveURL(/[?&]record=/)
  await expect(recordRows(dataGrid(page))).toHaveCount(4)
  const address = page.url()
  await page.goto(address)
  await expect(page.getByRole('dialog', { name: 'Website refresh' })).toBeVisible()
  await expect(drawer).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-047 — REC-13 */
async function expectWikiTree(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding/tools`)
  // A breadcrumb back to its parent, and the current page marked in the tree
  await expect(
    page.getByRole('navigation', { name: /breadcrumb/i }).getByRole('link', { name: 'Onboarding' })
  ).toBeVisible()
  await expect(workspaceNav(page).getByRole('link', { name: 'Tools we use' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  for (const label of ['Onboarding', 'Team rituals', 'Decision log', 'Glossary']) {
    await expect(workspaceNav(page).getByRole('link', { name: label })).toBeVisible()
  }
}

/** APP-TEMPLATE-PROJECTS-048 — REC-03 */
async function expectImageInAPage(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding/tools`)
  // A picture of the tools, described for a reader who cannot see it
  const picture = article(page).getByRole('img', { name: /tools the team uses/i })
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  // And the brand guidelines as a file to download
  const file = article(page).getByRole('link', { name: /brand guidelines/i })
  await expect(file).toHaveAttribute('href', /\.pdf$/)
  const href = String(await file.getAttribute('href'))
  expect((await page.request.get(new URL(href, url).toString())).status()).toBe(200)
}

/** APP-TEMPLATE-PROJECTS-049 — REC-05 */
async function expectSharedBlock(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  // The same Who to ask block on the onboarding page and on the tools page
  for (const path of ['/wiki/onboarding', '/wiki/onboarding/tools']) {
    await page.goto(`${url}${path}`)
    await expect(page.getByRole('region', { name: 'Who to ask' }), path).toBeVisible()
  }
}

/** APP-TEMPLATE-PROJECTS-050 — REC-09 */
async function expectTasksKeyboard(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks`)
  const first = recordRows(dataGrid(page)).first()
  await first.locator('td[data-field="status"]').click()
  await expect(first.locator('td[data-field="status"]')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(first.locator('td[data-field="assignee"]')).toBeFocused()
}

/** APP-TEMPLATE-PROJECTS-111 — REC-11 */
async function expectWeeklyNoteTemplate(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const created: Array<string | number> = []
  try {
    // A note created with no template starts from the default: a Weekly note with its agenda
    const plain = await page.request.post(`${url}/api/tables/meeting_notes/records`, {
      data: { fields: { title: 'Weekly sync, 12 October' } },
    })
    expect(plain.status()).toBe(201)
    const note = (await plain.json()) as {
      id: string | number
      fields: Readonly<Record<string, unknown>>
    }
    created.push(note.id)
    expect(note.fields['kind']).toBe('Weekly')
    expect(String(note.fields['notes'] ?? '')).toContain('Wins of the week')

    // A note created with no template on purpose starts empty (its date is still required)
    const empty = await page.request.post(`${url}/api/tables/meeting_notes/records`, {
      data: {
        template: null,
        fields: { title: 'Planning, Q1', meeting_at: new Date().toISOString() },
      },
    })
    expect(empty.status()).toBe(201)
    const bare = (await empty.json()) as {
      id: string | number
      fields: Readonly<Record<string, unknown>>
    }
    created.push(bare.id)
    expect(bare.fields['kind'] ?? null).toBeNull()
  } finally {
    // Only an admin deletes a note
    const ama = await apiAs(url, AMA)
    for (const id of created) {
      await ama.delete(`/api/tables/meeting_notes/records/${id}`)
    }
  }

  // The same template repeats itself every Monday at nine
  const table = await readFile(
    templatePath('projects', 'config', 'tables', 'meeting_notes.yaml'),
    'utf8'
  )
  expect(table).toMatch(/default:\s*true/)
  expect(table).toMatch(/cron:\s*['"]0 9 \* \* 1['"]/)
}

/** APP-TEMPLATE-PROJECTS-119 — REC-01 */
async function expectFirstWeekChecklist(page: Page, url: string): Promise<void> {
  const step = 'Set up your laptop'
  const toggle = (p: Page) =>
    p
      .locator('[data-component-type="list"]')
      .filter({ hasText: step })
      .getByRole('button', { name: `Done: ${step}` })
      .first()
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  const checklist = page.getByRole('region', { name: 'Your first week' })
  await expect(checklist).toContainText(step)
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false')
  try {
    // Leo ticks the step: it is struck through for him
    await toggle(page).click()
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true')
    // Ama, reading the same page, still has it open: each reader ticks her own
    const other = await page.context().browser()?.newContext()
    if (other === undefined) throw new Error('no browser')
    try {
      const amaPage = await other.newPage()
      await signIn(amaPage, url, AMA)
      await amaPage.goto(`${url}/wiki/onboarding`)
      await expect(toggle(amaPage)).toHaveAttribute('aria-pressed', 'false')
    } finally {
      await other.close()
    }
  } finally {
    if ((await toggle(page).getAttribute('aria-pressed')) === 'true') await toggle(page).click()
  }
}

/** APP-TEMPLATE-PROJECTS-120 — REC-02 */
async function expectCoverImage(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  // A cover across the top of the page, above its title
  const cover = page.getByRole('img', { name: /cover/i }).first()
  await expect(cover).toBeVisible()
  const [image, title, main] = [
    await cover.boundingBox(),
    await article(page).getByRole('heading', { level: 1, name: 'Onboarding' }).boundingBox(),
    await page.locator('main').boundingBox(),
  ]
  expect(image && title && main).toBeTruthy()
  if (image && title && main) {
    expect(image.y).toBeLessThan(title.y)
    expect(image.width).toBeGreaterThan(main.width * 0.8)
  }
}

/** APP-TEMPLATE-PROJECTS-121 — REC-04 */
async function expectBacklinks(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/rituals`)
  // Team rituals lists the pages that link to it, and Onboarding is one
  const linkedFrom = page.getByRole('heading', { name: 'Linked from' })
  await expect(linkedFrom).toBeVisible()
  const back = page.locator('main').getByRole('link', { name: 'Onboarding', exact: true }).last()
  await expect(back).toBeVisible()
  await back.click()
  await expect(page).toHaveURL(`${url}/wiki/onboarding`)
}

/** APP-TEMPLATE-PROJECTS-122 — REC-06 */
async function expectHighlightedCode(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/connect-ai`)
  // The client configuration is a block highlighted as JSON, with a copy button
  const block = page.locator('pre.shiki').filter({ hasText: 'mcpServers' })
  await expect(block).toBeVisible()
  await expect(block.locator('code span[class*="tok-"]').first()).toBeVisible()
  const colours = await block
    .locator('code span[class*="tok-"]')
    .evaluateAll((spans) => new Set(spans.map((s) => getComputedStyle(s).color)).size)
  expect(colours).toBeGreaterThan(1)
  // The copy button sits in the block's header, beside the code
  await expect(
    page
      .locator('[data-slot="code-block"]')
      .filter({ hasText: 'mcpServers' })
      .getByRole('button', { name: /copy/i })
  ).toBeVisible()
}

/** The WCAG 2.0 and 2.1 rules of levels A and AA, `wcag21a` (label in name) included. */
const WCAG_A_AND_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const

/** APP-TEMPLATE-PROJECTS-129 — REC-01 */
async function expectOnboardingAccessible(page: Page, url: string): Promise<void> {
  try {
    const views = [AMA, LEO].flatMap((email) =>
      (['light', 'dark'] as const).flatMap((colorScheme) =>
        [1280, 390].map((width) => ({ email, colorScheme, width }))
      )
    )
    for (const { email, colorScheme, width } of views) {
      await signIn(page, url, email)
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`${url}/wiki/onboarding`)
      const checklist = page.getByRole('region', { name: 'Your first week' })
      await expect(checklist).toContainText('Set up your laptop')
      // Axe reads the colours at rest: a colour transition still running on load is not the
      // colour a reader is given
      await page.waitForFunction(() =>
        document
          .getAnimations()
          .filter((animation) => animation instanceof CSSTransition)
          .every((animation) => animation.playState !== 'running')
      )
      // No violation of the A and AA rules, label in name included, in either theme or width
      const results = await new AxeBuilder({ page }).withTags([...WCAG_A_AND_AA]).analyze()
      const where = `${email} ${colorScheme} ${width}px`
      expect(
        results.violations.map(
          (v) =>
            `${v.id}: ${v.nodes.map((n) => n.failureSummary ?? '').join(' | ')} @ ${v.nodes.map((n) => n.html).join(' | ')}`
        ),
        where
      ).toEqual([])
      // Each step's button reads Done, and its name starts with Done and names its step
      const buttons = checklist.getByRole('button', { name: /^Done: / })
      const count = await buttons.count()
      expect(count, where).toBeGreaterThan(0)
      const names = new Set<string>()
      for (const button of await buttons.all()) {
        await expect(button).toHaveText('Done')
        const name = (await button.getAttribute('aria-label')) ?? ''
        expect(name).toMatch(/^Done: \S/)
        names.add(name)
      }
      expect(names.size, where).toBe(count)
      await expect(page.getByRole('button', { name: 'Done: Set up your laptop' })).toBeVisible()
    }
  } finally {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 1280, height: 720 })
  }
}

/** The id of a signed-in account, as its session names it. */
async function accountId(url: string, email: string): Promise<string> {
  const session = (await (await (await apiAs(url, email)).get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  return session.user.id
}

/** Tick one onboarding step as `email`, through the records API, and answer the tick's id. */
async function tick(url: string, email: string, step: string | number): Promise<string | number> {
  const created = await (
    await apiAs(url, email)
  ).post('/api/tables/step_ticks/records', {
    data: { fields: { step, member: await accountId(url, email) } },
  })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: string | number }).id
}

/** APP-TEMPLATE-PROJECTS-132 — REC-01 */
async function expectTicksPrivate(url: string): Promise<void> {
  const [ama, leo] = [await apiAs(url, AMA), await apiAs(url, LEO)]
  const steps = await listRecords(ama, 'onboarding_steps')
  const [first, second] = steps
  if (first === undefined || second === undefined) throw new Error('fewer than two steps')
  const amaTick = await tick(url, AMA, first.id)
  const leoTick = await tick(url, LEO, second.id)
  try {
    // Leo reads his own tick and none of Ama's
    const leoReads = (await listRecords(leo, 'step_ticks')).map((t) => t.id)
    expect(leoReads).toContain(leoTick)
    expect(leoReads).not.toContain(amaTick)
    expect((await leo.get(`/api/tables/step_ticks/records/${amaTick}`)).status()).toBe(404)
    // Ama's tick is not his to remove: answered as one that does not exist, and still there
    expect((await leo.delete(`/api/tables/step_ticks/records/${amaTick}`)).status()).toBe(404)
    expect((await listRecords(ama, 'step_ticks')).map((t) => t.id)).toContain(amaTick)
  } finally {
    await ama.delete(`/api/tables/step_ticks/records/${amaTick}`)
    await leo.delete(`/api/tables/step_ticks/records/${leoTick}`)
  }
}

test.describe('US-TEMPLATE-PROJECTS-004: Pages and their blocks', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-042: REC-01 · the onboarding page is built of headings, text, a callout and a toggle, with a page nested under it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on /wiki/onboarding
      // WHEN: the page is read
      // THEN: headings, a callout, one toggle, and Tools we use nested under it
      await expectBlocksOnAPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-043: REC-02 · a wiki page lays its links in columns, and each page of the sidebar carries an icon',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on /wiki/onboarding on a wide screen
      // WHEN: Where things live and the sidebar are read
      // THEN: two links side by side, an icon beside Glossary
      await expectPageStyling(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-044: REC-04 · a wiki page links to another, and a project lists what links to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the onboarding page and the projects
      // WHEN: Leo follows Team rituals, then opens Website refresh
      // THEN: he lands on /wiki/rituals, and the project shows Linked from
      await expectLinksAndBacklinks(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-045: REC-06 · Connect your AI shows its command and its client configuration as code blocks',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on /connect-ai
      // WHEN: the page is read
      // THEN: two code blocks, the start command and the client JSON
      await expectCodeBlocks(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-046: REC-12 · a project opens as a side peek beside the table, at an address that reopens it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he opens Website refresh, then reloads its address
      // THEN: it opens beside the four rows, and again from the address
      await expectSidePeek(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-047: REC-13 · the wiki is a tree in the sidebar, each page with a breadcrumb to its parent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on /wiki/onboarding/tools
      // WHEN: the breadcrumb and the sidebar are read
      // THEN: Onboarding is its parent, it is marked current, the other wiki pages listed
      await expectWikiTree(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-048: REC-03 · Tools we use shows a described picture of the tools and offers the brand guidelines as a file to download',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where Tools we use carries an image and a file
      // WHEN: Leo opens it
      // THEN: the picture loads with its description, and the brand guidelines PDF is served
      await expectImageInAPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-049: REC-05 · the template shows one Who to ask block on the onboarding and the tools pages, kept in one place',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where both pages reference one shared block
      // WHEN: Leo opens each
      // THEN: each has a Who to ask region
      await expectSharedBlock(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-050: REC-09 · the template makes the tasks table editable in place, so the arrow keys move between cells',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the tasks table edits in place
      // WHEN: Leo clicks a status cell and presses the right arrow
      // THEN: the focus moves to the assignee cell
      await expectTasksKeyboard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-111: REC-11 · the template gives meeting notes a Weekly template, the default for a new note, its agenda already written, and repeats it every Monday at nine',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the meeting notes table, which declares the Weekly template as its default, repeating on Mondays
      // WHEN: Leo adds a note naming no template, then one with no template on purpose
      // THEN: the first is a Weekly note with its agenda, the second starts empty, and the template repeats at nine on Mondays
      await expectWeeklyNoteTemplate(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-119: REC-01 · the onboarding page holds a first-week checklist each reader ticks for herself',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where Onboarding lists the first-week steps over a table of steps and a table of ticks
      // WHEN: Leo ticks Set up your laptop, and Ama opens the same page
      // THEN: the step is ticked for Leo after a reload, and still open for Ama
      await expectFirstWeekChecklist(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-120: REC-02 · the onboarding page opens on a cover image across the page, above its title',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where wiki pages carry a cover
      // WHEN: Leo opens /wiki/onboarding
      // THEN: a described cover sits above the title, nearly the width of the page
      await expectCoverImage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-121: REC-04 · Team rituals lists the pages that link to it, and its Onboarding entry leads there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where wiki pages place a backlinks block
      // WHEN: Leo opens /wiki/rituals and follows Onboarding under Linked from
      // THEN: he lands on /wiki/onboarding
      await expectBacklinks(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-122: REC-06 · the client configuration on Connect your AI is a code block highlighted as JSON, with a copy button',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where Connect your AI draws its configuration as a code block in JSON
      // WHEN: Leo opens /connect-ai
      // THEN: the block holds coloured tokens of more than one colour, and a copy button
      await expectHighlightedCode(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-129: REC-01 · the onboarding page passes the WCAG 2.1 A and AA rules, label in name included, for the admin and a member in both themes at 1280 and 390 pixels, each checklist button named Done and its step',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the onboarding checklist, where each step's button is named from its visible word and its step
      // WHEN: Ama and Leo open /wiki/onboarding, light and dark, at 1280 and 390 pixels, and axe runs the WCAG 2.0 and 2.1 A and AA rules
      // THEN: no violation, and every button reads Done under a name that starts with Done and names its own step
      await expectOnboardingAccessible(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-132: REC-01 · onboarding ticks are private through the records API: a member reads none of the ticks of another person and removes none of them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the step ticks table, where row rules keep each person's ticks to her
      // WHEN: Ama and Leo each tick a step, and Leo lists, reads and deletes through the records API
      // THEN: Leo reads his tick and not Ama's, her tick answers him 404 to read and to delete, and it is still there
      await expectTicksPrivate(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-REC-REGRESSION: the pages and the blocks the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-111: a Weekly note template', async () => {
        await expectWeeklyNoteTemplate(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-119: a first-week checklist', async () => {
        await expectFirstWeekChecklist(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-132: ticks private over the API', async () => {
        await expectTicksPrivate(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-129: an accessible onboarding page', async () => {
        await expectOnboardingAccessible(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-050: the tasks keyboard', async () => {
        await expectTasksKeyboard(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-042: blocks on a page', async () => {
        await expectBlocksOnAPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-043: page styling', async () => {
        await expectPageStyling(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-044: links and backlinks', async () => {
        await expectLinksAndBacklinks(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-045: code blocks', async () => {
        await expectCodeBlocks(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-046: a side peek', async () => {
        await expectSidePeek(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-047: the wiki tree', async () => {
        await expectWikiTree(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-048: an image in a page', async () => {
        await expectImageInAPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-049: a shared block', async () => {
        await expectSharedBlock(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-120: a cover image', async () => {
        await expectCoverImage(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-121: backlinks', async () => {
        await expectBacklinks(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-122: highlighted code', async () => {
        await expectHighlightedCode(page, app.url())
      })
    }
  )
})
