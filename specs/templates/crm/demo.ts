/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomInt } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { templateConfig, templatePath } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { Cookie, Locator, Page } from '@playwright/test'

/**
 * The crm template's demo, shared by its spec files (one per story).
 *
 * Every file boots the template once and seeds it from its own `seed/`, with no
 * pinned clock: the demo counts its days from the day it is filled, so late,
 * due today and coming next are always there. A criterion that writes works on
 * people it adds itself ({@link Visit.customer}), so it needs no putting back.
 *
 * The app's words are read from `config/languages.yaml` by key ({@link say}): a
 * wording can change without a spec moving, and one walk serves both languages.
 */

/** The demo's fictional company. The accounts' address is derived from it. */
const COMPANY = 'Quillmoor Solar'
const account = (login: string): string =>
  `${login}@${COMPANY.split(' ')[0]!.toLowerCase()}.example`

export const NORA = account('nora.quill')
export const TOM = account('tom.marsh')
export const LENA = account('lena.duval')
export const OMAR = account('omar.keane')
export const RUTH = account('ruth.vance')

const PASSWORD = 'Crm-Demo-Password-2026'
export const CONFIG_PATH = templateConfig('crm')

type Language = 'en' | 'fr'

const TRANSLATIONS = (
  Bun.YAML.parse(
    readFileSync(join(process.cwd(), templatePath('crm', 'config', 'languages.yaml')), 'utf8')
  ) as { readonly translations: Readonly<Record<Language, Readonly<Record<string, string>>>> }
).translations

/** The app's own words behind a key, in the reader's language. */
export const say = (key: string, language: Language = 'en'): string => {
  const words = TRANSLATIONS[language][key]
  if (words === undefined) throw new Error(`no ${language} words for ${key}`)
  return words
}

/** Every English wording that no French wording shares: none belongs on a French screen. */
export const englishOnlyWords = (): ReadonlySet<string> => {
  const french = new Set(Object.values(TRANSLATIONS.fr))
  return new Set(Object.values(TRANSLATIONS.en).filter((words) => !french.has(words)))
}

