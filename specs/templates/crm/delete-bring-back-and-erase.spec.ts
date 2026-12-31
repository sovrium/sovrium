/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  agree,
  isoDay,
  NORA,
  opened,
  part,
  press,
  rows,
  say,
  search,
  sendEnquiry,
  TOM,
  unique,
  uniquePhone,
  useTemplate,
  type Visit,
} from './demo'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the crm template: deleting, bringing back and erasing
 *
 * Source: docs/user-stories/template-apps/crm/stories.md (US-TEMPLATE-CRM-011)
 */

const app = useTemplate()

/** Bring a deleted record back, from a tab of the bin. */
async function bringBack({ page, open }: Visit, tab: string, what: string): Promise<void> {
  const row = rows(page).filter({ hasText: what })
  await open(`/bin?tab=${tab}`)
  await press(row, say('bin.back'))
  await expect(page.getByText(say('bin.back-done'))).toBeVisible()
  await open(`/bin?tab=${tab}`)
  await expect(row).toHaveCount(0)
}

/** Delete the record whose sheet is open. */
async function deleteFromSheet(page: Page): Promise<void> {
  await press(opened(page), say('ui.delete'))
  await agree(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function expectContactDeletedAndBroughtBack(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, person, company } = await tom.customer()
  const said = unique('Asked for a second quote')
  await tom.add('activities', { contact: Number(contactId), notes: said, date: isoDay(0) })
  await tom.open(`/contacts/${contactId}`)
  await press(page.getByRole('main'), say('ui.delete'))
  await agree(page)
  await expect(page).toHaveURL(/\/contacts$/)
  await search(page, 'contacts.search', person)
  await expect(page.getByRole('main').getByText(say('contacts.none'))).toBeVisible()

  const nora = await app.as(page, NORA)
  await bringBack(nora, 'contacts', person)
  await nora.open(`/contacts/${contactId}`)
  await expect(page.getByRole('main').getByRole('link', { name: company })).toBeVisible()
  await expect(part(page, say('activities.many'))).toContainText(said)
}

async function expectSheetsDelete(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId } = await tom.customer()
  const contact = Number(contactId)
  const said = unique('Noted twice by mistake')
  const task = unique('Planned twice by mistake')
  const visitor = unique('Basil Thorne')
  await tom.add('activities', { contact, notes: said, date: isoDay(0) })
  await tom.add('tasks', { contact, title: task, due_date: isoDay(1) })
  await sendEnquiry(await app.anyone(page), { name: visitor })
  await app.as(page, TOM)
  await tom.openUntil('/today', () =>
    expect(part(page, say('today.due'))).toContainText(visitor, { timeout: 2000 })
  )

  const history = part(page, say('activities.many'))
  await tom.open(`/contacts/${contactId}`)
  await history.getByText(said).click()
  await deleteFromSheet(page)
  await part(page, say('section.next')).getByRole('link', { name: task }).click()
  await deleteFromSheet(page)
  await tom.open(`/contacts/${contactId}`)
  await expect(history).not.toContainText(said)
  await expect(part(page, say('section.next'))).not.toContainText(task)
  await tom.open('/enquiries')
  await rows(page).filter({ hasText: visitor }).getByText(visitor).click()
  await deleteFromSheet(page)
  await tom.open('/enquiries')
  await expect(rows(page).filter({ hasText: 'Lucie Barrow' })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: visitor })).toHaveCount(0)
  await tom.openUntil('/today', () =>
    expect(part(page, say('today.due'))).not.toContainText(visitor, { timeout: 2000 })
  )

  const nora = await app.as(page, NORA)
  await bringBack(nora, 'calls', said)
  await bringBack(nora, 'tasks', task)
  await bringBack(nora, 'enquiries', visitor)
  await nora.open(`/contacts/${contactId}`)
  await expect(history).toContainText(said)
  await expect(part(page, say('section.next'))).toContainText(task)
  await nora.open('/enquiries')
  await expect(rows(page).filter({ hasText: visitor })).toHaveCount(1)
}

async function expectErasedUnlessNamed(page: Page): Promise<void> {
  const nora = await app.as(page, NORA)
  const { companyId, company: named } = await nora.customer()
  const alone = unique('Fenwick Mills')
  const aloneId = await nora.add('companies', { name: alone })
  for (const id of [companyId, aloneId]) {
    await nora.open(`/companies/${id}`)
    await press(page.getByRole('main'), say('ui.delete'))
    await agree(page)
    await expect(page).toHaveURL(/\/companies$/)
  }
  const erase = async (company: string, answer: string) => {
    await nora.open('/bin?tab=companies')
    await press(rows(page).filter({ hasText: company }), say('bin.erase'))
    await agree(page)
    await expect(page.getByText(say(answer))).toBeVisible()
  }
  await erase(named, 'bin.erase-linked')
  await erase(alone, 'bin.erase-done')
  await nora.open('/bin?tab=companies')
  await expect(rows(page).filter({ hasText: named })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: alone })).toHaveCount(0)
}

