/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from '@playwright/test'
import { startSupabaseProject, SUPABASE_PROJECT } from '@/specs/cli/import/_supabase-project'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expect, test } from '@/specs/fixtures/hermetic'
import { templateConfig } from '@/specs/fixtures/templates'
import type { CliServerResult } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for the backend template (the Wrenfield demo)
 *
 * Source: docs/user-stories/template-apps/backend/stories.md
 *
 * These specs boot the template's own `app.yaml`, seed it from its own `seed/`,
 * and call its API the way the landing page tells a developer to: open an
 * account, mint a key, send it on `x-api-key`. They assert the template's
 * CONFIGURATION: its open sign-up, the row rules of its four tables, its private
 * bucket, its signed webhook and its one page. That a row rule filters, that a
 * key acts as its owner, or that a webhook checks an HMAC is proven by the
 * platform's own specs.
 *
 * Two criteria scaffold the template instead of booting it in place: the empty
 * scaffold (`--no-demo`) and the import proof, which builds a scratch database
 * shaped like a Supabase project on the test PostgreSQL container
 * (`startSupabaseProject()`) and starts an app from it with `init --from`. No
 * spec calls Supabase.
 */

const CONFIG_PATH = templateConfig('backend')

const SEED_PASSWORD = 'Wrenfield-Demo-Password-2026'
const INES = 'ines.moreau@wrenfield.example'
const SAM = 'sam.okafor@wrenfield.example'
const PRIYA = 'priya.nair@wrenfield.example'

/** The secret the webhook is booted with; a caller signs the raw body with it. */
const WEBHOOK_SECRET = 'wrenfield-spec-webhook-secret-0123456789'

/** What Sam reads: his three notes and the one Priya filed under the river survey. */
const SAM_READS = [
  'Culvert under the north track is half blocked',
  'Drainage ditch levels, east field',
  'Order a second tape measure',
  'Purple loosestrife along the bank',
] as const
const INES_NOTE = 'Offline mode: what to store'
const PRIYA_TEAM_NOTE = 'Purple loosestrife along the bank'
const PRIYA_OWN_NOTE = 'Sample bags are running low'

/** A one-pixel PNG: the sketch a field note carries. */
const SKETCH_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

interface BootedApp {
  readonly server: CliServerResult
  readonly url: string
  readonly dataDir: string
}

/** The server environment of a booted copy: its own data and files, Ines as the first admin. */
const serverEnv = (dataDir: string): Record<string, string> => ({
  SOVRIUM_DATA_DIR: dataDir,
  DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
  AUTH_SECRET: 'backend-spec-auth-secret-0123',
  AUTH_ADMIN_EMAIL: INES,
  AUTH_ADMIN_PASSWORD: SEED_PASSWORD,
  AUTH_ADMIN_NAME: 'Ines Moreau',
  SOVRIUM_SEED_PASSWORD: SEED_PASSWORD,
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: join(dataDir, 'storage'),
  WRENFIELD_WEBHOOK_SECRET: WEBHOOK_SECRET,
})

/** Seed a private copy of the template's database, then boot the template on it. */
async function bootSeededTemplate(): Promise<BootedApp> {
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-template-backend-'))
  const env = serverEnv(dataDir)
  const seeded = await captureCliCommand('seed', [CONFIG_PATH], { env, timeout: 90_000 })
  if (seeded.exitCode !== 0) {
    throw new Error(`sovrium seed exited ${seeded.exitCode}:\n${seeded.stderr}\n${seeded.stdout}`)
  }
  const server = await startCliWithConfigFile(CONFIG_PATH, { port: 0, dataDir, env })
  return { server, url: server.url, dataDir }
}

async function shutdown(app: BootedApp | undefined): Promise<void> {
  if (app === undefined) return
  await app.server.cleanup()
  await rm(app.dataDir, { recursive: true, force: true })
}

interface Caller {
  /** A cookie-less client that carries only the caller's API key. */
  readonly api: APIRequestContext
  readonly userId: string
}

/** Mint a key on a signed-in session, and hand back a client carrying only that key. */
async function keyFrom(url: string, session: APIRequestContext, who: string): Promise<string> {
  const created = await session.post('/api/auth/api-key/create', { data: { name: 'spec key' } })
  if (!created.ok()) {
    throw new Error(
      `creating a key for ${who} answered ${created.status()}: ${await created.text()}`
    )
  }
  return ((await created.json()) as { key: string }).key
}

