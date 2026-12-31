/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMA,
  LEO,
  apiAs,
  dataGrid,
  listRecords,
  openProject,
  recordBy,
  recordRows,
  signIn,
  tableFields,
  useSeededTemplate,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: views of a database (area VEW)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-003)
 * Rows: docs/user-stories/template-apps/projects/stories.md, VEW-01 to VEW-13
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each of them as one step.
 */

/** Drag a card from one column to another, retried until the board writes it. */
async function dragCard(
  page: Page,
  { table, name, from, to }: { table: string; name: string; from: string; to: string }
): Promise<void> {
  const patched = { answered: false }
  page.on('response', (res) => {
    if (
      res.request().method() === 'PATCH' &&
      new RegExp(`/api/tables/${table}/records/`).test(res.url())
    ) {
      patched.answered = true
    }
  })
  const card = page.locator(`[data-column="${from}"] [data-card]`).filter({ hasText: name })
  const target = page.locator(`[data-column="${to}"]`)
  await expect(card).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
  await expect(async () => {
    if (!patched.answered && (await card.count()) > 0) {
      const source = await card.first().boundingBox()
      const destination = await target.boundingBox()
      if (source === null || destination === null) throw new Error('board not laid out yet')
      const startX = source.x + source.width / 2
      const startY = source.y + source.height / 2
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX + 12, startY + 12, { steps: 4 })
      await page.mouse.move(
        destination.x + destination.width / 2,
        destination.y + Math.min(destination.height / 2, 120),
        { steps: 20 }
      )
      await page.mouse.up()
    }
    await expect.poll(() => patched.answered, { timeout: 5000 }).toBe(true)
  }).toPass({ timeout: 45_000 })
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-029 — VEW-01 */
async function expectProjectsTable(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(4)
  // A count under the name column, and the name column held in place
  await expect(grid.locator('tfoot')).toContainText('4')
  await expect(grid.locator('th[data-field="name"], th').first()).toContainText('Name')
}

/** APP-TEMPLATE-PROJECTS-030 — VEW-02 */
async function expectProjectBoard(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects/board`)
  const board = page.locator('[data-component-type="kanban"]')
  for (const [status, name] of [
    ['Planning', 'Customer onboarding emails'],
    ['In progress', 'Website refresh'],
    ['Paused', 'Mobile app beta'],
  ] as const) {
    await expect(
      board.locator(`[data-column="${status}"] [data-card]`).filter({ hasText: name })
    ).toHaveCount(1)
  }
  // A card dragged from Planning to In progress changes the project's status
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Customer onboarding emails'])
  try {
    await dragCard(page, {
      table: 'projects',
      name: 'Customer onboarding emails',
      from: 'Planning',
      to: 'In progress',
    })
    await expect
      .poll(
        async () =>
          (await recordBy(ama, 'projects', ['name', 'Customer onboarding emails'])).fields['status']
      )
      .toBe('In progress')
  } finally {
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Planning' } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-031 — VEW-03 */
async function expectTimeline(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects/timeline`)
  await expect(page.getByRole('heading', { level: 1, name: 'Project timeline' })).toBeVisible()
  const timeline = page.locator('[data-component-type="data-timeline"]')
  await expect(timeline).toBeVisible()
  await expect(timeline).toContainText('Website refresh')
  await expect(timeline).toContainText('Mobile app beta')
}

/** APP-TEMPLATE-PROJECTS-032 — VEW-04 */
async function expectTaskCalendar(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks/calendar`)
  const calendar = page.locator('[data-component-type="event-calendar"]')
  await expect(calendar).toBeVisible()
  // The month on screen holds the tasks due in it
  const due = (await listRecords(await apiAs(url, AMA), 'tasks', '&view=tasks_all'))
    .filter(
      (t) => String(t.fields['due_date']).slice(0, 7) === new Date().toISOString().slice(0, 7)
    )
    .map((t) => String(t.fields['title']))
  expect(due.length).toBeGreaterThan(0)
  await expect(calendar).toContainText(due[0] ?? '')
}

/** APP-TEMPLATE-PROJECTS-033 — VEW-05 */
async function expectHomeLists(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/`)
  const open = page.getByRole('region', { name: 'Your open tasks' })
  await expect(open).toContainText('Draft homepage copy')
  await expect(open).not.toContainText('Rewrite the pricing table')
}

