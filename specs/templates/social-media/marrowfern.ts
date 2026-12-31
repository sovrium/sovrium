/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { request } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig, templatePath } from '@/specs/fixtures/templates'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page, Response } from '@playwright/test'

/**
 * The Marrowfern Nursery demo, shared by the specs of the social-media
 * template: a plant nursery that tells its village and its customers what is
 * ready, on three networks.
 *
 * Days are the substance of this template, so none of its specs reads the clock
 * or the time zone of the machine it runs on. Every copy boots on one instant
 * and in one zone (`SOVRIUM_DEV_CLOCK`, `SOVRIUM_TIMEZONE`), the demo is seeded
 * for that same day, and the browser is set to both.
 *
 * Each criterion works on posts of its own; only the storyline reads the demo,
 * and it puts back what it ticks.
 *
 * The names of the tables, fields and buttons read here are the contract
 * written in `docs/user-stories/template-apps/social-media/stories.md`.
 */

const CONFIG_PATH = templateConfig('social-media')
const PASSWORD = 'Marrowfern-Demo-Password-2026'
const INES = 'ines.corbray@marrowfern.example'
/** Teo helps her: a member like any other, who looks after no account. */
export const TEO = 'teo.lindahl@marrowfern.example'
const ZONE = 'Europe/Paris'

/** The Thursday the specs live on, the day after it and the day before. */
export const TODAY = '2027-03-18'
export const TOMORROW = '2027-03-19'
export const YESTERDAY = '2027-03-17'

/** An instant of the nursery's own clock, before its clocks change on 28 March. */
export const at = (day: string, hour: string): string => `${day}T${hour}:00+01:00`

/** What the pages call their lists, and the five questions as they are asked. */
export const LATE = 'Not ticked yet'
export const WITH_FIGURES = 'Your posts with figures'
export const WITHOUT_FIGURES = 'Published, no figure yet'
export const FIVE_QUESTIONS = [
  'Somebody can be recognised in it',
  'It is paid for, or something was offered',
  'Somebody else made the pictures or the words',
  'An AI made the pictures or the words',
  'It gives a price',
] as const

/** The schedule of the reminder, as the template writes it, and one a spec can wait for. */
const REMINDER_SCHEDULE = 'every 15 minutes'
const QUICK_SCHEDULE = 'every 5 seconds'

/** A booted copy, with a client signed in as Ines, who publishes. */
export interface Nursery {
  readonly url: string
  readonly now: string
  readonly ines: APIRequestContext
}

interface NurseryOptions {
  /** Whether the demo's records are written; without them the app starts empty. */
  readonly demo?: boolean
  readonly engine?: DatabaseDialect
  /** The instant the copy lives on. */
  readonly now?: string
  /** Whether the reminder looks every few seconds rather than every quarter of an hour. */
  readonly quickReminder?: boolean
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

/** Copy the template beside the data, with a reminder a spec can wait for. */
async function withQuickReminder(dataDir: string): Promise<string> {
  const copy = join(dataDir, 'template')
  await cp(templatePath('social-media'), copy, { recursive: true })
  const written = await readdir(copy, { recursive: true, withFileTypes: true })
  const files = written
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => join(entry.parentPath, entry.name))
  const found = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(file, 'utf8')
      if (!text.includes(REMINDER_SCHEDULE)) return false
      await writeFile(file, text.replaceAll(REMINDER_SCHEDULE, QUICK_SCHEDULE))
      return true
    })
  )
  if (!found.includes(true)) throw new Error(`no automation runs ${REMINDER_SCHEDULE}`)
  return join(copy, basename(CONFIG_PATH))
}

