/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import {
  NADIA,
  TOM,
  apiAs,
  recordBy,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './harbourline'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the expenses template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/expenses/stories.md (US-TEMPLATE-EXPENSES-010)
 * Rows: docs/user-stories/template-apps/expenses/stories.md, ADM-01 to ADM-09
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

const PEOPLE = [
  ['ines.marchal@harbourline.example', 'member'],
  ['nadia.okafor@harbourline.example', 'admin'],
  ['tom.berger@harbourline.example', 'member'],
] as const

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EXPENSES-059 — ADM-01 */
async function expectConsoleListsThePeople(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/_admin/users`)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
  for (const [email] of PEOPLE) await expect(page.getByText(email).first()).toBeVisible()
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.map((u) => [u.email, u.role]).sort()).toEqual(PEOPLE.map((p) => [...p]))
  const tom = await apiAs(url, TOM)
  try {
    expect((await tom.get('/api/admin/users')).status()).toBe(404)
  } finally {
    await tom.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-060 — ADM-03 */
async function expectActivityNamesWhoChanged(page: Page, url: string): Promise<void> {
  const tom = await apiAs(url, TOM)
  const bureau = await recordBy(tom, url, 'expenses', ['merchant', 'Bureau Plus'])
  try {
    expect(
      (
        await tom.patch(`/api/tables/expenses/records/${bureau.id}`, {
          data: { fields: { notes: 'Paper for the client workshop' } },
        })
      ).status()
    ).toBe(200)
  } finally {
    await tom.patch(`/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { notes: null } },
    })
    await tom.dispose()
  }
  await expect
    .poll(async () => {
      const body = (await (
        await page.request.get(`${url}/api/activity?tableName=expenses&action=update&pageSize=100`)
      ).json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(bureau.id) && a.user?.name === 'Tom Berger'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-EXPENSES-061 — ADM-06 */
async function expectDataStaysInItsDirectory(
  page: Page,
  url: string,
  dataDir: string
): Promise<void> {
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  expect(
    (await recordBy(page.request, url, 'budgets', ['category', 'Travel'])).fields['monthly_budget']
  ).toBe(600)
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('DATABASE_URL=')
  expect(env).toContain('STORAGE_PROVIDER=')
}

/** The company identity provider's client, as an operator sets it in the environment. */
const COMPANY_SSO = {
  COMPANY_SSO_CLIENT_ID: 'harbourline-sheets',
  COMPANY_SSO_CLIENT_SECRET: 'company-sso-client-secret-for-the-spec-only',
}

/** APP-TEMPLATE-EXPENSES-062 — ADM-02 */
async function expectCompanySignIn(page: Page, url: string): Promise<void> {
  // The scaffold names the two variables the company provider reads
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('COMPANY_SSO_CLIENT_ID=')
  expect(env).toContain('COMPANY_SSO_CLIENT_SECRET=')
  // With them set, the sign-in page offers the company account beside the password
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(
    page.getByRole('button', { name: 'Sign in with your company account', exact: true })
  ).toBeVisible()
  await expect(page.locator('input[type="password"]').first()).toBeVisible()
}

/** APP-TEMPLATE-EXPENSES-063 — ADM-04 */
async function expectRetentionDeclared(): Promise<void> {
  // The expenses are kept ten years from their date, what the accountant needs, then removed
  const expenses = await scaffoldFile('config/tables/expenses.yaml')
  expect(expenses).toMatch(/^retention:\n\s+field: date\n\s+days: 365[0-3]\s*$/m)
}

/** APP-TEMPLATE-EXPENSES-064 — ADM-07 */
async function expectKeyOutsideTheServerExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('SOVRIUM_ENCRYPTION_KEY')
  expect(notes).toMatch(/secret manager|outside the server/i)
}

/** APP-TEMPLATE-EXPENSES-076 — ADM-08 */
async function expectAdminsOnTheOfficeNetwork(url: string): Promise<void> {
  // Nadia, an admin, signs in; her session is then used from two addresses
  const admin = await apiAs(url, NADIA)
  try {
    const fromAddress = (address: string) =>
      admin.get('/api/admin/users', { headers: { 'x-forwarded-for': address } })
    // From the office network her session reads the users
    expect((await fromAddress('10.20.4.8')).status()).toBe(200)
    // From any other address it counts for nothing: the answer is the one a request with no session gets
    const outside = (await fromAddress('198.51.100.7')).status()
    const noSession = await fetch(`${url}/api/admin/users`, {
      headers: { 'x-forwarded-for': '198.51.100.7' },
    })
    expect(outside).not.toBe(200)
    expect(outside).toBe(noSession.status)
  } finally {
    await admin.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-076 — ADM-08, with OFFICE_NETWORKS unset */
async function expectNothingRestrictedWithoutOfficeNetworks(url: string): Promise<void> {
  // A fresh copy with no OFFICE_NETWORKS locks nobody out: the admin reads the users from anywhere
  const admin = await apiAs(url, NADIA)
  try {
    const anywhere = await admin.get('/api/admin/users', {
      headers: { 'x-forwarded-for': '198.51.100.7' },
    })
    expect(anywhere.status()).toBe(200)
  } finally {
    await admin.dispose()
  }
}

/** APP-TEMPLATE-EXPENSES-078 — ADM-05 */
async function expectCardNumberRefusedInTheNotes(url: string): Promise<void> {
  const tom = await apiAs(url, TOM)
  try {
    const bureau = await recordBy(tom, url, 'expenses', ['merchant', 'Bureau Plus'])
    // A card number typed in the notes is refused, naming the field and never the number
    const refused = await tom.patch(`/api/tables/expenses/records/${bureau.id}`, {
      data: { fields: { notes: 'Paid with the studio card 4242 4242 4242 4242' } },
    })
    expect(refused.status()).toBe(400)
    const body = await refused.text()
    expect(body).toContain('DATA_PROTECTION_BLOCKED')
    expect(body).toContain('notes')
    expect(body).not.toContain('4242')
    // Nothing was stored: the notes are what they were
    expect(
      (await recordBy(tom, url, 'expenses', ['merchant', 'Bureau Plus'])).fields['notes']
    ).toBe(bureau.fields['notes'])
  } finally {
    await tom.dispose()
  }
}

test.describe('US-TEMPLATE-EXPENSES-010: Administration', () => {
  // The company provider is drawn only once its client is set, which the server reads at boot
  const app = useSeededTemplate(COMPANY_SSO)

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), NADIA)
  })

  test(
    'APP-TEMPLATE-EXPENSES-059: ADM-01 · the admin finds the three people and their roles in the console, which a member cannot open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Nadia, the admin, and Tom, a member
      // WHEN: Nadia opens the console's users, and Tom asks for them
      // THEN: the three accounts with their roles, and Tom gets a 404
      await expectConsoleListsThePeople(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-060: ADM-03 · the activity log tells the admin who changed which expense',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Tom and his Bureau Plus expense
      // WHEN: he changes its notes and Nadia reads the activity log
      // THEN: an update of that expense is listed in Tom's name
      await expectActivityNamesWhoChanged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-061: ADM-06 · the records live in the database and directory the host chose, and the scaffold says how to choose them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on a data directory of its own
      // WHEN: Nadia reads a budget line, and the scaffold's .env.example is read
      // THEN: the database file is there, and .env.example names the database and the storage
      await expectDataStaysInItsDirectory(page, app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-063: ADM-04 · the template keeps each expense ten years from its date, the time the accountant needs, then removes it',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, where expenses declare a retention of ten years counted from their date
      // WHEN: its config/tables/expenses.yaml is read
      // THEN: the retention names the date field and between 3650 and 3653 days
      await expectRetentionDeclared()
    }
  )

  test.fixme(
    'APP-TEMPLATE-EXPENSES-064: ADM-07 · the template tells, in the scaffold notes, how to keep SOVRIUM_ENCRYPTION_KEY outside the server',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the key note
      // WHEN: its notes are read
      // THEN: it names the key and where to keep it
      await expectKeyOutsideTheServerExplained()
    }
  )

  test(
    "APP-TEMPLATE-EXPENSES-078: ADM-05 · the template refuses a card number typed in an expense's notes, naming the Notes field and never the number, and stores nothing",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where the expenses declare a block rule for card numbers on the notes
      // WHEN: Tom types a card number in his Bureau Plus expense's notes
      // THEN: the write is refused naming the notes, the number is not echoed, and the notes are unchanged
      await expectCardNumberRefusedInTheNotes(app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-062: ADM-02 · the template declares the company identity provider, so once the operator sets its client the sign-in page offers the company account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth.sso declares an OIDC provider whose client is read from COMPANY_SSO_CLIENT_ID and COMPANY_SSO_CLIENT_SECRET
      // WHEN: the scaffold's environment notes and the sign-in page are read, the client set
      // THEN: both variables are named, and the page offers Sign in with your company account beside the password
      await expectCompanySignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EXPENSES-ADM-REGRESSION: the console, the activity log and the place the data lives',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EXPENSES-063: the template keeps each expense ten years from its date, the time the', async () => {
        await expectRetentionDeclared()
      })

      await test.step('APP-TEMPLATE-EXPENSES-078: the template refuses a card number typed in an expense’s notes, naming', async () => {
        await expectCardNumberRefusedInTheNotes(url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-059: the people in the console', async () => {
        await expectConsoleListsThePeople(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-060: who changed which expense', async () => {
        await expectActivityNamesWhoChanged(page, url)
      })

      await test.step('APP-TEMPLATE-EXPENSES-061: where the data lives', async () => {
        await expectDataStaysInItsDirectory(page, url, app.dataDir())
      })

      // Last: it signs Nadia out to read the sign-in page
      await test.step('APP-TEMPLATE-EXPENSES-062: the company account on the sign-in page', async () => {
        await expectCompanySignIn(page, url)
      })
      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EXPENSES-064 (076 boots copies of its own and stays RED until the engine reads its range from a variable)
    }
  )
})

test.describe('US-TEMPLATE-EXPENSES-010: Administration, behind the office network', () => {
  // The criterion replays requests from other addresses, so both copies believe one proxy hop:
  // one with the office networks set in the environment, one without
  const office = useSeededTemplate({ TRUSTED_PROXY_HOPS: '1', OFFICE_NETWORKS: '10.20.0.0/16' })
  const open = useSeededTemplate({ TRUSTED_PROXY_HOPS: '1' })

  test.fixme(
    'APP-TEMPLATE-EXPENSES-076: ADM-08 · with OFFICE_NETWORKS set in the environment, the template keeps admin sessions to those networks and this machine, and from any other address an admin request is answered as one with no session; with OFFICE_NETWORKS unset nothing is restricted',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // RED on a missing capability: `auth.networkAccess[].allow` reads no variable, so no rule can be
      // off while OFFICE_NETWORKS is unset, and a literal rule would lock a fresh copy's admin out
      // GIVEN: the template, once its admin rule allows $env.OFFICE_NETWORKS, 127.0.0.1 and ::1, off while the variable is unset
      // WHEN: Nadia reads the users with her session, from the office and from elsewhere, on a copy with and a copy without OFFICE_NETWORKS
      // THEN: with it, the office read answers 200 and the other one as a request with no session; without it, both answer 200
      await expectAdminsOnTheOfficeNetwork(office.url())
      await expectNothingRestrictedWithoutOfficeNetworks(open.url())
    }
  )
})