/** APP-TEMPLATE-PROJECTS-034 — VEW-06 */
async function expectProjectGallery(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects/gallery`)
  const gallery = page.locator('[data-component-type="gallery"]')
  await expect(gallery.getByRole('heading', { level: 2 })).toHaveCount(4)
  await expect(gallery).toContainText('25% done')
}

/** APP-TEMPLATE-PROJECTS-035 — VEW-10 */
async function expectHomeDashboard(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/`)
  for (const region of ['Your open tasks', 'Next meetings', 'Projects in progress']) {
    await expect(page.getByRole('region', { name: region })).toBeVisible()
  }
  const inProgress = page.getByRole('region', { name: 'Projects in progress' })
  await expect(inProgress).toContainText('Website refresh')
  await expect(inProgress).toContainText('Customer onboarding emails')
  await expect(inProgress).not.toContainText('User research round')
}

/** APP-TEMPLATE-PROJECTS-036 — VEW-11 */
async function expectSavedViews(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const active = await listRecords(ama, 'projects', '&view=projects_active')
  expect(active.map((p) => p.fields['name']).sort()).toEqual([
    'Customer onboarding emails',
    'Website refresh',
  ])
  const open = await listRecords(ama, 'tasks', '&view=tasks_open')
  expect(open.every((t) => t.fields['status'] !== 'Done')).toBe(true)
  expect(open).toHaveLength(4)
  // My tasks reads the reader's own, still open
  const leo = await apiAs(url, LEO)
  const mine = await listRecords(leo, 'tasks', '&view=tasks_mine')
  expect(mine.map((t) => t.fields['title']).sort()).toEqual(
    ['Draft homepage copy', 'Pick the hero illustration', 'Recruit ten beta testers'].sort()
  )
}

/** APP-TEMPLATE-PROJECTS-037 — VEW-12 */
async function expectSearchProjects(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects`)
  await page.getByRole('searchbox', { name: 'Search projects' }).fill('Mobile')
  await expect(recordRows(dataGrid(page))).toHaveCount(1)
  await expect(dataGrid(page)).toContainText('Mobile app beta')
}

/** APP-TEMPLATE-PROJECTS-038 — VEW-13 */
async function expectItemLayout(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const drawer = await openProject(page, url, 'Website refresh')
  // The properties, the brief, then the tasks of the project in a section of their own
  await expect(drawer.getByRole('region', { name: 'Tasks' })).toBeVisible()
  await expect(drawer.getByRole('heading', { name: 'Linked from' })).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-039 — VEW-07 */
async function expectTaskChart(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const response = await page.goto(`${url}/tasks/chart`)
  expect(response?.status()).toBe(200)
  // One bar per status of the tasks, each named on the axis
  const chart = page
    .getByRole('region', { name: 'Tasks by status' })
    .locator('[data-component-type="chart"]')
  await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(3)
  for (const status of ['To do', 'In progress', 'Done']) {
    await expect(chart).toContainText(status)
  }
}

/** APP-TEMPLATE-PROJECTS-040 — VEW-08 */
async function expectMeetingFeed(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const response = await page.goto(`${url}/meetings/feed`)
  expect(response?.status()).toBe(200)
  // Each note shows its body in the stream: the Research review's notes are read there
  const note = await recordBy(await apiAs(url, AMA), 'meeting_notes', ['title', 'Research review'])
  expect(String(note.fields['notes'])).toContain('Customers find the pricing page hard to compare')
  await expect(page.locator('main')).toContainText(
    'Customers find the pricing page hard to compare.'
  )
}

/** APP-TEMPLATE-PROJECTS-041 — VEW-09 */
async function expectMeetingMapView(page: Page, url: string): Promise<void> {
  expect((await tableFields(url, 'meeting_notes')).map((f) => f.name)).toContain('place')
  // One pin per meeting note that has a place, named after its meeting
  const placed = (await listRecords(await apiAs(url, AMA), 'meeting_notes')).filter(
    (n) => n.fields['place'] !== null && n.fields['place'] !== undefined
  )
  expect(placed.length).toBeGreaterThan(1)
  await signIn(page, url, LEO)
  const response = await page.goto(`${url}/meetings/map`)
  expect(response?.status()).toBe(200)
  const map = page.locator('[data-component-type="map"]')
  await expect(map.locator('[data-map-pin]')).toHaveCount(placed.length)
  await expect(map).toContainText('Research review')
}

/** APP-TEMPLATE-PROJECTS-118 — VEW-03 */
async function expectTimelineDependency(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const website = await recordBy(ama, 'projects', ['name', 'Website refresh'])
  const emails = await recordBy(ama, 'projects', ['name', 'Customer onboarding emails'])
  // The onboarding emails wait for the new website, and the timeline draws that link
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects/timeline`)
  await expect(page.locator('[data-testid="timeline-bar"]').first()).toBeVisible()
  const pairs = await page
    .locator('[data-timeline-dependency]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-timeline-dependency')))
  expect(pairs).toEqual([`${website.id}:${emails.id}`])
}

