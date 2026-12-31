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
  listRecords,
  openProject,
  recordBy,
  signIn,
  signInNoor,
  useSeededTemplate,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: working together on pages (area COL)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-008)
 * Rows: docs/user-stories/template-apps/projects/stories.md, COL-01 to COL-09
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each one as one step.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-070 — COL-06 */
async function expectProjectHistory(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const project = await recordBy(leo, 'projects', ['name', 'Mobile app beta'])
  try {
    const patched = await leo.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { priority: 'Medium' } },
    })
    expect(patched.status()).toBe(200)
    // The change is listed on the project, with who made it
    await signIn(page, url, LEO)
    const drawer = await openProject(page, url, 'Mobile app beta')
    await drawer.getByRole('tab', { name: 'Activity' }).click()
    await expect(drawer.getByText('Leo Marchetti').first()).toBeVisible()
  } finally {
    await leo.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { priority: project.fields['priority'] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-071 — COL-01 */
async function expectWhoElseIsHere(page: Page, url: string): Promise<void> {
  // Ama has Website refresh open in another browser
  const other = await page.context().browser()?.newContext()
  if (other === undefined) throw new Error('no browser')
  try {
    const amaPage = await other.newPage()
    await signIn(amaPage, url, AMA)
    await openProject(amaPage, url, 'Website refresh')
    // Leo opens the same address
    await signIn(page, url, LEO)
    await page.goto(amaPage.url())
    await expect(page.getByRole('dialog', { name: 'Website refresh' })).toBeVisible()
    // Presence belongs to the page: its indicator beside the page title names both readers
    // (the owner field names Ama too, so the check reads the presence indicator only)
    const here = page.locator('[data-slot="presence-indicator"]').first()
    for (const name of ['Ama Owusu', 'Leo Marchetti']) {
      await expect(here.locator('[data-presence-name]').filter({ hasText: name })).toHaveCount(1)
    }
  } finally {
    await other.close()
  }
}

async function userId(url: string, email: string): Promise<string> {
  const session = (await (await (await apiAs(url, email)).get('/api/auth/get-session')).json()) as {
    user: { id: string }
  }
  return session.user.id
}

/** APP-TEMPLATE-PROJECTS-072 — COL-02 */
async function expectProjectComments(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const project = await recordBy(leo, 'projects', ['name', 'Website refresh'])
  // Leo writes on the project, naming Ama
  const posted = await leo.post(`/api/tables/projects/records/${project.id}/comments`, {
    data: { content: `@[${await userId(url, AMA)}] the pricing copy is ready for a read.` },
  })
  expect(posted.status()).toBe(201)
  const { comment } = (await posted.json()) as {
    comment: { id: string; mentions?: readonly { name: string }[] }
  }
  try {
    expect(comment.mentions?.map((m) => m.name)).toContain('Ama Owusu')
    // The project's drawer shows the conversation in its Comments tab
    await signIn(page, url, AMA)
    const drawer = await openProject(page, url, 'Website refresh')
    await drawer.getByRole('tab', { name: 'Comments' }).click()
    await expect(drawer.getByRole('tabpanel')).toContainText(
      'the pricing copy is ready for a read.'
    )
    await expect(drawer.getByRole('tabpanel')).toContainText('Leo Marchetti')
  } finally {
    await leo.delete(`/api/tables/projects/records/${project.id}/comments/${comment.id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-136 — COL-02 */
async function expectGuestReadsNoThread(url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const project = await recordBy(leo, 'projects', ['name', 'Website refresh'])
  const thread = `/api/tables/projects/records/${project.id}/comments`
  const posted = await leo.post(thread, {
    data: { content: 'The budget for the illustrations is agreed with the client.' },
  })
  expect(posted.status()).toBe(201)
  const { comment } = (await posted.json()) as { comment: { id: string } }
  const noor = await signInNoor(url)
  try {
    // The team reads the thread (the control)
    const team = await leo.get(thread)
    expect(team.status()).toBe(200)
    expect(await team.text()).toContain('agreed with the client')
    // Noor reads the project itself, but its thread is the team's: answered as one that
    // does not exist, with nothing of it in the answer
    expect((await noor.get(`/api/tables/projects/records/${project.id}`)).status()).toBe(200)
    const guest = await noor.get(thread)
    expect(guest.status()).toBe(404)
    expect(await guest.text()).not.toContain('agreed with the client')
  } finally {
    await noor.dispose()
    await leo.delete(`${thread}/${comment.id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-073 — COL-03 */
async function expectInbox(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Mobile app beta'])
  // Ama mentions Leo on a project
  const posted = await ama.post(`/api/tables/projects/records/${project.id}/comments`, {
    data: { content: `@[${await userId(url, LEO)}] can you take the tester list?` },
  })
  expect(posted.status()).toBe(201)
  const { comment } = (await posted.json()) as { comment: { id: string } }
  try {
    // Leo's Inbox lists it, and the bell in his sidebar counts it
    await signIn(page, url, LEO)
    const response = await page.goto(`${url}/inbox`)
    expect(response?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()
    await expect(page.locator('main')).toContainText('Ama Owusu mentioned you on Mobile app beta')
    // The bell sits in the header of the sidebar, beside the workspace's name
    await expect(
      page.locator('aside [data-component-type="notification-bell"]').first()
    ).toBeVisible()
  } finally {
    await ama.delete(`/api/tables/projects/records/${project.id}/comments/${comment.id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-074 — COL-04 */
async function expectReminderDelivered(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Draft homepage copy'])
  // Leo sets a reminder for himself on a task, from My tasks, for a minute ago
  await signIn(page, url, LEO)
  await page.goto(`${url}/tasks/mine`)
  // The form placed on My tasks carries no accessible name of its own: it is found by its name
  const form = page.locator('form[data-form-name="remind-me"]')
  await expect(form).toBeVisible()
  // Its Task field is a Select of the tasks: a combobox named by its label (the label
  // also carries a hidden required mark, so the name only starts with Task)
  await form.getByRole('combobox', { name: /^Task/ }).click()
  await page.getByRole('option', { name: 'Draft homepage copy' }).first().click()
  await form
    .getByLabel('Remind me at')
    .fill(new Date(Date.now() - 60_000).toISOString().slice(0, 16))
  await form.getByLabel('Note').fill('Send the copy to Ama')
  await form.getByRole('button', { name: 'Remind me', exact: true }).click()
  const mine = async () => listRecords(leo, 'reminders')
  await expect.poll(async () => (await mine()).length, { timeout: 20_000 }).toBe(1)
  const [reminder] = await mine()
  try {
    expect(JSON.stringify(reminder?.fields['task'])).toContain(String(task.id))
    // A reminder is its author's own: one Ama sets for herself answers Leo 404, as a
    // missing one does (an admin, as everywhere, still reaches every row)
    const ama = await apiAs(url, AMA)
    const hers = await ama.post('/api/tables/reminders/records', {
      data: {
        fields: {
          task: task.id,
          remind_at: new Date(Date.now() + 86_400_000).toISOString(),
          note: 'Read the homepage copy',
        },
      },
    })
    expect(hers.status()).toBe(201)
    const { id: hersId } = (await hers.json()) as { id: string | number }
    try {
      expect((await leo.get(`/api/tables/reminders/records/${hersId}`)).status()).toBe(404)
      expect((await mine()).map((r) => r.id)).not.toContain(hersId)
    } finally {
      await ama.delete(`/api/tables/reminders/records/${hersId}`)
    }
    // The delivery, run now, notifies Leo and marks the reminder sent
    const run = await ama.post('/api/automations/send-due-reminders/trigger', { data: {} })
    expect(run.status()).toBeLessThan(300)
    await expect
      .poll(async () => JSON.stringify(await (await leo.get('/api/notifications')).json()), {
        timeout: 20_000,
      })
      .toContain('Reminder: Send the copy to Ama')
    await expect
      .poll(async () => (await mine())[0]?.fields['sent_at'] ?? null, { timeout: 20_000 })
      .not.toBeNull()
  } finally {
    if (reminder !== undefined) {
      await leo.delete(`/api/tables/reminders/records/${reminder.id}`)
    }
  }
}

/** APP-TEMPLATE-PROJECTS-123 — COL-06 */
async function expectEarlierVersionRestored(page: Page, url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const project = await recordBy(leo, 'projects', ['name', 'Mobile app beta'])
  expect(project.fields['priority']).toBe('Low')
  const priority = async (): Promise<unknown> =>
    (await recordBy(leo, 'projects', ['name', 'Mobile app beta'])).fields['priority']
  try {
    // A seeded project has no history from the seed: Leo makes two changes, High then Medium
    for (const next of ['High', 'Medium']) {
      const patched = await leo.patch(`/api/tables/projects/records/${project.id}`, {
        data: { fields: { priority: next } },
      })
      expect(patched.status()).toBe(200)
    }
    // Leo opens the project, then its history from the drawer's History button
    await signIn(page, url, LEO)
    const drawer = await openProject(page, url, 'Mobile app beta')
    await drawer.getByRole('button', { name: 'History', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${String(project.id)}/history$`))
    // The line of his first change holds the project just after it, at High. The two lines
    // carry the same minute, so it is found by its place in the history the page draws
    const history = (await (
      await leo.get(`/api/tables/projects/records/${project.id}/history`)
    ).json()) as {
      history: readonly {
        id: string
        action: string
        changes?: { after?: { priority?: string } }
        user?: { name?: string }
      }[]
    }
    const at = history.history.findIndex(
      (line) => line.action === 'update' && line.changes?.after?.priority === 'High'
    )
    expect(at).toBeGreaterThanOrEqual(0)
    const lines = page.locator('main tbody tr')
    await expect(lines).toHaveCount(history.history.length)
    const first = lines.nth(at)
    await expect(first).toContainText('Edited')
    await expect(first).toContainText('Leo Marchetti')
    await first.getByRole('button', { name: /restore/i }).click()
    const confirm = page
      .getByRole('alertdialog', { name: 'Restore this version?' })
      .or(page.getByRole('dialog', { name: 'Restore this version?' }))
    await confirm.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect.poll(priority, { timeout: 20_000 }).toBe('High')
    // The restore is itself a new change of the history, by Leo, holding High: nothing is lost
    await page.reload()
    await expect(lines).toHaveCount(history.history.length + 1)
    const after = (await (
      await leo.get(`/api/tables/projects/records/${project.id}/history`)
    ).json()) as typeof history
    expect(after.history).toHaveLength(history.history.length + 1)
    const known = new Set(history.history.map((line) => line.id))
    const restore = after.history.find((line) => !known.has(line.id))
    expect(restore?.changes?.after?.priority).toBe('High')
    expect(restore?.user?.name).toBe('Leo Marchetti')
  } finally {
    await leo.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { priority: project.fields['priority'] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-075 — COL-07 */
async function expectPageViewsCounted(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/wiki/onboarding`)
  const ama = await apiAs(url, AMA)
  await expect
    .poll(async () => {
      // The report reads a window: the last day up to now
      const to = new Date()
      const from = new Date(to.getTime() - 86_400_000)
      const response = await ama.get(
        `/api/analytics/pages?from=${from.toISOString()}&to=${to.toISOString()}`
      )
      return response.status() === 200 ? JSON.stringify(await response.json()) : ''
    })
    .toContain('/wiki/onboarding')
}

/** APP-TEMPLATE-PROJECTS-076 — COL-08 */
async function expectPeopleDirectory(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  const response = await page.goto(`${url}/people`)
  expect(response?.status()).toBe(200)
  await expect(page.locator('main')).toContainText('Ama Owusu')
  await expect(page.locator('main')).toContainText('Leo Marchetti')
}

/** APP-TEMPLATE-PROJECTS-077 — COL-09 */
async function expectMeetingFeedToSubscribe(url: string): Promise<void> {
  const minted = await (await apiAs(url, LEO)).post('/api/tables/meeting_notes/calendar-feed/token')
  expect(minted.status()).toBe(201)
  const { url: feed } = (await minted.json()) as { url: string }
  const ics = await (await fetch(feed.startsWith('http') ? feed : `${url}${feed}`)).text()
  // The meetings come into his own calendar app, under their titles
  expect(ics).toContain('BEGIN:VCALENDAR')
  expect(ics).toContain('SUMMARY:Weekly sync')
  // And anyone books a 30-minute design crit with Ama in the free times of her week
  const day = 86_400_000
  const from = new Date(Date.now() + day).toISOString().slice(0, 10)
  const to = new Date(Date.now() + 14 * day).toISOString().slice(0, 10)
  const slots = await fetch(
    `${url}/api/forms/book-a-design-crit/slots?question=slot&from=${from}&to=${to}&tz=America/New_York`
  )
  expect(slots.status).toBe(200)
  const body = (await slots.json()) as {
    readonly timezone: string
    readonly hostTimezone: string
    readonly slots: readonly { readonly start: string; readonly end: string }[]
  }
  expect(body.timezone).toBe('America/New_York')
  expect(body.hostTimezone).toBe('Europe/London')
  expect(body.slots.length).toBeGreaterThan(0)
  for (const slot of body.slots) {
    expect(Date.parse(slot.end) - Date.parse(slot.start)).toBe(30 * 60_000)
  }
  // The booking page is open at its own address
  expect((await fetch(`${url}/forms/book-a-design-crit`)).status).toBe(200)
}

test.describe('US-TEMPLATE-PROJECTS-008: Working together on pages', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-PROJECTS-070: COL-06 · a project lists its earlier changes, each with who made it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo changes the priority of Mobile app beta
      // WHEN: he opens the project
      // THEN: its history lists the change, by Leo Marchetti
      await expectProjectHistory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-071: COL-01 · the template shows on a project who else has it open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /projects shows who is on the page
      // WHEN: Ama and Leo both open Website refresh, at the same address
      // THEN: the page's presence indicator, beside its title, names Ama Owusu and Leo Marchetti
      await expectWhoElseIsHere(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-072: COL-02 · a comment on a project names Ama, and the project drawer shows the conversation in its Comments tab',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where projects take comments and the drawer has a Comments tab
      // WHEN: Leo comments on Website refresh, naming Ama
      // THEN: the comment mentions Ama Owusu, and her drawer shows it by Leo Marchetti
      await expectProjectComments(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-073: COL-03 · a person named in a comment finds it in her Inbox at /inbox, and the bell is in her sidebar',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /inbox over the notifications and the bell in the sidebar header
      // WHEN: Ama names Leo on Mobile app beta, and Leo opens /inbox
      // THEN: Inbox lists Mobile app beta, and the bell is drawn
      await expectInbox(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-074: COL-04 · a person sets a reminder for herself on a task, another member cannot read it, and it reaches her notifications once due',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where My tasks holds a Remind me form over a reminders table kept to its author, and send-due-reminders delivers them
      // WHEN: Leo sets a reminder on Draft homepage copy for a minute ago, Ama sets one for herself, and the delivery runs
      // THEN: a reminder Ama sets for herself answers Leo 404, Leo is notified Reminder: Send the copy to Ama, and his is marked sent
      await expectReminderDelivered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-075: COL-07 · the template counts the views of each wiki page for the admin',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which turns page analytics on
      // WHEN: Leo reads Onboarding and Ama reads the page figures
      // THEN: /wiki/onboarding is counted
      await expectPageViewsCounted(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-076: COL-08 · the template adds a People page at /people listing the team',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares /people
      // WHEN: Leo opens it
      // THEN: Ama Owusu and Leo Marchetti are listed
      await expectPeopleDirectory(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-077: COL-09 · the meetings come into a person calendar app as a feed, and a design crit with Ama is booked in her free times',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where meeting notes publish a calendar feed and /forms/book-a-design-crit asks an appointment question
      // WHEN: Leo fetches his feed, and the crit times of the next two weeks are read from New York
      // THEN: the feed holds the weekly sync, and 30-minute times from Ama's London week are offered in New York time
      await expectMeetingFeedToSubscribe(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-123: COL-06 · a person restores the version of a project from before a change, from its history',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a project's history page offers Restore on each line, reached from the drawer's History button
      // WHEN: Leo raises Mobile app beta to High then sets it to Medium, opens History, restores the line of his first change and confirms
      // THEN: it reads High again, and the restore is itself one more line of the history
      await expectEarlierVersionRestored(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-136: COL-02 · a guest reads the projects but not their comment threads: the comments of a project answer her 404, while the team reads them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the projects table, which keeps the reading of its comments to admin and member (permissions.readComments)
      // WHEN: Leo comments on Website refresh, and Noor, past her second step, asks for that project and for its comments
      // THEN: Leo reads the thread, Noor reads the project but its comments answer her 404 with nothing of the thread
      await expectGuestReadsNoThread(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-COL-REGRESSION: working together as the template wires it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-123: an earlier version restored', async () => {
        await expectEarlierVersionRestored(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-074: a reminder of her own', async () => {
        await expectReminderDelivered(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-072: comments on a project', async () => {
        await expectProjectComments(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-073: the Inbox', async () => {
        await expectInbox(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-070: a project history', async () => {
        await expectProjectHistory(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-071: who else is here', async () => {
        await expectWhoElseIsHere(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-075: page views counted', async () => {
        await expectPageViewsCounted(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-076: the People page', async () => {
        await expectPeopleDirectory(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-077: the meeting feed and the crit booking', async () => {
        await expectMeetingFeedToSubscribe(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-136: the guest reads no comment thread', async () => {
        await expectGuestReadsNoThread(app.url())
      })
    }
  )
})
