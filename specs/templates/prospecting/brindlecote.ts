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
 * The Brindlecote Cycle Care demo, shared by the specs of the prospecting
 * template: a workshop of four that looks after the bicycles of the people who
 * work in an office.
 *
 * Each criterion works on people, a company and a sequence of its own, so that
 * none depends on what another left behind; only the storyline reads the demo.
 *
 * The names of the tables, fields and buttons read here are the contract
 * written in `docs/user-stories/template-apps/prospecting/stories.md`.
 */

const CONFIG_PATH = templateConfig('prospecting')
const PASSWORD = 'Brindlecote-Demo-Password-2026'

export const NELL = 'nell.ashdown@brindlecote.example'
export const TOMAS = 'tomas.reyl@brindlecote.example'

/** What a refused start, or a refused message, answers. */
export const REFUSED_MESSAGE = /asked not to be written to again/i

/** The day `days` from today, as the app writes a date. */
export const day = (days = 0): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const isWeekend = (date: string): boolean => [0, 6].includes(new Date(date).getUTCDay())

/** The day `wait` working days after today, or the first working day from today. */
export function workingDay(wait = 0, closed: readonly string[] = []): string {
  const isOpen = (date: string) => !isWeekend(date) && !closed.includes(date)
  const open = Array.from({ length: 60 }, (_, index) => day(index)).filter(
    (date, index) => isOpen(date) && (index > 0 || wait === 0)
  )
  return open[Math.max(wait - 1, 0)]!
}

/** A booted copy, with a client signed in as each of the two people. */
export interface Workshop {
  readonly url: string
  /** Nell, who runs the workshop and writes to companies. */
  readonly nell: APIRequestContext
  /** Tomas, who works at the bench and helps with the calls. */
  readonly tomas: APIRequestContext
}

interface WorkshopOptions {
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
export function useWorkshop({
  demo = true,
  env: extra = {},
}: WorkshopOptions = {}): () => Workshop {
  const booted: { workshop?: Workshop; server?: CliServerResult; dataDir?: string } = {}

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-prospecting-'))
    booted.dataDir = dataDir
    const env = {
      SOVRIUM_DATA_DIR: dataDir,
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      AUTH_SECRET: 'prospecting-template-spec-auth-secret-012',
      AUTH_ADMIN_EMAIL: NELL,
      AUTH_ADMIN_PASSWORD: PASSWORD,
      AUTH_ADMIN_NAME: 'Nell Ashdown',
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
    const nell = await signedIn(server.url, NELL)
    booted.workshop = {
      url: server.url,
      nell,
      tomas: demo ? await signedIn(server.url, TOMAS) : nell,
    }
  })

  test.afterAll(async () => {
    await booted.server?.cleanup()
    if (booted.dataDir !== undefined) await rm(booted.dataDir, { recursive: true, force: true })
  })

  return () => {
    if (booted.workshop === undefined) throw new Error('the template did not boot')
    return booted.workshop
  }
}