/** Every record of a table as the app gives it, and those waiting in the bin. */
async function everyRecord(visit: Visit, table: string, from = 0): Promise<string> {
  const here = await visit.read(`/api/tables/${table}/records?limit=100&offset=${from}`)
  const { records } = JSON.parse(here) as { readonly records: readonly unknown[] }
  return records.length === 100
    ? here + (await everyRecord(visit, table, from + 100))
    : here + (await visit.read(`/api/tables/${table}/trash`))
}

const TABLES = ['contacts', 'companies', 'deals', 'tasks', 'activities', 'enquiries']

/** The tables that say one of these words somewhere, the bin included. */
async function tablesThatSay(visit: Visit, words: readonly string[]): Promise<readonly string[]> {
  const found: string[] = []
  for (const table of TABLES) {
    const everything = await everyRecord(visit, table)
    if (words.some((word) => everything.includes(word))) found.push(table)
  }
  return found
}

/** Erase a person from their page, which asks for their name first. */
async function erase({ page, open }: Visit, contactId: string, person: string): Promise<void> {
  await open(`/contacts/${contactId}`)
  await press(page, say('action.erase'))
  const asked = page.getByRole('alertdialog')
  const agreed = asked.getByRole('button', { name: say('action.erase') })
  await expect(asked).toContainText(say('action.erase-title'))
  await expect(asked).toContainText(say('action.erase-ask'))
  await expect(agreed).toBeDisabled()
  await asked.getByRole('textbox').fill(person)
  await agreed.click()
  await expect(page).toHaveURL(/\/contacts$/, { timeout: 30_000 })
}

async function expectCustomerErased(page: Page): Promise<void> {
  const tom = await app.as(page, TOM)
  const { contactId, companyId, dealId, person, deal } = await tom.customer()
  const contact = Number(contactId)
  const said = unique('Would rather be left alone')
  await tom.add('activities', { contact, company: Number(companyId), notes: said })
  await erase(tom, contactId, person)
  await search(page, 'contacts.search', person)
  await expect(page.getByRole('main').getByText(say('contacts.none'))).toBeVisible()
  await tom.open(`/deals/${dealId}`)
  await expect(page.getByRole('heading', { level: 1, name: deal })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(person)
  await tom.open(`/companies/${companyId}`)
  await expect(part(page, say('activities.many'))).toContainText(said)
  await expect(page.getByRole('main')).not.toContainText(person)
}

/** What erasing a person leaves in the bin, and the words it must stop giving. */
interface LeftInBin {
  readonly records: Readonly<Record<'contacts' | 'tasks' | 'enquiries', string>>
  readonly words: readonly string[]
}

/** The id of the call to make that an enquiry asked for: its title starts with the visitor's name. */
async function callToMakeOf(visit: Visit, visitor: string): Promise<string> {
  const found = await visit.read(
    `/api/tables/tasks/records?limit=100&q=${encodeURIComponent(visitor)}`
  )
  const { records } = JSON.parse(found) as {
    readonly records: readonly {
      readonly id: string | number
      readonly fields: { readonly title?: unknown }
    }[]
  }
  const calls = records.filter(({ fields }) => String(fields.title).startsWith(visitor))
  expect(calls, `calls to make for ${visitor}`).toHaveLength(1)
  return String(calls[0]!.id)
}

/** The ids waiting in the bin of a table. */
async function idsInBin(visit: Visit, table: string): Promise<readonly string[]> {
  const bin = JSON.parse(await visit.read(`/api/tables/${table}/trash`)) as {
    readonly records: readonly { readonly id: string | number }[]
  }
  return bin.records.map(({ id }) => String(id))
}

/**
 * An admin empties the bin of the erased people: until then the history of each
 * record gives the old words, and afterwards it only says what was done.
 */
async function expectHistoryClearedFromBin(
  nora: Visit,
  { records, words }: LeftInBin
): Promise<void> {
  const { page, open, read } = nora
  const historyOf = (table: string, id: string) =>
    read(`/api/tables/${table}/records/${id}/history`)
  const erased = rows(page).filter({ hasText: say('contact.erased') })
  for (const [table, id] of Object.entries(records)) {
    expect(await idsInBin(nora, table), `${table} in the bin`).toContain(id)
    const before = await historyOf(table, id)
    expect(
      words.some((word) => before.includes(word)),
      `the history of ${table} before it is erased for good`
    ).toBe(true)

    await open(`/bin?tab=${table}`)
    await expect(erased.first()).toBeVisible()
    for (let left = await erased.count(); left > 0; left -= 1) {
      await press(erased.first(), say('bin.erase'))
      await agree(page)
      await expect(page.getByText(say('bin.erase-done'))).toBeVisible()
      await open(`/bin?tab=${table}`)
      await expect(erased).toHaveCount(left - 1)
    }

    expect(await idsInBin(nora, table), `${table} erased for good`).not.toContain(id)
    const after = await historyOf(table, id)
    expect(after, `the history of ${table} still says what was done`).toContain('permanent_delete')
    for (const word of words) expect(after, `the history of ${table}`).not.toContain(word)
  }
}

/** A visitor asks through the public form, becomes a contact with a deal, then asks to be forgotten. */
async function expectVisitorErased(page: Page, company?: string): Promise<LeftInBin> {
  const name = unique('Imogen Slate')
  const phone = uniquePhone()
  const message = unique('My barn is behind the old chapel')
  await sendEnquiry(await app.anyone(page), { name, phone, message, company })

  const tom = await app.as(page, TOM)
  await tom.open('/enquiries')
  await press(rows(page).filter({ hasText: name }), say('enquiry.follow'))
  await expect(page.getByText(say('enquiry.follow-done'))).toBeVisible()
  const contactId = await tom.idOf('contacts', name)
  await tom.add('contacts', { name: unique('I. Slate'), maybe_same_as: Number(contactId) })
  const nora = await app.as(page, NORA)
  expect(await tablesThatSay(nora, [name, phone, message])).toEqual(
    expect.arrayContaining(['contacts', 'deals', 'tasks', 'enquiries'])
  )
  const enquiryId = await nora.idOf('enquiries', name)
  const taskId = await callToMakeOf(nora, name)

  await erase(await app.as(page, TOM), contactId, name)
  await app.as(page, NORA)
  expect(await tablesThatSay(nora, [name, phone, message])).toEqual([])
  await nora.open('/bin?tab=contacts')
  await expect(
    rows(page)
      .filter({ hasText: say('contact.erased') })
      .first()
  ).toBeVisible()
  return {
    records: { contacts: contactId, tasks: taskId, enquiries: enquiryId },
    words: [name, phone, message],
  }
}

async function expectPersonErased(page: Page): Promise<void> {
  await expectCustomerErased(page)
  const left = await expectVisitorErased(page)
  await expectHistoryClearedFromBin(await app.as(page, NORA), left)
  await expectVisitorErased(page, unique('Slate Orchard'))
}

test(
  'APP-TEMPLATE-CRM-193: a member deletes a contact, and an admin brings them back from the bin with their company and their calls',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a contact with a company and a call
    // WHEN: a member deletes them, then an admin brings them back from the bin
    // THEN: the contact leaves the list, and returns with the company and the call
    await expectContactDeletedAndBroughtBack(page)
  }
)

