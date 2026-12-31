/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AMA,
  LEO,
  apiAs,
  emailTo,
  listRecords,
  recordBy,
  signIn,
  startReceiver,
  tableFields,
  useSeededTemplate,
  workflows,
} from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: buttons and automations (area AUT)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-006)
 * Rows: docs/user-stories/template-apps/projects/stories.md, AUT-01 to AUT-10
 *
 * Every criterion of this area asserts what the template ships, and the
 * regression folds each of them as one step.
 *
 * The app boots with the nightly reset switched on, the shared Mailpit as its SMTP server and a
 * local receiver standing in for the team chat, so each automation can be watched.
 */

const mailpit = new MailpitHelper()
const chat: { receiver?: Awaited<ReturnType<typeof startReceiver>> } = {}

test.beforeAll(async () => {
  chat.receiver = await startReceiver()
})

test.afterAll(async () => {
  await chat.receiver?.close()
})

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-056 — AUT-01 */
async function expectToolbarButtons(page: Page, url: string): Promise<void> {
  await signIn(page, url, LEO)
  await page.goto(`${url}/projects`)
  for (const label of ['Export CSV', 'Import CSV']) {
    await expect(page.getByRole('button', { name: label })).toBeVisible()
  }
  // New project opens an empty project to fill in
  await page.getByRole('button', { name: 'New project' }).click()
  const drawer = page.getByRole('dialog').last()
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('[name="name"]')).toHaveValue('')
}

/** APP-TEMPLATE-PROJECTS-057 — AUT-05 */
async function expectNightlyReset(url: string): Promise<void> {
  const reset = (await workflows(url)).find((w) => w.name === 'nightly-reset')
  expect(reset?.trigger).toBe('cron')
  expect(reset?.state).toBe('active')
}

