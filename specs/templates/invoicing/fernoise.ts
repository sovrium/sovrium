/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * The Fernoise demo, shared by the specs of the invoicing template: a small
 * business that supplies plants to offices and looks after them.
 *
 * An invoice that is final can be neither changed nor deleted, so a criterion
 * cannot put the seed back. Each one works on a client of its own instead, and
 * never on the demo's; only the storyline reads the figures of the seed.
 *
 * The names of the tables, fields and buttons read here are the contract
 * written in `docs/user-stories/template-apps/invoicing/stories.md`.
 */

const CONFIG_PATH = templateConfig('invoicing')
const PASSWORD = 'Fernoise-Demo-Password-2026'

export const AGATHE = 'agathe.ferrand@fernoise.example'
export const NILS = 'nils.ormeau@fernoise.example'
export const COLETTE = 'colette.bray@fernoise.example'

/** What a refused change of a final invoice answers. */
export const FINAL_MESSAGE = /final.*can no longer change.*credit note/i

/** The day `days` from today, as the app writes a date. */
export const day = (days = 0): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

/** The day `days` from today, as an invoice writes it in both languages: `09/12/2026`. */
export const paperDay = (days = 0): string => day(days).split('-').toReversed().join('/')

/** A booted copy, with a client signed in as each of the three people. */
export interface Office {
  readonly url: string
  /** Agathe, who owns the business. */
  readonly owner: APIRequestContext
  /** Nils, who prepares quotes and invoices. */
  readonly assistant: APIRequestContext
  /** Colette, the accountant, who reads. */
  readonly accountant: APIRequestContext
}

interface OfficeOptions {
  /** Whether the demo's records are written; without them the app starts empty. */
  readonly demo?: boolean
  readonly env?: Readonly<Record<string, string>>
}

async function signedIn(url: string, email: string): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: url })
  const response = await api.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
  })
  if (!response.ok()) {
    throw new Error(`sign-in as ${email} answered ${response.status()}: ${await response.text()}`)
  }
  return api
}

/** Boot one copy for the whole `describe` it is called in. */
export function useOffice({ demo = true, env: extra = {} }: OfficeOptions = {}): () => Office {
  const booted: { office?: Office; server?: CliServerResult; dataDir?: string } = {}

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-invoicing-'))
    booted.dataDir = dataDir
    const env = {
      SOVRIUM_DATA_DIR: dataDir,
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      AUTH_SECRET: 'invoicing-template-spec-auth-secret-0123',
      AUTH_ADMIN_EMAIL: AGATHE,
      AUTH_ADMIN_PASSWORD: PASSWORD,
      AUTH_ADMIN_NAME: 'Agathe Ferrand',
      SOVRIUM_SEED_PASSWORD: PASSWORD,
      SMTP_HOST: '',
      ...extra,
    }
    if (demo) {
      const seeded = await captureCliCommand('seed', [CONFIG_PATH, '--today', day()], {
        env,
        timeout: 90_000,
      })
      if (seeded.exitCode !== 0) {
        throw new Error(
          `sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`
        )
      }
    }
    const server = await startCliWithConfigFile(CONFIG_PATH, { port: 0, dataDir, env })
    booted.server = server
    const owner = await signedIn(server.url, AGATHE)
    booted.office = {
      url: server.url,
      owner,
      assistant: demo ? await signedIn(server.url, NILS) : owner,
      accountant: demo ? await signedIn(server.url, COLETTE) : owner,
    }
  })

  test.afterAll(async () => {
    await booted.server?.cleanup()
    if (booted.dataDir !== undefined) await rm(booted.dataDir, { recursive: true, force: true })
  })

  return () => {
    if (booted.office === undefined) throw new Error('the template did not boot')
    return booted.office
  }
}

/** Open a session for `email` in the page's cookie jar, then a page of the app. */
export async function openAs(
  page: Page,
  { url }: Office,
  email: string,
  path: string
): Promise<void> {
  // Leave the page of the step before, and before the session changes: a page left
  // open under another session loads itself again in full on the next live write, and
  // that load would cut short the visit below
  await page.goto('about:blank')
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: PASSWORD },
  })
  expect(response.ok()).toBe(true)
  await page.goto(`${url}${path}`)
}

type Fields = Readonly<Record<string, unknown>>

export interface Row {
  readonly id: string
  readonly fields: Fields
}

/** Write a record, and say which one it is. */
export async function add(api: APIRequestContext, table: string, fields: Fields): Promise<string> {
  const response = await api.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), await response.text()).toBe(201)
  return String(((await response.json()) as { readonly id: string | number }).id)
}

export const fieldsOf = async (
  api: APIRequestContext,
  table: string,
  id: string
): Promise<Fields> => {
  const response = await api.get(`/api/tables/${table}/records/${id}`)
  expect(response.status(), `${table} ${id}`).toBe(200)
  return ((await response.json()) as { readonly fields: Fields }).fields
}

/** The records of a table whose link `field` names `id`, in the order written. */
export async function linkedTo(
  api: APIRequestContext,
  table: string,
  [field, id]: readonly [string, string]
): Promise<readonly Row[]> {
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field, operator: 'equals', value: id }] })
  )
  const response = await api.get(`/api/tables/${table}/records?limit=100&filter=${filter}`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as {
    readonly records: readonly { readonly id: string | number; readonly fields: Fields }[]
  }
  return records
    .map((row) => ({ id: String(row.id), fields: row.fields }))
    .toSorted((a, b) => Number(a.id) - Number(b.id))
}

/** Press one of a record's buttons, and answer the response as it is. */
export const pressRaw = (
  api: APIRequestContext,
  [table, id]: readonly [string, string],
  button: string
) => api.post(`/api/tables/${table}/records/${id}/buttons/${button}`, { data: {} })

