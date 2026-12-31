/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { FormField } from '@/domain/models/app/forms'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Form Questions Side by Side
 *
 * User Story: US-FORMS-QUESTION-COLUMNS (DEC-1523)
 *
 * `width` (`half`, `third`, `two-thirds`) places a form's questions in rows,
 * in the declared order, while their widths add up to one at most; a question
 * that does not fit starts the next row, and where the form's questions have
 * less than 480 pixels of width every question takes the whole row again.
 * A hosted form on a computer gives its questions about 558 pixels.
 */

test.use({ serverMode: 'inprocess' })

// ── A bakery's delivery form ──────────────────────────────────────────────────

const deliveriesTable = {
  id: 1,
  name: 'deliveries',
  fields: [
    { id: 1, name: 'first_name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'last_name', type: 'single-line-text' as const, required: true },
    { id: 3, name: 'street', type: 'single-line-text' as const },
    { id: 4, name: 'postcode', type: 'single-line-text' as const },
    { id: 5, name: 'city', type: 'single-line-text' as const },
    { id: 6, name: 'floor', type: 'single-line-text' as const },
    { id: 7, name: 'door_code', type: 'single-line-text' as const },
    { id: 8, name: 'phone', type: 'single-line-text' as const },
    { id: 9, name: 'company', type: 'single-line-text' as const },
    { id: 10, name: 'vat_number', type: 'single-line-text' as const },
    { id: 11, name: 'notes', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The delivery form's questions, each placed in its row by `width`. */
const deliveryFields: readonly FormField[] = [
  {
    kind: 'table-field',
    column: 'first_name',
    label: 'First name',
    required: true,
    width: 'half',
  },
  { kind: 'table-field', column: 'last_name', label: 'Last name', required: true, width: 'half' },
  { kind: 'table-field', column: 'street', label: 'Street' },
  { kind: 'table-field', column: 'postcode', label: 'Postcode', width: 'third' },
  { kind: 'table-field', column: 'city', label: 'City', width: 'two-thirds' },
  { kind: 'table-field', column: 'floor', label: 'Floor', width: 'third' },
  { kind: 'table-field', column: 'door_code', label: 'Door code', width: 'third' },
  { kind: 'table-field', column: 'phone', label: 'Phone', width: 'third' },
  {
    kind: 'standalone',
    name: 'delivery_kind',
    inputType: 'radio',
    label: 'Deliver to',
    width: 'two-thirds',
    options: [
      { value: 'home', label: 'A home' },
      { value: 'office', label: 'An office' },
    ],
  },
  {
    kind: 'table-field',
    column: 'company',
    label: 'Company',
    width: 'half',
    visibleWhen: { field: 'delivery_kind', operator: 'eq', value: 'office' },
  },
  { kind: 'table-field', column: 'vat_number', label: 'VAT number', width: 'half' },
  { kind: 'table-field', column: 'notes', label: 'Notes for the driver' },
]

/** The bakery app with its delivery form; `form` adds keys to the form. */
const bakeryApp = (
  name: string,
  form: Readonly<Record<string, unknown>> = {},
  fields: readonly FormField[] = deliveryFields
) => ({
  name,
  tables: [deliveriesTable],
  forms: [
    {
      id: 1,
      name: 'delivery',
      title: 'Where should we deliver your order?',
      submitTo: { table: 'deliveries' },
      fields,
      display: { submitLabel: 'Book my delivery' },
      ...form,
    },
  ],
})

/** The delivery form in two steps, and a one-page pickup form with a section between its halves. */
const bakeryStepsApp = {
  name: 'bakery-steps',
  tables: [deliveriesTable],
  forms: [
    {
      id: 1,
      name: 'delivery',
      title: 'Where should we deliver your order?',
      submitTo: { table: 'deliveries' },
      layout: 'multi-step' as const,
      steps: [
        { id: 'you', title: 'You', fields: ['first_name', 'last_name'] },
        { id: 'where', title: 'Where', fields: ['street', 'postcode', 'city'] },
      ],
      fields: deliveryFields.slice(0, 5),
    },
    {
      id: 2,
      name: 'pickup',
      title: 'Pick up your order',
      submitTo: { table: 'deliveries' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'first_name',
          label: 'First name',
          width: 'half' as const,
        },
        {
          kind: 'section' as const,
          heading: 'Getting in',
          description: 'How we reach you at the counter.',
        },
        {
          kind: 'table-field' as const,
          column: 'phone',
          label: 'Phone',
          width: 'half' as const,
        },
        { kind: 'table-field' as const, column: 'notes', label: 'Notes for the baker' },
      ],
    },
  ],
}

type Box = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The control a label names, the required mark after a label left out. */
function control(page: Page, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page.getByLabel(new RegExp(`^${escaped}(\\s*\\*)?$`))
}

/** The box of the control a label names. */
async function boxOf(page: Page, label: string): Promise<Box> {
  const box = await control(page, label).boundingBox()
  if (box === null) throw new Error(`the control labelled ${label} is not drawn`)
  return box
}

/** Two controls on one row: their tops within two pixels. */
function expectSameRow(first: Box, second: Box): void {
  expect(Math.abs(first.y - second.y)).toBeLessThanOrEqual(2)
}

/** A control's width as a share of a full-row control's width. */
function shareOf(box: Box, full: Box): number {
  return box.width / full.width
}

test.describe('US-FORMS-QUESTION-COLUMNS: questions placed side by side', () => {
  test(
    'APP-FORMS-COLUMNS-001: on a wide screen two half questions share a row, top-aligned, the first on the left, and the full question after them takes the next row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bakery's delivery form, first and last name at half width
      await startServerWithSchema(bakeryApp('bakery-halves'))
      await page.setViewportSize({ width: 1280, height: 900 })

      // WHEN: a customer opens it on a computer
      await page.goto('/forms/delivery')

      // THEN: first and last name share the first row, the first name on the left
      const firstName = await boxOf(page, 'First name')
      const lastName = await boxOf(page, 'Last name')
      const street = await boxOf(page, 'Street')
      expectSameRow(firstName, lastName)
      expect(firstName.x + firstName.width).toBeLessThan(lastName.x)

      // AND: each takes about half of the row a full question takes
      expect(shareOf(firstName, street)).toBeGreaterThan(0.42)
      expect(shareOf(firstName, street)).toBeLessThan(0.52)
      expect(shareOf(lastName, street)).toBeGreaterThan(0.42)
      expect(shareOf(lastName, street)).toBeLessThan(0.52)

      // AND: the street, a full question, starts the next row at the row's start,
      // below both labels and controls
      expect(street.y).toBeGreaterThan(lastName.y + lastName.height)
      expect(Math.abs(street.x - firstName.x)).toBeLessThanOrEqual(1)

      // AND: each label stays above its own control, inside its column
      const lastNameLabel = await page.locator('label', { hasText: /^Last name/ }).boundingBox()
      if (lastNameLabel === null) throw new Error('the Last name label is not drawn')
      expect(lastNameLabel.x).toBeGreaterThanOrEqual(lastName.x - 1)
      expect(lastNameLabel.y).toBeLessThan(lastName.y)
    }
  )

  test(
    'APP-FORMS-COLUMNS-002: a third and a two-thirds question share a row, three thirds share a row, and a half after a two-thirds starts the next row because it does not fit',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the delivery form, its postcode a third and its city two thirds,
      // floor, door code and phone a third each, the delivery choice two thirds
      // and the VAT number a half
      await startServerWithSchema(bakeryApp('bakery-thirds'))
      await page.setViewportSize({ width: 1280, height: 900 })

      // WHEN: a customer opens it on a computer
      await page.goto('/forms/delivery')
      const street = await boxOf(page, 'Street')

      // THEN: postcode and city share a row, a third and two thirds of it
      const postcode = await boxOf(page, 'Postcode')
      const city = await boxOf(page, 'City')
      expectSameRow(postcode, city)
      expect(shareOf(postcode, street)).toBeGreaterThan(0.28)
      expect(shareOf(postcode, street)).toBeLessThan(0.35)
      expect(shareOf(city, street)).toBeGreaterThan(0.6)
      expect(shareOf(city, street)).toBeLessThan(0.7)

      // AND: floor, door code and phone share the next row, left to right
      const floor = await boxOf(page, 'Floor')
      const doorCode = await boxOf(page, 'Door code')
      const phone = await boxOf(page, 'Phone')
      expectSameRow(floor, doorCode)
      expectSameRow(doorCode, phone)
      expect(floor.y).toBeGreaterThan(postcode.y + postcode.height)
      expect(floor.x).toBeLessThan(doorCode.x)
      expect(doorCode.x).toBeLessThan(phone.x)

      // AND: the VAT number, a half after the two-thirds delivery choice, does
      // not fit beside it and starts a row of its own at the row's start
      const deliverTo = page.getByRole('radiogroup', { name: 'Deliver to' })
      const deliverToBox = await deliverTo.boundingBox()
      if (deliverToBox === null) throw new Error('the Deliver to group is not drawn')
      const vatNumber = await boxOf(page, 'VAT number')
      expect(vatNumber.y).toBeGreaterThan(deliverToBox.y + deliverToBox.height)
      expect(Math.abs(vatNumber.x - street.x)).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-FORMS-COLUMNS-003: on a phone every question takes the whole row in the declared order with no horizontal scroll, and on a computer the tab order is the declared order',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the delivery form laid out in columns
      await startServerWithSchema(bakeryApp('bakery-phone'))

      // WHEN: a customer opens it on a 375-pixel phone
      await page.setViewportSize({ width: 375, height: 800 })
      await page.goto('/forms/delivery')

      // THEN: every question takes the whole row, one under the other in the
      // declared order
      const labels = ['First name', 'Last name', 'Street', 'Postcode', 'City', 'Floor']
      const boxes = await Promise.all(labels.map((label) => boxOf(page, label)))
      const street = boxes[2]
      if (street === undefined) throw new Error('the Street control is not drawn')
      for (const [index, box] of boxes.entries()) {
        expect(Math.abs(box.width - street.width), labels[index]).toBeLessThanOrEqual(1)
        expect(Math.abs(box.x - street.x), labels[index]).toBeLessThanOrEqual(1)
      }
      for (const [index, box] of boxes.slice(1).entries()) {
        const above = boxes[index]
        if (above === undefined) throw new Error('a control is not drawn')
        expect(box.y, `${labels[index + 1]} under ${labels[index]}`).toBeGreaterThan(
          above.y + above.height
        )
      }

      // AND: nothing scrolls sideways
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)

      // WHEN: the same form is opened on a computer and walked with Tab
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/forms/delivery')
      expectSameRow(await boxOf(page, 'First name'), await boxOf(page, 'Last name'))
      await control(page, 'First name').focus()
      const reached: string[] = []
      for (const _ of ['Last name', 'Street', 'Postcode', 'City', 'Floor', 'Door code']) {
        await page.keyboard.press('Tab')
        reached.push(
          await page.evaluate(() => {
            const focused = document.activeElement
            const label = focused instanceof HTMLInputElement ? focused.labels?.[0] : undefined
            return label === undefined ? '' : (label.textContent ?? '').replace('*', '').trim()
          })
        )
      }

      // THEN: the focus moves through the questions in the order they are declared
      expect(reached).toEqual(['Last name', 'Street', 'Postcode', 'City', 'Floor', 'Door code'])
    }
  )

  test(
    'APP-FORMS-COLUMNS-004: a question hidden by visibleWhen leaves no gap, the question after it moving to the start of the row and back beside it when it is shown, and a hidden question takes no place',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the delivery form, its company shown only for an office delivery,
      // its VAT number a half after it, and a hidden reference before the notes
      await startServerWithSchema(
        bakeryApp('bakery-hidden', {}, [
          ...deliveryFields.slice(0, -1),
          {
            kind: 'standalone',
            name: 'campaign',
            inputType: 'short-text',
            label: 'Campaign',
            hidden: true,
            defaultValue: 'winter-bread',
            width: 'half',
          },
          {
            kind: 'table-field',
            column: 'notes',
            label: 'Notes for the driver',
            width: 'half',
          },
        ])
      )
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/forms/delivery')
      const street = await boxOf(page, 'Street')

      // WHEN: the delivery goes to a home, so the company is hidden
      await page.getByRole('radio', { name: 'A home' }).check()
      await expect(control(page, 'Company')).toBeHidden()

      // THEN: the VAT number takes the start of its row, no gap left for the company
      const vatAlone = await boxOf(page, 'VAT number')
      expect(Math.abs(vatAlone.x - street.x)).toBeLessThanOrEqual(1)

      // AND: the hidden campaign takes no place: the notes sit beside the VAT number
      const notes = await boxOf(page, 'Notes for the driver')
      expectSameRow(vatAlone, notes)
      expect(notes.x).toBeGreaterThan(vatAlone.x + vatAlone.width)

      // WHEN: the delivery goes to an office, so the company is shown
      await page.getByRole('radio', { name: 'An office' }).check()
      await expect(control(page, 'Company')).toBeVisible()

      // THEN: the company takes the start of the row and the VAT number sits beside it
      const company = await boxOf(page, 'Company')
      const vatBeside = await boxOf(page, 'VAT number')
      expectSameRow(company, vatBeside)
      expect(Math.abs(company.x - street.x)).toBeLessThanOrEqual(1)
      expect(vatBeside.x).toBeGreaterThan(company.x + company.width)
    }
  )

  test(
    'APP-FORMS-COLUMNS-005: without JavaScript two half questions still share a row and the form is stored, and on a right-to-left Arabic page the first half question sits on the right',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the delivery form
      await startServerWithSchema(bakeryApp('bakery-noscript'))
      await page.goto('/forms/delivery')

      // WHEN: a customer whose browser runs no script opens it on a computer
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
        viewport: { width: 1280, height: 900 },
      })
      const still = await noScript.newPage()
      await still.goto('/forms/delivery')

      // THEN: first and last name share the first row, the first on the left
      const firstName = await boxOf(still, 'First name')
      const lastName = await boxOf(still, 'Last name')
      expectSameRow(firstName, lastName)
      expect(firstName.x).toBeLessThan(lastName.x)

      // WHEN: she fills them and books
      await control(still, 'First name').fill('Lucie')
      await control(still, 'Last name').fill('Moreau')
      await still.getByRole('button', { name: 'Book my delivery' }).click()

      // THEN: the delivery is stored
      await expect
        .poll(async () => (await executeQuery('SELECT first_name, last_name FROM deliveries')).rows)
        .toEqual([{ first_name: 'Lucie', last_name: 'Moreau' }])
      await noScript.close()

      // GIVEN: the same form in a right-to-left Arabic app
      await startServerWithSchema(
        {
          ...bakeryApp('bakery-arabic', {}, [
            { ...deliveryFields[0], label: 'الاسم الأول' } as FormField,
            { ...deliveryFields[1], label: 'اسم العائلة' } as FormField,
            { kind: 'table-field', column: 'street', label: 'الشارع' },
          ]),
          languages: {
            default: 'ar',
            supported: [
              { code: 'ar', locale: 'ar-EG', label: 'العربية', direction: 'rtl' as const },
            ],
          },
        },
        { freshDatabase: true }
      )

      // WHEN: a customer opens it on a computer
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/forms/delivery')

      // THEN: the row fills from the right: the first name sits right of the last name
      const arabicFirst = await boxOf(page, 'الاسم الأول')
      const arabicLast = await boxOf(page, 'اسم العائلة')
      expectSameRow(arabicFirst, arabicLast)
      expect(arabicFirst.x).toBeGreaterThan(arabicLast.x + arabicLast.width)
    }
  )

  test(
    'APP-FORMS-COLUMNS-006: on a multi-step form each step lays out its own rows, and a section between two half questions ends the row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bakery's delivery form in two steps, and a one-page pickup
      // form whose section heading sits between its two half questions
      await startServerWithSchema(bakeryStepsApp)
      await page.setViewportSize({ width: 1280, height: 900 })

      // WHEN: a customer opens the first step of the delivery form
      await page.goto('/forms/delivery')

      // THEN: first and last name share its row
      expectSameRow(await boxOf(page, 'First name'), await boxOf(page, 'Last name'))

      // WHEN: she answers and moves on
      await control(page, 'First name').fill('Lucie')
      await control(page, 'Last name').fill('Moreau')
      await page.getByRole('button', { name: 'Next' }).click()
      await expect(control(page, 'Postcode')).toBeVisible()

      // THEN: the second step lays out its own rows: the street alone, then the
      // postcode and the city side by side
      const street = await boxOf(page, 'Street')
      const postcode = await boxOf(page, 'Postcode')
      expectSameRow(postcode, await boxOf(page, 'City'))
      expect(postcode.y).toBeGreaterThan(street.y + street.height)

      // WHEN: a customer opens the pickup form
      await page.goto('/forms/pickup')

      // THEN: the section ends the first name's row: the phone, a half after it,
      // starts a row of its own under the heading, at the row's start
      const firstName = await boxOf(page, 'First name')
      const phone = await boxOf(page, 'Phone')
      const notes = await boxOf(page, 'Notes for the baker')
      const heading = await page.getByText('Getting in', { exact: true }).boundingBox()
      if (heading === null) throw new Error('the section heading is not drawn')
      expect(heading.y).toBeGreaterThan(firstName.y + firstName.height)
      expect(phone.y).toBeGreaterThan(heading.y)
      expect(Math.abs(phone.x - firstName.x)).toBeLessThanOrEqual(1)

      // AND: each still takes half of the row the notes take
      expect(shareOf(firstName, notes)).toBeLessThan(0.52)
      expect(shareOf(phone, notes)).toBeLessThan(0.52)
    }
  )

  test(
    'APP-FORMS-COLUMNS-007: width on a one-question form, beside labelPlacement side, or on a question of a repeating group is refused when the config is read, while the same form without it starts',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the delivery form shown one question per screen
      // WHEN: the config is read when the server starts
      // THEN: it is refused, naming the form and the first question with a width
      await expect(
        startServerWithSchema(bakeryApp('bakery-one-question', { layout: 'one-question' }))
      ).rejects.toThrow(
        "Form 'delivery': question 'first_name' sets width, but a one-question form shows one question per screen; remove width"
      )

      // GIVEN: the delivery form with its labels beside its fields
      // WHEN: the config is read when the server starts
      // THEN: it is refused
      await expect(
        startServerWithSchema(bakeryApp('bakery-side-labels', { labelPlacement: 'side' }))
      ).rejects.toThrow(
        "Form 'delivery': question 'first_name' sets width, but labels beside their fields (labelPlacement: side) leave room for one question per row; remove width or set labelPlacement: top"
      )

      // GIVEN: an order form whose repeating group of items gives a question a width
      const orderApp = {
        name: 'bakery-order-items',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'email', type: 'email' as const, required: true }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
          {
            id: 2,
            name: 'order_items',
            fields: [
              { id: 1, name: 'loaf', type: 'single-line-text' as const },
              { id: 2, name: 'quantity', type: 'integer' as const },
              {
                id: 3,
                name: 'bread_order',
                type: 'relationship' as const,
                relatedTable: 'orders',
                relationType: 'many-to-one' as const,
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'order',
            title: 'Order bread',
            submitTo: { table: 'orders' },
            fields: [
              { kind: 'table-field' as const, column: 'email', label: 'Email' },
              {
                kind: 'repeat' as const,
                name: 'items',
                label: 'Your loaves',
                table: 'order_items',
                link: 'bread_order',
                fields: [
                  {
                    kind: 'table-field' as const,
                    column: 'loaf',
                    label: 'Loaf',
                    width: 'half' as const,
                  },
                  { kind: 'table-field' as const, column: 'quantity', label: 'How many' },
                ],
              },
            ],
          },
        ],
      }

      // WHEN: `sovrium validate` reads it
      const configPath = await createTempConfigFile(JSON.stringify(orderApp), 'json')
      const refused = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is refused, naming the group and the question
      expect(refused.exitCode).not.toBe(0)
      expect(refused.stderr + refused.stdout).toContain(
        "Form 'order': question 'loaf' of the repeating group 'items' sets width; the questions of a repeating group take a row each"
      )

      // GIVEN (control): the same order form, its loaf taking the whole row
      const controlPath = await createTempConfigFile(
        JSON.stringify({
          ...orderApp,
          forms: [
            {
              ...orderApp.forms[0],
              fields: [
                orderApp.forms[0]?.fields[0],
                {
                  ...orderApp.forms[0]?.fields[1],
                  fields: [
                    { kind: 'table-field', column: 'loaf', label: 'Loaf' },
                    { kind: 'table-field', column: 'quantity', label: 'How many' },
                  ],
                },
              ],
            },
          ],
        }),
        'json'
      )
      const accepted = await captureCliCommand('validate', [controlPath]).finally(() =>
        cleanupTempConfigFile(controlPath)
      )

      // THEN: it is valid
      expect(accepted.exitCode).toBe(0)

      // GIVEN (control): the delivery form on one page with its labels on top
      // WHEN: the config is read when the server starts
      // THEN: it starts
      await startServerWithSchema(bakeryApp('bakery-control', { labelPlacement: 'top' }))
    }
  )

  // @regression — the file's one regression
  test(
    'APP-FORMS-COLUMNS-REGRESSION: a visitor fills a delivery form laid out in columns on a computer and on a phone',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // Boot 1 of 3: the delivery form, laid out in columns (steps 001 to 005)
      await startServerWithSchema(bakeryApp('bakery-regression'))
      await page.setViewportSize({ width: 1280, height: 900 })

      await test.step('APP-FORMS-COLUMNS-001: two halves share a row and the full question takes the next', async () => {
        await page.goto('/forms/delivery')
        const firstName = await boxOf(page, 'First name')
        const lastName = await boxOf(page, 'Last name')
        const street = await boxOf(page, 'Street')
        expectSameRow(firstName, lastName)
        expect(firstName.x + firstName.width).toBeLessThan(lastName.x)
        expect(street.y).toBeGreaterThan(lastName.y + lastName.height)
      })

      await test.step('APP-FORMS-COLUMNS-002: a third beside two thirds, and a half that does not fit starts a row', async () => {
        const street = await boxOf(page, 'Street')
        expectSameRow(await boxOf(page, 'Postcode'), await boxOf(page, 'City'))
        expectSameRow(await boxOf(page, 'Floor'), await boxOf(page, 'Phone'))
        const vatNumber = await boxOf(page, 'VAT number')
        expect(Math.abs(vatNumber.x - street.x)).toBeLessThanOrEqual(1)
      })

      await test.step('APP-FORMS-COLUMNS-004: the company shown and hidden moves the VAT number', async () => {
        const street = await boxOf(page, 'Street')
        await page.getByRole('radio', { name: 'An office' }).check()
        const company = await boxOf(page, 'Company')
        expectSameRow(company, await boxOf(page, 'VAT number'))
        await page.getByRole('radio', { name: 'A home' }).check()
        await expect(control(page, 'Company')).toBeHidden()
        expect(Math.abs((await boxOf(page, 'VAT number')).x - street.x)).toBeLessThanOrEqual(1)
      })

      await test.step('APP-FORMS-COLUMNS-003: on a phone every question takes the whole row', async () => {
        await page.setViewportSize({ width: 375, height: 800 })
        await page.goto('/forms/delivery')
        const firstName = await boxOf(page, 'First name')
        const lastName = await boxOf(page, 'Last name')
        expect(lastName.y).toBeGreaterThan(firstName.y + firstName.height)
        expect(Math.abs(lastName.x - firstName.x)).toBeLessThanOrEqual(1)
        await page.setViewportSize({ width: 1280, height: 900 })
      })

      await test.step('APP-FORMS-COLUMNS-005: without JavaScript the halves share a row and the form is stored', async () => {
        await page.goto('/forms/delivery')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
          viewport: { width: 1280, height: 900 },
        })
        const still = await noScript.newPage()
        await still.goto('/forms/delivery')
        expectSameRow(await boxOf(still, 'First name'), await boxOf(still, 'Last name'))
        await control(still, 'First name').fill('Lucie')
        await control(still, 'Last name').fill('Moreau')
        await still.getByRole('button', { name: 'Book my delivery' }).click()
        await expect
          .poll(async () => (await executeQuery('SELECT first_name FROM deliveries')).rows)
          .toEqual([{ first_name: 'Lucie' }])
        await noScript.close()
      })

      // Boot 2 of 3: the delivery form in two steps and a pickup form (step 006)
      await test.step('APP-FORMS-COLUMNS-006: each step lays out its own rows and a section ends a row', async () => {
        await startServerWithSchema(bakeryStepsApp, { freshDatabase: true })
        await page.goto('/forms/delivery')
        expectSameRow(await boxOf(page, 'First name'), await boxOf(page, 'Last name'))
        await control(page, 'First name').fill('Lucie')
        await control(page, 'Last name').fill('Moreau')
        await page.getByRole('button', { name: 'Next' }).click()
        await expect(control(page, 'Postcode')).toBeVisible()
        expectSameRow(await boxOf(page, 'Postcode'), await boxOf(page, 'City'))
        await page.goto('/forms/pickup')
        const firstName = await boxOf(page, 'First name')
        const phone = await boxOf(page, 'Phone')
        expect(phone.y).toBeGreaterThan(firstName.y + firstName.height)
        expect(Math.abs(phone.x - firstName.x)).toBeLessThanOrEqual(1)
      })

      // Boot 3 of 3: a form refused when the config is read (step 007)
      await test.step('APP-FORMS-COLUMNS-007: width on a one-question form is refused when the config is read', async () => {
        await expect(
          startServerWithSchema(bakeryApp('bakery-regression-refused', { layout: 'one-question' }))
        ).rejects.toThrow(
          "Form 'delivery': question 'first_name' sets width, but a one-question form shows one question per screen; remove width"
        )
      })
    }
  )
})
