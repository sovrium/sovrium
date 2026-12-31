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
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: databases and their properties (area DAT)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-002)
 * Rows: docs/user-stories/template-apps/projects/stories.md, DAT-01 to DAT-16
 *
 * Each criterion asserts what the template ships, and the regression folds each
 * as one step.
 */

const typeOf = async (url: string, table: string, field: string): Promise<string | undefined> =>
  (await tableFields(url, table)).find((f) => f.name === field)?.type

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-014 — DAT-01 */
async function expectItemIsAPage(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const drawer = await openProject(page, url, 'Website refresh')
  // Its properties first, then its brief as a free page body
  for (const label of ['Status', 'Owner', 'Priority', 'Start', 'End']) {
    await expect(drawer.getByText(label, { exact: true }).first()).toBeVisible()
  }
  await expect(drawer).toContainText('Done when the new pages are live')
}

/** APP-TEMPLATE-PROJECTS-015 — DAT-02 */
async function expectTextProperties(url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'name')).toBe('single-line-text')
  expect(await typeOf(url, 'tasks', 'title')).toBe('single-line-text')
  expect(await typeOf(url, 'tasks', 'notes')).toBe('long-text')
  const task = await recordBy(await apiAs(url, AMA), 'tasks', ['title', 'Draft homepage copy'])
  expect(typeof task.fields['title']).toBe('string')
}

