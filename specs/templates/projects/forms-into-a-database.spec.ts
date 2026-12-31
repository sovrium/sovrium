/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MailpitHelper } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import { AMA, LEO, apiAs, recordBy, signIn, useSeededTemplate } from './larkspur'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the projects template: forms into a database (area FRM)
 *
 * Source: docs/user-stories/template-apps/projects/stories.md (US-TEMPLATE-PROJECTS-005)
 * Rows: docs/user-stories/template-apps/projects/stories.md, FRM-01 to FRM-05
 *
 * Every criterion of this area asserts the forms the template declares, and the
 * regression folds each of them as one step.
 *
 * The app boots with the shared Mailpit as its SMTP server, so the copy of a request can be read,
 * and believes one proxy hop, so each request sent through the API comes from a visitor address of
 * its own.
 */

const mailpit = new MailpitHelper()
const FORM = '/forms/request'

/** The address a visitor gives the team to answer her. */
const VISITOR = 'mira.santos@larkspur.example'

/**
 * The network address a visitor sends from, one per request title: each request
 * of this file is a different visitor, as on a real form, so the form's per-address
 * anti-spam limit (ten a minute) is never what a criterion meets. The app believes
 * one proxy hop, so it reads the address from X-Forwarded-For.
 */
const visitorAddress = (title: string): string =>
  `203.0.113.${([...title].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 250) + 1}`

/**
 * Send the request form as a visitor would, with the address to answer her
 * unless `requestedBy` is null, and return what it answered.
 */
async function sendRequest(
  url: string,
  title: string,
  requestedBy: string | null = VISITOR
): Promise<Response> {
  return fetch(`${url}/api/forms/request/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': visitorAddress(title) },
    body: JSON.stringify({
      title,
      notes: 'Sent from the request form during the spec.',
      ...(requestedBy === null ? {} : { requested_by: requestedBy }),
    }),
  })
}

async function removeTask(url: string, title: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const task = await recordBy(ama, 'tasks', ['title', title]).catch(() => undefined)
  if (task !== undefined) await ama.delete(`/api/tables/tasks/records/${task.id}`)
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-PROJECTS-051 — FRM-01 */
async function expectRequestForm(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  const response = await page.goto(`${url}${FORM}`)
  expect(response?.status()).toBe(200)
  // Its title is required: an empty form is not sent
  await page.getByRole('button', { name: /send|submit/i }).click()
  await expect(page.getByText(/required/i).first()).toBeVisible()
  // A full one writes a task
  const sent = await sendRequest(url, 'Fix the broken link in the footer')
  try {
    expect(sent.ok).toBe(true)
    await expect
      .poll(
        async () =>
          (
            await recordBy(await apiAs(url, AMA), 'tasks', [
              'title',
              'Fix the broken link in the footer',
            ])
          ).id
      )
      .toBeTruthy()
  } finally {
    await removeTask(url, 'Fix the broken link in the footer')
  }
}

/** APP-TEMPLATE-PROJECTS-052 — FRM-02 */
async function expectFollowUpQuestion(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}${FORM}`)
  // Needed by is in the form, hidden until the request is marked Urgent
  await expect(page.getByLabel('Needed by')).toBeHidden()
  await page.getByLabel('Urgent').check()
  await expect(page.getByLabel('Needed by')).toBeVisible()
}

/** APP-TEMPLATE-PROJECTS-053 — FRM-03 */
async function expectRespondentRecorded(url: string): Promise<void> {
  // A visitor with no account sends a request: it is taken, and names no author (only the
  // address she gave to be answered at)
  const sent = await sendRequest(url, 'Order more sticky notes')
  try {
    expect(sent.ok).toBe(true)
    const task = await recordBy(await apiAs(url, AMA), 'tasks', [
      'title',
      'Order more sticky notes',
    ])
    // The records API answers the author at the record's root, as createdBy: a row no
    // person wrote reads "system" (or carries no author), never an account id
    const anonymous = (task as { createdBy?: unknown }).createdBy
    expect(anonymous === undefined || anonymous === 'system').toBe(true)
    expect(task.fields['assignee'] ?? null).toBeNull()
    // While a task Leo adds in the app names him as its author
    const leo = await apiAs(url, LEO)
    const session = (await (await leo.get('/api/auth/get-session')).json()) as {
      user: { id: string }
    }
    const added = await leo.post('/api/tables/tasks/records', {
      data: { fields: { title: 'Restock the office printer' } },
    })
    expect(added.status()).toBe(201)
    const own = (await added.json()) as { createdBy?: unknown }
    expect(own.createdBy).toBe(session.user.id)
    expect(anonymous).not.toBe(session.user.id)
  } finally {
    await removeTask(url, 'Order more sticky notes')
    await removeTask(url, 'Restock the office printer')
  }
}