test.describe('US-TEMPLATE-PROJECTS-003: Views of a database', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-029: VEW-01 · the projects table counts its rows under the name column, held in place',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: the table is read
      // THEN: four rows, counted at the foot of the name column
      await expectProjectsTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-030: VEW-02 · the project board holds a column per status, and a card dragged to In progress changes the status',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on the project board
      // WHEN: he drags Customer onboarding emails from Planning to In progress
      // THEN: each project sits under its status, and the dragged one is now In progress
      await expectProjectBoard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-031: VEW-03 · the project timeline draws each project from its start to its end',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on the project timeline
      // WHEN: it is drawn
      // THEN: Website refresh and Mobile app beta are on it
      await expectTimeline(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-032: VEW-04 · the task calendar shows each task of the month on its due date',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on the task calendar
      // WHEN: the current month is shown
      // THEN: a task due this month is on it
      await expectTaskCalendar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-033: VEW-05 · Home lists the open tasks of the reader and nobody else',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Home
      // WHEN: Your open tasks is read
      // THEN: his Draft homepage copy, not Ama's Rewrite the pricing table
      await expectHomeLists(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-034: VEW-06 · the project gallery shows a card per project with its progress',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on the project gallery
      // WHEN: it is drawn
      // THEN: four cards, Website refresh at 25% done
      await expectProjectGallery(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-035: VEW-10 · Home arranges the open tasks, the next meetings and the projects in progress on one page',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Home
      // WHEN: its sections are read
      // THEN: three lists, the projects in progress without the one done
      await expectHomeDashboard(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-036: VEW-11 · the saved views filter, sort and group: active projects, open tasks, and a person own open tasks',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the views the tables declare
      // WHEN: Active, Open tasks and My tasks are read
      // THEN: the two active projects, no task done, and Leo own three open tasks
      await expectSavedViews(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-037: VEW-12 · searching the projects keeps those that match',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he searches for Mobile
      // THEN: Mobile app beta alone is left
      await expectSearchProjects(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-038: VEW-13 · a project page lays out its properties, its brief, its tasks and what links to it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he opens Website refresh
      // THEN: a Tasks section and a Linked from heading follow the properties
      await expectItemLayout(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-039: VEW-07 · /tasks/chart draws the tasks by status as a bar chart, one bar per status',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /tasks/chart with a Tasks by status chart
      // WHEN: Leo opens it
      // THEN: three bars, To do, In progress and Done
      await expectTaskChart(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-040: VEW-08 · the template adds a meeting feed at /meetings/feed showing each note with its body',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /meetings/feed
      // WHEN: Leo opens it
      // THEN: the notes stream with their words
      await expectMeetingFeed(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-041: VEW-09 · /meetings/map pins each meeting note that has a place, named after its meeting',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where meeting notes keep a place and /meetings/map is declared
      // WHEN: Leo opens it
      // THEN: one pin per placed note, and the map names Research review
      await expectMeetingMapView(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-118: VEW-03 · the project timeline draws the link from Website refresh to the onboarding emails that wait for it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where projects declare date dependencies and the emails wait for the website
      // WHEN: Leo opens /projects/timeline
      // THEN: exactly one connector, from Website refresh to Customer onboarding emails
      await expectTimelineDependency(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-VEW-REGRESSION: the views of each database the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROJECTS-029: the projects table', async () => {
        await expectProjectsTable(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-030: the project board', async () => {
        await expectProjectBoard(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-031: the timeline', async () => {
        await expectTimeline(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-032: the task calendar', async () => {
        await expectTaskCalendar(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-033: Home lists', async () => {
        await expectHomeLists(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-034: the gallery', async () => {
        await expectProjectGallery(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-035: Home as a dashboard', async () => {
        await expectHomeDashboard(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-036: saved views', async () => {
        await expectSavedViews(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-037: search', async () => {
        await expectSearchProjects(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-038: the item layout', async () => {
        await expectItemLayout(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-039: the task chart', async () => {
        await expectTaskChart(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-040: the meeting feed', async () => {
        await expectMeetingFeed(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-041: the meeting map', async () => {
        await expectMeetingMapView(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-118: a timeline dependency', async () => {
        await expectTimelineDependency(page, app.url())
      })
    }
  )
})