/** APP-TEMPLATE-PROJECTS-016 — DAT-03 */
async function expectProgressAsPercentage(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects`)
  const row = recordRows(dataGrid(page)).filter({ hasText: 'Website refresh' })
  await expect(row.locator('td[data-field="progress"]')).toContainText('25%')
}

/** APP-TEMPLATE-PROJECTS-017 — DAT-04 */
async function expectDates(url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'start_date')).toBe('date')
  expect(await typeOf(url, 'projects', 'end_date')).toBe('date')
  expect(await typeOf(url, 'projects', 'created_at')).toBe('created-at')
  const project = await recordBy(await apiAs(url, AMA), 'projects', ['name', 'Website refresh'])
  const [start, end] = [project.fields['start_date'], project.fields['end_date']].map((d) =>
    Date.parse(String(d))
  )
  expect(Number(end) - Number(start)).toBe(35 * 24 * 60 * 60 * 1000)
}

/** APP-TEMPLATE-PROJECTS-018 — DAT-05 */
async function expectPeopleProperties(url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'owner')).toBe('user')
  expect(await typeOf(url, 'tasks', 'assignee')).toBe('user')
  expect(await typeOf(url, 'meeting_notes', 'created_by')).toBe('created-by')
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Website refresh'])
  const session = (await (await ama.get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  expect(JSON.stringify(project.fields['owner'])).toContain(session.user.id)
}

/** APP-TEMPLATE-PROJECTS-019 — DAT-06 */
async function expectChoices(url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'status')).toBe('single-select')
  expect(await typeOf(url, 'tasks', 'priority')).toBe('single-select')
  const statuses = new Set(
    (await listRecords(await apiAs(url, AMA), 'tasks', '&view=tasks_all')).map(
      (t) => t.fields['status']
    )
  )
  expect([...statuses].sort()).toEqual(['Done', 'In progress', 'To do'])
}

/** APP-TEMPLATE-PROJECTS-020 — DAT-09 */
async function expectRelationAndRollups(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Website refresh'])
  expect(Number(project.fields['task_count'])).toBe(4)
  expect(Number(project.fields['done_count'])).toBe(1)
  // Each task names its project back
  const task = await recordBy(ama, 'tasks', ['title', 'Draft homepage copy'])
  expect(JSON.stringify(task.fields['project'])).toContain(String(project.id))
}

/** APP-TEMPLATE-PROJECTS-021 — DAT-10 */
async function expectProgressFormula(url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'progress')).toBe('formula')
  const projects = await listRecords(await apiAs(url, AMA), 'projects')
  for (const p of projects) {
    const count = Number(p.fields['task_count'])
    const done = Number(p.fields['done_count'])
    expect(Number(p.fields['progress']), String(p.fields['name'])).toBe(
      count > 0 ? Math.round((done * 100) / count) : 0
    )
  }
}

/** APP-TEMPLATE-PROJECTS-022 — DAT-11 */
async function expectTaskIds(url: string): Promise<void> {
  expect(await typeOf(url, 'tasks', 'ref')).toBe('autonumber')
  const refs = (await listRecords(await apiAs(url, AMA), 'tasks', '&view=tasks_all')).map((t) =>
    Number(t.fields['ref'])
  )
  expect(new Set(refs).size).toBe(6)
  expect(Math.min(...refs)).toBe(1)
}

/** APP-TEMPLATE-PROJECTS-023 — DAT-14 */
async function expectOneDatabaseManyPlaces(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  // The same task reached from the tasks table, the board and the calendar
  for (const path of ['/tasks', '/tasks/board', '/tasks/mine']) {
    await page.goto(`${url}${path}`)
    await expect(page.getByText('Draft homepage copy').first(), path).toBeVisible()
  }
  await page.goto(`${url}/tasks/calendar`)
  await expect(page.locator('[data-component-type="event-calendar"]')).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-024 — DAT-07 */
async function expectBlockedCheckbox(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'tasks', 'blocked')).toBe('checkbox')
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks`)
  const row = (title: string) => recordRows(dataGrid(page)).filter({ hasText: title })
  // The seed marks the beta recruiting blocked, and nothing else
  await expect(row('Recruit ten beta testers').getByRole('checkbox')).toBeChecked()
  await expect(row('Pick the hero illustration').getByRole('checkbox')).not.toBeChecked()
  // Ticking it on a task is kept
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
  try {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, { data: { fields: { blocked: true } } })
    await page.reload()
    await expect(row('Pick the hero illustration').getByRole('checkbox')).toBeChecked()
  } finally {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { blocked: false } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-025 — DAT-08 */
async function expectProjectAttachments(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'attachments')).toBe('multiple-attachments')
  await signIn(page, url, LEO)
  const drawer = await openProject(page, url, 'Website refresh')
  // Leo adds the moodboard to the project from its drawer (the attachments' own input,
  // not the brief's rich-text image input above it), and it is listed there
  await drawer.locator('input[type="file"][name="attachments"]').setInputFiles({
    name: 'moodboard.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    ),
  })
  const ama = await apiAs(url, AMA)
  try {
    await expect(drawer).toContainText('moodboard.png', { timeout: 20_000 })
    // The sheet holds the uploaded file until Leo saves the project
    await drawer.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(async () =>
        JSON.stringify(
          (await recordBy(ama, 'projects', ['name', 'Website refresh'])).fields['attachments']
        )
      )
      .toContain('moodboard.png')
  } finally {
    const project = await recordBy(ama, 'projects', ['name', 'Website refresh'])
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { attachments: [] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-026 — DAT-12 */
async function expectMeetingPlace(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'meeting_notes', 'place')).toBe('geolocation')
  // The research review was held at the studio in Leeds, with a place of its own
  const review = await recordBy(await apiAs(url, AMA), 'meeting_notes', [
    'title',
    'Research review',
  ])
  expect(review.fields['place']).toBeTruthy()
  await signIn(page, url, LEO)
  const response = await page.goto(`${url}/meetings/map`)
  expect(response?.status()).toBe(200)
  // Each meeting with a place is a pin on the map, named after the meeting
  const map = page.locator('[data-component-type="map"]')
  await expect(map.locator('[data-map-pin]').first()).toBeVisible()
  await expect(map).toContainText('Research review')
}