/** Boot one copy for the whole `describe` it is called in. */
export function useNursery({
  demo = true,
  engine = 'sqlite',
  now = at(TODAY, '08:30'),
  quickReminder = false,
  env: extra = {},
}: NurseryOptions = {}): () => Nursery {
  const booted: {
    nursery?: Nursery
    server?: CliServerResult
    dataDir?: string
    database?: string
  } = {}

  test.use({ timezoneId: ZONE })

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-social-media-'))
    booted.dataDir = dataDir
    if (engine === 'postgres') booted.database = await createEmptyDatabase()
    const env = {
      SOVRIUM_DATA_DIR: dataDir,
      DATABASE_URL: booted.database ?? `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_TIMEZONE: ZONE,
      SOVRIUM_DEV_CLOCK: now,
      AUTH_SECRET: 'social-media-template-spec-auth-secret-01',
      AUTH_ADMIN_EMAIL: INES,
      AUTH_ADMIN_PASSWORD: PASSWORD,
      AUTH_ADMIN_NAME: 'Ines Corbray',
      SOVRIUM_SEED_PASSWORD: PASSWORD,
      SMTP_HOST: '',
      // Every page is opened with a sign-in of its own, more of them in a minute than a person makes
      RATE_LIMIT_WINDOW_SECONDS: '10',
      ...extra,
    }
    const config = quickReminder ? await withQuickReminder(dataDir) : CONFIG_PATH
    if (demo) {
      const seeded = await captureCliCommand('seed', [config, '--today', now.slice(0, 10)], {
        env,
        timeout: 90_000,
      })
      if (seeded.exitCode !== 0) {
        throw new Error(
          `sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`
        )
      }
    }
    const server = await startCliWithConfigFile(config, { port: 0, dataDir, env })
    booted.server = server
    booted.nursery = { url: server.url, now, ines: await signedIn(server.url, INES) }
  })

  test.afterAll(async () => {
    await booted.server?.cleanup()
    if (booted.database !== undefined) await dropReleasedBaseline(booted.database)
    if (booted.dataDir !== undefined) await rm(booted.dataDir, { recursive: true, force: true })
  })

  return () => {
    if (booted.nursery === undefined) throw new Error('the template did not boot')
    return booted.nursery
  }
}

/** Ines gives Teo his account, unless he has one, and he signs in. */
export async function welcomeTeo({ url, ines }: Nursery): Promise<APIRequestContext> {
  const given = await ines.post('/api/auth/admin/create-user', {
    data: { email: TEO, name: 'Teo Lindahl', password: PASSWORD, role: 'member' },
  })
  if (!given.ok()) expect(await given.text()).toMatch(/already exists/i)
  return signedIn(url, TEO)
}

/** Open a session in the page's cookie jar, as Ines unless told, then a page of the app, at the copy's hour. */
export async function openPage(
  page: Page,
  { url, now }: Nursery,
  path: string,
  email = INES
): Promise<void> {
  // Leave the page of the step before, and before the session changes: a page left
  // open under another session loads itself again in full on the next live write, and
  // that load would cut short the visit below
  await page.goto('about:blank')
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: PASSWORD },
  })
  expect(response.status(), await response.text()).toBe(200)
  await page.clock.setFixedTime(new Date(now))
  await page.goto(`${url}${path}`)
}

type Fields = Readonly<Record<string, unknown>>

interface Row {
  readonly id: string
  readonly fields: Fields
}

/** Write a record, and say which one it is. */
export async function add({ ines }: Nursery, table: string, fields: Fields): Promise<string> {
  const response = await ines.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(response.status(), await response.text()).toBe(201)
  return String(((await response.json()) as { readonly id: string | number }).id)
}

export async function fieldsOf({ ines }: Nursery, table: string, id: string): Promise<Fields> {
  const response = await ines.get(`/api/tables/${table}/records/${id}`)
  expect(response.status(), `${table} ${id}`).toBe(200)
  return ((await response.json()) as { readonly fields: Fields }).fields
}

/** The records of a table whose field reads `value`, in the order written. */
export async function where(
  { ines }: Nursery,
  table: string,
  [field, value]: readonly [string, string]
): Promise<readonly Row[]> {
  const filter = encodeURIComponent(JSON.stringify({ and: [{ field, operator: 'equals', value }] }))
  const response = await ines.get(`/api/tables/${table}/records?limit=100&filter=${filter}`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as {
    readonly records: readonly { readonly id: string | number; readonly fields: Fields }[]
  }
  return records
    .map((row) => ({ id: String(row.id), fields: row.fields }))
    .toSorted((a, b) => Number(a.id) - Number(b.id))
}

/** Press one of a record's buttons, which does what it says. */
export async function press(
  { ines }: Nursery,
  [table, id]: readonly [string, string],
  button: string
): Promise<void> {
  const response = await ines.post(`/api/tables/${table}/records/${id}/buttons/${button}`, {
    data: {},
  })
  const text = await response.text()
  expect(response.status(), text).toBe(200)
  const { status } = JSON.parse(text) as { readonly status: string }
  expect(status, `${button}: ${text}`).toBe('completed')
}

/** Change a record, and answer the response as it is. */
export const change = ({ ines }: Nursery, [table, id]: readonly [string, string], fields: Fields) =>
  ines.patch(`/api/tables/${table}/records/${id}`, { data: { fields } })

/** Change a record, and be told in words why it is not changed. */
export async function expectRefused(
  nursery: Nursery,
  post: string,
  fields: Fields,
  why: RegExp
): Promise<void> {
  const response = await change(nursery, ['posts', post], fields)
  const text = await response.text()
  expect(response.status(), text).toBe(400)
  expect(text).toMatch(why)
}

/** Wait until a record reads as told. */
export const expectRecord = (
  nursery: Nursery,
  [table, id]: readonly [string, string],
  expected: Fields
): Promise<void> =>
  expect
    .poll(() => fieldsOf(nursery, table, id), { timeout: 20_000, message: `${table} ${id}` })
    .toMatchObject(expected)

const made = { count: 0 }

/** A name nothing else in the run carries. */
export const named = (words: string): string => {
  made.count += 1
  return `${words} ${process.pid}-${made.count}`
}

/** A network of the nursery's own. It takes any length unless told otherwise. */
export const newNetwork = (nursery: Nursery, fields: Fields = {}): Promise<string> =>
  add(nursery, 'networks', { name: named('Notice board'), ...fields })

const ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

/** A picture as a person drops it on a form. */
export const picture = (name: string) => ({ name, mimeType: 'image/png', buffer: ONE_PIXEL })

/** Keep a picture, and answer what names it. */
export async function newPicture({ ines }: Nursery, name = 'fern.png'): Promise<string> {
  const response = await ines.post('/api/buckets/system/files', {
    multipart: { file: picture(name) },
  })
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { readonly key: string }).key
}

export interface Post {
  readonly id: string
  readonly title: string
  /** One version per network, in the order the networks were given. */
  readonly versions: readonly string[]
  readonly networks: readonly string[]
}

/** The versions of a post, one per network it was ticked for. */
export const versionsOf = (nursery: Nursery, post: string): Promise<readonly Row[]> =>
  where(nursery, 'versions', ['post', post])

const networkOf = ({ fields }: Row): string => {
  const { network } = fields as { readonly network: string | number | { readonly id: string } }
  return String(typeof network === 'object' ? network.id : network)
}

/** A draft with its words, ready on each of its networks. */
export async function newPost(
  nursery: Nursery,
  { networks, ...fields }: Fields & { readonly networks?: readonly string[] } = {}
): Promise<Post> {
  const title = String(fields['title'] ?? named('Ferns on the tables'))
  const on = networks ?? [await newNetwork(nursery)]
  const id = await add(nursery, 'posts', {
    state: 'Draft',
    text: 'The first ferns are on the tables.',
    ...fields,
    title,
    networks: on,
  })
  const ready = () => versionsOf(nursery, id)
  await expect
    .poll(async () => (await ready()).length, { timeout: 20_000, message: `versions of ${title}` })
    .toBe(on.length)
  const versions = await ready()
  return {
    id,
    title,
    networks: on,
    versions: on.map((network) => versions.find((row) => networkOf(row) === network)!.id),
  }
}

/** Answer the five questions with None of these. */
export async function noneOfThese(nursery: Nursery, post: string): Promise<void> {
  const response = await change(nursery, ['posts', post], { answered: true })
  expect(response.status(), await response.text()).toBe(200)
}

/** A post planned for `planned_for`, its questions answered. */
export async function plannedPost(
  nursery: Nursery,
  planned_for: string,
  fields: Fields & { readonly networks?: readonly string[] } = {}
): Promise<Post> {
  const post = await newPost(nursery, { ...fields, planned_for })
  await noneOfThese(nursery, post.id)
  const response = await change(nursery, ['posts', post.id], { state: 'Planned' })
  expect(response.status(), await response.text()).toBe(200)
  return post
}

/** The rows of the list that stands under a heading. */
export const listUnder = (page: Page, heading: string): Locator =>
  page
    .getByRole('heading', { name: heading, exact: true })
    .locator('xpath=following::table[1]')
    .locator('tbody tr:not([data-add-row]):has(td[data-field])')

/** Press a button of the page, and answer what the app said once it is done. */
export async function pressOnPage(page: Page, name: string): Promise<Response> {
  const answered = page.waitForResponse(
    (response) => response.request().method() !== 'GET' && response.url().includes('/api/')
  )
  await page.getByRole('button', { name, exact: true }).first().click()
  return answered
}

/**
 * Delete the record a page is about, with the button at the end of it: the app
 * asks first, a no changes nothing, and a yes leads back to the list.
 */
export async function deleteFromItsPage(
  page: Page,
  { title, warns, list }: { readonly title: string; readonly warns: string; readonly list: string }
): Promise<void> {
  const own = page.url()
  const deletes: string[] = []
  page.on('request', (sent) => {
    if (sent.method() === 'DELETE') deletes.push(sent.url())
  })
  const button = page.getByRole('main').getByRole('button', { name: 'Delete', exact: true })
  const question = page.getByRole('alertdialog', { name: title })
  await button.click()
  await expect(question).toContainText(warns)
  await question.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(question).toHaveCount(0)
  expect(page.url()).toBe(own)
  await button.click()
  await question.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page).toHaveURL((url) => url.pathname === list)
  expect(deletes).toHaveLength(1)
}

/** Write in the first form of a post's page, and save it. */
export async function writeOnPost(
  page: Page,
  fields: Readonly<Record<string, string>>
): Promise<void> {
  for (const [label, value] of Object.entries(fields)) {
    await page.getByLabel(label, { exact: true }).first().fill(value)
  }
  await pressOnPage(page, 'Save the post')
}
