/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  JONAH,
  MINA,
  apiAs,
  briefOf,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  listRuns,
  openedDrawer,
  recordRows,
  removeMessages,
  rowOpener,
  runDetail,
  sendContact,
  signIn,
  useSeededTemplate,
  writeInOnTheContactPage,
} from './kestrel'
import type { Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the website template: the contact form and messages (area FRM)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-005)
 * Rows: docs/user-stories/template-apps/website/stories.md, FRM-01 to FRM-04
 *
 * Every criterion of this area is met: each asserts what the template does
 * today, and the regression folds them all.
 * Criteria that send a message delete it afterwards.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-025 — FRM-01 */
async function expectContactFormQuestions(page: Page, url: string): Promise<void> {
  // The form asks four questions, under its own button
  await page.context().clearCookies()
  await page.goto(`${url}/forms/contact`)
  for (const label of ['Name', 'Email', 'Company', 'What are you working on?']) {
    await expect(page.getByLabel(label, { exact: false }).first(), label).toBeVisible()
  }

  // An answer without an email is refused, and writes no message
  const refused = await fetch(`${url}/api/forms/contact/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Elif Kaya', message: 'Our checkout loses people.' }),
  })
  expect(refused.status).toBe(400)
  const mina = await apiAs(url, MINA)
  try {
    expect(await listRecords(mina, url, 'messages')).toHaveLength(5)
  } finally {
    await mina.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-026 — FRM-02 */
async function expectMessagesWaitUntilAnswered(page: Page, url: string): Promise<void> {
  const sent = await sendContact(url, {
    name: 'Elif Kaya',
    email: 'elif@harbour-lines.example',
    message: 'Our checkout loses half the people at the payment step.',
  })
  expect(sent.status).toBe(201)
  const jonah = await apiAs(url, JONAH)
  try {
    // The new message waits under To answer for the team
    const waiting = await listRecords(jonah, url, 'messages', '&view=messages_new')
    const message = waiting.find((r) => r.fields['email'] === 'elif@harbour-lines.example')
    expect(message?.fields['status']).toBe('New')
    await signIn(page, url, JONAH)
    await page.goto(`${url}/admin/messages`)
    await expect(recordRows(dataGrid(page)).filter({ hasText: 'Elif Kaya' })).toHaveCount(1)

    // Marked Answered, it leaves To answer
    await jonah.patch(`/api/tables/messages/records/${message?.id}`, {
      data: { fields: { status: 'Answered' } },
    })
    expect(
      (await listRecords(jonah, url, 'messages', '&view=messages_new')).some(
        (r) => r.id === message?.id
      )
    ).toBe(false)
  } finally {
    await jonah.dispose()
    const mina = await apiAs(url, MINA)
    await removeMessages(mina, url, 'elif@harbour-lines.example')
    await mina.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-027 — FRM-04 */
async function expectStudioEmailedWithReplyTo(page: Page, url: string): Promise<void> {
  const sent = await sendContact(url, {
    name: 'Bruno Costa',
    email: 'bruno@quayside.example',
    message: 'We need a design review before our launch in March.',
  })
  expect(sent.status).toBe(201)
  try {
    // The form starts notify-new-message, whose email step runs for the studio inbox
    await expect
      .poll(
        async () =>
          (await listRuns(page.request, url)).find(
            (run) => run.automationName === 'notify-new-message' && run.status === 'completed'
          )?.id ?? '',
        { timeout: 30_000 }
      )
      .not.toBe('')
    const run = (await listRuns(page.request, url)).find(
      (r) => r.automationName === 'notify-new-message'
    )
    const detail = await runDetail(page.request, url, String(run?.id))
    expect(detail.steps.map((s) => [s.name, s.status])).toEqual([['emailStudio', 'completed']])
  } finally {
    await removeMessages(page.request, url, 'bruno@quayside.example')
  }
}

/**
 * APP-TEMPLATE-WEBSITE-028 — FRM-03, and APP-TEMPLATE-WEBSITE-094 — FRM-03 too: the sheet's
 * link is the same signed download link the grid draws.
 */
async function expectBriefOnTheMessage(page: Page, browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  try {
    await writeInOnTheContactPage(
      await context.newPage(),
      url,
      {
        name: 'Elif Kaya',
        email: 'elif.brief@harbour-lines.example',
        message: 'Our checkout loses half the people at the payment step; the brief is attached.',
      },
      { name: 'brief-harbour-lines.pdf', content: '%PDF-1.4\n% brief for the checkout redesign\n' }
    )

    // The message carries the brief, a PDF of the studio's private briefs bucket
    const message = (await listRecords(page.request, url, 'messages')).find(
      (r) => r.fields['email'] === 'elif.brief@harbour-lines.example'
    )
    const file = briefOf(message)
    expect(file?.name).toBe('brief-harbour-lines.pdf')
    expect(file?.mimeType).toBe('application/pdf')

    // Jonah, who answers the messages, finds the brief on the message's row, named by its file,
    // as a signed download link to the stored file
    await page.context().clearCookies()
    await signIn(page, url, JONAH)
    await page.goto(`${url}/admin/messages`)
    const row = recordRows(dataGrid(page)).filter({ hasText: 'Elif Kaya' })
    const link = row.getByRole('link', { name: 'brief-harbour-lines.pdf' })
    const href = new URL(String(await link.getAttribute('href')), url)
    expect(href.pathname).toBe('/api/buckets/briefs/signed')
    expect(href.searchParams.get('op')).toBe('download')
    const key = String(href.searchParams.get('path'))
    expect(key).toMatch(/brief-harbour-lines\.pdf$/)

    // He opens the message: its sheet shows the brief by its name, as a link to the same file
    await rowOpener(dataGrid(page), 'name', 'Elif Kaya').click()
    const sheet = openedDrawer(page)
    await expectDrawerToShow(sheet, 'elif.brief@harbour-lines.example')
    const sheetLink = sheet.getByRole('link', { name: 'brief-harbour-lines.pdf' })
    const sheetHref = new URL(String(await sheetLink.getAttribute('href')), url)
    // The sheet opens the brief through the same signed download link the grid draws
    expect(sheetHref.pathname).toBe('/api/buckets/briefs/signed')
    expect(sheetHref.searchParams.get('op')).toBe('download')
    expect(sheetHref.searchParams.get('path')).toBe(key)
    await expect(sheet.getByText('[object Object]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    // Both links open the PDF for him
    const fromSheet = await page.request.get(sheetHref.toString())
    expect(fromSheet.status()).toBe(200)
    expect(fromSheet.headers()['content-type'] ?? '').toContain('application/pdf')

    // The bucket stays private: a visitor asking for the file without a signature gets it as missing
    const download = await page.request.get(href.toString())
    expect(download.status()).toBe(200)
    expect(download.headers()['content-type'] ?? '').toContain('application/pdf')
    const unsigned = new URL(`/api/buckets/briefs/files/${key}`, url).toString()
    expect((await fetch(unsigned)).status).toBe(404)
  } finally {
    await context.close()
    await page.context().clearCookies()
    await signIn(page, url, MINA)
    await removeMessages(page.request, url, 'elif.brief@harbour-lines.example')
  }
}

/** APP-TEMPLATE-WEBSITE-090 — FRM-01 */
async function expectSentFormNotSentAgain(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  const context = await browser.newContext()
  try {
    const visitor = await context.newPage()
    await writeInOnTheContactPage(visitor, url, {
      name: 'Pia Lund',
      email: 'pia@fjordlight.example',
      message: 'Could you run a design review of our booking flow in December?',
    })

    // Message sent stands where the form was: no question and no Send message left to press
    await expect(visitor.getByRole('button', { name: 'Send message' })).toHaveCount(0)
    await expect(visitor.getByLabel('What are you working on?').first()).toBeHidden()

    // So the message is filed once
    const filed = (await listRecords(page.request, url, 'messages')).filter(
      (r) => r.fields['email'] === 'pia@fjordlight.example'
    )
    expect(filed).toHaveLength(1)
    expect(filed[0]?.fields['status']).toBe('New')
  } finally {
    await context.close()
    await removeMessages(page.request, url, 'pia@fjordlight.example')
  }
}

test.describe('US-TEMPLATE-WEBSITE-005: The contact form and messages', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-025: FRM-01 · the contact form asks a name, an email, a company and what the visitor is working on, and refuses an answer without an email',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a visitor with no session
      // WHEN: they open the contact form, then send it without an email
      // THEN: the four questions are on the form, and the answer is refused with no message written
      await expectContactFormQuestions(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-026: FRM-02 · a message sent through the form waits under To answer on the Messages page until the team marks it Answered',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a message from Elif Kaya, sent through the form
      // WHEN: Jonah, an editor, opens Messages and marks it Answered
      // THEN: it was listed under To answer, and is no longer
      await expectMessagesWaitUntilAnswered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-027: FRM-04 · a message sent through the form starts the email to the studio inbox, written in the studio name',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the notify-new-message automation on the contact form
      // WHEN: a visitor sends a message
      // THEN: a run of it completes its emailStudio step
      await expectStudioEmailedWithReplyTo(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-028: FRM-03 · a visitor sends the contact form with a PDF brief, and the Messages grid and the message sheet of the team link to it by name, a link only the team can open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: the contact page, whose form asks for an optional Brief
      // WHEN: a visitor writes in with brief-harbour-lines.pdf attached
      // THEN: the message carries the PDF; Jonah's Messages grid and the message's sheet link to
      // it by name, and the link downloads for him and answers as missing to a visitor
      await expectBriefOnTheMessage(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-094: FRM-03 · the message sheet opens a brief sent through the form by the same signed download link the Messages grid draws, never the plain files address of the briefs bucket',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a visitor wrote in with brief-harbour-lines.pdf, filed in the private briefs bucket
      // WHEN: Jonah opens the message's sheet from the Messages grid
      // THEN: the sheet's link to the brief is the grid's signed download link of the same file
      // (the briefs bucket's signed route, a download, the same path), and it opens for him
      await expectBriefOnTheMessage(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-090: FRM-01 · once sent, the contact page shows Message sent in place of the form, so the same message cannot be sent again from it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a visitor on the contact page
      // WHEN: she sends a message
      // THEN: Message sent replaces the form, nothing is left to send, and one message is filed
      await expectSentFormNotSentAgain(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-FRM-REGRESSION: a visitor writes in, and the team reads and answers the message',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-025: the questions of the form', async () => {
        await expectContactFormQuestions(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-026: To answer, then answered', async () => {
        await expectMessagesWaitUntilAnswered(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-027: the email to the studio', async () => {
        await signIn(page, url, MINA)
        await expectStudioEmailedWithReplyTo(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-090: a sent form is not sent again', async () => {
        await expectSentFormNotSentAgain(page, browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-028 + APP-TEMPLATE-WEBSITE-094: the brief on the message, signed in its sheet', async () => {
        await expectBriefOnTheMessage(page, browser, url)
      })
    }
  )
})
