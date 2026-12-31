/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { selfSignedCertificatePem } from '@/specs/fixtures/sso-saml-idp'
import {
  LENA,
  SAM,
  SEED_PASSWORD,
  apiAs,
  recordBy,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-010)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, ADM-01 to ADM-09
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-089 — ADM-01 */
async function expectConsoleListsThePeople(page: Page, url: string): Promise<void> {
  // The admin opens the console and finds both people with their roles
  await page.goto(`${url}/_admin/users`)
  await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
  await expect(page.getByText(SAM).first()).toBeVisible()
  await expect(page.getByText(LENA).first()).toBeVisible()

  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { email: string; role: string }[]
  }
  expect(users.users.map((u) => [u.email, u.role]).sort()).toEqual([
    [LENA, 'member'],
    [SAM, 'admin'],
  ])

  // A member is kept out of it
  const lena = await apiAs(url, LENA)
  try {
    expect((await lena.get('/api/admin/users')).status()).toBe(404)
  } finally {
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-090 — ADM-02 */
async function expectClosedSignUpAndPasswordRule(page: Page, url: string): Promise<void> {
  // Nobody makes an account on their own
  const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'new.clerk@example.org',
      password: 'New-Clerk-2026',
      name: 'New Clerk',
    }),
  })
  expect(signUp.ok).toBe(false)

  // A password shorter than eight characters is refused
  const lena = await apiAs(url, LENA)
  try {
    const changed = await lena.post('/api/auth/change-password', {
      data: { currentPassword: SEED_PASSWORD, newPassword: 'tea1234' },
    })
    expect(changed.ok()).toBe(false)
  } finally {
    await lena.dispose()
  }
  // And the password she has still opens the app
  await signIn(page, url, LENA)
}

/** APP-TEMPLATE-INVENTORY-091 — ADM-04 */
async function expectActivityNamesWhoChanged(page: Page, url: string): Promise<void> {
  // Lena changes the reorder level of a product
  const lena = await apiAs(url, LENA)
  const product = await recordBy(lena, url, 'products', ['sku', 'TEA-JAS-100'])
  try {
    expect(
      (
        await lena.patch(`/api/tables/products/records/${product.id}`, {
          data: { fields: { reorder_level: 24 } },
        })
      ).status()
    ).toBe(200)
  } finally {
    await lena.patch(`/api/tables/products/records/${product.id}`, {
      data: { fields: { reorder_level: product.fields['reorder_level'] } },
    })
    await lena.dispose()
  }

  // The activity log tells the admin it was Lena, on that product
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `${url}/api/activity?tableName=products&action=update&pageSize=100`
      )
      const body = (await response.json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(product.id) && a.user?.name === 'Lena Marsh'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-INVENTORY-092 — ADM-05 */
async function expectDataStaysInItsDirectory(
  page: Page,
  url: string,
  dataDir: string
): Promise<void> {
  // The records live in the database the host chose, in the app's own directory
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  const product = await recordBy(page.request, url, 'products', ['sku', 'TEA-ASM-250'])
  expect(product.fields['name']).toBe('Assam breakfast tea 250 g')

  // The scaffold tells the host how to choose the database and the file storage
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('DATABASE_URL=')
  expect(env).toContain('STORAGE_PROVIDER=')
}

/**
 * The company identity provider's signing certificate, as the operator puts it in
 * SSO_SAML_CERT: a single sign-on provider whose environment is unset is off, so
 * the company account button is drawn only once it is set.
 */
const COMPANY_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  COMPANY_IDP_KEYS.privateKey,
  COMPANY_IDP_KEYS.publicKey,
  'idp.copperleaf.example'
)

/** APP-TEMPLATE-INVENTORY-093 — ADM-03 */
async function expectCompanySignIn(page: Page, url: string): Promise<void> {
  // The app publishes the metadata of its `company` provider, and the sign-in page offers it
  const metadata = await page.request.get(
    `${url}/api/auth/sso/saml2/sp/metadata?providerId=company`
  )
  expect(metadata.status()).toBe(200)
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('button', { name: /company account/i })).toBeVisible()
}

/** APP-TEMPLATE-INVENTORY-094 — ADM-07 */
async function expectPhotoServingExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toMatch(/photo/i)
  expect(notes).toMatch(/signed link|links? that expire/i)
}

/** APP-TEMPLATE-INVENTORY-095 — ADM-08 */
async function expectConsoleInTheAppColours(page: Page, url: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(`${url}/_admin`)
  // The console carries the tea company's name and its green
  await expect(page.getByText('Copperleaf Tea Co.').first()).toBeVisible()
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()
  )
  expect(primary).toBe('oklch(0.47 0.09 160)')
}

/** APP-TEMPLATE-INVENTORY-096 — ADM-09 */
async function expectUsageExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('sovrium usage')
}

