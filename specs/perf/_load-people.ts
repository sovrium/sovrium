/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The people of the people shapes (`load-people`, `load-saves`, `load-steady`):
 * who they are, what each of them does, and how one measured window around
 * them is read.
 *
 * **Distinct people by default.** With one shared account, a kept answer, which always
 * names its account, would look shared between "people" that a real team of same-role
 * people would each pay for, and one account's per-person read budget would absorb 200
 * people's reads. So each person is an account of their own, created before the window
 * (never inside it), all of one role by default (`--people-roles` cycles several).
 * `--same-account` runs every session as the one signed-in admin instead; the rows say
 * which (`distinct-people`).
 *
 * **How the accounts are made.** Through the sign-up route, which answers with
 * the new account's session. That route allows 20 sign-ups per client address
 * per `RATE_LIMIT_WINDOW_SECONDS` (60 s), and every person here comes from the
 * loopback: 200 accounts would take ten minutes. So the server is restarted
 * on its own database with a one-second window, the accounts are made at 15 a
 * second, their roles set in one statement, and the server is restarted again
 * with the run's own environment before anything is measured: the window's
 * per-person budgets are the default's.
 */

import {
  percentile,
  readSamples,
  recordStatuses,
  samplePeaks,
  seriesSum,
  sleep,
} from './_load-answers'
import { LOAD_TIMEOUT_MS, recordWindowLoad, waitForQuietServer } from './_load-measure'
import { pgActiveTimeMs, recordServerWindow, waitGaugeOf, classifyAnswer } from './_load-window'
import { workspaceApp, PROJECT_GRID_FIELDS, PROJECT_STATUSES } from './shapes/load-workspace'
import type { LoadContext } from './_load-run'
import type { AnswerKind } from './_load-window'
import type { PerfRecord } from './_perf-record'

/** `--same-account` of `perf:check`: every session the one signed-in admin. */
export const PEOPLE_SAME_ACCOUNT_ENV = 'SOVRIUM_PERF_SAME_ACCOUNT'

/** `--people-roles` of `perf:check`: the roles the people are given, in turn (`admin,member`). */
export const PEOPLE_ROLES_ENV = 'SOVRIUM_PERF_PEOPLE_ROLES'

/** Whether the run asked for the one-account variant. */
export const sameAccount = (
  raw: string | undefined = process.env[PEOPLE_SAME_ACCOUNT_ENV]
): boolean => raw === '1' || raw === 'true'

/** The roles the people are given in turn: the variable's list, else every person an admin. */
export const peopleRoles = (
  raw: string | undefined = process.env[PEOPLE_ROLES_ENV]
): readonly string[] => {
  const roles = (raw ?? '')
    .split(',')
    .map((role) => role.trim())
    .filter((role) => /^[a-z][a-z0-9_-]*$/.test(role))
  return roles.length > 0 ? roles : ['admin']
}

/** The role of person `index` (0-based) when the roles are given in turn. */
export const roleOf = (index: number, roles: readonly string[]): string =>
  roles[index % roles.length] ?? 'admin'

/** Who one session is: the server's address and a signed-in account's cookie and browser. */
export interface Person {
  readonly origin: string
  readonly cookie: string
  readonly userAgent: string
}

const PERSON_PASSWORD = 'LoadPerson-2026!'
const SIGN_UPS_PER_SECOND = 15
const personEmail = (index: number): string => `person-${index + 1}@load.example.com`

/** The session cookies a response set, as one `cookie` header value. */
const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0] ?? '')
    .filter((pair) => pair.includes('='))
    .join('; ')

/** The server's address as the page sees it now (it changes on a restart). */
export const originOf = async (context: LoadContext): Promise<string> =>
  new URL((await context.fixtures.page.request.get('/api/health')).url()).origin

/** The signed-in admin of the page, as a person: the one account of `--same-account`. */
export const adminPerson = async (context: LoadContext): Promise<Person> => {
  const { page } = context.fixtures
  return {
    origin: await originOf(context),
    cookie: (await page.context().cookies())
      .map((entry) => `${entry.name}=${entry.value}`)
      .join('; '),
    userAgent: await page.evaluate(() => navigator.userAgent),
  }
}

const restart = async (context: LoadContext, env: Readonly<Record<string, string>>) => {
  await context.fixtures.startServerWithSchema(workspaceApp({}), {
    databaseEngine: context.dialect,
    stopPreviousFirst: true,
    env: { ...env },
    serverStartMaxAttempts: 3000,
  })
}