/** Open a session in the page's cookie jar, as Nell unless told otherwise, then a page of the app. */
export async function openPage(
  page: Page,
  { url }: Workshop,
  path: string,
  email: string = NELL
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

/** The records of a table whose field reads `value`, in the order written. */
export async function where(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, string]
): Promise<readonly Row[]> {
  const filter = encodeURIComponent(JSON.stringify({ and: [{ field, operator: 'equals', value }] }))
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
  const { status } = JSON.parse(text) as { readonly status: string }
  expect(status, `${button}: ${text}`).toBe('completed')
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

const made = { count: 0 }

/** A number nothing else in the run carries, for a name or an address. */
export const nextNumber = (): string => {
  made.count += 1
  return `${process.pid}-${made.count}`
}

/** A company nobody else in the suite touches. */
export async function newCompany({
  tomas,
}: Workshop): Promise<{ readonly id: string; readonly name: string; readonly domain: string }> {
  const number = nextNumber()
  const name = `Fallowgate ${number}`
  const domain = `fallowgate-${number}.example`
  // The website as people write it, with no https:// in front: it is saved as it is.
  return { id: await add(tomas, 'companies', { name, website: domain }), name, domain }
}

/** Somebody who can be written to: a name, an address, and where it comes from. */
export async function newPerson(
  { tomas }: Workshop,
  fields: Fields = {}
): Promise<{ readonly id: string; readonly email: string }> {
  const email = String(fields['email'] ?? `wren.${nextNumber()}@fallowgate.example`)
  const id = await add(tomas, 'contacts', {
    first_name: 'Wren',
    last_name: 'Hallam',
    found_in: 'Their website',
    ...fields,
    email,
  })
  return { id, email }
}

interface StepWords {
  readonly kind?: string
  readonly wait_days?: number
  readonly subject?: string
  readonly text?: string
  readonly what_to_do?: string
}

const TWO_EMAILS: readonly StepWords[] = [
  { subject: 'Your bicycles', text: 'Hello {first name}, how many of you ride to work?' },
  { subject: 'One day is enough', text: 'Hello {first name}, a day covers twenty bicycles.' },
]

/** A sequence Nell has written, turned on unless told otherwise. */
export async function newSequence(
  { nell }: Workshop,
  {
    steps = TWO_EMAILS,
    on = true,
  }: { readonly steps?: readonly StepWords[]; readonly on?: boolean } = {}
): Promise<{ readonly id: string; readonly name: string; readonly steps: readonly string[] }> {
  const name = `Bicycles in order ${nextNumber()}`
  const id = await add(nell, 'sequences', {
    name,
    sender_line: 'Nell Ashdown, Brindlecote Cycle Care',
  })
  const ready = () => where(nell, 'steps', ['sequence', id])
  await expect.poll(async () => (await ready()).length, { timeout: 20_000 }).toBe(3)
  for (const step of await ready()) {
    expect((await nell.delete(`/api/tables/steps/records/${step.id}`)).ok()).toBe(true)
  }
  const written: string[] = []
  for (const [index, step] of steps.entries()) {
    written.push(
      await add(nell, 'steps', {
        sequence: id,
        position: index + 1,
        kind: 'Email',
        wait_days: index === 0 ? 0 : 2,
        ...step,
      })
    )
  }
  if (on) await press(nell, ['sequences', id], 'turn_on')
  return { id, name, steps: written }
}

/** The messages, calls and things to do prepared for a person, the first one first. */
export const messagesOf = ({ nell }: Workshop, person: string): Promise<readonly Row[]> =>
  where(nell, 'messages', ['contact', person])

/** Wait until `count` messages were prepared for a person, and answer the last. */
export async function lastMessage(
  workshop: Workshop,
  person: string,
  count: number
): Promise<string> {
  const all = () => messagesOf(workshop, person)
  await expect
    .poll(async () => (await all()).length, { timeout: 20_000, message: `messages of ${person}` })
    .toBe(count)
  return (await all()).at(-1)!.id
}

/** Put a person in a sequence, and answer the first message prepared. */
export async function putIn(workshop: Workshop, person: string, sequence: string): Promise<string> {
  const response = await change(workshop.tomas, ['contacts', person], { put_in: sequence })
  expect(response.status(), await response.text()).toBe(200)
  return lastMessage(workshop, person, 1)
}

/** Note what somebody answered, as the form does. */
export const answered = (
  { tomas }: Workshop,
  person: string,
  what_next: string,
  fields: Fields = {}
): Promise<string> =>
  add(tomas, 'answers', { contact: person, received_on: day(), what_next, ...fields })

/** Bring rows in from a file, as the Import button does. */
export async function bringIn(
  { nell }: Workshop,
  table: string,
  rows: readonly Fields[]
): Promise<{ readonly created: number; readonly skipped: number }> {
  const response = await nell.post(`/api/tables/${table}/records/import`, {
    data: { records: rows.map((fields) => ({ fields })), strategy: 'match' },
  })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as { readonly created: number; readonly skipped: number }
}

/** The record rows of a page's grids, without the row to type in. */
export const recordRows = (page: Page): Locator =>
  page.locator('table tbody tr:not([data-add-row]):has(td[data-field])')

/** Where the page offers the draft: a link or a button. */
export const draftControl = (page: Page): Locator =>
  page
    .getByRole('button', { name: 'Open in my mail' })
    .or(page.getByRole('link', { name: 'Open in my mail' }))
    .first()

/**
 * Press Open in my mail, and read the draft handed to the mail program. Such an
 * address loads no page and sends no request, so the destination of the
 * navigation is the only thing to read.
 */
export async function openDraft(page: Page): Promise<{
  readonly to: string
  readonly subject: string
  readonly body: string
}> {
  const control = draftControl(page)
  await expect(control).toBeVisible()
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { __drafts: seen })
    const { navigation } = window as unknown as {
      readonly navigation: {
        readonly addEventListener: (
          type: 'navigate',
          listener: (event: { readonly destination: { readonly url: string } }) => void
        ) => void
      }
    }
    navigation.addEventListener('navigate', ({ destination }) => {
      if (destination.url.startsWith('mailto:')) seen.push(destination.url)
    })
  })
  const drafts = () =>
    page.evaluate(() => (window as unknown as { readonly __drafts: readonly string[] }).__drafts)
  await control.click()
  await expect.poll(async () => (await drafts()).length, { message: 'a draft' }).toBe(1)
  const draft = new URL((await drafts())[0]!)
  const said = (name: string) =>
    decodeURIComponent(new RegExp(`[?&]${name}=([^&]*)`).exec(draft.search)?.[1] ?? '')
  return {
    to: decodeURIComponent(draft.pathname),
    subject: said('subject'),
    body: said('body').replaceAll('\r\n', '\n'),
  }
}

/** Pick `option` in the form's list labelled `label`. */
export async function choose(page: Page, label: RegExp, option: string): Promise<void> {
  const trigger = page.getByLabel(label).first()
  await expect(trigger).toBeEnabled({ timeout: 15_000 })
  await trigger.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(trigger).toContainText(option)
}
