/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import { ROSA, THEO, apiAs, orderActions, recordBy, signIn, useSeededTemplate } from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: phones, passkeys and signatures (area MOB)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-012)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, MOB-01 to MOB-07
 *
 * Every criterion asserts what the template does: the passkey on the sign-in
 * page, the install manifest and the delivery signature, and the regression
 * folds them all. The native-app rows sit in the story's "Needs a capability"
 * table.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-099 — MOB-01 */
async function expectInstallable(url: string): Promise<void> {
  const response = await fetch(`${url}/manifest.webmanifest`)
  expect(response.status).toBe(200)
  const manifest = (await response.json()) as { name?: string; short_name?: string }
  expect(manifest.name).toBe('Alder & Pine Supply')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-100 — MOB-05 */
async function expectPasskeyOffered(page: Page, url: string): Promise<void> {
  // A signed-out visitor is offered a passkey, which the device unlocks
  await page.context().clearCookies()
  await page.goto(`${url}/sign-in`)
  await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-101 — MOB-07 */
async function expectDeliverySignature(page: Page, url: string): Promise<void> {
  const rosa = await apiAs(url, ROSA)
  const order = await recordBy(rosa, 'orders', ['reference', 'AP-1032'])
  expect(order.fields['delivery_signature'] ?? null).toBeNull()
  // Delivery signature, in the order's row menu, leads to that order's signature page
  await signIn(page, url, THEO)
  await (
    await orderActions(page, url, 'AP-1032')
  )
    .getByRole('menuitem', { name: 'Delivery signature' })
    .click()
  await expect(page).toHaveURL(new RegExp(`/orders/${String(order.id)}/signature$`))
  // where the signature is drawn in the well, with a finger on a phone, a mouse here
  const well = page.locator('[data-signature-well]')
  const box = await well.boundingBox()
  if (box === null) throw new Error('the signing well is not drawn')
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 8 })
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Sign', exact: true }).click()
  // The order keeps a drawn signature, its image stored, written once
  const signature = async () =>
    (await recordBy(rosa, 'orders', ['reference', 'AP-1032'])).fields['delivery_signature'] as {
      method?: string
      image?: string
      signerName?: string
    } | null
  await expect.poll(async () => (await signature())?.method ?? null).toBe('drawn')
  const stored = await signature()
  expect(stored?.image).toMatch(/\.png$/)
  expect(stored?.signerName).toBe('Theo Marchand')
  await page.reload()
  await expect(page.getByText(/Signed by Theo Marchand/)).toBeVisible()
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-012: Phones, passkeys and signatures', () => {
  const app = useSeededTemplate()

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-099: MOB-01 · the template declares itself installable, so the back office installs on a phone as an app',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where app.yaml declares install
      // WHEN: a phone fetches /manifest.webmanifest
      // THEN: it is served, naming Alder & Pine Supply
      await expectInstallable(app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-100: MOB-05 · the sign-in page offers Sign in with a passkey',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, whose sign-in declares passkeys
      // WHEN: a signed-out visitor opens /sign-in
      // THEN: Sign in with a passkey is offered
      await expectPasskeyOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-101: MOB-07 · from the order row menu, the delivery signature page takes a signature drawn in its well, and the order keeps the drawing',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: AP-1032, not signed yet
      // WHEN: Theo opens its delivery signature page from the row menu and a signature is drawn in the well
      // THEN: the order keeps a drawn signature with its image, signed as Theo Marchand, and the page reads Signed by
      await expectDeliverySignature(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-MOB-REGRESSION: phones, passkeys and signatures, once the template uses them',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-100: a passkey offered', async () => {
        await expectPasskeyOffered(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-099: the template declares itself installable, so the back office installs on a phone as an app', async () => {
        await expectInstallable(app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-101: from the order row menu, the delivery signature page takes a signature drawn in its well, and the order keeps the drawing', async () => {
        await expectDeliverySignature(page, app.url())
      })
    }
  )
})
