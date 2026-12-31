/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templatesDir } from '@/specs/fixtures/templates'
import { AGATHE, change, openAs, useOffice } from './fernoise'
import type { Office } from './fernoise'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the invoicing template: know what the app leaves out
 *
 * Source: docs/user-stories/template-apps/invoicing/stories.md (US-TEMPLATE-INVOICING-012),
 * what the app says it does not do, and the words it never uses.
 *
 * Each criterion has its own test, and one regression replays them all.
 */

/** APP-TEMPLATE-INVOICING-055 */
async function expectTillNotice(office: Office, page: Page): Promise<void> {
  const { owner } = office
  const list = await owner.get('/api/tables/my_business/records?limit=1')
  const { records } = (await list.json()) as {
    readonly records: readonly { readonly id: string }[]
  }
  const business = ['my_business', String(records[0]!.id)] as const
  const notice = page.getByText(/not a secured till/i)
  await openAs(page, office, AGATHE, '/my-business')
  await expect(page.getByRole('heading', { level: 1, name: 'My business' })).toBeVisible()
  await expect(notice).toHaveCount(0)
  try {
    await change(owner, business, { charges_vat: 'yes', sells_to: 'both' })
    await page.reload()
    await expect(notice).toBeVisible()
  } finally {
    await change(owner, business, { sells_to: 'companies' })
  }
}

/** APP-TEMPLATE-INVOICING-056 */
async function expectPlatformNotice(office: Office, page: Page): Promise<void> {
  await openAs(page, office, AGATHE, '/my-business')
  await expect(
    page.getByText(/does not send or receive electronic invoices/i).first()
  ).toBeVisible()
}

/** APP-TEMPLATE-INVOICING-057 */
async function expectNoClaim(): Promise<void> {
  const claim =
    /\b(complian(t|ce)|certified|certification|approved platform|conforme|certifi\u00e9e?|agr\u00e9\u00e9e?)\b/i
  const denied = /\b(not|never|no|nor|cannot|pas|jamais|aucune?|ni)\b/i
  const root = join(templatesDir(), 'invoicing')
  const names = await readdir(root, { recursive: true })
  const texts = names.filter((name) => /\.(ya?ml|md|json)$/.test(name))
  expect(texts.length).toBeGreaterThan(0)
  const claims: string[] = []
  for (const name of texts) {
    const lines = (await readFile(join(root, name), 'utf8')).split('\n')
    claims.push(
      ...lines
        .filter((line) => claim.test(line) && !denied.test(line))
        .map((line) => `${name}: ${line}`)
    )
  }
  expect(claims).toEqual([])
}

test.describe('US-TEMPLATE-INVOICING-012: Know what the app leaves out', () => {
  const office = useOffice()

  test(
    'APP-TEMPLATE-INVOICING-055: a business that charges VAT and also sells to private persons is told that this app is not a secured till',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Agathe, who sells to companies only
      // WHEN: she says that she sells to private persons too
      // THEN: the page of her business tells her, and did not before
      await expectTillNotice(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-056: the page of the business says that the app is connected to no electronic invoicing platform',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Agathe on the page of her business
      // WHEN: she reads it
      // THEN: it says that the app neither sends nor receives electronic invoices
      await expectPlatformNotice(office(), page)
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-057: nothing in the app says that it is compliant, certified or approved',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: every file the template gives, the notes for the AI included
      // WHEN: each line is read
      // THEN: a line that uses such a word denies it
      await expectNoClaim()
    }
  )

  test(
    'APP-TEMPLATE-INVOICING-KNOW-WHAT-THE-APP-LEAVES-OUT-REGRESSION: Know what the app leaves out',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-INVOICING-055: a business that charges VAT and also sells to private persons is told that this app is not a secured till', async () => {
        await expectTillNotice(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-056: the page of the business says that the app is connected to no electronic invoicing platform', async () => {
        await expectPlatformNotice(office(), page)
      })

      await test.step('APP-TEMPLATE-INVOICING-057: nothing in the app says that it is compliant, certified or approved', async () => {
        await expectNoClaim()
      })
    }
  )
})
