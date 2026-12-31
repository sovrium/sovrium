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
  SEED_PASSWORD,
  apiAs,
  briefOf,
  dataGrid,
  expectDrawerToShow,
  listRecords,
  openedDrawer,
  recordBy,
  removeMessages,
  rowOpener,
  signIn,
  useSeededTemplate,
  writeInOnTheContactPage,
} from './kestrel'
import type { APIRequestContext, Browser, Page } from '@playwright/test'

/**
 * E2E Tests for the website template: roles and access (area ACC)
 *
 * Source: docs/user-stories/template-apps/website/stories.md (US-TEMPLATE-WEBSITE-009)
 * Rows: docs/user-stories/template-apps/website/stories.md, ACC-01 to ACC-03
 *
 * Every criterion of this area is met: each asserts what the template does
 * today, and the regression folds them all.
 */

/** Create a record as `api`, returning its id, or fail with the status it answered. */
async function create(
  api: APIRequestContext,
  url: string,
  table: string,
  fields: Record<string, unknown>
): Promise<string> {
  const response = await api.post(`${url}/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), `create ${table}`).toBe(201)
  return String(((await response.json()) as { id: string | number }).id)
}

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-WEBSITE-063 — ACC-01 */
async function expectAdminAndEditorRoles(page: Page, url: string): Promise<void> {
  // The console lists the two people under the template's two roles
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.map((u) => [u.email, u.role]).sort()).toEqual([
    [JONAH, 'editor'],
    [MINA, 'admin'],
  ])

  // An editor asking to delete a case study is answered 404, and it stays
  const jonah = await apiAs(url, JONAH)
  try {
    const study = await recordBy(jonah, url, 'case_studies', ['slug', 'railhop'])
    expect((await jonah.delete(`/api/tables/case_studies/records/${study.id}`)).status()).toBe(404)
    expect(
      (await listRecords(page.request, url, 'case_studies')).some((r) => r.id === study.id)
    ).toBe(true)
  } finally {
    await jonah.dispose()
  }

  // The admin deletes one
  const id = await create(page.request, url, 'case_studies', {
    client: 'Quayside Books',
    slug: 'quayside-books',
    industry: 'Retail',
    result: 'Orders up a fifth',
    summary: 'A bookshop checkout.',
    body: '<p>A bookshop checkout.</p>',
  })
  expect((await page.request.delete(`${url}/api/tables/case_studies/records/${id}`)).ok()).toBe(
    true
  )
}

/** APP-TEMPLATE-WEBSITE-064 — ACC-02 */
async function expectAccessPerTable(page: Page, url: string): Promise<void> {
  const jonah = await apiAs(url, JONAH)
  const created: [string, string][] = []
  try {
    // An editor adds and edits the team, the tags, the services, the messages and a draft
    // post, and deletes none of them
    for (const [table, fields, change] of [
      ['team', { name: 'Ada Brun', role: 'Designer', office: 'Lyon' }, { role: 'Lead designer' }],
      ['tags', { name: 'Accessibility' }, { name: 'Access' }],
      [
        'services',
        {
          name: 'Accessibility audit',
          summary: 'Keyboard, contrast and a screen reader on the screens that matter.',
          weeks: 1,
          price_from: 2400,
          phase: 'Deliver',
        },
        { price_from: 2600 },
      ],
      [
        'messages',
        { name: 'Theo Park', email: 'theo@example.com', message: 'Hello.' },
        { status: 'Answered' },
      ],
      [
        'posts',
        {
          title: 'Notes from a design sprint',
          slug: 'design-sprint-notes',
          summary: 'Five days, one prototype.',
          body: '<p>Five days, one prototype.</p>',
        },
        { summary: 'Five days, one prototype, three decisions.' },
      ],
    ] as const) {
      const id = await create(jonah, url, table, fields)
      created.push([table, id])
      const edited = await jonah.patch(`/api/tables/${table}/records/${id}`, {
        data: { fields: change },
      })
      expect(edited.status(), `edit ${table}`).toBe(200)
      expect((await jonah.delete(`/api/tables/${table}/records/${id}`)).status()).toBe(404)
    }
  } finally {
    for (const [table, id] of created) {
      await page.request.delete(`${url}/api/tables/${table}/records/${id}`)
    }
    await jonah.dispose()
  }

  // A visitor reads the posts, the work, the team and the services, never the messages
  for (const table of ['posts', 'case_studies', 'team', 'services']) {
    expect((await fetch(`${url}/api/tables/${table}/records`)).status, table).toBe(200)
  }
  expect((await fetch(`${url}/api/tables/messages/records`)).ok).toBe(false)
}

/** APP-TEMPLATE-WEBSITE-065 — ACC-03 */
async function expectTwoStepTurnedOnFromAccount(page: Page, url: string): Promise<void> {
  // Jonah turns two-step sign-in on from his own account page, with his password
  await signIn(page, url, JONAH)
  await page.goto(`${url}/admin/account`)
  await expect(page.getByRole('heading', { level: 1, name: 'Your account' })).toBeVisible()
  try {
    await page
      .locator('[aria-label="Turn on two-step sign-in"]')
      .getByLabel('Your password')
      .fill(SEED_PASSWORD)
    await page.getByRole('button', { name: 'Turn on two-step sign-in', exact: true }).click()

    // He is shown the code to scan and the key to type, and asked for a first code
    await expect(
      page.getByRole('img', { name: 'QR code for your authenticator app' })
    ).toBeVisible()
    await expect(page.getByText('Or enter this key:')).toBeVisible()
    await expect(page.getByLabel('Verification code')).toBeVisible()
  } finally {
    // Nothing is confirmed, so his sign-in stays as it was; turn the pending set-up off
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
    await page.context().clearCookies()
    await signIn(page, url, MINA)
  }
}

/** APP-TEMPLATE-WEBSITE-086 — ACC-02 */
async function expectEditorDraftsAndAdminPublishes(page: Page, url: string): Promise<void> {
  const jonah = await apiAs(url, JONAH)
  const id = await create(jonah, url, 'posts', {
    title: 'Notes from a design sprint',
    slug: 'design-sprint-notes',
    summary: 'Five days, one prototype.',
    body: '<p>Five days, one prototype.</p>',
  })
  try {
    // Jonah's post is filed as a Draft, which he reads and a visitor does not
    const mine = (await listRecords(jonah, url, 'posts')).find((r) => String(r.id) === id)
    expect(mine?.fields['status']).toBe('Draft')
    expect((await fetch(`${url}/blog/design-sprint-notes`)).status).toBe(404)

    // In the Posts sheet he reads its status, but is given no control to change it
    await page.context().clearCookies()
    await signIn(page, url, JONAH)
    await page.goto(`${url}/admin/posts`)
    await rowOpener(dataGrid(page), 'title', 'Notes from a design sprint').click()
    const sheet = openedDrawer(page)
    await expectDrawerToShow(sheet, 'Notes from a design sprint')
    await expect(sheet).toContainText('Draft')
    await expect(sheet.getByRole('combobox', { name: 'Status' })).toHaveCount(0)

    // By the API he is refused as for a record that does not exist, and it stays a Draft
    const refused = await jonah.patch(`/api/tables/posts/records/${id}`, {
      data: { fields: { status: 'Published', published_at: '2026-11-09' } },
    })
    expect(refused.status()).toBe(404)
    expect(
      (await recordBy(jonah, url, 'posts', ['slug', 'design-sprint-notes'])).fields['status']
    ).toBe('Draft')

    // Mina publishes it: its address answers
    await page.context().clearCookies()
    await signIn(page, url, MINA)
    const published = await page.request.patch(`${url}/api/tables/posts/records/${id}`, {
      data: { fields: { status: 'Published', published_at: '2026-11-09' } },
    })
    expect(published.status()).toBe(200)
    await page.goto(`${url}/blog/design-sprint-notes`)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Notes from a design sprint' })
    ).toBeVisible()
  } finally {
    await jonah.dispose()
    await page.context().clearCookies()
    await signIn(page, url, MINA)
    await page.request.delete(`${url}/api/tables/posts/records/${id}`)
  }
}

/** APP-TEMPLATE-WEBSITE-087 — ACC-02 (guard of the row: visitors and unpublished posts) */
async function expectNoUnpublishedPostForVisitors(url: string): Promise<void> {
  const jonah = await apiAs(url, JONAH)
  try {
    for (const slug of ['pricing-page', 'accessibility-audit']) {
      // Control: the team reads it, and its comments
      const post = await recordBy(jonah, url, 'posts', ['slug', slug])
      expect((await jonah.get(`/api/tables/posts/records/${post.id}`)).status(), slug).toBe(200)
      expect((await jonah.get(`/api/tables/posts/records/${post.id}/comments`)).status()).toBe(200)

      // A visitor finds it nowhere: not listed, not by its id, not at its address, no comments
      const list = (await (await fetch(`${url}/api/tables/posts/records?limit=100`)).json()) as {
        records: readonly { fields: Readonly<Record<string, unknown>> }[]
      }
      expect(
        list.records.some((r) => r.fields['slug'] === slug),
        slug
      ).toBe(false)
      expect((await fetch(`${url}/api/tables/posts/records/${post.id}`)).status, slug).toBe(404)
      expect((await fetch(`${url}/blog/${slug}`)).status, slug).toBe(404)
      const comments = await fetch(`${url}/api/tables/posts/records/${post.id}/comments`)
      expect([401, 404], slug).toContain(comments.status)
    }
  } finally {
    await jonah.dispose()
  }
}

/** APP-TEMPLATE-WEBSITE-088 — ACC-02 (guard of the row: visitors and the inbox) */
async function expectNoMessageNorBriefForVisitors(
  page: Page,
  browser: Browser,
  url: string
): Promise<void> {
  // A message arrives with a brief, through the contact page
  const context = await browser.newContext()
  try {
    await writeInOnTheContactPage(
      await context.newPage(),
      url,
      {
        name: 'Noor Haddad',
        email: 'noor@saltmarsh.example',
        message: 'Our app review is in January; the brief is attached.',
      },
      { name: 'brief-saltmarsh.pdf', content: '%PDF-1.4\n% brief for the app review\n' }
    )
  } finally {
    await context.close()
  }
  try {
    const message = (await listRecords(page.request, url, 'messages')).find(
      (r) => r.fields['email'] === 'noor@saltmarsh.example'
    )
    const brief = briefOf(message)
    const briefUrl = new URL(String(brief?.url), url).toString()
    // Control: the team opens the brief
    expect((await page.request.get(briefUrl)).status()).toBe(200)

    // A visitor reads no message: not the list, not one by its id
    expect([401, 404]).toContain((await fetch(`${url}/api/tables/messages/records`)).status)
    expect([401, 404]).toContain(
      (await fetch(`${url}/api/tables/messages/records/${message?.id}`)).status
    )
    // And the brief answers as a file that does not exist
    expect((await fetch(briefUrl)).status).toBe(404)
  } finally {
    await removeMessages(page.request, url, 'noor@saltmarsh.example')
  }
}

/** APP-TEMPLATE-WEBSITE-089 — ACC-02 (guard of the row: visitors write nothing) */
async function expectVisitorsWriteNoTable(page: Page, url: string): Promise<void> {
  const attempts = [
    ['posts', { title: 'Spam', slug: 'spam', summary: 'x', body: '<p>x</p>' }, { title: 'Spam' }],
    ['case_studies', { client: 'Spam', slug: 'spam' }, { client: 'Spam' }],
    ['team', { name: 'Spam' }, { name: 'Spam' }],
    ['tags', { name: 'Spam' }, { name: 'Spam' }],
    [
      'services',
      { name: 'Spam', summary: 'x', weeks: 1, price_from: 1, phase: 'Design' },
      { name: 'Spam' },
    ],
    ['messages', { name: 'Spam', email: 'spam@example.com', message: 'x' }, { status: 'Answered' }],
  ] as const
  for (const [table, fields, change] of attempts) {
    const before = await listRecords(page.request, url, table)
    const target = before[0]
    const json = { 'content-type': 'application/json' }

    // Create, edit and delete as a visitor: each is refused
    const created = await fetch(`${url}/api/tables/${table}/records`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ fields }),
    })
    expect([401, 404], `create ${table}`).toContain(created.status)
    const edited = await fetch(`${url}/api/tables/${table}/records/${target?.id}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ fields: change }),
    })
    expect([401, 404], `edit ${table}`).toContain(edited.status)
    const deleted = await fetch(`${url}/api/tables/${table}/records/${target?.id}`, {
      method: 'DELETE',
    })
    expect([401, 404], `delete ${table}`).toContain(deleted.status)

    // And nothing changed
    const after = await listRecords(page.request, url, table)
    expect(after, table).toHaveLength(before.length)
    expect(after.find((r) => r.id === target?.id)?.fields, table).toEqual(target?.fields)
  }
}

