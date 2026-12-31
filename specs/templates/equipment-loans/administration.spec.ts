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
  ANA,
  MARCO,
  apiAs,
  loanOf,
  scaffoldFile,
  scaffoldNotes,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: administration (area ADM)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-009)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, ADM-01 to ADM-06
 *
 * A criterion asserts what the template does; one marked `test.fixme` asserts what it does not do
 * yet, and the regression replays the others.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-062 — ADM-02 */
async function expectActivityNamesWhoChanged(page: Page, url: string): Promise<void> {
  // Ana changes the note of her loan
  const ana = await apiAs(url, ANA)
  const loan = await loanOf(ana, url, '24–70 mm zoom lens')
  try {
    expect(
      (
        await ana.patch(`/api/tables/loans/records/${loan.id}`, {
          data: { fields: { note: 'Interview day, two cameras' } },
        })
      ).status()
    ).toBe(200)
  } finally {
    await ana.patch(`/api/tables/loans/records/${loan.id}`, {
      data: { fields: { note: loan.fields['note'] } },
    })
    await ana.dispose()
  }
  // The activity log tells the admin it was Ana, on that loan, as an update
  await expect
    .poll(async () => {
      const body = (await (
        await page.request.get(`${url}/api/activity?tableName=loans&action=update&pageSize=100`)
      ).json()) as {
        activities: readonly { recordId: string | number; user?: { name?: string } }[]
      }
      return body.activities.some(
        (a) => String(a.recordId) === String(loan.id) && a.user?.name === 'Ana Ruiz'
      )
    })
    .toBe(true)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-063 — ADM-04 */
async function expectDataStaysInItsDirectory(
  page: Page,
  url: string,
  dataDir: string
): Promise<void> {
  expect(existsSync(join(dataDir, 'database.db'))).toBe(true)
  const loan = await loanOf(page.request, url, 'Cinema camera kit')
  expect(loan.fields['status']).toBe('Out')
  const env = await scaffoldFile('.env.example')
  expect(env).toContain('DATABASE_URL=')
  expect(env).toContain('STORAGE_PROVIDER=')
}

/**
 * The studio's identity provider signing certificate, as the operator puts it in
 * SSO_SAML_CERT: a single sign-on provider whose certificate is unset is off, so
 * the studio account button is drawn only once it is set.
 */
const STUDIO_IDP_KEYS = generateKeyPairSync('rsa', { modulusLength: 2048 })
const SSO_SAML_CERT = selfSignedCertificatePem(
  STUDIO_IDP_KEYS.privateKey,
  STUDIO_IDP_KEYS.publicKey,
  'idp.fieldnote.example'
)

/** APP-TEMPLATE-EQUIPMENT-LOANS-064 — ADM-01 */
async function expectCompanySignIn(page: Page, url: string): Promise<void> {
  // The app publishes the metadata of its `studio` provider, and the sign-in page offers it
  expect(
    (await page.request.get(`${url}/api/auth/sso/saml2/sp/metadata?providerId=studio`)).status()
  ).toBe(200)
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('button', { name: 'Sign in with your studio account' })).toBeVisible()
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-065 — ADM-03 */
async function expectAssistantAllowance(url: string): Promise<void> {
  // Each person has an allowance on the kit assistant, larger for an admin
  const allowance = async (email: string): Promise<Record<string, unknown>> => {
    const api = await apiAs(url, email)
    try {
      const response = await api.get('/api/agents/kit-assistant/usage/me')
      expect(response.status(), email).toBe(200)
      const body = (await response.json()) as Record<string, unknown>
      return (body['usage'] as Record<string, unknown> | undefined) ?? body
    } finally {
      await api.dispose()
    }
  }
  const ana = await allowance(ANA)
  expect(ana['tokensAllowed']).toBe(20_000)
  expect(ana['period']).toBe('month')
  expect(String(ana['resetsAt'])).not.toBe('')
  expect((await allowance(MARCO))['tokensAllowed']).toBe(100_000)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-066 — ADM-05 */
async function expectLocalModelExplained(): Promise<void> {
  const notes = await scaffoldNotes()
  expect(notes).toContain('AI_PROVIDER')
  expect(notes).toMatch(/ollama/i)
  expect(notes).toMatch(/train/i)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-067 — ADM-06 */
async function expectItemPhotosManaged(page: Page, url: string): Promise<void> {
  // The item photos live in a bucket of their own, which the admin finds among the stored files
  // The console lists every bucket, and opens one at /_admin/files/<name>
  const buckets = await page.request.get(`${url}/api/admin/buckets`)
  expect(buckets.status()).toBe(200)
  expect(JSON.stringify(await buckets.json())).toContain('item-photos')
  await page.goto(`${url}/_admin/files/item-photos`)
  await expect(page.getByRole('heading', { level: 1, name: /item.photos/i })).toBeVisible()
  const files = await page.request.get(`${url}/api/admin/buckets/item-photos/files`)
  expect(files.status()).toBe(200)
  // A member is answered as if it did not exist
  const ana = await apiAs(url, ANA)
  try {
    expect((await ana.get('/api/admin/buckets/item-photos/files')).status()).toBe(404)
  } finally {
    await ana.dispose()
  }
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-009: Administration', () => {
  const app = useSeededTemplate({ SSO_SAML_CERT })

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-062: ADM-02 · the activity log tells the admin who changed which loan, and how',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana, a member, and her zoom lens loan
      // WHEN: she changes its note and Marco reads the activity log
      // THEN: an update of that loan is listed in Ana's name
      await expectActivityNamesWhoChanged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-063: ADM-04 · the records live in the database and directory the host chose, and the scaffold says how to choose them',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on a data directory of its own
      // WHEN: Marco reads a loan, and the scaffold's .env.example is read
      // THEN: the database file is there, and .env.example names the database and the storage
      await expectDataStaysInItsDirectory(page, app.url(), app.dataDir())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-064: ADM-01 · with SSO_SAML_CERT set, the studio provider metadata answers and the sign-in page offers Sign in with your studio account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the app started with the studio identity provider's certificate in SSO_SAML_CERT
      // WHEN: the studio provider's metadata and the sign-in page are requested
      // THEN: the metadata answers 200 and the page offers the studio account button
      await expectCompanySignIn(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-065: ADM-03 · each person has a monthly allowance on the kit assistant, larger for an admin, which she reads with when it resets',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the kit assistant, which declares an allowance per member
      // WHEN: Ana and Marco each read their own allowance
      // THEN: Ana's is 20,000 tokens a month with a reset date, Marco's 100,000
      await expectAssistantAllowance(app.url())
    }
  )

  test.fixme(
    'APP-TEMPLATE-EQUIPMENT-LOANS-066: ADM-05 · the template tells, in the scaffold notes, how to keep the kit assistant on a local model, sending nothing to train a provider',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template scaffolded, whose template.yaml writes the local model note
      // WHEN: its notes are read
      // THEN: it names AI_PROVIDER, a local model and training
      await expectLocalModelExplained()
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-067: ADM-06 · the item photos are kept in a bucket of their own, which the admin finds among the stored files and a member cannot open',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where equipment photos go to an item-photos bucket
      // WHEN: Marco lists the buckets, opens item-photos in the console and reads its files, and Ana asks for them
      // THEN: item-photos is listed, opens on its own page and answers Marco; Ana gets a 404
      await expectItemPhotosManaged(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-ADM-REGRESSION: the activity log and the place the data lives',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-067: the item photos are kept in a bucket of their own, which the admin finds among the stored files and a member cannot open', async () => {
        await expectItemPhotosManaged(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-065: each person has a monthly allowance on the kit assistant, larger for an admin, which she reads with when it resets', async () => {
        await expectAssistantAllowance(url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-062: who changed which loan', async () => {
        await expectActivityNamesWhoChanged(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-063: where the data lives', async () => {
        await expectDataStaysInItsDirectory(page, url, app.dataDir())
      })

      // Not replayed here, `test.fixme` above: APP-TEMPLATE-EQUIPMENT-LOANS-066

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-064: with SSO_SAML_CERT set, the studio provider metadata answers and the sign-in page offers Sign in with your studio account', async () => {
        await expectCompanySignIn(page, url)
      })
    }
  )
})
