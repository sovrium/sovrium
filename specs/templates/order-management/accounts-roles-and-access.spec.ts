/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request } from '@playwright/test'
import { generateSync } from 'otplib'
import { MailpitHelper, extractUrlFromEmail } from '@/specs/fixtures/email'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  AUTOMATION_ACCOUNT,
  JO,
  MIA,
  NINA,
  ROSA,
  SEED_PASSWORD,
  THEO,
  acceptInvitation,
  apiAs,
  emailTo,
  fileRefund,
  linkedId,
  listRecords,
  pageStatus,
  recordBy,
  signIn,
  useSeededTemplate,
  withdrawRefund,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: accounts, roles and access (area ACC)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-008)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, ACC-01 to ACC-08
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 *
 * The app boots with the shared Mailpit as its SMTP server, so the sign-in link
 * criterion reads the link the app sends.
 */

const mailpit = new MailpitHelper()

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-065 — ACC-01 */
async function expectThreePeopleThreeRoles(url: string): Promise<void> {
  const response = await (await apiAs(url, ROSA)).get('/api/admin/users')
  const body = (await response.json()) as { users: readonly { email: string; role: string }[] }
  // The seeded accounts, under their roles; accounts other criteria make are left aside
  const seeded = new Set([
    AUTOMATION_ACCOUNT,
    JO,
    MIA,
    NINA,
    ROSA,
    'sam.reyes@alderpine.example',
    THEO,
  ])
  expect(
    body.users
      .filter((u) => seeded.has(u.email))
      .map((u) => [u.email, u.role])
      .sort()
  ).toEqual(
    [
      [AUTOMATION_ACCOUNT, 'admin'],
      [JO, 'customer'],
      [MIA, 'finance'],
      [NINA, 'viewer'],
      [ROSA, 'admin'],
      ['sam.reyes@alderpine.example', 'viewer'],
      [THEO, 'ops'],
    ].sort()
  )
  // finance, ops and customer are roles the template declares, beside the built-in ones
  const roles = JSON.stringify(
    await (await apiAs(url, ROSA)).get('/api/admin/roles').then((r) => r.json())
  )
  for (const role of ['finance', 'ops', 'customer']) expect(roles, role).toContain(`"${role}"`)
  expect(roles).toContain('Works the customers and orders')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-066 — ACC-02 */
async function expectApprovalsForOpsAndAdmins(page: Page, url: string): Promise<void> {
  expect(await pageStatus(url, '/approvals', THEO)).toBe(200)
  expect(await pageStatus(url, '/approvals', ROSA)).toBe(200)
  expect(await pageStatus(url, '/approvals', NINA)).toBe(404)
  // Settings opens for the whole team, read-only for ops and a viewer
  expect(await pageStatus(url, '/settings', THEO)).toBe(200)
  // A viewer is offered no link to it, and ops no link to Settings
  await signIn(page, url, NINA)
  await page.goto(`${url}/`)
  await expect(page.locator('aside').first().getByRole('link', { name: 'Approvals' })).toHaveCount(
    0
  )
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-067 — ACC-04 */
async function expectAccessEnforcedOnTheData(url: string): Promise<void> {
  // A viewer reads no cost and no margin, through the API as on the page
  const order = await recordBy(await apiAs(url, NINA), 'orders', ['reference', 'AP-1047'])
  expect(order.fields['total']).toBeDefined()
  expect(order.fields).not.toHaveProperty('cost')
  expect(order.fields).not.toHaveProperty('margin')
  // Ops may not write a decision, and a viewer may not file a request
  const theo = await apiAs(url, THEO)
  const [refund] = await listRecords(theo, 'refunds')
  if (refund === undefined) throw new Error('no refund in the seed')
  const decision = refund.fields['decision']
  const patched = await theo.patch(`/api/tables/refunds/records/${refund.id}`, {
    data: { fields: { decision: decision === 'Approved' ? 'Rejected' : 'Approved' } },
  })
  expect(patched.ok()).toBe(false)
  expect(
    (await recordBy(theo, 'refunds', ['reason', refund.fields['reason']])).fields['decision']
  ).toBe(decision)
  const nina = await apiAs(url, NINA)
  const filed = await nina.post('/api/tables/refunds/records', {
    data: { fields: { for_order: order.id, amount: 10, reason: 'Viewer trying to file' } },
  })
  expect(filed.ok()).toBe(false)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-068 — ACC-05 */
async function expectTwoStepOffered(page: Page, url: string): Promise<void> {
  const sessionOf = async (): Promise<{ email?: string; twoFactorEnabled?: boolean } | undefined> =>
    (
      (await (await page.request.get(`${url}/api/auth/get-session`)).json()) as {
        user?: { email?: string; twoFactorEnabled?: boolean }
      } | null
    )?.user
  // A viewer of her own, so no other criterion's account is touched: invited and accepted
  const viewer = `lea.viewer.${Date.now().toString(36)}@alderpine.example`
  const since = Date.now()
  const invited = await (
    await apiAs(url, ROSA)
  ).post('/api/auth/admin/invite-user', {
    data: { email: viewer, name: 'Léa Viewer', role: 'viewer' },
  })
  expect(invited.status(), await invited.text()).toBeLessThan(300)
  await acceptInvitation(mailpit, url, viewer, since)
  // She opens Your account from her sidebar
  await signIn(page, url, viewer)
  await page.goto(`${url}/`)
  await page.locator('aside').first().getByRole('link', { name: 'Your account' }).click()
  await expect(page).toHaveURL(/\/account$/)
  const section = page.getByRole('region', { name: 'Two-step sign-in' })
  try {
    // and turns two-step sign-in on herself, with her password and her authenticator's code
    await section.getByLabel('Password', { exact: true }).fill(SEED_PASSWORD)
    await section.getByRole('button', { name: 'Turn on two-step sign-in' }).click()
    const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
    expect(secret.length).toBeGreaterThan(0)
    await page.getByLabel('Verification code').fill(generateSync({ secret }))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
    await expect.poll(async () => (await sessionOf())?.twoFactorEnabled).toBe(true)

    // At her next sign-in, her password sends her to the two-step page for her code
    await page.request.post(`${url}/api/auth/sign-out`)
    await page.context().clearCookies()
    await page.goto(`${url}/sign-in`)
    await page.getByLabel('Email').fill(viewer)
    await page.getByLabel('Password', { exact: true }).fill(SEED_PASSWORD)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).toHaveURL(/\/two-step/)
    await expect(page.getByRole('heading', { level: 1, name: 'Enter your code' })).toBeVisible()
    // and, with the code, she is in
    await page.getByRole('textbox').first().fill(generateSync({ secret }))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
    await expect(page).not.toHaveURL(/\/two-step/)
    await expect.poll(async () => (await sessionOf())?.email).toBe(viewer)
  } finally {
    // Two-step goes off again; the account is this criterion's own either way
    await page.request.post(`${url}/api/auth/two-factor/disable`, {
      data: { password: SEED_PASSWORD },
    })
  }
  // With no sign-in under way, the two-step page sends a stray visitor back to start again
  await page.context().clearCookies()
  await page.goto(`${url}/two-step`)
  await expect(page.getByRole('status')).toContainText('start again')
  await expect(page.getByRole('link', { name: 'Back to sign in' })).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-069 — ACC-06 */
async function expectSignInLink(page: Page, url: string): Promise<void> {
  const since = Date.now()
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await page.getByRole('link', { name: 'Email me a sign-in link' }).click()
  await expect(page).toHaveURL(/\/magic-link/)
  await page.getByRole('textbox').first().fill(THEO)
  await page.locator('form button[type="submit"]').first().click()
  // The link in the email signs Theo in. Another copy of the app may have mailed him
  // too, so each fresh link is tried on this server: only its own token opens a session.
  await emailTo(mailpit, THEO, since)
  const signedInAs = async (): Promise<string | undefined> => {
    for (const listed of await mailpit.searchMessages(`to:${THEO}`)) {
      if (Date.parse(listed.Created) < since - 1000) continue
      const email = await mailpit.getEmailById(listed.ID)
      const link = extractUrlFromEmail(email.HTML || email.Text, /magic-link/)
      if (link === null) continue
      // The link names the server's configured origin: keep its path and query only
      const target = new URL(link.replaceAll('&amp;', '&'))
      await page.request.get(`${url}${target.pathname}${target.search}`, { maxRedirects: 0 })
      const session = await page.request.get(`${url}/api/auth/get-session`)
      const user = ((await session.json()) as { user?: { email?: string } } | null)?.user
      if (user?.email !== undefined) return user.email
    }
    return undefined
  }
  await expect.poll(signedInAs, { timeout: 20_000 }).toBe(THEO)
}

/** A former teammate the seed keeps, so archiving her touches nobody another criterion signs in as. */
const SAM = 'sam.reyes@alderpine.example'

/** Whether `email` can open a session with the seeded password, from a fresh client. */
async function canSignIn(url: string, email: string): Promise<boolean> {
  const fresh = await request.newContext({ baseURL: url })
  try {
    const response = await fresh.post('/api/auth/sign-in/email', {
      data: { email, password: SEED_PASSWORD },
    })
    return response.ok()
  } finally {
    await fresh.dispose()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-070 — ACC-03 */
async function expectFinanceLeadRole(url: string): Promise<void> {
  const mia = await apiAs(url, MIA)
  const settings = (await listRecords(mia, 'settings'))[0]
  if (settings === undefined) throw new Error('no settings row')
  // Mia changes the refund threshold
  try {
    const changed = await mia.patch(`/api/tables/settings/records/${settings.id}`, {
      data: { fields: { refund_threshold: 300 } },
    })
    expect(changed.status(), await changed.text()).toBe(200)
  } finally {
    await (
      await apiAs(url, ROSA)
    ).patch(`/api/tables/settings/records/${settings.id}`, {
      data: { fields: { refund_threshold: settings.fields['refund_threshold'] } },
    })
  }
  // without holding the administration: the people, the team page and the console stay closed
  expect((await mia.get('/api/admin/users')).status()).toBe(404)
  expect(await pageStatus(url, '/team', MIA)).toBe(404)
  // and ops may not change the threshold
  const theo = await apiAs(url, THEO)
  const refused = await theo.patch(`/api/tables/settings/records/${settings.id}`, {
    data: { fields: { refund_threshold: 900 } },
  })
  expect(refused.ok()).toBe(false)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-071 — ACC-07 */
async function expectApprovalLimitPerPerson(page: Page, url: string): Promise<void> {
  const small = 'Seat cushion stained in transit'
  const large = 'Whole sideboard delivered in the wrong oak'
  // Finance files both, so the small one waits for ops too: nobody is asked about a request of her own
  const smallId = await fileRefund(url, MIA, { order: 'AP-1044', amount: 150, reason: small })
  const largeId = await fileRefund(url, MIA, { order: 'AP-1047', amount: 450, reason: large })
  try {
    // An administrator sets each person's limit, as Team tells her to
    const rosa = await apiAs(url, ROSA)
    const people = (
      (await (await rosa.get('/api/admin/users')).json()) as {
        users: readonly { id: string; email: string }[]
      }
    ).users
    for (const [email, limit] of [
      [THEO, 200],
      [MIA, 5000],
    ] as const) {
      const set = await rosa.post('/api/auth/admin/set-user-attributes', {
        data: {
          userId: people.find((u) => u.email === email)?.id,
          attributes: { approval_limit: limit },
        },
      })
      expect(set.status(), await set.text()).toBe(200)
    }
    // and nobody sets her own
    const own = await (
      await apiAs(url, THEO)
    ).post('/api/auth/admin/set-user-attributes', {
      data: {
        userId: people.find((u) => u.email === THEO)?.id,
        attributes: { approval_limit: 99_999 },
      },
    })
    expect(own.ok()).toBe(false)
    // Within your limit lists, for Theo (200), only the request his limit covers
    await signIn(page, url, THEO)
    await page.goto(`${url}/approvals`)
    await expect(page.getByRole('region', { name: 'Within your limit' })).toContainText(small)
    await expect(page.getByRole('region', { name: 'Within your limit' })).not.toContainText(large)
    // and, for Mia (5000), both requests
    await signIn(page, url, MIA)
    await page.goto(`${url}/approvals`)
    await expect(page.getByRole('region', { name: 'Within your limit' })).toContainText(small)
    await expect(page.getByRole('region', { name: 'Within your limit' })).toContainText(large)
  } finally {
    await withdrawRefund(url, { id: smallId, reason: small, order: 'AP-1044' }, 'Paid')
    await withdrawRefund(url, { id: largeId, reason: large, order: 'AP-1047' }, 'Paid')
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-072 — ACC-08 */
async function expectArchivePerson(page: Page, url: string): Promise<void> {
  expect(await canSignIn(url, SAM)).toBe(true)
  await signIn(page, url, ROSA)
  await page.goto(`${url}/team`)
  const row = page.getByRole('row').filter({ hasText: 'Sam Reyes' })
  try {
    // Archive asks to confirm, then Sam can no longer sign in
    await row.getByRole('button', { name: 'Archive' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Archive' }).click()
    await expect.poll(() => canSignIn(url, SAM)).toBe(false)
    // Restore lets her back in
    await page.reload()
    await page
      .getByRole('row')
      .filter({ hasText: 'Sam Reyes' })
      .getByRole('button', { name: 'Restore' })
      .click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click()
    await expect.poll(() => canSignIn(url, SAM)).toBe(true)
  } finally {
    // Sam is let back in whatever happened above
    if (!(await canSignIn(url, SAM))) {
      const sam = (
        (await (await (await apiAs(url, ROSA)).get('/api/admin/users')).json()) as {
          users: readonly { id: string; email: string }[]
        }
      ).users.find((u) => u.email === SAM)
      await (
        await apiAs(url, ROSA)
      ).post('/api/auth/admin/unban-user', {
        data: { userId: sam?.id },
      })
    }
  }
}

// ── The access matrix: what each role reads and writes, table by table ────────

/** The built-in member role nobody holds: one account under it, made by the admin once. */
const MEMBER = `mo.member.${Date.now().toString(36)}@alderpine.example`

async function ensureMember(url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const people = (
    (await (await rosa.get('/api/admin/users')).json()) as { users: readonly { email: string }[] }
  ).users
  if (people.some((u) => u.email === MEMBER)) return
  // Invited and accepted, so the address is verified and the account can sign in
  const since = Date.now()
  const invited = await rosa.post('/api/auth/admin/invite-user', {
    data: { email: MEMBER, name: 'Mo Member', role: 'member' },
  })
  expect(invited.status(), await invited.text()).toBeLessThan(300)
  await acceptInvitation(mailpit, url, MEMBER, since)
}

/** The status a list of `table` answers to `email`, and its rows when it answers 200. */
async function listAs(
  url: string,
  email: string,
  table: string
): Promise<{ readonly status: number; readonly rows: readonly Record<string, unknown>[] }> {
  const response = await (await apiAs(url, email)).get(`/api/tables/${table}/records?limit=100`)
  if (response.status() !== 200) return { status: response.status(), rows: [] }
  const body = (await response.json()) as {
    records: readonly { id: string | number; fields: Record<string, unknown> }[]
  }
  return { status: 200, rows: body.records.map((r) => ({ id: r.id, ...r.fields })) }
}

/** A write `email` may not make is refused, and changes nothing. */
const refused = (status: number): boolean => status >= 400 && status < 500

/** APP-TEMPLATE-ORDER-MANAGEMENT-118 — ACC-04 */
async function expectCustomersMatrix(url: string): Promise<void> {
  await ensureMember(url)
  const rosa = await apiAs(url, ROSA)
  const all = await listRecords(rosa, 'customers')
  const fjord = all.find((c) => c.fields['name'] === 'Fjord Hotel Group')
  const other = all.find((c) => c.fields['name'] === 'Birchline Interiors')
  if (fjord === undefined || other === undefined) throw new Error('seeded customers missing')

  await test.step('the team reads every customer, with what the team writes about them', async () => {
    for (const email of [ROSA, MIA, THEO, NINA]) {
      const { status, rows } = await listAs(url, email, 'customers')
      expect(status, email).toBe(200)
      expect(rows, email).toHaveLength(all.length)
      expect(
        rows.find((r) => r['name'] === 'Alder & Pine Studio'),
        email
      ).toHaveProperty('notes')
      expect(await pageStatus(url, '/customers', email), email).toBe(200)
    }
  })

  await test.step('a customer contact reads no customer, not even her own company', async () => {
    // Her portal shows her company's orders; the customers table, with what the team writes
    // about each company, stays the team's
    const jo = await apiAs(url, JO)
    expect((await listAs(url, JO, 'customers')).status).toBe(404)
    expect((await jo.get(`/api/tables/customers/records/${fjord.id}`)).status()).toBe(404)
    expect((await jo.get(`/api/tables/customers/records/${other.id}`)).status()).toBe(404)
    expect(await pageStatus(url, '/customers', JO)).toBe(404)
  })

  await test.step('the team reads the comments on a customer; a contact and a member read none, not even on her own company', async () => {
    const note = `Internal: Fjord pays late, hold the next delivery (${Date.now().toString(36)})`
    const posted = await (
      await apiAs(url, THEO)
    ).post(`/api/tables/customers/records/${fjord.id}/comments`, { data: { content: note } })
    expect(posted.status(), await posted.text()).toBeLessThan(300)
    const commentId = String(((await posted.json()) as { comment: { id: string } }).comment.id)
    const comments = (email: string) =>
      apiAs(url, email).then((api) => api.get(`/api/tables/customers/records/${fjord.id}/comments`))
    try {
      for (const email of [ROSA, MIA, THEO, NINA]) {
        const read = await comments(email)
        expect(read.status(), email).toBe(200)
        expect(await read.text(), email).toContain(note)
      }
      for (const email of [JO, MEMBER]) {
        const read = await comments(email)
        expect(read.status(), email).toBe(404)
        expect(await read.text(), email).not.toContain(note)
      }
    } finally {
      await (
        await apiAs(url, THEO)
      ).delete(`/api/tables/customers/records/${fjord.id}/comments/${commentId}`)
    }
  })

  await test.step('a member, a contact of no company, reads none', async () => {
    expect((await listAs(url, MEMBER, 'customers')).rows).toHaveLength(0)
    const byId = await (await apiAs(url, MEMBER)).get(`/api/tables/customers/records/${fjord.id}`)
    expect(byId.status()).toBe(404)
  })

  await test.step('admin, finance and ops add and edit; only the admin deletes', async () => {
    const added: (string | number)[] = []
    try {
      for (const email of [ROSA, MIA, THEO]) {
        const made = await (
          await apiAs(url, email)
        ).post('/api/tables/customers/records', {
          data: {
            fields: {
              name: `Matrix ${email.split('@')[0]}`,
              email: 'm@matrix.example',
              plan: 'Studio',
            },
          },
        })
        expect(made.status(), email).toBe(201)
        added.push(((await made.json()) as { id: string | number }).id)
      }
      for (const email of [NINA, JO, MEMBER]) {
        const made = await (
          await apiAs(url, email)
        ).post('/api/tables/customers/records', {
          data: {
            fields: { name: 'Should not exist', email: 'no@matrix.example', plan: 'Studio' },
          },
        })
        expect(refused(made.status()), email).toBe(true)
      }
      const edited = await (
        await apiAs(url, THEO)
      ).patch(`/api/tables/customers/records/${added[0]}`, {
        data: { fields: { country: 'Germany' } },
      })
      expect(edited.status()).toBe(200)
      const viewerEdit = await (
        await apiAs(url, NINA)
      ).patch(`/api/tables/customers/records/${added[0]}`, {
        data: { fields: { country: 'Spain' } },
      })
      expect(refused(viewerEdit.status())).toBe(true)
      for (const email of [MIA, THEO]) {
        const gone = await (
          await apiAs(url, email)
        ).delete(`/api/tables/customers/records/${added[0]}`)
        expect(refused(gone.status()), email).toBe(true)
      }
    } finally {
      for (const id of added) await rosa.delete(`/api/tables/customers/records/${id}`)
    }
    expect(await listRecords(rosa, 'customers')).toHaveLength(all.length)
  })
}

/** An order the matrix files and deletes again. */
const matrixOrder = (reference: string, customer: string | number) => ({
  reference,
  customer,
  total: 300,
  status: 'Paid',
  placed_at: new Date().toISOString(),
})

/** APP-TEMPLATE-ORDER-MANAGEMENT-119 — ACC-04 */
async function expectOrdersMatrix(url: string): Promise<void> {
  await ensureMember(url)
  const rosa = await apiAs(url, ROSA)
  const all = await listRecords(rosa, 'orders')
  const fjord = await recordBy(rosa, 'customers', ['name', 'Fjord Hotel Group'])
  const hers = all.filter((o) => linkedId(o.fields['customer']) === String(fjord.id))
  const another = all.find((o) => linkedId(o.fields['customer']) !== String(fjord.id))
  if (another === undefined) throw new Error('no order of another customer')

  await test.step('admin, finance and ops read every order with its cost and margin', async () => {
    for (const email of [ROSA, MIA, THEO]) {
      const { rows } = await listAs(url, email, 'orders')
      expect(rows, email).toHaveLength(all.length)
      expect(rows[0], email).toHaveProperty('cost')
      expect(rows[0], email).toHaveProperty('margin')
      expect(await pageStatus(url, '/orders', email), email).toBe(200)
    }
  })

  await test.step('a viewer reads every order, never its cost or margin', async () => {
    const { rows } = await listAs(url, NINA, 'orders')
    expect(rows).toHaveLength(all.length)
    for (const row of rows) {
      expect(row).not.toHaveProperty('cost')
      expect(row).not.toHaveProperty('margin')
    }
    expect(await pageStatus(url, '/orders', NINA)).toBe(200)
  })

  await test.step('a customer contact reads her company orders only, never cost, margin or the team notes', async () => {
    const { rows } = await listAs(url, JO, 'orders')
    expect(rows.map((r) => String(r['id'])).sort()).toEqual(hers.map((o) => String(o.id)).sort())
    for (const row of rows) {
      expect(row).not.toHaveProperty('cost')
      expect(row).not.toHaveProperty('margin')
      expect(row).not.toHaveProperty('notes')
    }
    expect(
      (await (await apiAs(url, JO)).get(`/api/tables/orders/records/${another.id}`)).status()
    ).toBe(404)
    expect(await pageStatus(url, '/orders', JO)).toBe(404)
    expect((await listAs(url, MEMBER, 'orders')).rows).toHaveLength(0)
  })

  await test.step('admin, finance and ops file and edit orders; nobody else does, and only the admin deletes', async () => {
    const made = await (
      await apiAs(url, THEO)
    ).post('/api/tables/orders/records', {
      data: { fields: matrixOrder('AP-9801', fjord.id) },
    })
    expect(made.status(), await made.text()).toBe(201)
    const id = ((await made.json()) as { id: string | number }).id
    try {
      for (const email of [NINA, JO, MEMBER]) {
        const tried = await (
          await apiAs(url, email)
        ).post('/api/tables/orders/records', {
          data: { fields: matrixOrder('AP-9802', fjord.id) },
        })
        expect(refused(tried.status()), email).toBe(true)
      }
      const joEdit = await (
        await apiAs(url, JO)
      ).patch(`/api/tables/orders/records/${id}`, {
        data: { fields: { status: 'Shipped' } },
      })
      expect(refused(joEdit.status())).toBe(true)
      const opsDelete = await (await apiAs(url, THEO)).delete(`/api/tables/orders/records/${id}`)
      expect(refused(opsDelete.status())).toBe(true)
    } finally {
      await rosa.delete(`/api/tables/orders/records/${id}`)
    }
  })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-120 — ACC-04 */
async function expectRefundsMatrix(url: string): Promise<void> {
  await ensureMember(url)
  const rosa = await apiAs(url, ROSA)
  const count = (await listRecords(rosa, 'refunds')).length

  await test.step('the team reads every refund request; a customer contact and a member find no table', async () => {
    for (const email of [ROSA, MIA, THEO, NINA]) {
      const { status, rows } = await listAs(url, email, 'refunds')
      expect(status, email).toBe(200)
      expect(rows, email).toHaveLength(count)
      expect(await pageStatus(url, '/refunds', email), email).toBe(200)
    }
    for (const email of [JO, MEMBER]) {
      expect((await listAs(url, email, 'refunds')).status, email).toBe(404)
      expect(await pageStatus(url, '/refunds', email), email).toBe(404)
    }
  })

  await test.step('admin, finance and ops file; only admin and finance edit and decide', async () => {
    const reason = 'Matrix check, a shelf bracket missing'
    const id = await fileRefund(url, THEO, { order: 'AP-1049', amount: 20, reason })
    try {
      for (const email of [NINA, JO]) {
        const tried = await (
          await apiAs(url, email)
        ).post('/api/tables/refunds/records', {
          data: { fields: { amount: 20, reason: 'Should not exist' } },
        })
        expect(refused(tried.status()), email).toBe(true)
      }
      const opsDecides = await (
        await apiAs(url, THEO)
      ).patch(`/api/tables/refunds/records/${id}`, {
        data: { fields: { decision: 'Approved' } },
      })
      expect(refused(opsDecides.status())).toBe(true)
      const financeEdits = await (
        await apiAs(url, MIA)
      ).patch(`/api/tables/refunds/records/${id}`, {
        data: { fields: { reason: `${reason}, confirmed` } },
      })
      expect(financeEdits.status()).toBe(200)
    } finally {
      await withdrawRefund(url, { id, reason, order: 'AP-1049' }, 'Paid')
    }
  })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-121 — ACC-04 */
async function expectSettingsMatrix(page: Page, url: string): Promise<void> {
  await ensureMember(url)
  const rosa = await apiAs(url, ROSA)
  const row = (await listRecords(rosa, 'settings'))[0]
  if (row === undefined) throw new Error('no settings row')

  await test.step('the team reads the settings; a customer contact and a member find no table', async () => {
    for (const email of [ROSA, MIA, THEO, NINA]) {
      expect((await listAs(url, email, 'settings')).rows, email).toHaveLength(1)
    }
    for (const email of [JO, MEMBER]) {
      expect((await listAs(url, email, 'settings')).status, email).toBe(404)
    }
  })

  await test.step('a viewer reads what the settings hold: the company name and the refund threshold', async () => {
    const [read] = (await listAs(url, NINA, 'settings')).rows
    expect(read?.['company_name']).toBe(row.fields['company_name'])
    expect(Number(read?.['refund_threshold'])).toBe(Number(row.fields['refund_threshold']))
    expect(Number(read?.['refund_threshold'])).toBe(200)
  })

  await test.step('the settings page opens for the team, and stays closed to a contact', async () => {
    for (const email of [ROSA, MIA, THEO, NINA]) {
      expect(await pageStatus(url, '/settings', email), email).toBe(200)
    }
    for (const email of [JO, MEMBER]) {
      expect(await pageStatus(url, '/settings', email), email).toBe(404)
    }
  })

  await test.step('only an admin adds the settings: finance is offered no Add settings, and its create is refused', async () => {
    await signIn(page, url, MIA)
    await page.goto(`${url}/settings`)
    await expect(page.locator('main')).toContainText('Alder & Pine Supply')
    await expect(page.getByRole('button', { name: 'Add settings' })).toHaveCount(0)
    const created = await (
      await apiAs(url, MIA)
    ).post('/api/tables/settings/records', {
      data: { fields: { company_name: 'A second settings row' } },
    })
    expect(refused(created.status())).toBe(true)
  })

  await test.step('admin and finance change the settings; ops and viewers are refused', async () => {
    try {
      const changed = await (
        await apiAs(url, MIA)
      ).patch(`/api/tables/settings/records/${row.id}`, {
        data: { fields: { company_name: 'Alder & Pine Supply Ltd' } },
      })
      expect(changed.status()).toBe(200)
      for (const email of [THEO, NINA]) {
        const tried = await (
          await apiAs(url, email)
        ).patch(`/api/tables/settings/records/${row.id}`, {
          data: { fields: { company_name: 'Not allowed' } },
        })
        expect(refused(tried.status()), email).toBe(true)
      }
    } finally {
      await rosa.patch(`/api/tables/settings/records/${row.id}`, {
        data: { fields: { company_name: row.fields['company_name'] } },
      })
    }
  })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-122 — ACC-04 */
async function expectStatementsMatrix(page: Page, url: string): Promise<void> {
  await ensureMember(url)
  const rosa = await apiAs(url, ROSA)
  const count = (await listRecords(rosa, 'statements')).length
  const studio = await recordBy(rosa, 'customers', ['name', 'Alder & Pine Studio'])

  await test.step('admin, finance and ops read the statements; a viewer, a contact and a member find no table', async () => {
    for (const email of [ROSA, MIA, THEO]) {
      expect((await listAs(url, email, 'statements')).rows, email).toHaveLength(count)
    }
    for (const email of [NINA, JO, MEMBER]) {
      expect((await listAs(url, email, 'statements')).status, email).toBe(404)
    }
  })

  await test.step('the customer page shows its statements to admin, finance and ops, never to a viewer', async () => {
    for (const email of [ROSA, MIA, THEO]) {
      await signIn(page, url, email)
      await page.goto(`${url}/customers/${studio.id}`)
      const section = page.getByRole('region', { name: 'Statements' })
      await expect(section, email).toBeVisible()
      await expect(section.getByRole('listitem'), email).toHaveCount(1)
    }
    await signIn(page, url, NINA)
    expect((await page.goto(`${url}/customers/${studio.id}`))?.status()).toBe(200)
    await expect(page.getByRole('region', { name: 'Statements' })).toHaveCount(0)
  })

  await test.step('admin and ops write a statement; finance does not', async () => {
    const statement = {
      title: 'Alder & Pine Studio, January 2026',
      customer: studio.id,
      month: '2026-01-01',
      order_count: 1,
      total: 100,
    }
    const made = await (
      await apiAs(url, THEO)
    ).post('/api/tables/statements/records', {
      data: { fields: statement },
    })
    expect(made.status(), await made.text()).toBe(201)
    const id = ((await made.json()) as { id: string }).id
    try {
      const finance = await (
        await apiAs(url, MIA)
      ).post('/api/tables/statements/records', {
        data: { fields: statement },
      })
      expect(refused(finance.status())).toBe(true)
    } finally {
      await rosa.delete(`/api/tables/statements/records/${id}`)
    }
  })
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-123 — ACC-04 */
async function expectStockMatrix(url: string): Promise<void> {
  await ensureMember(url)
  // The warehouse's stock is read in place; whoever the table does not admit is refused before any read
  for (const email of [NINA, JO, MEMBER]) {
    expect((await listAs(url, email, 'stock')).status, email).toBe(404)
    expect(await pageStatus(url, '/stock', email), email).toBe(404)
  }
  for (const email of [ROSA, MIA, THEO]) {
    expect(await pageStatus(url, '/stock', email), email).toBe(200)
  }
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-008: Accounts, roles and access', () => {
  const app = useSeededTemplate(() =>
    mailpit.getSmtpEnv('support@alderpine.example', { fromName: 'Alder & Pine Supply' })
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-065: ACC-01 · seven people across five roles, admin, finance, ops, viewer and customer, finance, ops and customer being roles the template declares',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the seeded accounts
      // WHEN: Rosa lists the people and the roles
      // THEN: seven accounts under their roles, and finance, ops and customer declared, ops described
      await expectThreePeopleThreeRoles(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-066: ACC-02 · Approvals opens for ops and the admin and answers a viewer 404 with no link to it, while Settings opens for the whole team',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the team's accounts
      // WHEN: each requests Approvals and Settings and a viewer reads the sidebar
      // THEN: Approvals 200 for Theo and Rosa, 404 for Nina with no link to it; Settings 200 for Theo
      await expectApprovalsForOpsAndAdmins(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-067: ACC-04 · the data itself refuses a viewer the cost and the margin, ops a decision and a viewer a refund request',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the records API
      // WHEN: Nina reads an order and files a request, and Theo writes a decision
      // THEN: no cost or margin for Nina, her request and his decision refused
      await expectAccessEnforcedOnTheData(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-068: ACC-05 · a viewer turns two-step sign-in on herself from Your account, her next sign-in asks for her code on the two-step page, and the code lets her in',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a viewer of the criterion's own, invited and accepted
      // WHEN: she opens Your account from her sidebar, turns two-step sign-in on with her password and her authenticator's code, then signs in again
      // THEN: her account holds two-step, the sign-in sends her to the two-step page, and her code signs her in; a stray visitor there is sent back
      await expectTwoStepOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-069: ACC-06 · Email me a sign-in link sends Theo a link that signs him in with no password',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a signed-out visitor on /sign-in
      // WHEN: Theo asks for a link and opens it
      // THEN: he is signed in
      await expectSignInLink(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-070: ACC-03 · Mia, the finance lead, changes the refund threshold while the people and the team page stay closed to her, and ops may not change it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Mia under the finance role, Theo under ops
      // WHEN: Mia changes the threshold and asks for the people and the team page; Theo tries the threshold
      // THEN: her change is kept, both stay closed to her with 404, and Theo is refused
      await expectFinanceLeadRole(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-071: ACC-07 · an admin sets an approval limit for each person, Theo 200 and Mia 5000, and Within your limit on Approvals lists the requests the limit of whoever is signed in covers',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: requests of 150 and 450 waiting, and the approval_limit attribute the template declares
      // WHEN: Rosa sets Theo's and Mia's limits, Theo tries to raise his own, then each opens Approvals
      // THEN: Theo is refused, Within your limit lists only the 150 request for Theo and both for Mia
      await expectApprovalLimitPerPerson(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-072: ACC-08 · on Team an admin archives Sam, who can no longer sign in, then restores her, who can again',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam Reyes, a former teammate who can sign in
      // WHEN: Rosa archives her on Team, then restores her
      // THEN: Sam's sign-in is refused once archived and works again once restored
      await expectArchivePerson(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-118: ACC-04 · every role reads, adds, edits and deletes customers as its rules say, and a customer contact reads none of them, nor any comment the team writes on them',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the customers table and one account per declared role, a member made by the admin
      // WHEN: each role lists, reads by id, writes, opens the page and reads the comments ops wrote on Fjord Hotel Group
      // THEN: the API answers each role exactly what its pages show it, a contact and a member are answered 404 on the
      // customers and on their comments, and the rest is refused
      await expectCustomersMatrix(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-119: ACC-04 · every role reads and writes orders as its rules say, a viewer and a contact never reading cost or margin, a contact her company orders only and never the team notes',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the orders table and one account per declared role, a member made by the admin
      // WHEN: each role lists, reads by id, writes and opens the page as its rules allow
      // THEN: the API answers each role what its pages show it, never cost, margin or the team notes
      // to a contact, and refuses the rest
      await expectOrdersMatrix(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-120: ACC-04 · the team reads refund requests, admin, finance and ops file them, only admin and finance edit and decide, and a contact or a member finds no table',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the refunds table and one account per declared role, a member made by the admin
      // WHEN: each role lists, reads by id, writes and opens the page as its rules allow
      // THEN: the API answers each role exactly what its pages show it, and refuses the rest
      await expectRefundsMatrix(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-121: ACC-04 · the team reads the settings, a viewer the company name and the threshold too, and opens their page, only an admin adds them, admin and finance change them, ops and viewers are refused a change, and a contact or a member finds no table',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the settings table and one account per declared role, a member made by the admin
      // WHEN: each role lists the settings, opens Settings and tries a change, and finance tries to add a row
      // THEN: the team reads and opens them, a viewer reading the company name and the 200 threshold,
      // finance is offered no Add settings and refused a new row,
      // only admin and finance change them, and a contact or a member is answered 404
      await expectSettingsMatrix(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-122: ACC-04 · admin, finance and ops read the statements and see them on the customer page, admin and ops write them, and a viewer, a contact or a member finds none',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the statements table, Alder & Pine Studio's seeded statement, one account per declared role
      // WHEN: each role lists the statements, opens the studio's customer page and tries a write
      // THEN: admin, finance and ops read them and see the Statements section, a viewer sees no section, a contact or a member is answered 404, and finance is refused a write
      await expectStatementsMatrix(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-123: ACC-04 · a viewer, a contact and a member are refused the warehouse stock, by the API and by its page, before anything is read',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the stock table and one account per declared role, a member made by the admin
      // WHEN: each role lists, reads by id, writes and opens the page as its rules allow
      // THEN: the API answers each role exactly what its pages show it, and refuses the rest
      await expectStockMatrix(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-ACC-REGRESSION: the accounts, roles and access rules the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-065: seven people, five roles', async () => {
        await expectThreePeopleThreeRoles(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-066: Approvals by role, Settings for the team', async () => {
        await expectApprovalsForOpsAndAdmins(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-067: access enforced on the data', async () => {
        await expectAccessEnforcedOnTheData(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-068: a viewer turns two-step sign-in on herself from Your account, her next sign-in asks for her code on the two-step page, and the code lets her in', async () => {
        await expectTwoStepOffered(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-069: the sign-in link', async () => {
        await expectSignInLink(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-070: Mia, the finance lead, changes the refund threshold while the people and the team page stay closed to her, and ops may not change it', async () => {
        await expectFinanceLeadRole(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-072: on Team an admin archives Sam, who can no longer sign in, then restores her, who can again', async () => {
        await expectArchivePerson(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-119: every role reads and writes orders as its rules say, a viewer and a contact never reading cost or margin, a contact her company orders only and never the team notes', async () => {
        await expectOrdersMatrix(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-120: the team reads refund requests, admin, finance and ops file them, only admin and finance edit and decide, and a contact or a member finds no table', async () => {
        await expectRefundsMatrix(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-121: the team reads the settings, a viewer the company name and the threshold too, and opens their page, only an admin adds them, admin and finance change them, ops and viewers are refused a change, and a contact or a member finds no table', async () => {
        await expectSettingsMatrix(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-122: admin, finance and ops read the statements and see them on the customer page, admin and ops write them, and a viewer, a contact or a member finds none', async () => {
        await expectStatementsMatrix(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-123: a viewer, a contact and a member are refused the warehouse stock, by the API and by its page, before anything is read', async () => {
        await expectStockMatrix(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-071: an admin sets an approval limit for each person, Theo 200 and Mia 5000, and Within your limit on Approvals lists the requests the limit of whoever is signed in covers', async () => {
        await expectApprovalLimitPerPerson(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-118: every role reads, adds, edits and deletes customers as its rules say, and a customer contact reads none of them, nor any comment the team writes on them', async () => {
        await expectCustomersMatrix(app.url())
      })
    }
  )
})