/** Sign one person up, retrying while the sign-up window is spent; their session's cookie. */
const signUp = async (origin: string, userAgent: string, index: number): Promise<string> => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = await fetch(`${origin}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'user-agent': userAgent },
      body: JSON.stringify({
        email: personEmail(index),
        password: PERSON_PASSWORD,
        name: `Person ${index + 1}`,
      }),
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    })
    if (response.status === 429) {
      await sleep(1100)
      continue
    }
    if (!response.ok) {
      throw new Error(
        `sign-up of person ${index + 1} answered ${response.status}: ${await response.text()}`
      )
    }
    const cookie = cookiesOf(response)
    if (cookie === '') throw new Error(`sign-up of person ${index + 1} set no session cookie`)
    return cookie
  }
  throw new Error(`sign-up of person ${index + 1} was refused eight times`)
}

/**
 * The people of a window: `count` distinct accounts (or the admin `count` times
 * with `--same-account`), recorded as `distinct-people` and, when distinct, the
 * roles they were given. Call after the shape signed its admin in.
 */
export const seatPeople = async (
  context: LoadContext,
  scenario: string,
  count: number
): Promise<readonly Person[]> => {
  const { record, dialect, fixtures, serverEnv } = context
  const admin = await adminPerson(context)
  if (sameAccount()) {
    record(scenario, 'distinct-people', 1)
    return Array.from({ length: count }, () => admin)
  }
  const started = performance.now()
  await restart(context, { ...serverEnv, RATE_LIMIT_WINDOW_SECONDS: '1' })
  const origin = await originOf(context)
  const cookies: string[] = []
  for (let index = 0; index < count; index += SIGN_UPS_PER_SECOND) {
    const second = performance.now()
    const batch = Array.from(
      { length: Math.min(SIGN_UPS_PER_SECOND, count - index) },
      (_, offset) => index + offset
    )
    cookies.push(...(await Promise.all(batch.map((i) => signUp(origin, admin.userAgent, i)))))
    await sleep(Math.max(0, 1050 - (performance.now() - second)))
  }
  const roles = peopleRoles()
  const users = dialect === 'postgres' ? 'auth.user' : 'auth_user'
  for (const role of new Set(roles)) {
    const emails = Array.from({ length: count }, (_, i) => i)
      .filter((i) => roleOf(i, roles) === role)
      .map((i) => `'${personEmail(i)}'`)
    // A role change, not a row of the app's tables: no write notice is owed.
    await fixtures.executeQuery(
      `UPDATE ${users} SET role = '${role}' WHERE email IN (${emails.join(', ')})`,
      [],
      { announce: false }
    )
  }
  await restart(context, serverEnv)
  const now = await originOf(context)
  record(scenario, 'distinct-people', count)
  record(scenario, 'people-roles', roles.length)
  record(scenario, 'people-seat-ms', Math.round(performance.now() - started), 'ms')
  console.log(`perf ${scenario}: ${count} distinct people, roles ${roles.join(', ')}`)
  return cookies.map((cookie) => ({ origin: now, cookie, userAgent: admin.userAgent }))
}

/** One page load, read as it arrives. */
export interface PageAnswer {
  readonly status: number | 'error'
  readonly kind: AnswerKind
  readonly retryAfter: boolean
  readonly firstContent: number | null
  readonly ready: number | null
  /** The page drawn holds the grid: a signed-in page, not a sign-in prompt. */
  readonly drawn: boolean
  readonly excerpt?: string
}

/** One API call, timed from the moment it was sent. */
export interface CallAnswer {
  readonly status: number | 'error'
  readonly kind: AnswerKind
  readonly retryAfter: boolean
  readonly ms: number | null
}

const PAGE = '/projects'

/** Load the projects page as one person, reading the document as it arrives. */
export const openPage = async (person: Person, path = PAGE): Promise<PageAnswer> => {
  const started = performance.now()
  try {
    const response = await fetch(`${person.origin}${path}`, {
      headers: { cookie: person.cookie, 'user-agent': person.userAgent, accept: 'text/html' },
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    })
    const reader = response.body?.getReader()
    let firstContent: number | null = null
    let body = ''
    const decoder = new TextDecoder()
    for (;;) {
      const chunk = await reader?.read()
      if (chunk === undefined || chunk.done) break
      if (firstContent === null) firstContent = Math.round(performance.now() - started)
      body += decoder.decode(chunk.value, { stream: true })
    }
    const status = response.status
    return {
      status,
      kind: classifyAnswer(status, body),
      retryAfter: response.headers.get('retry-after') !== null,
      firstContent,
      ready: Math.round(performance.now() - started),
      drawn: body.includes('projects-grid'),
      ...(status >= 500 ? { excerpt: body.replace(/\s+/g, ' ').slice(0, 160) } : {}),
    }
  } catch {
    return {
      status: 'error',
      kind: 'other',
      retryAfter: false,
      firstContent: null,
      ready: null,
      drawn: false,
    }
  }
}

/** Send one API call as one person; the time is from sent to answered in full. */
export const callAs = async (
  person: Person,
  path: string,
  init: { readonly method?: string; readonly json?: unknown } = {}
): Promise<CallAnswer> => {
  const started = performance.now()
  try {
    const response = await fetch(`${person.origin}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        cookie: person.cookie,
        'user-agent': person.userAgent,
        origin: person.origin,
        ...(init.json === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
      signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
    })
    const body = await response.text()
    return {
      status: response.status,
      kind: classifyAnswer(response.status, body),
      retryAfter: response.headers.get('retry-after') !== null,
      ms: Math.round(performance.now() - started),
    }
  } catch {
    return { status: 'error', kind: 'other', retryAfter: false, ms: null }
  }
}