/** Sign `email` in, mint a key, and return a client that carries only the key. */
async function callerAs(url: string, email: string, password = SEED_PASSWORD): Promise<Caller> {
  const session = await request.newContext({ baseURL: url })
  try {
    const signedIn = await session.post('/api/auth/sign-in/email', { data: { email, password } })
    if (!signedIn.ok()) {
      throw new Error(`sign-in as ${email} answered ${signedIn.status()}: ${await signedIn.text()}`)
    }
    const userId = ((await signedIn.json()) as { user: { id: string } }).user.id
    const key = await keyFrom(url, session, email)
    const api = await request.newContext({ baseURL: url, extraHTTPHeaders: { 'x-api-key': key } })
    return { api, userId }
  } finally {
    await session.dispose()
  }
}

/** Open a brand-new account through the public sign-up, as the app's users do. */
async function newAccount(url: string): Promise<Caller & { readonly email: string }> {
  const email = `field.tester.${randomUUID().slice(0, 8)}@wrenfield.example`
  const password = 'Field-Tester-Password-2026'
  const anonymous = await request.newContext({ baseURL: url })
  try {
    const signedUp = await anonymous.post('/api/auth/sign-up/email', {
      data: { email, password, name: 'Field Tester' },
    })
    expect(signedUp.ok(), await signedUp.text()).toBe(true)
  } finally {
    await anonymous.dispose()
  }
  return { ...(await callerAs(url, email, password)), email }
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

async function listRecords(api: APIRequestContext, table: string): Promise<readonly RecordRow[]> {
  const response = await api.get(`/api/tables/${table}/records?limit=100`)
  if (!response.ok()) throw new Error(`GET ${table} records answered ${response.status()}`)
  return ((await response.json()) as { records: readonly RecordRow[] }).records
}

async function recordBy(
  api: APIRequestContext,
  table: string,
  [field, value]: readonly [string, unknown]
): Promise<RecordRow> {
  const row = (await listRecords(api, table)).find((r) => r.fields[field] === value)
  if (row === undefined) throw new Error(`no ${table} record with ${field} = ${String(value)}`)
  return row
}

/** The id a user field holds, whether the API answers it as an id or as `{ id, … }`. */
const userIdOf = (value: unknown): unknown =>
  typeof value === 'object' && value !== null && 'id' in value
    ? (value as { id: unknown }).id
    : value

const titlesOf = (rows: readonly RecordRow[]): readonly unknown[] =>
  rows.map((row) => row.fields['title']).toSorted()

/** Sign a raw body the way the template's webhook expects: `sha256=<hex HMAC>`. */
const signatureOf = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

/** Every YAML file of a project, joined: `app.yaml` and the `config/` tree. */
async function projectYaml(dir: string): Promise<string> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => {
      const relative = path.slice(dir.length + 1)
      return relative === 'app.yaml' || relative.startsWith('config/')
    })
  const contents = await Promise.all(files.map((path) => readFile(path, 'utf-8')))
  return contents.join('\n')
}

// ── The criteria, shared by the @spec tests and the @regression steps ─────────

