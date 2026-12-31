/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ANA,
  MARCO,
  SEEDED_TABLES,
  SEED_DAY,
  dataGrid,
  expectDrawerToShow,
  linkedId,
  listRecords,
  loanOf,
  withItemsOffTheShelf,
  openedDrawer,
  recordBy,
  rowOpener,
  signIn,
  useSeededTemplate,
} from './fieldnote'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the equipment-loans template: tables and fields (area DAT)
 *
 * Source: docs/user-stories/template-apps/equipment-loans/stories.md (US-TEMPLATE-EQUIPMENT-LOANS-002)
 * Rows: docs/user-stories/template-apps/equipment-loans/stories.md, DAT-01 to DAT-12
 *
 * One criterion per row in scope. Each asserts what the template does, and the regression replays
 * them all.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-EQUIPMENT-LOANS-012 — DAT-01 */
async function expectFourLinkedTables(page: Page, url: string): Promise<void> {
  for (const [table, count] of SEEDED_TABLES) {
    expect(await listRecords(page.request, url, table), table).toHaveLength(count)
  }
  // Each grid leads with the field that names its records (the first header is the row number)
  for (const [path, label] of [
    ['/equipment', 'Asset tag'],
    ['/loans', 'Ref'],
    ['/crew', 'Name'],
    ['/locations', 'Name'],
  ] as const) {
    await page.goto(`${url}${path}`)
    await expect(dataGrid(page).locator('thead th').nth(1), path).toContainText(label)
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-013 — DAT-02 */
async function expectTextFields(page: Page, url: string): Promise<void> {
  // An item keeps its name as a line of text and its notes as long text
  await page.goto(`${url}/equipment`)
  await rowOpener(dataGrid(page), 'asset_tag', 'FN-CAM-021').click()
  const drawer = openedDrawer(page)
  await expect(drawer.getByRole('textbox', { name: 'Name' })).toHaveValue('Cinema camera kit')
  await expect(drawer.locator('textarea[name="notes"], textarea').first()).toBeAttached()
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-014 — DAT-03 */
async function expectCurrencyField(page: Page, url: string): Promise<void> {
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-CAM-021'])
  expect(item.fields['purchase_price']).toBe(6400)
  // The grid prints the price in euros
  await page.goto(`${url}/equipment`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'FN-CAM-021' })
  await expect(row.locator('td[data-field="purchase_price"]')).toContainText('€')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-015 — DAT-04 */
async function expectDateFields(page: Page, url: string): Promise<void> {
  // A loan out is due back on a day, and was stamped when it went out
  const loan = await loanOf(page.request, url, 'Cinema camera kit')
  expect(String(loan.fields['due_back'])).toMatch(/^\d{4}-\d{2}-\d{2}/)
  expect(String(loan.fields['created_at'])).toMatch(/^\d{4}-\d{2}-\d{2}/)
  // A returned loan was due back on a day before today
  const returned = await loanOf(page.request, url, 'Mirrorless camera body B', 'Returned')
  expect(String(returned.fields['due_back']).slice(0, 10) < SEED_DAY).toBe(true)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-016 — DAT-05 */
async function expectChoiceFields(page: Page, url: string): Promise<void> {
  // The demo's kit is in good condition or worn; one item in repair and one retired are added
  await withItemsOffTheShelf(page.request, url, async () => {
    const items = await listRecords(page.request, url, 'equipment')
    expect(new Set(items.map((r) => r.fields['category']))).toEqual(
      new Set(['Camera', 'Lens', 'Audio', 'Lighting'])
    )
    expect([...new Set(items.map((r) => String(r.fields['condition'])))].sort()).toEqual([
      'Good',
      'In repair',
      'Retired',
      'Worn',
    ])
  })
  const statuses = new Set(
    (await listRecords(page.request, url, 'loans')).map((r) => r.fields['status'])
  )
  expect([...statuses].sort()).toEqual(['Out', 'Requested', 'Returned'])
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-017 — DAT-06 */
async function expectEmailAndPhotos(page: Page, url: string): Promise<void> {
  // A crew member keeps an email, entered as an email
  await page.goto(`${url}/crew`)
  await rowOpener(dataGrid(page), 'name', 'Idris Okafor').click()
  await expect(openedDrawer(page).locator('input[type="email"]')).toHaveValue(
    'idris.okafor@fieldnote.example'
  )
  // An item opens with a place to drop its photos
  await page.goto(`${url}/equipment`)
  await rowOpener(dataGrid(page), 'asset_tag', 'FN-AUD-002').click()
  const drawer = openedDrawer(page)
  await expectDrawerToShow(drawer, 'Photo')
  // The photo field's own drop zone (the rich-text care notes bring an image input of their own)
  await expect(drawer.getByLabel('Photo', { exact: true })).toHaveCount(1)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-018 — DAT-07 */
async function expectPeopleFields(page: Page, url: string): Promise<void> {
  const users = (await (await page.request.get(`${url}/api/admin/users`)).json()) as {
    users: readonly { id: string; email: string }[]
  }
  const idOf = (email: string): string => users.users.find((u) => u.email === email)?.id ?? ''
  // A loan names the person who asked for it
  const ana = await loanOf(page.request, url, '24–70 mm zoom lens')
  expect(linkedId(ana.fields['requested_by'])).toBe(idOf(ANA))
  // A crew member is linked to the account they sign in with
  const crew = await recordBy(page.request, url, 'crew', ['name', 'Marco Bellini'])
  expect(linkedId(crew.fields['account'])).toBe(idOf(MARCO))
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-019 — DAT-08 */
async function expectLinkedRecords(page: Page, url: string): Promise<void> {
  // A loan links to its item and its crew member
  const loan = await loanOf(page.request, url, 'Shotgun microphone')
  const idris = await recordBy(page.request, url, 'crew', ['name', 'Idris Okafor'])
  expect(linkedId(loan.fields['crew_member'])).toBe(String(idris.id))
  // The item's sheet lists the loan back
  const item = await recordBy(page.request, url, 'equipment', ['name', 'Shotgun microphone'])
  await page.goto(`${url}/equipment?record=${item.id}`)
  await expect(
    openedDrawer(page).getByRole('region', { name: 'Loans' }).getByRole('listitem')
  ).not.toHaveCount(0)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-020 — DAT-09 */
async function expectRollupsAndCount(page: Page, url: string): Promise<void> {
  // An item out counts its loans out and reads when it is due back
  const mic = await recordBy(page.request, url, 'equipment', ['name', 'Shotgun microphone'])
  const loan = await loanOf(page.request, url, 'Shotgun microphone')
  expect(Number(mic.fields['out_count'])).toBe(1)
  expect(String(mic.fields['due_back']).slice(0, 10)).toBe(
    String(loan.fields['due_back']).slice(0, 10)
  )
  // A crew member counts the loans they took
  const idris = await recordBy(page.request, url, 'crew', ['name', 'Idris Okafor'])
  const taken = (await listRecords(page.request, url, 'loans')).filter(
    (r) => linkedId(r.fields['crew_member']) === String(idris.id)
  )
  expect(Number(idris.fields['loan_count'])).toBe(taken.length)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-021 — DAT-10 */
async function expectAvailabilityFormula(page: Page, url: string): Promise<void> {
  const availability = async (tag: string): Promise<unknown> =>
    (await recordBy(page.request, url, 'equipment', ['asset_tag', tag])).fields['availability']
  expect(await availability('FN-AUD-005')).toBe('Checked out')
  expect(await availability('FN-AUD-002')).toBe('Available')
  await withItemsOffTheShelf(page.request, url, async ({ inRepair, retired }) => {
    expect(await availability(inRepair)).toBe('In repair')
    expect(await availability(retired)).toBe('Retired')
  })
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-022 — DAT-11 */
async function expectLoanNumbers(page: Page, url: string): Promise<void> {
  const loans = await listRecords(page.request, url, 'loans')
  const refs = loans.map((r) => Number(r.fields['ref']))
  expect(refs.every((ref) => Number.isInteger(ref) && ref > 0)).toBe(true)
  expect(new Set(refs).size).toBe(loans.length)
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-023 — DAT-12 */
async function expectNewLoanDefaults(page: Page, url: string): Promise<void> {
  // A loan added with no status and no requester starts Requested, asked for by its author
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  const crew = await recordBy(page.request, url, 'crew', ['name', 'Idris Okafor'])
  const week = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const created = await page.request.post(`${url}/api/tables/loans/records`, {
    data: {
      fields: { equipment: item.id, crew_member: crew.id, due_back: week, note: 'DAT-12 defaults' },
    },
  })
  try {
    expect(created.status(), await created.text()).toBeLessThan(300)
    const loan = await recordBy(page.request, url, 'loans', ['note', 'DAT-12 defaults'])
    expect(loan.fields['status']).toBe('Requested')
    expect(loan.fields['requested_by']).toBeTruthy()
  } finally {
    for (const row of (await listRecords(page.request, url, 'loans')).filter(
      (r) => r.fields['note'] === 'DAT-12 defaults'
    )) {
      await page.request.delete(`${url}/api/tables/loans/records/${row.id}`)
    }
  }
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-083 — DAT-02 */
async function expectFormattedCareNotes(page: Page, url: string): Promise<void> {
  // The cinema camera's care notes keep their formatting: a list of steps, a word in bold
  await page.goto(`${url}/equipment`)
  await rowOpener(dataGrid(page), 'asset_tag', 'FN-CAM-021').click()
  const drawer = openedDrawer(page)
  await expect(drawer.getByText('Care notes').first()).toBeVisible()
  await expect(drawer.locator('ul li').first()).toBeVisible()
  await expect(drawer.locator('strong', { hasText: 'Never' }).first()).toBeVisible()
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-084 — DAT-03 */
async function expectWeightAndBatteryHealth(page: Page, url: string): Promise<void> {
  // The field recorder weighs 0.6 kg and its battery holds 96 % of its first capacity
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  // A decimal travels as a string in the records API, to keep its exact digits
  expect(Number(item.fields['weight_kg'])).toBe(0.6)
  expect(Number(item.fields['battery_health'])).toBe(96)
  await page.goto(`${url}/equipment`)
  const row = dataGrid(page).locator('tbody tr').filter({ hasText: 'FN-AUD-002' })
  await expect(row.locator('td[data-field="weight_kg"]')).toContainText('0.6')
  await expect(row.locator('td[data-field="battery_health"]')).toContainText('96')
  await expect(row.locator('td[data-field="battery_health"]')).toContainText('%')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-085 — DAT-05 */
async function expectAccessoriesPicked(page: Page, url: string): Promise<void> {
  // What comes with the field recorder is picked from one list, several at once
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  expect([...((item.fields['accessories'] as readonly string[] | undefined) ?? [])].sort()).toEqual(
    ['Batteries', 'Cables']
  )
  await page.goto(`${url}/equipment`)
  const cell = dataGrid(page)
    .locator('tbody tr')
    .filter({ hasText: 'FN-AUD-002' })
    .locator('td[data-field="accessories"]')
  await expect(cell).toContainText('Batteries')
  await expect(cell).toContainText('Cables')
}

/** APP-TEMPLATE-EQUIPMENT-LOANS-086 — DAT-06 */
async function expectCheckboxRatingAndDuration(page: Page, url: string): Promise<void> {
  // The cinema camera loan is insured off-site; the mirrorless camera came back rated 5 of 5
  expect((await loanOf(page.request, url, 'Cinema camera kit')).fields['insured']).toBe(true)
  expect(
    (await loanOf(page.request, url, 'Mirrorless camera body B', 'Returned')).fields[
      'return_rating'
    ]
  ).toBe(5)
  // The field recorder charges in an hour and a half, shown as hours and minutes
  const item = await recordBy(page.request, url, 'equipment', ['asset_tag', 'FN-AUD-002'])
  expect(item.fields['charge_time']).toBe(5400)
  await page.goto(`${url}/equipment?record=${item.id}`)
  await expectDrawerToShow(openedDrawer(page), '1:30')
}

test.describe('US-TEMPLATE-EQUIPMENT-LOANS-002: Tables and fields', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), MARCO)
  })

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-012: DAT-01 · four linked tables, each grid led by the field that names its records',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template booted on its seed
      // WHEN: Marco lists each table and opens its grid
      // THEN: 3 locations, 6 crew, 14 items and 12 loans, each grid led by its naming field
      await expectFourLinkedTables(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-013: DAT-02 · an item keeps its name as a line of text and its notes as long text',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera kit
      // WHEN: Marco opens it in its sheet
      // THEN: its name in a text box, its notes in a text area
      await expectTextFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-014: DAT-03 · an item keeps its purchase price in euros',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera kit, bought for 6,400
      // WHEN: Marco reads it and the equipment grid
      // THEN: the price is 6400 and printed in euros
      await expectCurrencyField(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-015: DAT-04 · a loan keeps the day it is due back and the day it was asked for',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: a loan out and a loan returned
      // WHEN: Marco reads them
      // THEN: each has its dates, the returned one due before today
      await expectDateFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-016: DAT-05 · an item has one category and one condition from their lists, a loan one status',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded kit and loans
      // WHEN: Marco reads them
      // THEN: four categories, four conditions and three statuses in use
      await expectChoiceFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-017: DAT-06 · a crew member keeps an email, and an item opens with a place to drop its photos',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Idris and the field recorder
      // WHEN: Marco opens each in its sheet
      // THEN: the email is an email input, the photo field takes files
      await expectEmailAndPhotos(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-018: DAT-07 · a loan names the person who asked for it, and a crew member the account they sign in with',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ana's zoom lens loan and Marco's crew record
      // WHEN: Marco reads them beside the accounts
      // THEN: the loan was asked for by Ana, the crew record is Marco's account
      await expectPeopleFields(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-019: DAT-08 · a loan links to its item and its crew member, and the item lists its loans back',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the shotgun microphone, out with Idris
      // WHEN: Marco reads the loan and opens the item
      // THEN: the loan names Idris, the item's sheet lists the loan
      await expectLinkedRecords(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-020: DAT-09 · an item counts its loans out and reads when it is due back, and a crew member counts the loans they took',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the shotgun microphone and Idris
      // WHEN: Marco reads them
      // THEN: one loan out, the loan's due date, Idris's count of his loans
      await expectRollupsAndCount(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-021: DAT-10 · an item works out its availability from its loans and its condition with a formula',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: an item out, one on the shelf, and two added, one in repair and one retired
      // WHEN: Marco reads them
      // THEN: Checked out, Available, In repair, Retired
      await expectAvailabilityFormula(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-022: DAT-11 · each loan numbers itself, each number its own',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the seeded loans
      // WHEN: Marco reads them
      // THEN: every loan has its own positive number
      await expectLoanNumbers(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-023: DAT-12 · a loan added with no status starts Requested, asked for by whoever adds it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the loans table, whose status and requester have defaults
      // WHEN: Marco adds a loan naming only the item, the crew member and the date
      // THEN: it is Requested, and its requester is filled in
      await expectNewLoanDefaults(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-083: DAT-02 · an item keeps formatted care notes, and the cinema camera sheet shows its handling steps as a list with Never in bold',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera, FN-CAM-021, whose care notes are rich text
      // WHEN: Marco opens it from the equipment grid
      // THEN: its sheet shows Care notes with a list of steps and Never in bold
      await expectFormattedCareNotes(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-084: DAT-03 · an item keeps its weight in kilograms to a tenth and its battery health as a percent, the field recorder reading 0.6 and 96 % in the grid',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the field recorder, FN-AUD-002
      // WHEN: Marco reads it and finds its row in the equipment grid
      // THEN: 0.6 kg and 96 %, stored as numbers and shown in their columns
      await expectWeightAndBatteryHealth(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-085: DAT-05 · an item lists what comes with it, several choices from one list, the field recorder coming with batteries and cables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the field recorder, FN-AUD-002
      // WHEN: Marco reads it and finds its row in the equipment grid
      // THEN: Comes with holds Batteries and Cables, both shown in the cell
      await expectAccessoriesPicked(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-086: DAT-06 · a loan keeps whether it is insured off-site and how the item came back on a five-star rating, and an item its charge time, shown as 1:30 for the field recorder',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the cinema camera loan, the returned field recorder loan and the field recorder
      // WHEN: Marco reads them and opens the field recorder's sheet
      // THEN: insured, rated 4, and a charge time of 5,400 seconds shown as 1:30
      await expectCheckboxRatingAndDuration(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-EQUIPMENT-LOANS-DAT-REGRESSION: the tables and their fields hold what the template declares',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const url = app.url()

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-012: four linked tables', async () => {
        await expectFourLinkedTables(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-013: text fields', async () => {
        await expectTextFields(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-014: a price in euros', async () => {
        await expectCurrencyField(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-015: date fields', async () => {
        await expectDateFields(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-016: choice fields', async () => {
        await expectChoiceFields(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-017: an email and photos', async () => {
        await expectEmailAndPhotos(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-018: people fields', async () => {
        await expectPeopleFields(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-019: linked records', async () => {
        await expectLinkedRecords(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-020: rollups and a count', async () => {
        await expectRollupsAndCount(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-021: the availability formula', async () => {
        await expectAvailabilityFormula(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-022: loan numbers', async () => {
        await expectLoanNumbers(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-023: defaults on a new loan', async () => {
        await expectNewLoanDefaults(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-083: an item keeps formatted care notes, and the cinema camera sheet shows its handling steps as a list with Never in bold', async () => {
        await expectFormattedCareNotes(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-084: an item keeps its weight in kilograms to a tenth and its battery health as a percent, the field recorder reading 0.6 and 96 % in the grid', async () => {
        await expectWeightAndBatteryHealth(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-085: an item lists what comes with it, several choices from one list, the field recorder coming with batteries and cables', async () => {
        await expectAccessoriesPicked(page, url)
      })

      await test.step('APP-TEMPLATE-EQUIPMENT-LOANS-086: a loan keeps whether it is insured off-site and how the item came back on a five-star rating, and an item its charge time, shown as 1:30 for the field recorder', async () => {
        await expectCheckboxRatingAndDuration(page, url)
      })
    }
  )
})