/** APP-TEMPLATE-PROJECTS-058 — AUT-02 */
async function expectMarkDoneButton(page: Page, url: string): Promise<void> {
  const button = (await tableFields(url, 'tasks')).find((f) => f.name === 'mark_done')
  expect(button?.type).toBe('button')
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
  try {
    // Leo presses Mark done on the task's row: the task reads Done
    await signIn(page, url, LEO)
    await page.goto(`${url}/tasks`)
    await page
      .locator('table tbody tr')
      .filter({ hasText: 'Pick the hero illustration' })
      .getByRole('button', { name: 'Mark done' })
      .click()
    await expect
      .poll(
        async () =>
          (await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])).fields['status'],
        { timeout: 20_000 }
      )
      .toBe('Done')
  } finally {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { status: task.fields['status'] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-059 — AUT-03 */
async function expectKickOffTask(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const created = await ama.post('/api/tables/projects/records', {
    data: { fields: { name: 'Pricing experiment', status: 'Planning' } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    await expect
      .poll(
        async () =>
          (await listRecords(ama, 'tasks', '&view=tasks_all')).some(
            (t) => t.fields['title'] === 'Kick off Pricing experiment'
          ),
        { timeout: 20_000 }
      )
      .toBe(true)
  } finally {
    for (const t of await listRecords(ama, 'tasks', '&view=tasks_all')) {
      if (t.fields['title'] === 'Kick off Pricing experiment') {
        await ama.delete(`/api/tables/tasks/records/${t.id}`)
      }
    }
    await ama.delete(`/api/tables/projects/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-060 — AUT-04 */
async function expectCompletionStamped(url: string): Promise<void> {
  const leo = await apiAs(url, LEO)
  const task = await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])
  try {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { status: 'Done' } },
    })
    await expect
      .poll(
        async () =>
          (await recordBy(leo, 'tasks', ['title', 'Pick the hero illustration'])).fields[
            'completed_at'
          ],
        { timeout: 20_000 }
      )
      .toBeTruthy()
  } finally {
    await leo.patch(`/api/tables/tasks/records/${task.id}`, {
      data: { fields: { status: task.fields['status'] } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-135 — AUT-04 */
async function expectCreatedDoneStamped(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const title = 'Archive the old brand assets'
  const created = await ama.post('/api/tables/tasks/records', {
    data: { fields: { title, status: 'Done' } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    // A task that starts as Done is stamped too, as one moved to Done is
    await expect
      .poll(async () => (await recordBy(ama, 'tasks', ['title', title])).fields['completed_at'], {
        timeout: 20_000,
      })
      .toBeTruthy()
    // And so is every seeded task that is Done
    const done = (await listRecords(ama, 'tasks', '&view=tasks_all')).filter(
      (t) => t.fields['status'] === 'Done' && t.id !== id
    )
    expect(done.length).toBeGreaterThan(0)
    for (const task of done)
      expect(task.fields['completed_at'], String(task.fields['title'])).toBeTruthy()
  } finally {
    await ama.delete(`/api/tables/tasks/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-061 — AUT-06 */
async function expectProjectClosesItsTasks(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Customer onboarding emails'])
  const itsTasks = async () =>
    (await listRecords(ama, 'tasks', '&view=tasks_all')).filter((t) =>
      JSON.stringify(t.fields['project']).includes(String(project.id))
    )
  // Two tasks are open on it
  const open: (string | number)[] = []
  try {
    for (const [title, status] of [
      ['Outline the five emails', 'In progress'],
      ['Write the welcome email', 'To do'],
    ] as const) {
      const created = await ama.post('/api/tables/tasks/records', {
        data: { fields: { title, status, project: project.id } },
      })
      expect(created.status(), await created.text()).toBe(201)
      open.push(((await created.json()) as { id: string | number }).id)
    }
    expect((await itsTasks()).map((t) => t.fields['status']).sort()).toEqual([
      'In progress',
      'To do',
    ])
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Done' } },
    })
    // Its open tasks are closed with it
    await expect
      .poll(async () => (await itsTasks()).map((t) => t.fields['status']), { timeout: 20_000 })
      .toEqual(['Done', 'Done'])
  } finally {
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Planning' } },
    })
    for (const id of open) await ama.delete(`/api/tables/tasks/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-062 — AUT-07 */
async function expectAssigneeNotified(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const leo = await apiAs(url, LEO)
  const unread = async (): Promise<string> =>
    JSON.stringify(await (await leo.get('/api/notifications')).json())
  const created = await ama.post('/api/tables/tasks/records', {
    data: { fields: { title: 'Review the press kit', status: 'To do' } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    expect(await unread()).not.toContain('Review the press kit')
    // Ama assigns it to Leo: he is told in the app, naming the task
    const session = (await (await leo.get('/api/auth/get-session')).json()) as {
      user: { id: string }
    }
    await ama.patch(`/api/tables/tasks/records/${id}`, {
      data: { fields: { assignee: session.user.id } },
    })
    await expect.poll(unread, { timeout: 20_000 }).toContain('Review the press kit')
  } finally {
    await ama.delete(`/api/tables/tasks/records/${id}`)
  }
}

/** APP-TEMPLATE-PROJECTS-063 — AUT-08 */
async function expectOwnerEmailedWhenPaused(url: string): Promise<void> {
  const since = Date.now()
  const ama = await apiAs(url, AMA)
  const project = await recordBy(ama, 'projects', ['name', 'Customer onboarding emails'])
  try {
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Paused' } },
    })
    // Leo owns it, and is told by email
    const email = await emailTo(mailpit, LEO, since)
    expect(email.Subject).toContain('Customer onboarding emails')
  } finally {
    await ama.patch(`/api/tables/projects/records/${project.id}`, {
      data: { fields: { status: 'Planning' } },
    })
  }
}

/** APP-TEMPLATE-PROJECTS-064 — AUT-09 */
async function expectMeetingPostedToChat(url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const created = await ama.post('/api/tables/meeting_notes/records', {
    data: { fields: { title: 'Pricing sync', meeting_at: new Date().toISOString() } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: string | number }
  try {
    await expect
      .poll(() => JSON.stringify(chat.receiver?.received ?? []), { timeout: 20_000 })
      .toContain('Pricing sync')
  } finally {
    await ama.delete(`/api/tables/meeting_notes/records/${id}`)
  }
}

test.describe('US-TEMPLATE-PROJECTS-006: Buttons and automations', () => {
  const app = useSeededTemplate(() => ({
    SOVRIUM_SELF_SEED: 'reset',
    TEAM_CHAT_WEBHOOK_URL: `${chat.receiver?.url ?? ''}/chat`,
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: '127.0.0.1',
    ...mailpit.getSmtpEnv('team@larkspur.example', { fromName: 'Larkspur Labs' }),
  }))

  test(
    'APP-TEMPLATE-PROJECTS-056: AUT-01 · the projects toolbar buttons export, import and add a project, New project opening an empty one',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Leo on Projects
      // WHEN: he clicks New project
      // THEN: Export CSV and Import CSV are there, and an empty project opens
      await expectToolbarButtons(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-057: AUT-05 · a nightly workflow puts the demo back to its seed on a schedule, once the host turns it on',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the app booted with SOVRIUM_SELF_SEED=reset
      // WHEN: Ama lists the workflows
      // THEN: nightly-reset is on a cron trigger, active
      await expectNightlyReset(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-058: AUT-02 · a Mark done button on each task row sets the task to Done',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where tasks declare a mark_done button field drawn in the tasks table
      // WHEN: Leo presses Mark done on Pick the hero illustration
      // THEN: the task reads Done
      await expectMarkDoneButton(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-059: AUT-03 · the template adds a Kick off task to every new project',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a workflow follows a new project
      // WHEN: Ama adds Pricing experiment
      // THEN: a task Kick off Pricing experiment follows
      await expectKickOffTask(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-060: AUT-04 · the template stamps the date a task is set to Done',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a workflow follows a status edited to Done
      // WHEN: Leo sets Pick the hero illustration to Done
      // THEN: completed_at is filled in
      await expectCompletionStamped(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-135: AUT-04 · the template stamps the date on a task created Done, and every seeded Done task carries one',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the completion workflow also follows a task created, and the seed dates its Done tasks
      // WHEN: Ama creates Archive the old brand assets as Done through the records API
      // THEN: completed_at is filled in on it, and on every seeded Done task
      await expectCreatedDoneStamped(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-061: AUT-06 · the template closes the open tasks of a project set to Done',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a workflow edits the tasks of a closed project, and two open tasks filed here on Customer onboarding emails
      // WHEN: Ama sets Customer onboarding emails to Done
      // THEN: each of its tasks reads Done
      await expectProjectClosesItsTasks(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-062: AUT-07 · the template notifies a person in the app when a task is assigned to them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a workflow follows the assignee of a task
      // WHEN: Ama assigns Review the press kit to Leo
      // THEN: Leo's notifications name the task, which they did not before
      await expectAssigneeNotified(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-063: AUT-08 · the template emails the owner of a project when it is paused',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a paused project sends an email
      // WHEN: Ama pauses Customer onboarding emails
      // THEN: Leo, its owner, gets an email naming it
      await expectOwnerEmailedWhenPaused(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-064: AUT-09 · the template posts each new meeting note to the team chat at TEAM_CHAT_WEBHOOK_URL',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a workflow posts to TEAM_CHAT_WEBHOOK_URL
      // WHEN: Ama adds Pricing sync
      // THEN: the chat receives it
      await expectMeetingPostedToChat(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-AUT-REGRESSION: the buttons and the automations the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-058: a Mark done button', async () => {
        await expectMarkDoneButton(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-059: a kick-off task', async () => {
        await expectKickOffTask(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-060: the completion date', async () => {
        await expectCompletionStamped(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-135: a task created Done stamped', async () => {
        await expectCreatedDoneStamped(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-061: a project closes its tasks', async () => {
        await expectProjectClosesItsTasks(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-062: the assignee notified', async () => {
        await expectAssigneeNotified(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-063: the owner emailed', async () => {
        await expectOwnerEmailedWhenPaused(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-064: meetings posted to chat', async () => {
        await expectMeetingPostedToChat(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-056: the toolbar buttons', async () => {
        await expectToolbarButtons(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-057: the nightly reset', async () => {
        await expectNightlyReset(app.url())
      })
    }
  )
})