/** APP-TEMPLATE-INVENTORY-111 — ADM-06 */
async function expectBankDetailsMaskedForMembers(page: Page, url: string): Promise<void> {
  const iban = 'FR76 3000 6000 0112 3456 7890 189'
  // Sam, the admin, keeps a supplier's bank details in its notes
  const hillside = await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])
  expect(
    (
      await page.request.patch(`${url}/api/tables/suppliers/records/${hillside.id}`, {
        data: { fields: { notes: `Pay to ${iban}` } },
      })
    ).status()
  ).toBe(200)
  // Lena, a member, reads the account number masked to its last four characters
  const lena = await apiAs(url, LENA)
  try {
    const notes = String(
      (await recordBy(lena, url, 'suppliers', ['name', 'Hillside Estates'])).fields['notes']
    )
    expect(notes).not.toContain('3456 7890')
    expect(notes).toMatch(/•0 189$/)
  } finally {
    await lena.dispose()
  }
  // Sam reads it whole
  expect(
    (await recordBy(page.request, url, 'suppliers', ['name', 'Hillside Estates'])).fields['notes']
  ).toBe(`Pay to ${iban}`)
}

test.describe('US-TEMPLATE-INVENTORY-010: Administration', () => {
  const app = useSeededTemplate({ SSO_SAML_CERT })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-089: ADM-01 · the admin finds both people and their roles in the console, which a member cannot open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, the admin, and Lena, a member
      // WHEN: Sam opens the console's users, and Lena asks for them
      // THEN: both accounts are listed with their roles, and Lena gets a 404
      await expectConsoleListsThePeople(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-090: ADM-02 · sign-up is closed, and a password shorter than eight characters is refused',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a stranger, and Lena signed in
      // WHEN: the stranger signs up, and Lena tries a seven-character password
      // THEN: both are refused, and Lena's own password still works
      await expectClosedSignUpAndPasswordRule(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-091: ADM-04 · the activity log tells the admin who changed which product',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lena, a member, and the jasmine pearls
      // WHEN: she changes their reorder level and Sam reads the activity log
      // THEN: an update of that product is listed in Lena's name
      await expectActivityNamesWhoChanged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-092: ADM-05 · the records live in the database and directory the host chose, and the scaffold says how to choose them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on a data directory of its own
      // WHEN: Sam reads a record, and the scaffold's .env.example is read
      // THEN: the database file is in that directory, and .env.example names the database and the storage
      await expectDataStaysInItsDirectory(page, app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-093: ADM-03 · the template declares single sign-on, so the sign-in page offers to sign in with a company account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose `company` SAML provider has its certificate in SSO_SAML_CERT
      // WHEN: the metadata and the sign-in page are requested
      // THEN: the metadata answers and the page offers a company account button
      await expectCompanySignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-094: ADM-07 · the template tells, in the scaffold notes, that the product photos reach signed-in people only through links that expire',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the photo note
      // WHEN: its notes are read
      // THEN: it says how the photos are served
      await expectPhotoServingExplained()
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-095: ADM-08 · the console carries the tea company name and its green',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, its name and its design
      // WHEN: Sam opens the console
      // THEN: it names Copperleaf Tea Co., in the tea green
      await expectConsoleInTheAppColours(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-096: ADM-09 · the template tells, in the scaffold notes, how to read the size of the app with sovrium usage',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the usage note
      // WHEN: its notes are read
      // THEN: it names sovrium usage
      await expectUsageExplained()
    }
  )

  test(
    "APP-TEMPLATE-INVENTORY-111: ADM-06 · the template masks the bank account numbers kept in a supplier's notes for Lena, a member, who reads only their last four characters, while Sam, the admin, reads them whole",
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where the suppliers declare a mask rule for IBANs on the notes revealed to the admin
      // WHEN: Sam writes Hillside Estates' account number in its notes and Lena reads the supplier
      // THEN: Lena reads it masked to its last four characters, Sam reads it whole
      await expectBankDetailsMaskedForMembers(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-ADM-REGRESSION: the console and the rules an admin keeps an eye on',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-089: the people in the console', async () => {
        await expectConsoleListsThePeople(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-091: who changed which product', async () => {
        await expectActivityNamesWhoChanged(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-092: where the data lives', async () => {
        await expectDataStaysInItsDirectory(page, url, app.dataDir())
      })

      await test.step('APP-TEMPLATE-INVENTORY-095: the console in the app name and green', async () => {
        await expectConsoleInTheAppColours(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-111: bank details masked for a member', async () => {
        await expectBankDetailsMaskedForMembers(page, url)
      })

      // It signs Sam out of this page, and the step after signs Lena in
      await test.step('APP-TEMPLATE-INVENTORY-093: the company sign-in', async () => {
        await expectCompanySignIn(page, url)
      })

      // Last: it signs Lena in on this page
      await test.step('APP-TEMPLATE-INVENTORY-090: closed sign-up and the password rule', async () => {
        await expectClosedSignUpAndPasswordRule(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-094: the photo-serving note', async () => {
        await expectPhotoServingExplained()
      })

      await test.step('APP-TEMPLATE-INVENTORY-096: the usage note', async () => {
        await expectUsageExplained()
      })
    }
  )
})