/** APP-TEMPLATE-PROJECTS-054 — FRM-04 */
async function expectFormLook(page: Page, url: string): Promise<void> {
  await page.context().clearCookies()
  await page.goto(`${url}${FORM}`)
  await expect(page.locator('main img').first()).toBeVisible()
  await page.getByLabel('Title').fill('Book the team offsite room')
  await page.getByLabel('Your email').fill(VISITOR)
  await page.getByRole('button', { name: /send|submit/i }).click()
  try {
    await expect(page.getByText(/thank you|thanks/i).first()).toBeVisible()
  } finally {
    await removeTask(url, 'Book the team offsite room')
  }
}

/** APP-TEMPLATE-PROJECTS-055 — FRM-05 */
async function expectCopyEmailed(url: string): Promise<void> {
  const since = Date.now()
  const sent = await sendRequest(url, 'Renew the domain name')
  try {
    expect(sent.ok).toBe(true)
    // Ama, the admin of the People directory, is sent it under the request's own title.
    // Mailpit is shared and other requests are sent first, so the copy is found by its subject
    const subject = 'New request: Renew the domain name'
    const copy = async (): Promise<boolean> =>
      (await mailpit.searchMessages(`to:${AMA}`)).some(
        (email) => email.Subject === subject && Date.parse(email.Created) >= since - 1000
      )
    await expect.poll(copy, { timeout: 20_000 }).toBe(true)
  } finally {
    await removeTask(url, 'Renew the domain name')
  }
}