/** APP-TEMPLATE-BACKEND-001 */
async function expectValidatesAndServesLanding(page: Page, url: string): Promise<void> {
  const validated = await captureCliCommand('validate', [CONFIG_PATH], { timeout: 60_000 })
  expect(validated.exitCode, validated.stderr).toBe(0)

  // The one page is public: a developer reads it before having an account
  await page.context().clearCookies()
  const response = await page.goto(`${url}/`)
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrenfield API')

  // The base URL is this server's own, and the calls to paste carry the key header
  const code = page.locator('[data-component-type="code"]')
  await expect(code.filter({ hasText: `${url}/api` }).first()).toBeVisible()
  await expect(code.filter({ hasText: '/api/auth/api-key/create' })).toHaveCount(1)
  await expect(code.filter({ hasText: 'x-api-key' }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Who sees which rows' })).toBeVisible()
}

/** APP-TEMPLATE-BACKEND-002 */
async function expectSignUpThenKey(url: string): Promise<void> {
  const fresh = await newAccount(url)
  try {
    // A new account is a member with nothing of its own yet, and none of anyone else's
    expect(await listRecords(fresh.api, 'notes')).toHaveLength(0)

    // Its first note is its own
    const created = await fresh.api.post('/api/tables/notes/records', {
      data: { fields: { title: 'First note from the app', body: 'Written right after sign-up.' } },
    })
    expect(created.status()).toBe(201)
    const note = (await created.json()) as RecordRow
    expect(userIdOf(note.fields['owner'])).toBe(fresh.userId)
    expect(titlesOf(await listRecords(fresh.api, 'notes'))).toEqual(['First note from the app'])
  } finally {
    await fresh.api.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-003 */
async function expectOwnerOnlyRows(url: string): Promise<void> {
  const sam = await callerAs(url, SAM)
  const priya = await callerAs(url, PRIYA)
  const ines = await callerAs(url, INES)
  try {
    // Sam's key lists his three notes and the team's one, and none of Ines's
    expect(titlesOf(await listRecords(sam.api, 'notes'))).toEqual([...SAM_READS].toSorted())
    // The admin reaches every row, so the six are there to be hidden
    expect(await listRecords(ines.api, 'notes')).toHaveLength(6)

    // Ines's note, asked for by its id: 404, as for a note that does not exist
    const hers = await recordBy(ines.api, 'notes', ['title', INES_NOTE])
    expect((await sam.api.get(`/api/tables/notes/records/${hers.id}`)).status()).toBe(404)

    // No key: 401
    const anonymous = await request.newContext({ baseURL: url })
    try {
      expect((await anonymous.get('/api/tables/notes/records')).status()).toBe(401)
    } finally {
      await anonymous.dispose()
    }

    // A note created in someone else's name is refused, and Sam never sees it
    const impersonated = await priya.api.post('/api/tables/notes/records', {
      data: { fields: { title: 'Written in Sam’s name', owner: sam.userId } },
    })
    expect(impersonated.status()).toBe(404)
    expect(titlesOf(await listRecords(sam.api, 'notes'))).not.toContain('Written in Sam’s name')
  } finally {
    await sam.api.dispose()
    await priya.api.dispose()
    await ines.api.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-004 */
async function expectTeamReadsButCannotWrite(url: string): Promise<void> {
  const sam = await callerAs(url, SAM)
  const priya = await callerAs(url, PRIYA)
  const outsider = await newAccount(url)
  try {
    // Sam reads the note Priya filed under the river survey
    const shared = await recordBy(priya.api, 'notes', ['title', PRIYA_TEAM_NOTE])
    expect((await sam.api.get(`/api/tables/notes/records/${shared.id}`)).status()).toBe(200)

    // He cannot edit it: 404, and the note is unchanged
    const edited = await sam.api.patch(`/api/tables/notes/records/${shared.id}`, {
      data: { fields: { title: 'Edited by Sam' } },
    })
    expect(edited.status()).toBe(404)
    expect((await recordBy(priya.api, 'notes', ['title', PRIYA_TEAM_NOTE])).id).toBe(shared.id)

    // A note Priya kept to herself stays hers
    const own = await recordBy(priya.api, 'notes', ['title', PRIYA_OWN_NOTE])
    expect((await sam.api.get(`/api/tables/notes/records/${own.id}`)).status()).toBe(404)

    // The team itself: its members read it, an account outside it gets 404
    const team = await recordBy(sam.api, 'teams', ['name', 'River survey'])
    expect((await outsider.api.get(`/api/tables/teams/records/${team.id}`)).status()).toBe(404)
    expect(await listRecords(outsider.api, 'teams')).toHaveLength(0)
  } finally {
    await sam.api.dispose()
    await priya.api.dispose()
    await outsider.api.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-005 */
async function expectPublicProfiles(url: string): Promise<void> {
  // A visitor with no key reads the three profiles
  const anonymous = await request.newContext({ baseURL: url })
  const priya = await callerAs(url, PRIYA)
  try {
    const listed = await anonymous.get('/api/tables/profiles/records?limit=100')
    expect(listed.status()).toBe(200)
    const profiles = ((await listed.json()) as { records: readonly RecordRow[] }).records
    // The three seeded profiles; an account opened earlier in the storyline may hold its own
    expect(profiles.map((p) => p.fields['display_name'])).toEqual(
      expect.arrayContaining(['Ines', 'Priya', 'Sam O.'])
    )
    // A visitor reads the name and the bio, not which account a profile belongs to
    for (const profile of profiles) {
      expect(profile.fields).toHaveProperty('display_name')
      expect(profile.fields).not.toHaveProperty('account')
    }

    // Priya cannot edit Sam's: 404, and the visitor still reads his name
    const sams = profiles.find((p) => p.fields['display_name'] === 'Sam O.')!
    const edited = await priya.api.patch(`/api/tables/profiles/records/${sams.id}`, {
      data: { fields: { display_name: 'Renamed by Priya' } },
    })
    expect(edited.status()).toBe(404)
    const reread = await anonymous.get(`/api/tables/profiles/records/${sams.id}`)
    expect(reread.status()).toBe(200)
    expect(JSON.stringify(await reread.json())).toContain('Sam O.')

    // A visitor writes nothing
    const written = await anonymous.post('/api/tables/profiles/records', {
      data: { fields: { display_name: 'Visitor' } },
    })
    expect(written.status()).toBeGreaterThanOrEqual(400)
  } finally {
    await anonymous.dispose()
    await priya.api.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-006 */
async function expectPrivateBucket(url: string): Promise<void> {
  const sam = await callerAs(url, SAM)
  const anonymous = await request.newContext({ baseURL: url })
  let noteId: string | number | undefined
  try {
    // Sam uploads a sketch with his key
    const uploaded = await sam.api.post('/api/buckets/attachments/files', {
      multipart: { file: { name: 'sketch.png', mimeType: 'image/png', buffer: SKETCH_PNG } },
    })
    expect(uploaded.status()).toBe(201)
    const { key } = (await uploaded.json()) as { key: string }

    // and puts its key on a new note
    const created = await sam.api.post('/api/tables/notes/records', {
      data: { fields: { title: 'Sketch of the culvert', attachment: key, tags: ['sketch'] } },
    })
    expect(created.status()).toBe(201)
    noteId = ((await created.json()) as RecordRow).id
    const reread = await sam.api.get(`/api/tables/notes/records/${noteId}`)
    expect(reread.status()).toBe(200)
    expect(JSON.stringify(await reread.json())).toContain(key)

    // The bucket is private: a visitor gets 404, Sam's key gets the bytes
    const guessed = await anonymous.get(`/api/buckets/attachments/files/${key}`)
    expect(guessed.status()).toBe(404)
    const downloaded = await sam.api.get(`/api/buckets/attachments/files/${key}`)
    expect(downloaded.status()).toBe(200)
    expect(Buffer.compare(await downloaded.body(), SKETCH_PNG)).toBe(0)
  } finally {
    // Leave Sam's notes as the seed made them, for the criteria sharing this app
    if (noteId !== undefined) await sam.api.delete(`/api/tables/notes/records/${noteId}`)
    await sam.api.dispose()
    await anonymous.dispose()
  }
}

/** APP-TEMPLATE-BACKEND-007 */
async function expectSignedWebhook(url: string): Promise<void> {
  const caller = await request.newContext({ baseURL: url })
  const ines = await callerAs(url, INES)
  const sam = await callerAs(url, SAM)
  try {
    const event = `subscription.renewed.${randomUUID().slice(0, 8)}`
    const body = JSON.stringify({ source: 'billing', event, detail: 'plan: team, seats: 4' })

    // A wrong signature is refused before any row is written
    const forged = await caller.post('/api/automations/record-event/webhook', {
      headers: {
        'content-type': 'application/json',
        'X-Signature': signatureOf(body, 'not-the-secret'),
      },
      data: Buffer.from(body),
    })
    expect(forged.status()).toBe(401)
    expect(
      (await listRecords(ines.api, 'webhook_events')).map((r) => r.fields['event'])
    ).not.toContain(event)

    // The signed call writes one row and answers its id
    const signed = await caller.post('/api/automations/record-event/webhook', {
      headers: {
        'content-type': 'application/json',
        'X-Signature': signatureOf(body, WEBHOOK_SECRET),
      },
      data: Buffer.from(body),
    })
    expect(signed.status()).toBe(201)
    const { id } = (await signed.json()) as { id: string | number }
    expect(id).toBeTruthy()
    const row = await ines.api.get(`/api/tables/webhook_events/records/${id}`)
    expect(row.status()).toBe(200)
    expect(JSON.stringify(await row.json())).toContain(event)

    // Only an admin reads the events
    expect((await sam.api.get('/api/tables/webhook_events/records')).status()).toBe(404)
  } finally {
    await caller.dispose()
    await ines.api.dispose()
    await sam.api.dispose()
  }
}

/** Scaffold the template into a fresh directory with `--no-demo`. */
async function scaffoldWithoutDemo(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-backend-no-demo-'))
  const dir = join(parent, 'app')
  const result = await captureCliCommand('init', ['--template', 'backend', '--no-demo', dir], {
    timeout: 60_000,
  })
  if (result.exitCode !== 0) {
    throw new Error(`sovrium init exited ${result.exitCode}:\n${result.stderr}\n${result.stdout}`)
  }
  return {
    dir,
    configPath: join(dir, 'app.yaml'),
    dataDir: join(parent, 'data'),
    cleanup: () => rm(parent, { recursive: true, force: true }),
  }
}

/** APP-TEMPLATE-BACKEND-008 */
async function expectEmptyScaffoldServes(page: Page): Promise<void> {
  const ws = await scaffoldWithoutDemo()
  try {
    expect(existsSync(join(ws.dir, 'seed')), 'the demo seed was scaffolded').toBe(false)
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, {
      port: 0,
      dataDir: ws.dataDir,
      env: serverEnv(ws.dataDir),
    })
    try {
      const response = await page.goto(`${server.url}/`)
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wrenfield API')

      // The public table answers, empty
      const profiles = await fetch(`${server.url}/api/tables/profiles/records`)
      expect(profiles.status).toBe(200)
      expect(((await profiles.json()) as { records: readonly unknown[] }).records).toHaveLength(0)
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

/** APP-TEMPLATE-BACKEND-009 */
async function expectSupabaseProjectLands(): Promise<void> {
  const project = await startSupabaseProject()
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-backend-init-from-'))
  const dir = join(parent, 'app')
  try {
    // One command: the template without its demo, then the project imported into it
    const run = await captureCliCommand('init', [dir, '--from', 'supabase:$env.SUPABASE_DB_URL'], {
      env: { ...project.env },
      timeout: 240_000,
    })
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
    expect(existsSync(join(dir, 'seed', 'notes.yaml')), 'the demo seed was scaffolded').toBe(false)

    // The project's tables land beside the template's four, none of them renamed
    const config = await projectYaml(dir)
    for (const table of [
      'profiles',
      'teams',
      'notes',
      'webhook_events',
      ...SUPABASE_PROJECT.tables,
    ]) {
      expect(config, table).toMatch(new RegExp(`name: ${table}\\b`))
    }
    // An owner policy arrives as the same row rule the template's notes use
    expect(config).toContain('$currentUser.id')
    // and its buckets beside the template's own
    for (const bucket of ['attachments', ...Object.keys(SUPABASE_PROJECT.buckets)]) {
      expect(config, bucket).toMatch(new RegExp(`name: ${bucket}\\b`))
    }

    const validated = await captureCliCommand('validate', [join(dir, 'app.yaml')], {
      timeout: 60_000,
    })
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await rm(parent, { recursive: true, force: true })
    await project.close()
  }
}

test.describe('US-TEMPLATE-BACKEND-001: The Wrenfield backend demo', () => {
  let app: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    app = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(app)
  })

  const url = (): string => {
    if (app === undefined) throw new Error('the template did not boot')
    return app.url
  }

  test(
    'APP-TEMPLATE-BACKEND-001: validates, boots with its seed, and serves a public landing headed Wrenfield API with its own base URL',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template as scaffolded, booted on its seed
      // WHEN: it is validated, and a visitor with no session opens /
      // THEN: it validates, the landing answers 200 headed Wrenfield API, with
      // this server's /api as the base URL and the key calls to paste
      await expectValidatesAndServesLanding(page, url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-002: anyone opens an account, mints a key, and their first note is theirs',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the public sign-up
      // WHEN: a new person signs up, mints a key, lists the notes and creates one
      // THEN: the list starts empty, the note is created with them as owner, and
      // it is the only note they read
      await expectSignUpThenKey(url())
    }
  )

  test(
    "APP-TEMPLATE-BACKEND-003: a member's key lists only the notes they may read; another's note is 404, no key is 401, a note in another's name is refused",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam and Priya (members) and Ines (admin), each with a key
      // WHEN: Sam lists the notes and asks for one of Ines's, a caller with no
      // key lists them, and Priya creates a note naming Sam as its owner
      // THEN: Sam reads his three and the team's one, 404 on Ines's, 401 without
      // a key, and Priya's create answers 404
      await expectOwnerOnlyRows(url())
    }
  )

  test(
    "APP-TEMPLATE-BACKEND-004: a team's note is read by its members but edited only by its owner; a team is hidden from outsiders",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Priya's note filed under the river survey, Sam a member of it, and a new account
      // WHEN: Sam reads and edits it, and the new account asks for the team
      // THEN: Sam reads it (200) but his edit answers 404; Priya's own note stays
      // hers; the team answers 404 to the outsider
      await expectTeamReadsButCannotWrite(url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-005: a visitor with no key reads the name and bio of each public profile, not its account; nobody edits a profile that is not theirs',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: three profiles, and Priya with a key
      // WHEN: a visitor lists them, Priya edits Sam's, and the visitor writes one
      // THEN: the visitor reads the three names with no account, Priya's edit
      // answers 404 and changes nothing, and the visitor's write is refused
      await expectPublicProfiles(url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-006: a file uploaded to the private bucket goes on a note, and a visitor asking for it gets 404',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: Sam with a key, and a sketch
      // WHEN: he uploads it to the attachments bucket and puts its key on a new note
      // THEN: the upload answers 201 with a key, the note carries it, a visitor's
      // download answers 404 and Sam's returns the bytes
      await expectPrivateBucket(url())
    }
  )

  test(
    'APP-TEMPLATE-BACKEND-007: the events webhook writes a row for a signed call and refuses a wrong signature with 401; only an admin reads the events',
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      // GIVEN: the app booted with WRENFIELD_WEBHOOK_SECRET
      // WHEN: a call signed with another secret, then one signed with it, reach the webhook
      // THEN: the first answers 401 and writes nothing, the second answers 201 with
      // the id of the row Ines reads; Sam's read of the events answers 404
      await expectSignedWebhook(url())
    }
  )
})

test.describe('US-TEMPLATE-BACKEND-001: starting empty, and bringing a Supabase project', () => {
  test(
    'APP-TEMPLATE-BACKEND-008: the --no-demo scaffold carries no seed, validates, boots, and serves its landing over empty tables',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: the template scaffolded with sovrium init --template backend --no-demo
      // WHEN: it is validated and started
      // THEN: no seed/, it validates, the landing answers headed Wrenfield API, and
      // the public profiles list is empty
      await expectEmptyScaffoldServes(page)
    }
  )

  test(
    "APP-TEMPLATE-BACKEND-009: sovrium init --from supabase:<url> lands a project's tables, rules and buckets beside the template's, and validates",
    { tag: ['@spec', '@domain:templates'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: a scratch database shaped like a Supabase project, with its Storage stand-in
      // WHEN: sovrium init <dir> --from supabase:$env.SUPABASE_DB_URL
      // THEN: it exits 0 without the demo seed, the project's seven tables and two
      // buckets sit beside the template's own, an owner policy is a $currentUser
      // rule, and the result validates
      await expectSupabaseProjectLands()
    }
  )
})

test.describe('the storyline', () => {
  let storyApp: BootedApp | undefined

  test.beforeAll(async () => {
    test.setTimeout(180_000)
    storyApp = await bootSeededTemplate()
  })

  test.afterAll(async () => {
    await shutdown(storyApp)
  })

  const url = (): string => {
    if (storyApp === undefined) throw new Error('the template did not boot')
    return storyApp.url
  }

  test(
    'APP-TEMPLATE-BACKEND-REGRESSION: the Wrenfield storyline runs end to end, then starts empty and imports a Supabase project',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(600_000)

      await test.step('APP-TEMPLATE-BACKEND-001: the public landing gives the base URL', async () => {
        await expectValidatesAndServesLanding(page, url())
      })

      await test.step('APP-TEMPLATE-BACKEND-003: owner-only notes, 404 and 401', async () => {
        await expectOwnerOnlyRows(url())
      })

      await test.step('APP-TEMPLATE-BACKEND-004: a team reads, only the owner writes', async () => {
        await expectTeamReadsButCannotWrite(url())
      })

      await test.step('APP-TEMPLATE-BACKEND-005: public profiles, written by their owner', async () => {
        await expectPublicProfiles(url())
      })

      // The writes come last on the seeded app; each leaves Sam's notes as seeded
      await test.step('APP-TEMPLATE-BACKEND-002: sign up, mint a key, own a note', async () => {
        await expectSignUpThenKey(url())
      })

      await test.step('APP-TEMPLATE-BACKEND-006: a private attachment on a note', async () => {
        await expectPrivateBucket(url())
      })

      await test.step('APP-TEMPLATE-BACKEND-007: the signed webhook writes an event', async () => {
        await expectSignedWebhook(url())
      })

      // Reboot: the empty scaffold, its own server
      await test.step('APP-TEMPLATE-BACKEND-008: the --no-demo scaffold starts empty', async () => {
        await expectEmptyScaffoldServes(page)
      })

      // A scaffold of its own, from a scratch Supabase project
      await test.step('APP-TEMPLATE-BACKEND-009: a Supabase project lands', async () => {
        await expectSupabaseProjectLands()
      })
    }
  )
})