/** The sort person `index` asks: the grid's 14 columns, one direction then the other (28 questions). */
export const sortPath = (index: number): string => {
  const field = PROJECT_GRID_FIELDS[index % PROJECT_GRID_FIELDS.length] ?? 'name'
  const direction = Math.floor(index / PROJECT_GRID_FIELDS.length) % 2 === 0 ? 'asc' : 'desc'
  return `/api/tables/projects/records?limit=50&sort=${field}:${direction}`
}

/** A filter on the grid's status (four questions). */
export const filterPath = (index: number): string => {
  const status = PROJECT_STATUSES[index % PROJECT_STATUSES.length] ?? 'active'
  const filter = { and: [{ field: 'status', operator: 'equals', value: status }] }
  return `/api/tables/projects/records?limit=50&filter=${encodeURIComponent(JSON.stringify(filter))}`
}

/** One record opened. */
export const recordPath = (id: number): string => `/api/tables/projects/records/${id}`

/** A save: one new request, marked so the window can count what was stored. */
export const SAVE_MARK = 'Load save'
export const SAVE_PATH = '/api/tables/requests/records'
export const saveBody = (index: number, scale: number) => ({
  fields: {
    title: `${SAVE_MARK} ${index + 1}`,
    project: 1 + (index % scale),
    status: 'todo',
    hours: 2,
  },
})

/** The new requests the window stored, counted on the base table. */
export const countStoredSaves = async (context: LoadContext): Promise<number> => {
  const row = (await context.fixtures.executeQuery(
    `SELECT COUNT(*) AS n FROM requests_base WHERE title LIKE '${SAVE_MARK} %'`
  )) as { readonly n?: number | string }
  return Number(row.n ?? 0)
}

/** Answers by kind: busy at the admission line, busy from the idle guard, `429`. */
export const recordKinds = (
  record: PerfRecord,
  scenario: string,
  prefix: string,
  answers: readonly { readonly kind: AnswerKind }[]
): void => {
  for (const kind of ['admission-busy', 'idle-guard', 'rate-limited', 'other'] as const) {
    record(scenario, `${prefix}${kind}`, answers.filter((a) => a.kind === kind).length)
  }
}

/** The values that are numbers. */
export const clocks = (values: readonly (number | null)[]): readonly number[] =>
  values.flatMap((value) => (value === null ? [] : [value]))

/**
 * The verdict of the saves scenario on DEC-1782 A1's two conditions, which
 * reopen the save reserve: (1) a save not stored, or answered anything but its
 * success; (2) the saves' p95 from sent to stored above the same run's
 * first-content p95.
 */
export interface SaveVerdict {
  readonly allStoredAnd201: boolean
  readonly p95WithinFirstContent: boolean
  readonly reopens: boolean
  readonly line: string
}

export const saveVerdict = (input: {
  readonly sent: number
  readonly created: number
  readonly stored: number
  readonly saveP95: number | null
  readonly firstContentP95: number | null
}): SaveVerdict => {
  const { sent, created, stored, saveP95, firstContentP95 } = input
  const allStoredAnd201 = sent > 0 && created === sent && stored === sent
  const p95WithinFirstContent =
    saveP95 !== null && firstContentP95 !== null && saveP95 <= firstContentP95
  const reopens = !(allStoredAnd201 && p95WithinFirstContent)
  const first = `${stored}/${sent} saves stored, ${created}/${sent} answered 201`
  const second = `save p95 ${saveP95 ?? 'n/a'} ms ${p95WithinFirstContent ? '<=' : '>'} first-content p95 ${firstContentP95 ?? 'n/a'} ms`
  return {
    allStoredAnd201,
    p95WithinFirstContent,
    reopens,
    line: `DEC-1782 A1: the save reserve ${reopens ? 'REOPENS' : 'stays closed'} (${first}; ${second})`,
  }
}