const dayFromNow = (days: number): Date => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date
}

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/** A day counted from today, as the records keep it: `2026-12-28`. */
export const isoDay = (days: number): string => {
  const date = dayFromNow(days)
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`
}

/** A day counted from today, as a person types it in either language: `28/12/2026`. */
export const typedDay = (days: number): string => isoDay(days).split('-').toReversed().join('/')

/** Today as the English pages write a long date: `26 December 2026`. */
export const longToday = (): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date()
  )

/** A name nobody else has, so a criterion can run twice on one server. */
export const unique = (name: string): string => `${name} ${crypto.randomUUID().slice(0, 6)}`

/**
 * A phone number nobody else has, inside the range Ireland keeps for fiction
 * (`+353 20 91x xxxx`) and above the numbers of the demo, which start at 910 and 912.
 */
export const uniquePhone = (): string => `+353 20 91${randomInt(30_000, 100_000)}`

type Fields = Readonly<Record<string, unknown>>

/** Someone a criterion adds for itself: a person, her company, and a deal in play. */
interface Customer {
  readonly contactId: string
  readonly companyId: string
  readonly dealId: string
  readonly person: string
  readonly company: string
  readonly deal: string
}

/** The records of the grid in view, without its trailing line for a new one. */
export const rows = (page: Page): Locator =>
  page.locator('table tbody tr:not([data-add-row]):has(td[data-field]):visible')

/** A titled part of the page: `Late`, `Calls and meetings`, `Deals`… */
export const part = (scope: Page | Locator, title: string): Locator =>
  scope.getByRole('main').getByRole('region', { name: title, exact: true })

/** What the details of a person, a company or a deal say beside a label. */
export const detail = (page: Page, label: string): Locator =>
  page.locator(`dt:text-is("${label}") + dd`)

/** The column of the board for a stage, by the stage's own value. */
export const column = (page: Page, stage: string): Locator =>
  page.locator(`[data-column="${stage}"]`)

export const card = (page: Page, stage: string, deal: string): Locator =>
  column(page, stage).locator('[data-card]').filter({ hasText: deal })

/** Agree to what a button asks before it deletes, erases or notes a refusal. */
export async function agree(page: Page): Promise<void> {
  await page.getByRole('alertdialog').getByRole('button').last().click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
}

/** The form or the sheet that just opened. */
export const opened = (page: Page): Locator => page.getByRole('dialog').last()

export const press = (scope: Page | Locator, name: string): Promise<void> =>
  scope.getByRole('button', { name, exact: true }).first().click()

export const fill = (scope: Locator, label: string, value: string): Promise<void> =>
  scope.getByRole('textbox', { name: label, exact: true }).first().fill(value)

/** Choose in a list of a form or a sheet, typing first where the list is searched. */
export async function choose(
  scope: Locator,
  label: string,
  option: string | RegExp,
  typed?: string
): Promise<void> {
  const box = scope.getByRole('combobox', { name: label, exact: true })
  await box.click()
  if (typed !== undefined) await box.fill(typed)
  await scope
    .page()
    .getByRole('option', { name: option, exact: typeof option === 'string' })
    .first()
    .click()
}

/** Save the sheet that is open, and wait until it has closed. */
export async function saveSheet(page: Page): Promise<void> {
  await press(opened(page), 'Save')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/** Type in the search box of a list, by the key of its label. */
export async function search(page: Page, key: string, typed: string): Promise<void> {
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await page.getByRole('searchbox', { name: say(key) }).fill(typed)
}

/** Fill and save the call form that is open, and wait until it has left, in the reader's language. */
export async function logCall(
  form: Locator,
  call: { readonly said: string; readonly next?: string; readonly nextDay?: string },
  language: Language = 'en'
): Promise<void> {
  await fill(form, say('field.what-was-said', language), call.said)
  await choose(form, say('field.outcome', language), say('outcome.spoke', language))
  if (call.next !== undefined) await fill(form, say('field.next-step', language), call.next)
  if (call.nextDay !== undefined) {
    await fill(form, say('field.next-step-on', language), call.nextDay)
  }
  await press(form, say('log.submit', language))
  await expect(form).toHaveCount(0)
}

/** Move a card of the board to another column with the mouse, and wait for it to be kept. */
export async function drop(page: Page, deal: string, from: string, to: string): Promise<void> {
  const kept = { yes: false }
  page.on('response', (response) => {
    const moved = response.request().method() === 'PATCH' && response.ok()
    if (moved && response.url().includes('/api/tables/deals/records/')) kept.yes = true
  })
  const moving = card(page, from, deal)
  await expect(moving).toHaveAttribute('draggable', 'true', { timeout: 30_000 })
  await expect(async () => {
    if (!kept.yes && (await moving.count()) > 0) {
      await moving.scrollIntoViewIfNeeded()
      const start = await moving.boundingBox()
      const end = await column(page, to).boundingBox()
      if (start === null || end === null) throw new Error('the board is not laid out yet')
      const x = start.x + start.width / 2
      const y = start.y + start.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 12, y + 12, { steps: 4 })
      await page.mouse.move(end.x + end.width / 2, end.y + Math.min(end.height / 2, 120), {
        steps: 20,
      })
      await page.mouse.up()
    }
    await expect.poll(() => kept.yes, { timeout: 5000 }).toBe(true)
  }).toPass({ timeout: 45_000 })
}

/** Send the public form as a visitor of the website would. */
export async function sendEnquiry(
  visitor: Visit,
  enquiry: {
    readonly name: string
    readonly company?: string | undefined
    readonly phone?: string
    readonly message?: string
  },
  language: Language = 'en'
): Promise<void> {
  await visitor.open(`/forms/enquiry?lang=${language}`)
  const form = visitor.page.locator('form')
  await fill(form, say('field.name', language), enquiry.name)
  if (enquiry.phone !== undefined) await fill(form, say('field.phone', language), enquiry.phone)
  if (enquiry.company !== undefined) {
    await fill(form, say('form.enquiry.company', language), enquiry.company)
  }
  if (enquiry.message !== undefined) {
    await fill(form, say('form.enquiry.message', language), enquiry.message)
  }
  await press(form, say('form.enquiry.send', language))
  await expect(visitor.page).toHaveURL(new RegExp(`/${language}/thanks`))
}

/** One person's session on the app: her page, and what she adds without the screen. */
export interface Visit {
  readonly page: Page
  /** Open a page, and answer with its HTTP status. */
  readonly open: (path: string) => Promise<number | undefined>
  /** Reopen a page until it shows what an automation writes just after the press. */
  readonly openUntil: (path: string, check: () => Promise<void>) => Promise<void>
  readonly add: (table: string, fields: Fields) => Promise<string>
  readonly fields: (table: string, id: string) => Promise<Fields>
  /** What the Import button sends once a file is read: its lines, matched with what is there. */
  readonly bringIn: (table: string, lines: readonly Fields[]) => Promise<void>
  /** The id of the only record of this name. */
  readonly idOf: (table: string, name: string) => Promise<string>
  readonly customer: (deal?: Fields) => Promise<Customer>
  /** What the app answers at an address, as it is written. */
  readonly read: (path: string) => Promise<string>
}

const visitOf = (page: Page, url: string): Visit => {
  const records = (table: string): string => `${url}/api/tables/${table}/records`

  const open: Visit['open'] = async (path) => {
    const response = await page.goto(`${url}${path}`)
    return response?.status()
  }

  const add: Visit['add'] = async (table, fields) => {
    const response = await page.request.post(records(table), { data: { fields } })
    expect(response.status(), await response.text()).toBe(201)
    return String(((await response.json()) as { readonly id: string | number }).id)
  }

  return {
    page,
    open,
    openUntil: (path, check) =>
      expect(async () => {
        await open(path)
        await check()
      }).toPass({ timeout: 30_000 }),
    add,
    fields: async (table, id) => {
      const response = await page.request.get(`${records(table)}/${id}`)
      expect(response.status(), await response.text()).toBe(200)
      return ((await response.json()) as { readonly fields: Fields }).fields
    },
    bringIn: async (table, lines) => {
      const response = await page.request.post(`${records(table)}/import`, {
        data: { records: lines.map((fields) => ({ fields })), strategy: 'match' },
      })
      expect(response.ok(), await response.text()).toBe(true)
    },
    idOf: async (table, name) => {
      const response = await page.request.get(records(table), { params: { q: name, limit: 100 } })
      const found = (
        (await response.json()) as {
          readonly records: readonly { readonly id: string | number; readonly fields: Fields }[]
        }
      ).records.filter((record) => record.fields['name'] === name)
      expect(found, `${name} in ${table}`).toHaveLength(1)
      return String(found[0]!.id)
    },
    read: async (path) => {
      const response = await page.request.get(`${url}${path}`)
      expect(response.status(), await response.text()).toBe(200)
      return response.text()
    },
    customer: async (dealFields = {}) => {
      const company = unique('Longmeadow Barns')
      const person = unique('Rhona Pell')
      const deal = `${company}, barn roof 30 kWp`
      const companyId = await add('companies', { name: company })
      const contactId = await add('contacts', { name: person, company: Number(companyId) })
      const dealId = await add('deals', {
        name: deal,
        stage: 'Quote sent',
        amount: 34_500,
        company: Number(companyId),
        contact: Number(contactId),
        ...dealFields,
      })
      return { contactId, companyId, dealId, person, company, deal }
    },
  }
}

interface BootedApp {
  readonly server: CliServerResult
  readonly parent: string
}

async function run(command: string, args: readonly string[], env?: Record<string, string>) {
  const result = await captureCliCommand(command, [...args], { env, timeout: 90_000 })
  if (result.exitCode !== 0) {
    throw new Error(`sovrium ${command} exited ${result.exitCode}:\n${result.stderr}`)
  }
}

/** Boot the template on a database of its own: with its demo, or as `--no-demo` scaffolds it. */
async function boot(demo: boolean): Promise<BootedApp> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-template-crm-'))
  const dataDir = join(parent, 'data')
  const env = {
    SOVRIUM_DATA_DIR: dataDir,
    DATABASE_URL: `file:${join(parent, 'database.db')}`,
    AUTH_SECRET: 'crm-template-spec-auth-secret-0123',
    AUTH_ADMIN_EMAIL: NORA,
    AUTH_ADMIN_PASSWORD: PASSWORD,
    AUTH_ADMIN_NAME: 'Nora Quill',
    SOVRIUM_SEED_PASSWORD: PASSWORD,
  }
  const scaffold = join(parent, 'app')
  await (demo
    ? run('seed', [CONFIG_PATH], env)
    : run('init', ['--template', 'crm', '--no-demo', scaffold]))
  const config = demo ? CONFIG_PATH : join(scaffold, 'app.yaml')
  return { server: await startCliWithConfigFile(config, { port: 0, dataDir, env }), parent }
}

/**
 * One booted copy for the file that calls it. The tests of a file run in order on
 * one worker, so a file costs one server.
 */
export function useTemplate(options: { readonly demo: boolean } = { demo: true }): {
  /** Open a session as one of the accounts. */
  readonly as: (page: Page, email: string) => Promise<Visit>
  /** A visitor who is not signed in. */
  readonly anyone: (page: Page) => Promise<Visit>
} {
  const booted: { app: BootedApp | undefined } = { app: undefined }
  // Each account signs in once per file: the sign-in page refuses a flurry of attempts.
  const sessions = new Map<string, readonly Cookie[]>()
  test.describe.configure({ mode: 'default' })

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    booted.app = await boot(options.demo)
  })

  test.afterAll(async () => {
    if (booted.app === undefined) return
    await booted.app.server.cleanup()
    await rm(booted.app.parent, { recursive: true, force: true })
  })

  const anyone = async (page: Page): Promise<Visit> => {
    if (booted.app === undefined) throw new Error('the template did not boot')
    // A browser nobody has used: no choice of language kept, and no page left open,
    // since an open one sends whoever loses the session to sign in.
    if (page.url().startsWith(booted.app.server.url)) {
      await page.evaluate(() => localStorage.clear())
    }
    await page.goto('about:blank')
    await page.context().clearCookies()
    return visitOf(page, booted.app.server.url)
  }

  return {
    anyone,
    as: async (page, email) => {
      const visit = await anyone(page)
      const kept = sessions.get(email)
      if (kept !== undefined) {
        await page.context().addCookies([...kept])
        return visit
      }
      const response = await page.request.post(`${booted.app!.server.url}/api/auth/sign-in/email`, {
        data: { email, password: PASSWORD },
      })
      expect(response.ok(), `${email}: ${await response.text()}`).toBe(true)
      sessions.set(email, await page.context().cookies())
      return visit
    },
  }
}