/**
 * Guard of the two-step page: opened with no sign-in waiting for its code, it
 * says the sign-in expired and leads back to the template's own sign-in page.
 */
async function expectExpiredTwoStepLeadsToSignIn(browser: Browser, url: string): Promise<void> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    // No password was typed, so no sign-in waits: the page draws its expired state
    await page.goto(`${url}/two-step`)
    const back = page.getByRole('link', { name: 'Back to sign in' })
    await expect(back.first()).toBeVisible()
    // Every way back names the sign-in page the template declares, never /login
    for (const link of await back.all()) {
      await expect(link).toHaveAttribute('href', /^(https?:\/\/[^/]+)?\/sign-in$/)
    }
    // And following it lands there
    await back.first().click()
    await expect(page).toHaveURL(/\/sign-in$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
  } finally {
    await context.close()
  }
}

test.describe('US-TEMPLATE-WEBSITE-009: Roles and access', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MINA)
  })

  test(
    'APP-TEMPLATE-WEBSITE-063: ACC-01 · two roles, admin and editor: the admin deletes a case study, an editor is answered 404 and it stays',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Mina, the admin, and Jonah, an editor
      // WHEN: Mina lists the people, Jonah asks to delete a case study, and Mina deletes one
      // THEN: the roles are admin and editor, Jonah is answered 404, Mina's delete goes through
      await expectAdminAndEditorRoles(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-064: ACC-02 · an editor writes the team, the tags, the services, the messages and draft posts, deletes nothing, and a visitor reads the site but no message',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah, an editor, and a visitor with no session
      // WHEN: Jonah adds, edits and deletes in each table, and the visitor reads each one
      // THEN: each write but the deletes goes through, and the visitor reads all but the messages
      await expectAccessPerTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-065: ACC-03 · on Your account, a member turns two-step sign-in on with her password and is shown the code to scan',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah on /admin/account
      // WHEN: he types his password and turns two-step sign-in on
      // THEN: the QR code, the key and the Verification code field are shown
      await expectTwoStepTurnedOnFromAccount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-086: ACC-02 · an editor writes a post in the Posts sheet: it is filed as a Draft he reads, he can set it Published neither there nor by the API, and the admin publishes it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Jonah, an editor, and Mina, the admin
      // WHEN: Jonah adds a post, opens it in the sheet, asks the API to publish it; then Mina publishes it
      // THEN: a Draft he reads with no Status control, a 404 that leaves it a Draft, then a live page
      await expectEditorDraftsAndAdminPublishes(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-087: ACC-02 · a visitor reads no draft or scheduled post: not in the list, not by its id, not at its address, not its comments',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the pricing page draft and the scheduled accessibility audit, which Jonah reads
      // WHEN: a visitor lists the posts, asks for each by its id, its address and its comments
      // THEN: neither is listed, and each read answers as missing
      await expectNoUnpublishedPostForVisitors(app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-088: ACC-02 · a visitor reads no message and no brief: the list, a message by its id and a brief file all answer as missing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page, browser }) => {
      // GIVEN: a message sent with a PDF brief, which Mina opens
      // WHEN: a visitor asks for the messages, that message and the brief's file
      // THEN: each is refused, the brief as a file that does not exist
      await expectNoMessageNorBriefForVisitors(page, browser, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-089: ACC-02 · a visitor writes no table through the records API: every create, edit and delete is refused and nothing changes',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the six tables of the site
      // WHEN: a visitor with no session creates, edits and deletes a record in each
      // THEN: each request is refused, and Mina reads each table as it was
      await expectVisitorsWriteNoTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-WEBSITE-ACC-REGRESSION: each role does what the template allows it',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page, browser }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-WEBSITE-063: admin and editor', async () => {
        await expectAdminAndEditorRoles(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-064: access per table', async () => {
        await expectAccessPerTable(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-086: the editor drafts, the admin publishes', async () => {
        await expectEditorDraftsAndAdminPublishes(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-088: no message and no brief for a visitor', async () => {
        await expectNoMessageNorBriefForVisitors(page, browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-089: a visitor writes no table', async () => {
        await expectVisitorsWriteNoTable(page, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-065: two-step sign-in from the account page', async () => {
        await expectTwoStepTurnedOnFromAccount(page, url)
      })

      // Guard (no criterion of its own): the expired two-step page leads back to /sign-in
      await test.step('the expired two-step page leads back to the sign-in page', async () => {
        await expectExpiredTwoStepLeadsToSignIn(browser, url)
      })

      await test.step('APP-TEMPLATE-WEBSITE-087: no unpublished post for a visitor', async () => {
        await expectNoUnpublishedPostForVisitors(url)
      })
    }
  )
})