test(
  'APP-TEMPLATE-CRM-194: a call, a task and an enquiry are deleted from their own sheet, an admin brings each of them back, and an enquiry takes its call to make along',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a call, a task and an enquiry added by mistake
    // WHEN: each is deleted from its own sheet, and an admin opens the bin
    // THEN: all three are gone, with the call the enquiry asked for, and all three come back
    await expectSheetsDelete(page)
  }
)

test(
  'APP-TEMPLATE-CRM-195: a deleted company that a deal still names stays in the bin with the reason, and one that nothing names is erased for good',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: two deleted companies, one of which a deal still names
    // WHEN: an admin erases both for good
    // THEN: the first stays and the app says why, the second is gone
    await expectErasedUnlessNamed(page)
  }
)

test(
  'APP-TEMPLATE-CRM-196: erasing a person asks for their name, then no list and no page gives their name, their phone number or their message, what was made from their enquiry included, their calls and deals stay, and what was emptied waits in the bin, where an admin who erases it for good clears the old words from its history',
  { tag: ['@spec', '@domain:templates'] },
  async ({ page }) => {
    // GIVEN: a customer with a call and a deal, and two visitors whose requests became deals
    // WHEN: a member types the name of each and erases them
    // THEN: nothing says who they were or what they wrote, and the call and the deal are there
    // AND: the emptied contact, call to make and enquiry are in the bin, and once an admin
    // erases them for good their history no longer gives the old words
    await expectPersonErased(page)
  }
)

test(
  'APP-TEMPLATE-CRM-DELETE-AND-ERASE-REGRESSION: people repair a mistake, and forget someone who asked',
  { tag: ['@regression', '@domain:templates'] },
  async ({ page }) => {
    test.setTimeout(300_000)

    await test.step('APP-TEMPLATE-CRM-193: a contact, deleted then brought back', () =>
      expectContactDeletedAndBroughtBack(page))

    await test.step('APP-TEMPLATE-CRM-194: a call, a task, an enquiry', () =>
      expectSheetsDelete(page))

    await test.step('APP-TEMPLATE-CRM-195: erased for good unless named', () =>
      expectErasedUnlessNamed(page))

    await test.step('APP-TEMPLATE-CRM-196: a person erased', () => expectPersonErased(page))
  }
)
