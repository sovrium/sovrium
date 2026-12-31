/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  LENA,
  SAM,
  SEED_DAY,
  SEED_PASSWORD,
  apiAs,
  listRecords,
  recordBy,
  signIn,
  useSeededTemplate,
} from './copperleaf'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the inventory template: access, roles and sharing (area ACC)
 *
 * Source: docs/user-stories/template-apps/inventory/stories.md (US-TEMPLATE-INVENTORY-009)
 * Rows: docs/user-stories/template-apps/inventory/stories.md, ACC-01 to ACC-07
 *
 * Every criterion asserts what the template does, and the regression replays them all.
 */

const idOf = (body: { id?: unknown; record?: { id?: unknown } }): string =>
  String(body.record?.id ?? body.id)

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-INVENTORY-082 — ACC-01 */
async function expectAdminAndMemberRoles(page: Page, url: string): Promise<void> {
  // The admin adds a warehouse and deletes it
  const added = await page.request.post(`${url}/api/tables/warehouses/records`, {
    data: { fields: { name: 'Glasgow', region: 'Scotland' } },
  })
  expect(added.ok()).toBe(true)
  const glasgow = idOf((await added.json()) as { id?: unknown; record?: { id?: unknown } })
  expect((await page.request.delete(`${url}/api/tables/warehouses/records/${glasgow}`)).ok()).toBe(
    true
  )
  expect(
    (await listRecords(page.request, url, 'warehouses')).some((r) => String(r.id) === glasgow)
  ).toBe(false)

  // Lena, a member, cannot delete a product, and the product stays
  const lena = await apiAs(url, LENA)
  try {
    const product = await recordBy(lena, url, 'products', ['sku', 'ACC-INF-001'])
    expect((await lena.delete(`/api/tables/products/records/${product.id}`)).status()).toBe(404)
    expect((await listRecords(lena, url, 'products')).some((r) => r.id === product.id)).toBe(true)
  } finally {
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-083 — ACC-03 */
async function expectRightsPerTable(page: Page, url: string): Promise<void> {
  const lena = await apiAs(url, LENA)
  const created: string[] = []
  try {
    // On the ledger, Lena records a movement but cannot correct it once written
    const product = await recordBy(lena, url, 'products', ['sku', 'TEA-SEN-100'])
    const warehouse = await recordBy(lena, url, 'warehouses', ['name', 'Leeds'])
    const recorded = await lena.post('/api/tables/movements/records', {
      data: {
        fields: {
          product: product.id,
          kind: 'Dispatched',
          quantity: -1,
          warehouse: warehouse.id,
          moved_at: SEED_DAY,
          note: 'ACC-03 dispatch',
        },
      },
    })
    expect(recorded.status()).toBeLessThan(300)
    const id = idOf((await recorded.json()) as { id?: unknown; record?: { id?: unknown } })
    created.push(id)
    expect(
      (
        await lena.patch(`/api/tables/movements/records/${id}`, {
          data: { fields: { quantity: -2 } },
        })
      ).status()
    ).toBe(404)

    // On the products she edits; on the warehouses she only reads
    expect(
      (
        await lena.patch(`/api/tables/products/records/${product.id}`, {
          data: { fields: { notes: 'Counted on the shelf' } },
        })
      ).status()
    ).toBe(200)
    await lena.patch(`/api/tables/products/records/${product.id}`, {
      data: { fields: { notes: product.fields['notes'] ?? null } },
    })
    expect(
      (
        await lena.patch(`/api/tables/warehouses/records/${warehouse.id}`, {
          data: { fields: { region: 'Midlands' } },
        })
      ).status()
    ).toBe(404)
  } finally {
    for (const id of created) await page.request.delete(`${url}/api/tables/movements/records/${id}`)
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-084 — ACC-02 */
async function expectLoadingBayGroup(page: Page, url: string): Promise<void> {
  const groups = (await (await page.request.get(`${url}/api/admin/groups`)).json()) as {
    groups?: readonly { name: string }[]
    items?: readonly { name: string }[]
  }
  expect((groups.groups ?? groups.items ?? []).map((g) => g.name)).toContain('loading-bay')

  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  const lenaId = users.users.find((u) => u.email === LENA)?.id ?? ''
  const setGroups = (names: readonly string[]) =>
    page.request.put(`${url}/api/admin/users/${lenaId}/groups`, { data: { groups: names } })
  const lena = await apiAs(url, LENA)
  const created: string[] = []
  const recordMistake = async (note: string): Promise<string> => {
    const product = await recordBy(lena, url, 'products', ['sku', 'TEA-SEN-100'])
    const warehouse = await recordBy(lena, url, 'warehouses', ['name', 'Leeds'])
    const recorded = await lena.post('/api/tables/movements/records', {
      data: {
        fields: {
          product: product.id,
          kind: 'Dispatched',
          quantity: -1,
          warehouse: warehouse.id,
          moved_at: SEED_DAY,
          note,
        },
      },
    })
    expect(recorded.status()).toBeLessThan(300)
    const id = idOf((await recorded.json()) as { id?: unknown; record?: { id?: unknown } })
    created.push(id)
    return id
  }
  try {
    // Outside the loading bay, Lena cannot delete a movement she recorded by mistake
    const first = await recordMistake('ACC-02 mistake, outside the loading bay')
    expect((await lena.delete(`/api/tables/movements/records/${first}`)).status()).toBe(404)
    expect((await listRecords(lena, url, 'movements')).some((r) => String(r.id) === first)).toBe(
      true
    )

    // Sam puts her in the loading bay; on her next request she deletes one
    expect((await setGroups(['loading-bay'])).status()).toBe(200)
    const second = await recordMistake('ACC-02 mistake, in the loading bay')
    expect((await lena.delete(`/api/tables/movements/records/${second}`)).status()).toBeLessThan(
      300
    )
    expect((await listRecords(lena, url, 'movements')).some((r) => String(r.id) === second)).toBe(
      false
    )
  } finally {
    await setGroups([])
    for (const id of created) await page.request.delete(`${url}/api/tables/movements/records/${id}`)
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-085 — ACC-04 */
async function expectPricesHiddenFromMembers(url: string): Promise<void> {
  // Lena reads the products without their unit price and their stock value
  const lena = await apiAs(url, LENA)
  try {
    const product = await recordBy(lena, url, 'products', ['sku', 'TEA-ASM-250'])
    expect(product.fields).toHaveProperty('on_hand')
    expect(product.fields).not.toHaveProperty('unit_price')
    expect(product.fields).not.toHaveProperty('stock_value')
  } finally {
    await lena.dispose()
  }
}

/** APP-TEMPLATE-INVENTORY-086 — ACC-05 */
async function expectSuppliersPageForAdmins(page: Page, url: string): Promise<void> {
  // Sam opens the suppliers page; Lena is kept out of it
  await page.goto(`${url}/suppliers`)
  await expect(page.getByRole('heading', { level: 1, name: 'Suppliers' })).toBeVisible()
  await signIn(page, url, LENA)
  const response = await page.goto(`${url}/suppliers`)
  expect(response?.status()).toBe(404)
}

/** APP-TEMPLATE-INVENTORY-087 — ACC-06 */
async function expectCatalogueShared(url: string): Promise<void> {
  // Anyone with the link reads the catalogue, never a stock figure
  const response = await fetch(`${url}/catalogue`, { redirect: 'manual' })
  expect(response.status).toBe(200)
  const html = await response.text()
  expect(html).toContain('Jasmine pearls 100 g')
  expect(html).not.toContain('On hand')
}

/** APP-TEMPLATE-INVENTORY-088 — ACC-07 */
async function expectTwoFactorOffered(page: Page, url: string): Promise<void> {
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: SEED_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  expect(((await enabled.json()) as { totpURI?: string }).totpURI).toMatch(/^otpauth:\/\/totp\//)
}

test.describe('US-TEMPLATE-INVENTORY-009: Access, roles and sharing', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), SAM)
  })

  test(
    'APP-TEMPLATE-INVENTORY-082: ACC-01 · two roles: the admin adds and deletes a record, a member is answered 404 deleting one and the record stays',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Sam, the admin, and Lena, a member
      // WHEN: Sam adds and deletes a Glasgow warehouse, Lena tries to delete the infuser
      // THEN: Sam's writes go through, Lena gets a 404 and the infuser stays
      await expectAdminAndMemberRoles(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-083: ACC-03 · each table sets its own rights: a member records a movement and edits a product, but cannot correct the movement or edit a warehouse',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Lena, a member
      // WHEN: she records a dispatch, edits a product, then tries to correct the dispatch and edit a warehouse
      // THEN: the first two go through, the last two answer 404
      await expectRightsPerTable(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-084: ACC-02 · the template declares a Loading bay group whose members may delete a movement, which other members may not',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's loading-bay group, named in the movements' delete rule
      // WHEN: Lena deletes a mistaken movement, outside the group and then once Sam puts her in it
      // THEN: the group is listed; outside it she gets a 404 and the movement stays, inside it the movement goes
      await expectLoadingBayGroup(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-085: ACC-04 · the template keeps the unit price and the stock value from a member',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where unit_price and stock_value are readable by admins only
      // WHEN: Lena reads the Assam tea
      // THEN: she sees its stock on hand, not its price or value
      await expectPricesHiddenFromMembers(app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-086: ACC-05 · the template keeps the Suppliers page to admins, a member answered 404',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /suppliers is open to admins only
      // WHEN: Sam, then Lena, open it
      // THEN: Sam reads it, Lena gets a 404
      await expectSuppliersPageForAdmins(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-087: ACC-06 · the template adds a Catalogue page anyone with its link reads, naming the products and no stock figure',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the template, where /catalogue is a public page over the products
      // WHEN: a stockist opens the link without signing in
      // THEN: the teas are listed, the stock is not
      await expectCatalogueShared(app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-088: ACC-07 · the template offers two-factor sign-in, which a person turns on for their account',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where auth declares two-factor sign-in
      // WHEN: Sam turns it on
      // THEN: he receives the code-generator link
      await expectTwoFactorOffered(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-INVENTORY-ACC-REGRESSION: the roles and the rights per table the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-INVENTORY-082: two roles', async () => {
        await expectAdminAndMemberRoles(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-083: rights per table', async () => {
        await expectRightsPerTable(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-084: the loading-bay group', async () => {
        await expectLoadingBayGroup(page, url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-085: prices hidden from members', async () => {
        await expectPricesHiddenFromMembers(url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-087: the shared catalogue', async () => {
        await expectCatalogueShared(url)
      })

      await test.step('APP-TEMPLATE-INVENTORY-088: two-step sign-in', async () => {
        await expectTwoFactorOffered(page, url)
      })

      // Last: it signs Lena in on this page
      await test.step('APP-TEMPLATE-INVENTORY-086: the suppliers page for admins', async () => {
        await expectSuppliersPageForAdmins(page, url)
      })
    }
  )
})