/** APP-TEMPLATE-PROJECTS-127 — FRM-01 */
async function expectNoRecordFromTheAddress(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  const task = await recordBy(ama, 'tasks', ['title', 'Draft homepage copy'])
  const crit = await recordBy(ama, 'crits', ['visitor_name', 'Tomas Lindqvist'])
  const before = JSON.stringify(task.fields)
  await page.context().clearCookies()
  try {
    // An address naming an existing task fills nothing of it into the request form
    for (const query of [`?task=${task.id}`, `?record=${task.id}`]) {
      await page.goto(`${url}${FORM}${query}`)
      await expect(page.getByLabel('Title')).toHaveValue('')
    }
    // Sent from that address, the request is a new task, and the named task is untouched
    await page.getByLabel('Title').fill('Replace the meeting room screen')
    await page.getByLabel('Your email').fill(VISITOR)
    await page.getByRole('button', { name: 'Send the request' }).click()
    await expect(page.getByText('Thank you').first()).toBeVisible()
    expect(
      (await recordBy(ama, 'tasks', ['title', 'Replace the meeting room screen'])).id
    ).not.toBe(task.id)
    // The same through the submissions API, the record named in the query
    const sent = await fetch(
      `${url}/api/forms/request/submissions?record=${task.id}&task=${task.id}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': visitorAddress('Order a second whiteboard'),
        },
        body: JSON.stringify({ title: 'Order a second whiteboard', requested_by: VISITOR }),
      }
    )
    expect(sent.ok).toBe(true)
    expect(
      JSON.stringify((await recordBy(ama, 'tasks', ['title', 'Draft homepage copy'])).fields)
    ).toBe(before)
    // The booking page, opened at an address naming the booked crit, shows none of its answers
    await page.goto(`${url}/forms/book-a-design-crit?record=${crit.id}`)
    await expect(page.getByLabel('Your name')).toHaveValue('')
    await expect(page.getByLabel('Email')).toHaveValue('')
  } finally {
    await removeTask(url, 'Replace the meeting room screen')
    await removeTask(url, 'Order a second whiteboard')
  }
}

/** APP-TEMPLATE-PROJECTS-134 — FRM-03 */
async function expectAnswerAddressKept(page: Page, url: string): Promise<void> {
  const ama = await apiAs(url, AMA)
  try {
    // Sent with no address to answer, a request is refused, and no task is written
    const bare = await sendRequest(url, 'Fix the projector in room two', null)
    expect(bare.ok).toBe(false)
    expect(bare.status).toBeGreaterThanOrEqual(400)
    expect(bare.status).toBeLessThan(500)
    await expect(
      recordBy(ama, 'tasks', ['title', 'Fix the projector in room two'])
    ).rejects.toThrow()
    // With one, its task keeps the address and is assigned to nobody
    expect((await sendRequest(url, 'Order new name badges')).ok).toBe(true)
    const visitor = await recordBy(ama, 'tasks', ['title', 'Order new name badges'])
    expect(visitor.fields['requested_by']).toBe(VISITOR)
    expect(visitor.fields['assignee'] ?? null).toBeNull()
    // Leo, signed in, finds his own address already given, and his request is assigned to
    // nobody either: it is for the team to pick up, not his
    await signIn(page, url, LEO)
    await page.goto(`${url}${FORM}`)
    await expect(page.getByLabel('Your email')).toHaveValue(LEO)
    await page.getByLabel('Title').fill('Set up a shared design inbox')
    await page.getByRole('button', { name: 'Send the request' }).click()
    await expect(page.getByText('Thank you').first()).toBeVisible()
    const leo = await recordBy(ama, 'tasks', ['title', 'Set up a shared design inbox'])
    expect(leo.fields['requested_by']).toBe(LEO)
    expect(leo.fields['assignee'] ?? null).toBeNull()
  } finally {
    await page.context().clearCookies()
    await removeTask(url, 'Fix the projector in room two')
    await removeTask(url, 'Order new name badges')
    await removeTask(url, 'Set up a shared design inbox')
  }
}

test.describe('US-TEMPLATE-PROJECTS-005: Forms into a database', () => {
  // Each visitor sends from her own address, read through one proxy hop
  const app = useSeededTemplate(() => ({
    TRUSTED_PROXY_HOPS: '1',
    ...mailpit.getSmtpEnv('team@larkspur.example', { fromName: 'Larkspur Labs' }),
  }))

  test(
    'APP-TEMPLATE-PROJECTS-051: FRM-01 · the template adds a Request form at /forms/request, open to anyone, whose answers become tasks, its title required',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, which declares the request form
      // WHEN: a visitor sends it empty, then with a title
      // THEN: the empty one is refused, the full one is a task
      await expectRequestForm(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-052: FRM-02 · the template asks Needed by on the request form only when the request is urgent',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request form, which shows a question on a condition
      // WHEN: a visitor ticks Urgent
      // THEN: Needed by appears
      await expectFollowUpQuestion(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-053: FRM-03 · a request sent from the form by a visitor with no account is taken anonymously, while a task added in the app names its author',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the request form open to anyone, where tasks keep a created_by property
      // WHEN: a visitor sends a request, and Leo adds a task in the app
      // THEN: the request's task names nobody, and Leo's names its author
      await expectRespondentRecorded(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-054: FRM-04 · the template gives the request form a cover and a thank-you screen',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request form, which carries a cover and an on-success screen
      // WHEN: a visitor sends it
      // THEN: a picture heads it, and a thank-you follows
      await expectFormLook(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-055: FRM-05 · the template emails the admin a copy of each request',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where a request sends an email
      // WHEN: a visitor sends one
      // THEN: Ama gets a copy
      await expectCopyEmailed(app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-127: FRM-01 · the public request form and the booking form take no record from their address: a task or record named in the query fills nothing in and changes nothing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request form and the booking form, open to anyone, where the template declares them
      // WHEN: a visitor opens each at an address naming an existing task or crit, and sends a request from there and through the API
      // THEN: no field is filled in from that row, each request is a new task, and Draft homepage copy is unchanged
      await expectNoRecordFromTheAddress(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-134: FRM-03 · the request form asks for an address to answer: a request without one is refused, and a request, including one sent by a signed-in member, keeps the address and is assigned to nobody',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the request form, which asks for Your email (required, filled in for a signed-in person) and tasks have no default assignee
      // WHEN: a visitor sends a request without an address, then one with an address, and Leo sends one signed in
      // THEN: the first is refused and writes no task, the second keeps the address with nobody assigned, and Leo's keeps his own address with nobody assigned
      await expectAnswerAddressKept(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-PROJECTS-FRM-REGRESSION: forms into a database as the template declares them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-PROJECTS-134: the address to answer kept', async () => {
        await expectAnswerAddressKept(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-051: the request form', async () => {
        await expectRequestForm(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-052: a follow-up question', async () => {
        await expectFollowUpQuestion(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-053: the respondent recorded', async () => {
        await expectRespondentRecorded(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-054: cover and thank-you', async () => {
        await expectFormLook(page, app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-055: a copy by email', async () => {
        await expectCopyEmailed(app.url())
      })

      await test.step('APP-TEMPLATE-PROJECTS-127: no record from the address', async () => {
        await expectNoRecordFromTheAddress(page, app.url())
      })
    }
  )
})