/** The peaks sampled every 100 ms over a window. */
const ADMISSION_PLACES = ['own-action', 'page-load', 'background-refresh', 'export'] as const
type Reading = (s: ReadonlyMap<string, number> | null) => number | null
const PEAKS: Readonly<Record<string, Reading>> = {
  'admission-active-peak': (s) => seriesSum(s, 'http_admission_active'),
  ...Object.fromEntries(
    ADMISSION_PLACES.map((place) => [
      `admission-queued-peak-${place}`,
      (s: ReadonlyMap<string, number> | null) =>
        seriesSum(s, 'http_admission_queued', `class="${place}"`),
    ])
  ),
  'sqlite-readers-active-peak': (s) => seriesSum(s, 'db_sqlite_readers_active'),
  'sqlite-readers-set-aside-peak': (s) => seriesSum(s, 'db_sqlite_readers_set_aside'),
  'sqlite-gate-waiting-peak': (s) => seriesSum(s, 'db_sqlite_gate_waiting'),
  'sqlite-readers-waiting-peak': (s) => seriesSum(s, 'db_sqlite_readers_waiting'),
  'db-pool-waiting-peak': (s) => seriesSum(s, 'db_pool_waiting'),
}

/**
 * Measure `body` as one window: a quiet server under the load gate, the load
 * at both edges, the peaks, the database time split and the refusals by class
 * ({@link recordServerWindow}). The count of the sort's computations has no
 * server counter yet: `sort-computations` is recorded "n/a" until one exists.
 */
export const measuredWindow = async <T>(
  context: LoadContext,
  scenario: string,
  body: () => Promise<T>,
  clientRequestsOf?: (result: T) => number
): Promise<T> => {
  const { fixtures, record, dialect } = context
  const { page } = fixtures
  await waitForQuietServer(page, record, scenario)
  const query = (sql: string) => fixtures.executeQuery(sql, [], { announce: false })
  const execBefore = await pgActiveTimeMs(query, dialect)
  recordWindowLoad(record, scenario, 'start')
  const before = await readSamples(page)
  const wait = waitGaugeOf(dialect)
  const { result, peaks, areas, scrapes } = await samplePeaks(page, PEAKS, body, {
    areas: { wait: (s) => seriesSum(s, wait) },
  })
  const after = await readSamples(page)
  recordWindowLoad(record, scenario, 'end')
  const execAfter = await pgActiveTimeMs(query, dialect)
  for (const [name, value] of Object.entries(peaks)) {
    record(scenario, name, value, value === null ? 'n/a' : 'count')
  }
  recordServerWindow({
    record,
    scenario,
    before,
    after,
    execBefore,
    execAfter,
    waitArea: areas['wait'] ?? null,
    scrapes,
    ...(clientRequestsOf === undefined ? {} : { clientRequests: clientRequestsOf(result) }),
  })
  record(scenario, 'sort-computations', null, 'n/a')
  return result
}

/** One person's burst: the page, then the sort. */
export interface BurstSession {
  readonly page: PageAnswer
  readonly interaction: CallAnswer | null
}

/** One person: the page, read as it arrives, then the sort. */
export const pageThenSort = async (person: Person, index: number): Promise<BurstSession> => {
  const page = await openPage(person)
  if (page.status !== 200) return { page, interaction: null }
  return { page, interaction: await callAs(person, sortPath(index)) }
}

/** The rows of a burst's sessions: statuses, kinds, the page-without-grid check, the clocks. */
export const recordBurstSessions = (
  context: LoadContext,
  scenario: string,
  sessions: readonly BurstSession[]
): void => {
  const { record } = context
  const pages = sessions.map((s) => s.page)
  const interactions = sessions.flatMap((s) => (s.interaction === null ? [] : [s.interaction]))
  recordStatuses(record, scenario, pages, 'page-')
  recordKinds(record, scenario, 'page-', pages)
  recordStatuses(record, scenario, interactions, 'interaction-')
  recordKinds(record, scenario, 'interaction-', interactions)
  record(scenario, 'page-without-grid', pages.filter((p) => p.status === 200 && !p.drawn).length)
  for (const [name, values] of [
    ['first-content', clocks(pages.map((p) => p.firstContent))],
    ['ready', clocks(pages.map((p) => p.ready))],
    ['interaction', clocks(interactions.map((i) => i.ms))],
  ] as const) {
    record(scenario, `${name}-p50`, percentile(values, 50), 'ms')
    record(scenario, `${name}-p95`, percentile(values, 95), 'ms')
  }
}

/**
 * Seat the people and check one of them is recognised alone, first: the page's
 * cold costs are not the crowd's, and a session the server does not recognise
 * measures a signed-out page (`session-not-recognised`). Undefined when refused.
 */
export const seatAndWarm = async (
  context: LoadContext,
  scenario: string,
  count: number
): Promise<readonly Person[] | undefined> => {
  const people = await seatPeople(context, scenario, count)
  const first = people[0]
  const warm = first === undefined ? undefined : await pageThenSort(first, 0)
  if (warm === undefined || warm.interaction?.status !== 200 || !warm.page.drawn) {
    context.record(scenario, 'session-not-recognised', 1)
    return undefined
  }
  return people
}