/** Press one of a record's buttons, which does what it says. */
export async function press(
  api: APIRequestContext,
  record: readonly [string, string],
  button: string
): Promise<void> {
  const response = await pressRaw(api, record, button)
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  // A run that stops early, having no more to do, reads `skipped`
  const { status } = JSON.parse(text) as { readonly status: string }
  expect(['completed', 'skipped'], `${button}: ${text}`).toContain(status)
}

/** Change a record, and answer the response as it is. */
export const change = (
  api: APIRequestContext,
  [table, id]: readonly [string, string],
  fields: Fields
) => api.patch(`/api/tables/${table}/records/${id}`, { data: { fields } })

/** Wait until a record reads as told. */
export const expectRecord = (
  api: APIRequestContext,
  [table, id]: readonly [string, string],
  expected: Fields
): Promise<void> =>
  expect
    .poll(() => fieldsOf(api, table, id), { timeout: 20_000, message: `${table} ${id}` })
    .toMatchObject(expected)

const clients = { count: 0 }

/** A client nobody else in the suite touches, with an address unless told otherwise. */
export async function newClient(
  { assistant }: Office,
  fields: Fields = {}
): Promise<{ readonly id: string; readonly name: string }> {
  clients.count += 1
  const name = `Maison Aubépine ${process.pid}-${clients.count}`
  const id = await add(assistant, 'companies', {
    name,
    address: '4 cours des Tanneurs Rêveurs',
    city: 'Nantes',
    ...fields,
  })
  return { id, name }
}

export interface Line {
  readonly label: string
  readonly quantity: number
  readonly price: number
  readonly vat_rate: string
}

/** One line of 100 euros before tax, 120 with tax. */
export const VISIT: Line = { label: 'Monthly visit', quantity: 1, price: 100, vat_rate: '20' }

/** A draft invoice prepared by Nils for a client, with its lines. */
export async function draftInvoice(
  { assistant }: Office,
  client: string,
  lines: readonly Line[] = [VISIT]
): Promise<string> {
  const invoice = await add(assistant, 'invoices', { client, subject: 'Plants of the hall' })
  for (const line of lines) await add(assistant, 'invoice_lines', { invoice, ...line })
  return invoice
}

/** Agathe makes an invoice final, and waits for its number. */
export async function makeFinal({ owner }: Office, invoice: string): Promise<string> {
  await press(owner, ['invoices', invoice], 'make_final')
  await expectRecord(owner, ['invoices', invoice], { status: 'final' })
  return String((await fieldsOf(owner, 'invoices', invoice))['number'])
}

/** A final invoice of a client. */
export async function finalInvoice(
  office: Office,
  client: string,
  lines: readonly Line[] = [VISIT]
): Promise<string> {
  const invoice = await draftInvoice(office, client, lines)
  await makeFinal(office, invoice)
  return invoice
}

/** An accepted quote, with its lines and the share asked as a deposit. */
export async function acceptedQuote(
  { assistant }: Office,
  client: string,
  { lines = [VISIT], deposit = 30 }: { readonly lines?: readonly Line[]; readonly deposit?: number }
): Promise<string> {
  const quote = await add(assistant, 'quotes', {
    client,
    subject: 'Plants of the hall',
    valid_until: day(30),
    deposit_percent: deposit,
  })
  for (const line of lines) await add(assistant, 'quote_lines', { quote, ...line })
  await press(assistant, ['quotes', quote], 'mark_sent')
  await press(assistant, ['quotes', quote], 'accept')
  return quote
}

const past = { count: 0 }

/** An invoice made by the tool used before, brought in as its file gives it. */
export async function broughtIn(
  { owner }: Office,
  client: { readonly name: string },
  fields: Fields = {}
): Promise<{ readonly id: string; readonly number: string }> {
  past.count += 1
  const number = String(fields['number'] ?? `2026/${process.pid}-${past.count}`)
  await add(owner, 'past_invoices', {
    client_name: client.name,
    number,
    issued_on: day(-60),
    due_on: day(-30),
    before_tax: 200,
    tax: 40,
    total: 240,
    came_from: 'the tool used before',
    ...fields,
  })
  const kept = async () => (await linkedTo(owner, 'invoices', ['number', number]))[0]
  await expect.poll(kept, { timeout: 20_000, message: `the invoice ${number}` }).toBeDefined()
  return { id: (await kept())!.id, number }
}

/** The digits a number ends with: its place in its series. */
export const placeOf = (number: unknown): number => Number(/(\d+)$/.exec(String(number))?.[1])

/** What a line says, for comparing the lines of two papers. */
export const saysOf = ({ fields }: Row) => ({
  label: fields['label'],
  quantity: Number(fields['quantity']),
  price: Number(fields['price']),
  vat_rate: fields['vat_rate'],
})

/** The record rows of a page's grids, without the row to type in. */
export const recordRows = (page: Page): Locator =>
  page.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** The button that writes a reminder, in the row of a client on the page of who owes me. */
export const remindButton = (page: Page, client: string): Locator =>
  recordRows(page).filter({ hasText: client }).getByRole('button', { name: 'Remind', exact: true })

/** An amount as a page may write it: `3,240`, `3 240` or `3240`. */
export const amount = (euros: number): RegExp =>
  new RegExp(String(euros).replace(/\B(?=(\d{3})+$)/g, '[\\s,.\\u00a0\\u202f]?'))

/** Pick `option` in the form's list labelled `label`. */
export async function choose(page: Page, label: RegExp, option: string): Promise<void> {
  const trigger = page.getByLabel(label).first()
  await expect(trigger).toBeEnabled({ timeout: 15_000 })
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toContainText(option)
}