/** APP-TEMPLATE-PROJECTS-027 — DAT-13 */
async function expectSubTasksAndDependencies(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  // The hero illustration waits on the copy
  const copy = await recordBy(ama, 'tasks', ['title', 'Draft homepage copy'])
  const waiting = await recordBy(ama, 'tasks', ['title', 'Pick the hero illustration'])
  expect(JSON.stringify(waiting.fields['blocked_by'])).toContain(String(copy.id))
  // Leo splits the copy into a sub-task
  const created = await (
    await apiAs(url, LEO)
  ).post('/api/tables/tasks/records', {
    data: { fields: { title: 'Write the homepage title', status: 'To do', parent_task: copy.id } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    const child = await recordBy(ama, 'tasks', ['title', 'Write the homepage title'])
    expect(JSON.stringify(child.fields['parent_task'])).toContain(String(copy.id))
    // The parent's drawer lists its sub-task
    await signIn(page, url, LEO)
    await page.goto(`${url}/tasks`)
    await recordRows(dataGrid(page))
      .locator('td[data-field="title"]')
      .filter({ hasText: 'Draft homepage copy' })
      .first()
      .click()
    const drawer = page.getByRole('dialog', { name: 'Draft homepage copy' })
    await expect(drawer.getByRole('region', { name: 'Sub-tasks' })).toContainText(
      'Write the homepage title'
    )
  } finally {
    await ama.delete(`/api/tables/tasks/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-028 — DAT-15 */
async function expectSprintRollover(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const sprintOf = async (title: string): Promise<string> =>
    JSON.stringify((await recordBy(ama, 'tasks', ['title', title])).fields['sprint'])
  const [ended, current] = [
    await recordBy(ama, 'sprints', ['name', 'Sprint 41']),
    await recordBy(ama, 'sprints', ['name', 'Sprint 42']),
  ]
  // Sprint 41 ended yesterday with one task unfinished and one done
  const unfinished = await recordBy(ama, 'tasks', ['title', 'Recruit ten beta testers'])
  const finished = await recordBy(ama, 'tasks', ['title', 'List the pages to redirect'])
  expect(await sprintOf('Recruit ten beta testers')).toContain(String(ended.id))
  try {
    // The nightly rollover, run now, moves the unfinished task to Sprint 42 and leaves the done one
    const run = await ama.post('/api/automations/roll-over-sprints/trigger', { data: {} })
    expect(run.status()).toBeLessThan(300)
    await expect
      .poll(() => sprintOf('Recruit ten beta testers'), { timeout: 20_000 })
      .toContain(String(current.id))
    expect(await sprintOf('List the pages to redirect')).toContain(String(ended.id))
    // The sprint board shows it under the current sprint
    await signIn(page, url, LEO)
    await page.goto(`${url}/sprints`)
    await expect(
      page.getByRole('region', { name: 'Sprint 42' }).getByText('Recruit ten beta testers')
    ).toBeVisible()
  } finally {
    await ama.patch(`/api/tables/tasks/records/${unfinished.id}`, {
      data: { fields: { sprint: ended.id } },
    })
    await ama.patch(`/api/tables/tasks/records/${finished.id}`, {
      data: { fields: { sprint: ended.id } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-112 — DAT-02 */
async function expectLinkEmailAndPhone(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'design_file')).toBe('url')
  expect(await typeOf(url, 'projects', 'stakeholder_email')).toBe('email')
  expect(await typeOf(url, 'meeting_notes', 'dial_in')).toBe('phone-number')
  await signIn(page, url, LEO)
  // The projects table links each project to its design file and to the person to write to
  await page.goto(`${url}/projects`)
  const website = recordRows(dataGrid(page)).filter({ hasText: 'Website refresh' }).first()
  await expect(
    website.locator(
      'td[data-field="design_file"] a[href="https://design.larkspur.example/website-refresh"]'
    )
  ).toBeVisible()
  await expect(
    website.locator(
      'td[data-field="stakeholder_email"] a[href="mailto:marketing@larkspur.example"]'
    )
  ).toBeVisible()
  // Leo may edit the project, so its drawer holds them in a URL field and an email field
  const drawer = await openProject(page, url, 'Website refresh')
  await expect(drawer.locator('input[type="url"]')).toHaveValue(
    'https://design.larkspur.example/website-refresh'
  )
  await expect(drawer.locator('input[type="email"]')).toHaveValue('marketing@larkspur.example')
  // The weekly sync is dialled into from a phone number shown in the notes table
  await page.goto(`${url}/meetings`)
  await expect(
    recordRows(dataGrid(page))
      .filter({ hasText: 'Weekly sync' })
      .first()
      .locator('td[data-field="dial_in"]')
  ).toContainText('+44 20 7946 0018')
}

/** APP-TEMPLATE-PROJECTS-113 — DAT-03 */
async function expectNumbersShownThreeWays(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'projects', 'budget')).toBe('currency')
  await signIn(page, url, LEO)
  // A budget in euros, a progress in percent
  await page.goto(`${url}/projects`)
  const website = recordRows(dataGrid(page)).filter({ hasText: 'Website refresh' })
  await expect(website.locator('td[data-field="budget"]')).toContainText(/€\s?18,000/)
  await expect(website.locator('td[data-field="progress"]')).toContainText('25%')
  // And a plain number of hours on a task
  await page.goto(`${url}/tasks`)
  await expect(
    recordRows(dataGrid(page))
      .filter({ hasText: 'Draft homepage copy' })
      .locator('td[data-field="estimate_hours"]')
  ).toHaveText(/^\s*6\s*$/)
}

/** APP-TEMPLATE-PROJECTS-114 — DAT-04 */
async function expectLastEditedTime(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'tasks', 'last_edited')).toBe('updated-at')
  const leo = await apiAs(url, LEO)
  const before = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
  const stamped = Date.parse(String(before.fields['last_edited']))
  try {
    await leo.patch(`/api/tables/tasks/records/${before.id}`, {
      data: { fields: { priority: 'High' } },
    })
    // The edit moves the task's last edited time forward
    const after = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
    expect(Date.parse(String(after.fields['last_edited']))).toBeGreaterThan(stamped)
  } finally {
    await leo.patch(`/api/tables/tasks/records/${before.id}`, {
      data: { fields: { priority: before.fields['priority'] } },
    })
  }
  // The tasks table shows it as a column of its own
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks`)
  await expect(
    dataGrid(page).locator('th').filter({ hasText: 'Last edited' }).first()
  ).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-115 — DAT-05 */
async function expectLastEditedBy(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'tasks', 'last_edited_by')).toBe('updated-by')
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Rewrite the pricing table'])
  try {
    // Leo edits a task Ama owns: it now reads that Leo edited it last
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { priority: 'Low' } },
    })
    await signIn(page, url, AMA)
    await page.goto(`${url}/tasks`)
    await expect(
      recordRows(dataGrid(page))
        .filter({ hasText: 'Rewrite the pricing table' })
        .locator('td[data-field="last_edited_by"]')
    ).toContainText('Leo Marchetti')
  } finally {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { priority: task.fields['priority'] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-116 — DAT-06 */
async function expectTagsAndStatus(page: Page, url: string): Promise<void> {
  expect(await typeOf(url, 'tasks', 'status')).toBe('status')
  expect(await typeOf(url, 'tasks', 'tags')).toBe('multi-select')
  const task = await recordBy(await apiAs(url, AMA), 'tasks', ['title', 'Draft homepage copy'])
  expect([...(task.fields['tags'] as readonly string[])].sort()).toEqual(['Copy', 'Website'])
  // The tasks table shows both tags of the task, each on its own
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks`)
  const cell = recordRows(dataGrid(page))
    .filter({ hasText: 'Draft homepage copy' })
    .locator('td[data-field="tags"]')
  await expect(cell).toContainText('Copy')
  await expect(cell).toContainText('Website')
}

/** APP-TEMPLATE-PROJECTS-117 — DAT-11 */
async function expectPrefixedTaskIds(page: Page, url: string): Promise<void> {
  const tasks = await listRecords(await apiAs(url, AMA), 'tasks', '&view=tasks_all')
  // Each task's ID is its number, prefixed and padded: 7 reads LRK-007
  for (const task of tasks) {
    expect(task.fields['task_id']).toBe(`LRK-${String(task.fields['ref']).padStart(3, '0')}`)
  }
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks`)
  await expect(dataGrid(page).locator('td[data-field="task_id"]').first()).toContainText(
    /^LRK-\d{3}$/
  )
}

/** APP-TEMPLATE-PROJECTS-128 — DAT-05 */
async function expectAttendeesKeptOnSave(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const note = await recordBy(leo, 'meeting_notes', ['title', 'Research review'])
  const attendees = JSON.stringify(note.fields['attendees'])
  const ids = await Promise.all(
    [AMA, LEO].map(async (email) => {
      const session = (await (
        await (await apiAs(url, email)).get('/api/auth/get-session')
      ).json()) as {
        user: { id: string }
      }
      return session.user.id
    })
  )
  for (const id of ids) expect(attendees).toContain(id)
  const openNote = async (title: string): Promise<Locator> => {
    await page
      .locator('table tbody tr td[data-field="title"]')
      .filter({ hasText: title })
      .first()
      .click()
    const opened = page.getByRole('dialog', { name: title }).first()
    await expect(opened).toBeVisible()
    return opened
  }
  const expectAttendeesByName = async (opened: Locator): Promise<void> => {
    for (const name of ['Ama Owusu', 'Leo Marchetti']) await expect(opened).toContainText(name)
    for (const id of ids) await expect(opened).not.toContainText(id)
  }
  try {
    // Leo opens the note from /meetings, in its sheet
    await signIn(page, url, LEO)
    await page.goto(`${url}/meetings`)
    const sheet = await openNote('Research review')
    // The attendees read as people, by their names, never as account ids
    await expectAttendeesByName(sheet)
    // He renames the note and saves it
    await sheet.getByRole('textbox', { name: /^Title/ }).fill('Research review, pricing page')
    await sheet.getByRole('button', { name: 'Save', exact: true }).click()
    // The title is saved, and the attendees are unchanged. The polled read answers
    // undefined until the save lands: expect.poll does not retry a callback that throws
    await expect
      .poll(
        async () =>
          (await listRecords(leo, 'meeting_notes')).find(
            (r) => r.fields['title'] === 'Research review, pricing page'
          )?.id,
        {
          timeout: 20_000,
        }
      )
      .toBe(note.id)
    const saved = await recordBy(leo, 'meeting_notes', ['title', 'Research review, pricing page'])
    expect(JSON.stringify(saved.fields['attendees'])).toBe(attendees)
    // The sheet closed on the accepted save. Opened again from its row, under its
    // new title, the note still shows them by name
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expectAttendeesByName(await openNote('Research review, pricing page'))
  } finally {
    await leo.patch(`/api/tables/meeting_notes/records/${note.id}`, {
      data: { fields: { title: 'Research review' } },
    })
  }
}

test.describe('US-TEMPLATE-PROJECTS-002: Databases and their properties', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-014: DAT-01 · a project opens as a page, its properties at the top and its brief below',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he opens Website refresh
      // THEN: its status, owner, priority and dates come first, then its brief as text
      await expectItemIsAPage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-015: DAT-02 · a project has a name and a task a title and notes, kept as text',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the tables of the template
      // WHEN: their text properties are read
      // THEN: a name and a title on one line, notes on several
      await expectTextProperties(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-016: DAT-03 · the progress of a project reads as a percentage, 25% for Website refresh',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: the Progress column is read
      // THEN: Website refresh reads 25%
      await expectProgressAsPercentage(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-017: DAT-04 · a project keeps a start, an end and the time it was created',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the projects table
      // WHEN: Website refresh is read
      // THEN: its two dates span five weeks, beside its created time
      await expectDates(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-018: DAT-05 · a project has an owner, a task an assignee, and a meeting note who wrote it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the three tables
      // WHEN: their people properties are read
      // THEN: owner and assignee are people, written-by is filled in by the app; Ama owns Website refresh
      await expectPeopleProperties(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-019: DAT-06 · a project and a task each have a status and a priority chosen from a list',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the tasks of the seed
      // WHEN: their statuses are read
      // THEN: To do, In progress and Done, from a single choice
      await expectChoices(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-020: DAT-09 · a project relates to its tasks, counting them and those done, and each task names its project',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Website refresh and its tasks
      // WHEN: they are read
      // THEN: four tasks, one done, and Draft homepage copy links back to it
      await expectRelationAndRollups(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-021: DAT-10 · the progress of every project is computed from its tasks by a formula',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the four projects
      // WHEN: their progress is read
      // THEN: each is done over count, rounded to a whole percent
      await expectProgressFormula(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-022: DAT-11 · each task gets an ID of its own, numbered from one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the six tasks
      // WHEN: their IDs are read
      // THEN: six distinct numbers starting at one
      await expectTaskIds(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-023: DAT-14 · the tasks database is shown in several places: its table, its board, a person own tasks and a calendar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo, signed in
      // WHEN: he opens /tasks, /tasks/board, /tasks/mine and /tasks/calendar
      // THEN: Draft homepage copy is in each list, and the calendar draws
      await expectOneDatabaseManyPlaces(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-024: DAT-07 · the tasks table shows a Blocked checkbox, ticked on the beta recruiting, and a tick is kept',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks declare a blocked checkbox and the seed blocks one task
      // WHEN: Leo reads /tasks, then a task is ticked
      // THEN: Recruit ten beta testers is ticked, Pick the hero illustration is not until it is ticked
      await expectBlockedCheckbox(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-025: DAT-08 · a file added to a project from its drawer is listed there and kept on the project',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where projects declare attachments shown in the drawer
      // WHEN: Leo adds moodboard.png to Website refresh from its drawer
      // THEN: the drawer lists it and the project keeps it
      await expectProjectAttachments(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-026: DAT-12 · a meeting note keeps the place it was held, and /meetings/map pins it by name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where meeting notes keep a place and the seed places the research review
      // WHEN: Leo opens /meetings/map
      // THEN: a pin is drawn and the map names Research review
      await expectMeetingPlace(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-027: DAT-13 · a task has sub-tasks, listed in its drawer, and a task waits on another through blocked-by',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks relate to tasks, and Write the homepage title, a sub-task Leo adds to Draft homepage copy
      // WHEN: Leo opens Draft homepage copy
      // THEN: its Sub-tasks list Write the homepage title, and Pick the hero illustration is blocked by Draft homepage copy
      await expectSubTasksAndDependencies(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-028: DAT-15 · the nightly rollover moves an ended sprint unfinished task into the current sprint, and the sprint board shows it there',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares sprints, Sprint 41 ended yesterday and Sprint 42 runs
      // WHEN: Ama runs roll-over-sprints now
      // THEN: Recruit ten beta testers moves to Sprint 42, the done task stays in 41, and /sprints shows it under 42
      await expectSprintRollover(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-112: DAT-02 · a project links to its design file and its stakeholder address, and a meeting note shows its dial-in number',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where projects keep a URL and an email and meeting notes a phone number
      // WHEN: Leo reads /projects, opens Website refresh, then the meeting notes
      // THEN: the design file and the address are links in the table and fields in the drawer, and the weekly sync shows +44 20 7946 0018
      await expectLinkEmailAndPhone(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-113: DAT-03 · a project budget reads in euros, its progress in percent, and a task estimate as a plain number of hours',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where projects keep a budget and tasks an estimate
      // WHEN: Leo reads /projects and /tasks
      // THEN: Website refresh reads €18,000 and 25%, and Draft homepage copy 6
      await expectNumbersShownThreeWays(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-114: DAT-04 · a task keeps the time it was last edited, moved forward by an edit and shown as a column',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks keep a last edited time
      // WHEN: Leo edits Pick the hero illustration
      // THEN: its last edited time is later, and /tasks has a Last edited column
      await expectLastEditedTime(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-115: DAT-05 · a task names the person who edited it last',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks keep who edited them last
      // WHEN: Leo edits Rewrite the pricing table, a task of Ama's
      // THEN: Ama's tasks table names Leo Marchetti as its last editor
      await expectLastEditedBy(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-116: DAT-06 · a task carries several tags and a status of the status kind',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks have tags and a status property
      // WHEN: Leo reads /tasks
      // THEN: Draft homepage copy shows Copy and Website, and its status is a status
      await expectTagsAndStatus(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-117: DAT-11 · each task shows an ID made of its number behind the LRK- prefix, LRK-007 for the seventh',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks compose a task_id from their number
      // WHEN: their IDs are read, and Leo reads /tasks
      // THEN: each reads LRK- and its number on three digits
      await expectPrefixedTaskIds(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-128: DAT-05 · a person renames a meeting note in its sheet and saves it: the title is saved, its attendees are kept, and, opened again, it names them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded meeting note Research review, attended by Ama and Leo
      // WHEN: Leo opens it from /meetings, changes its title in the sheet and presses Save
      // THEN: the new title is saved, the attendees are unchanged, and the sheet, opened again on the note, names Ama Owusu and Leo Marchetti, never their ids
      await expectAttendeesKeptOnSave(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-DAT-REGRESSION: the databases and their properties hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-PROJECTS-028: the sprint rollover', async () => {
        await expectSprintRollover(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-025: files on a project', async () => {
        await expectProjectAttachments(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-114: the last edited time', async () => {
        await expectLastEditedTime(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-115: the last editor', async () => {
        await expectLastEditedBy(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-027: sub-tasks and dependencies', async () => {
        await expectSubTasksAndDependencies(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-024: a Blocked checkbox', async () => {
        await expectBlockedCheckbox(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-014: an item is a page', async () => {
        await expectItemIsAPage(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-015: text properties', async () => {
        await expectTextProperties(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-016: progress as a percentage', async () => {
        await expectProgressAsPercentage(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-017: dates', async () => {
        await expectDates(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-018: people', async () => {
        await expectPeopleProperties(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-019: choices', async () => {
        await expectChoices(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-020: relation and rollups', async () => {
        await expectRelationAndRollups(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-021: the progress formula', async () => {
        await expectProgressFormula(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-022: task IDs', async () => {
        await expectTaskIds(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-023: one database in many places', async () => {
        await expectOneDatabaseManyPlaces(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-026: a meeting place', async () => {
        await expectMeetingPlace(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-112: links, addresses and phone numbers', async () => {
        await expectLinkEmailAndPhone(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-113: numbers shown three ways', async () => {
        await expectNumbersShownThreeWays(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-116: tags and a status', async () => {
        await expectTagsAndStatus(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-117: prefixed task IDs', async () => {
        await expectPrefixedTaskIds(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-128: attendees kept on save', async () => {
        await expectAttendeesKeptOnSave(page, app.url())
      })
    }
  )
})
