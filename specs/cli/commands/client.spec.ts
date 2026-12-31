/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { AuthResult, ExecuteQueryFn, SignUpData } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'
import type { AddressInfo } from 'node:net'

/**
 * E2E Tests for `sovrium client`
 *
 * User Story: US-CLI-COMMANDS-CLIENT
 * Source: docs/user-stories/as-developer/cli/commands/client.md
 * Wire contract the generated types follow: src/domain/models/api/tables/
 * (records.ts, tables.ts, params.ts) and src/domain/models/api/error.ts
 *
 * Every criterion first runs `sovrium client`, so a missing or broken verb
 * fails each spec on its first assertion, never on the harness.
 *
 * Scenario: a leather workshop keeps its task list in a Sovrium app and builds
 * its own front-end for it. Each person sees only the tasks they created (a
 * row rule on `created_by`). The developer runs `sovrium client`, copies the
 * one file into the front-end, and calls the API through it.
 *
 * How the generated file is exercised, without installing anything:
 * - in the BROWSER, the spec transpiles the file to JavaScript (Bun's
 *   transpiler strips the types) and imports it from a blob URL inside a page
 *   served by the app, so the client runs on the app's origin with the
 *   session cookie, exactly as a same-origin front-end does;
 * - OUTSIDE a browser, `bun run` executes a consumer script beside it;
 * - for TYPES, TypeScript 6 compiles consumer files against it under
 *   `--strict` with only the ES2022 and DOM libraries, no package.json and no
 *   node_modules, in a directory under the OS temp dir so nothing in this
 *   repository can satisfy a resolution.
 *
 * Like the rest of the `specs/cli` tree, every boot here is spawned.
 */

const execFileAsync = promisify(execFile)

// TS 6 by explicit path: `tsc` on PATH is TypeScript 7.
const TSC_PATH = join(process.cwd(), 'node_modules', 'typescript', 'bin', 'tsc')

const AWA: SignUpData = {
  name: 'Awa Diallo',
  email: 'awa.diallo@atelier-cuir.example',
  password: 'TideLantern42!',
}

const KOFI: SignUpData = {
  name: 'Kofi Mensah',
  email: 'kofi.mensah@atelier-cuir.example',
  password: 'CopperHarbor77!',
}

/** The workshop app: one task table, rows readable and writable by their creator only. */
const WORKSHOP_APP = {
  name: 'atelier-cuir',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['Open', 'Done'],
        },
        { id: 3, name: 'due', type: 'date' as const },
        { id: 4, name: 'created_by', type: 'created-by' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
        write: { when: { field: 'created_by', operator: 'eq' as const, value: '$currentUser.id' } },
      },
      views: [
        {
          id: 'open',
          name: 'Open tasks',
          filters: { and: [{ field: 'status', operator: 'equals' as const, value: 'Open' }] },
        },
      ],
    },
  ],
} as const

/** The same app one field later: what `--check` must notice. */
const WORKSHOP_APP_WITH_PRIORITY = {
  ...WORKSHOP_APP,
  tables: [
    {
      ...WORKSHOP_APP.tables[0],
      fields: [
        ...WORKSHOP_APP.tables[0].fields,
        { id: 5, name: 'priority', type: 'integer' as const },
      ],
    },
  ],
} as const

/** A config `validate` refuses: a misspelled field type. */
const INVALID_APP = {
  name: 'atelier-cuir',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-txt' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * The workshop with what a public front-end must never learn exists: an
 * admin-only payroll table (with a view), an admin-only note on every task,
 * and a product catalogue open to everyone. A client file is copied into a
 * front-end, and a front-end's source is public, so a table, a field or a view
 * its reader may not read must not be named in it.
 */
const WORKSHOP_WITH_PRIVATE_PARTS = {
  name: 'atelier-cuir',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'margin_note', type: 'long-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'margin_note', read: ['admin'] }],
      },
      views: [{ id: 'open', name: 'Open tasks' }],
    },
    {
      id: 2,
      name: 'payroll_runs',
      fields: [
        { id: 1, name: 'period', type: 'single-line-text' as const },
        { id: 2, name: 'gross_salary', type: 'currency' as const, currency: 'EUR' },
      ],
      permissions: { read: ['admin'] },
      views: [{ id: 'quarter_close', name: 'Quarter close' }],
    },
    {
      id: 3,
      name: 'catalogue',
      fields: [{ id: 1, name: 'product', type: 'single-line-text' as const }],
      permissions: { read: 'all' },
    },
  ],
} as const

/** The same tables in an app with no `auth`: every visitor is anonymous. */
const CATALOGUE_SITE_WITHOUT_AUTH = {
  name: 'catalogue-site',
  tables: WORKSHOP_WITH_PRIVATE_PARTS.tables,
} as const

/** Names only an admin may read in {@link WORKSHOP_WITH_PRIVATE_PARTS}. */
const ADMIN_ONLY_NAMES = ['payroll_runs', 'gross_salary', 'quarter_close', 'margin_note'] as const

const CLIENT_FILE = 'sovrium-client.ts'

// ---------------------------------------------------------------------------
// Project and generation helpers
// ---------------------------------------------------------------------------

/**
 * A project directory holding `app.yaml`. The config is written as JSON, which
 * is valid YAML, so the file the CLI reads and the object the server boots are
 * the same declaration.
 */
async function writeProject(config: object): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-client-'))
  await writeFile(join(dir, 'app.yaml'), `${JSON.stringify(config, null, 2)}\n`)
  return dir
}

async function runClientVerb(
  dir: string,
  args: readonly string[] = []
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return captureCliCommand('client', ['app.yaml', ...args], { cwd: dir })
}

/** Generate the client into `dir` and return its source. */
async function generateClient(dir: string): Promise<string> {
  const result = await runClientVerb(dir)
  expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
  return readFile(join(dir, CLIENT_FILE), 'utf8')
}

/** The generated TypeScript as browser JavaScript: types stripped, nothing else changed. */
function toBrowserModule(source: string): string {
  return new Bun.Transpiler({ loader: 'ts' }).transformSync(source)
}

async function fileExists(path: string): Promise<boolean> {
  return readFile(path).then(
    () => true,
    () => false
  )
}

/** Compile a consumer against the generated client with TypeScript 6, no tsconfig, no packages. */
async function typecheck(dir: string, file: string): Promise<{ exitCode: number; output: string }> {
  return execFileAsync(
    process.execPath,
    [
      TSC_PATH,
      '--noEmit',
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'ESNext',
      '--moduleResolution',
      'Bundler',
      '--lib',
      'ES2022,DOM',
      file,
    ],
    { cwd: dir }
  ).then(
    () => ({ exitCode: 0, output: '' }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      exitCode: error.code ?? 1,
      output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
    })
  )
}

// ---------------------------------------------------------------------------
// Server-side helpers
// ---------------------------------------------------------------------------

interface WorkshopPeople {
  readonly awa: AuthResult['user']
  readonly kofi: AuthResult['user']
}

interface SeedFixtures {
  readonly createAuthenticatedMember: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly signOut: () => Promise<void>
  readonly executeQuery: ExecuteQueryFn
}

/**
 * Two members and three tasks: Awa created two, Kofi one. Ids start at 100 so
 * a record created through the API never collides with a seeded one.
 * Both members end signed OUT: every browser step signs in through the client.
 */
async function seedWorkshop(fixtures: SeedFixtures): Promise<WorkshopPeople> {
  const { user: kofi } = await fixtures.createAuthenticatedMember(KOFI)
  await fixtures.signOut()
  const { user: awa } = await fixtures.createAuthenticatedMember(AWA)
  await fixtures.signOut()
  await fixtures.executeQuery([
    `INSERT INTO tasks (id, title, status, due, created_by) VALUES
      (101, 'Relire le devis Vidal', 'Open', '2026-11-02', '${awa.id}'),
      (102, 'Envoyer la facture Moreau', 'Done', '2026-10-20', '${awa.id}'),
      (130, 'Commander le cuir pleine fleur', 'Open', '2026-11-05', '${kofi.id}')`,
  ])
  return { awa, kofi }
}

/** Put the page on the app's own origin, the way a same-origin front-end is served. */
async function openAppOrigin(page: Page): Promise<string> {
  await page.goto('/api/health')
  return new URL(page.url()).origin
}

// ---------------------------------------------------------------------------
// Criterion helpers — shared by each @spec and by its regression step. Named
// `expect*` so a criterion run through one counts as an assertion.
// ---------------------------------------------------------------------------

/** CLI-COMMANDS-CLIENT-001 */
async function expectClientFileWritten(): Promise<void> {
  const dir = await writeProject(WORKSHOP_APP)
  try {
    const result = await runClientVerb(dir)
    expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
    expect(result.stdout).toContain(CLIENT_FILE)

    const source = await readFile(join(dir, CLIENT_FILE), 'utf8')
    const banner = source.split('\n').slice(0, 10).join('\n')
    expect(banner).toMatch(/do not edit/i)
    expect(banner).toContain('atelier-cuir')
    // Zero dependencies: no import and no require of anything
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\brequire\(/)
    // The API refuses `Authorization`; the client never names that header
    expect(source).not.toMatch(/['"`]authorization['"`]/i)
    expect(source).toContain("'x-api-key'")

    const elsewhere = await runClientVerb(dir, ['--output', 'web/src/lib/sovrium.ts'])
    expect(elsewhere.exitCode, `${elsewhere.stdout}${elsewhere.stderr}`).toBe(0)
    expect(await readFile(join(dir, 'web', 'src', 'lib', 'sovrium.ts'), 'utf8')).toBe(source)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const GOOD_CONSUMER = `import { createClient, type Insert, type Row } from './sovrium-client'

const sovrium = createClient({ url: 'https://atelier-cuir.example' })

export async function openTitles(): Promise<readonly string[]> {
  const { data, error } = await sovrium.from('tasks').view('open').list({ sort: 'due:asc', limit: 20 })
  if (error !== null) return [error.code, error.message, String(error.status)]
  return data.records.map((task: Row<'tasks'>) => task.fields.title ?? '')
}

export const draft: Insert<'tasks'> = { title: 'Préparer le salon', status: 'Open', due: '2026-11-12' }

export async function close(id: string, updatedAt: string) {
  const current = await sovrium.from('tasks').get(id)
  const status: 'Open' | 'Done' | null | undefined = current.data?.fields.status
  return status === 'Done' ? current : sovrium.from('tasks').update(id, { status: 'Done' }, { updatedAt })
}
`

/** One misspelling per consumer, and the literal tsc must name. */
const BAD_CONSUMERS: ReadonlyArray<{
  readonly file: string
  readonly code: string
  readonly named: string
}> = [
  {
    file: 'bad-table.ts',
    code: `import { createClient } from './sovrium-client'\nexport const q = createClient({ url: 'https://a.example' }).from('taks').list()\n`,
    named: 'taks',
  },
  {
    file: 'bad-field.ts',
    code: `import type { Insert } from './sovrium-client'\nexport const d: Insert<'tasks'> = { title: 'Coudre', titel: 'Coudre' }\n`,
    named: 'titel',
  },
  {
    file: 'bad-option.ts',
    code: `import type { Insert } from './sovrium-client'\nexport const d: Insert<'tasks'> = { title: 'Coudre', status: 'Closed' }\n`,
    named: 'Closed',
  },
  {
    file: 'bad-view.ts',
    code: `import { createClient } from './sovrium-client'\nexport const q = createClient({ url: 'https://a.example' }).from('tasks').view('closed').list()\n`,
    named: 'closed',
  },
  {
    file: 'missing-required.ts',
    code: `import type { Insert } from './sovrium-client'\nexport const d: Insert<'tasks'> = { status: 'Open' }\n`,
    named: 'title',
  },
]

/** CLI-COMMANDS-CLIENT-002 */
async function expectClientTypeChecks(): Promise<void> {
  const dir = await writeProject(WORKSHOP_APP)
  try {
    await generateClient(dir)
    await writeFile(join(dir, 'consumer.ts'), GOOD_CONSUMER)
    const clean = await typecheck(dir, 'consumer.ts')
    expect(clean.output).toBe('')
    expect(clean.exitCode).toBe(0)

    for (const bad of BAD_CONSUMERS) {
      await writeFile(join(dir, bad.file), bad.code)
      const refused = await typecheck(dir, bad.file)
      expect(refused.exitCode, `${bad.file} must not compile`).not.toBe(0)
      expect(refused.output, bad.file).toContain(bad.file)
      expect(refused.output, bad.file).toContain(bad.named)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-003 */
async function expectSignedInListThroughClient(page: Page, clientModule: string): Promise<void> {
  await openAppOrigin(page)
  const answer = await page.evaluate(
    async ({ code, email, password }) => {
      const mod = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      // No url: a browser client defaults to the page's own origin
      const sovrium = mod.createClient({})
      const signIn = await sovrium.auth.signIn({ email, password })
      const all = await sovrium.from('tasks').list({ sort: 'title:asc' })
      const open = await sovrium.from('tasks').view('open').list()
      return {
        signInError: signIn.error,
        allError: all.error,
        all:
          all.data === null
            ? null
            : all.data.records.map((record: { fields: { title?: string } }) => record.fields.title),
        total: all.data?.pagination?.total ?? null,
        openError: open.error,
        open:
          open.data === null
            ? null
            : open.data.records.map(
                (record: { fields: { title?: string } }) => record.fields.title
              ),
      }
    },
    { code: clientModule, email: AWA.email, password: AWA.password }
  )
  expect(answer.signInError).toBeNull()
  expect(answer.allError).toBeNull()
  expect(answer.all).toEqual(['Envoyer la facture Moreau', 'Relire le devis Vidal'])
  expect(answer.total).toBe(2)
  expect(answer.openError).toBeNull()
  expect(answer.open).toEqual(['Relire le devis Vidal'])
}

/** CLI-COMMANDS-CLIENT-004 */
async function expectHiddenRecordIsNotFound(page: Page, clientModule: string): Promise<void> {
  await openAppOrigin(page)
  const answer = await page.evaluate(
    async ({ code, email, password }) => {
      const mod = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const sovrium = mod.createClient({})
      await sovrium.auth.signIn({ email, password })
      const own = await sovrium.from('tasks').get('101')
      const hidden = await sovrium.from('tasks').get('130')
      const absent = await sovrium.from('tasks').get('99999')
      return {
        ownTitle: own.data?.fields.title ?? null,
        hiddenData: hidden.data,
        hiddenError: hidden.error,
        absentError: absent.error,
      }
    },
    { code: clientModule, email: AWA.email, password: AWA.password }
  )
  // Control: the same call on a readable record answers it
  expect(answer.ownTitle).toBe('Relire le devis Vidal')
  expect(answer.hiddenData).toBeNull()
  expect(answer.hiddenError).toMatchObject({ status: 404, code: 'NOT_FOUND' })
  // Indistinguishable from a record that does not exist
  expect(answer.hiddenError).toEqual(answer.absentError)
}

/** CLI-COMMANDS-CLIENT-005 */
async function expectWritesThroughClient(page: Page, clientModule: string): Promise<void> {
  await openAppOrigin(page)
  const answer = await page.evaluate(
    async ({ code, email, password }) => {
      const mod = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const sovrium = mod.createClient({})
      await sovrium.auth.signIn({ email, password })
      const tasks = sovrium.from('tasks')

      const created = await tasks.create({ title: 'Préparer le salon', status: 'Open' })
      const id: string = created.data.id
      const firstToken: string = created.data.updatedAt
      // Let the clock move so the next write carries a different token
      await new Promise((resolve) => setTimeout(resolve, 50))
      const updated = await tasks.update(id, { status: 'Done' }, { updatedAt: firstToken })
      const stale = await tasks.update(id, { title: 'Annuler le salon' }, { updatedAt: firstToken })
      const afterStale = await tasks.get(id)
      const removed = await tasks.delete(id)
      const afterDelete = await tasks.get(id)
      const batch = await tasks.createMany([
        { title: 'Graisser la machine', status: 'Open' },
        { title: 'Trier les chutes', status: 'Open' },
      ])
      return {
        createdError: created.error,
        createdTitle: created.data.fields.title,
        updatedError: updated.error,
        updatedStatus: updated.data?.fields.status ?? null,
        staleData: stale.data,
        staleError: stale.error,
        titleAfterStale: afterStale.data?.fields.title ?? null,
        removedError: removed.error,
        removed: removed.data,
        afterDeleteStatus: afterDelete.error?.status ?? null,
        batchError: batch.error,
        batchCreated: batch.data?.created ?? null,
        batchTitles:
          batch.data?.records.map((r: { fields: { title: string } }) => r.fields.title) ?? null,
      }
    },
    { code: clientModule, email: AWA.email, password: AWA.password }
  )
  expect(answer.createdError).toBeNull()
  expect(answer.createdTitle).toBe('Préparer le salon')
  expect(answer.updatedError).toBeNull()
  expect(answer.updatedStatus).toBe('Done')
  expect(answer.staleData).toBeNull()
  expect(answer.staleError).toMatchObject({ status: 409, code: 'CONFLICT' })
  expect(answer.titleAfterStale).toBe('Préparer le salon')
  expect(answer.removedError).toBeNull()
  expect(answer.removed).toEqual({ success: true })
  expect(answer.afterDeleteStatus).toBe(404)
  expect(answer.batchError).toBeNull()
  expect(answer.batchCreated).toBe(2)
  expect(answer.batchTitles).toEqual(['Graisser la machine', 'Trier les chutes'])
}

/** The API's own answer, as the client must hand it over: nothing added, nothing lost. */
function sanitizedError(raw: { status: number; body: Record<string, unknown> }) {
  return {
    status: raw.status,
    code: raw.body['code'],
    message: raw.body['message'],
    ...(raw.body['errors'] !== undefined ? { errors: raw.body['errors'] } : {}),
  }
}

/** CLI-COMMANDS-CLIENT-006 */
async function expectSanitizedErrors(page: Page, clientModule: string): Promise<void> {
  await openAppOrigin(page)
  const answer = await page.evaluate(
    async ({ code, email, password }) => {
      const mod = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
      const sovrium = mod.createClient({})
      // Anonymous: the client and a raw call, side by side
      const anonymous = await sovrium.from('tasks').list()
      const anonymousResponse = await fetch('/api/tables/tasks/records', { credentials: 'include' })
      const anonymousRaw = {
        status: anonymousResponse.status,
        body: await anonymousResponse.json(),
      }

      await sovrium.auth.signIn({ email, password })
      // A create missing its required field, rejected or resolved
      const invalid = await sovrium
        .from('tasks')
        .create({ status: 'Open' })
        .then(
          (result: unknown) => ({ rejected: false, result }),
          (error: unknown) => ({ rejected: true, result: String(error) })
        )
      const invalidResponse = await fetch('/api/tables/tasks/records', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fields: { status: 'Open' } }),
      })
      const invalidRaw = { status: invalidResponse.status, body: await invalidResponse.json() }
      return { anonymous, anonymousRaw, invalid, invalidRaw }
    },
    { code: clientModule, email: AWA.email, password: AWA.password }
  )

  expect(answer.anonymousRaw.status).toBe(401)
  expect(answer.anonymous).toEqual({ data: null, error: sanitizedError(answer.anonymousRaw) })
  expect(answer.anonymous.error).toMatchObject({ code: 'UNAUTHORIZED' })

  expect(answer.invalidRaw.status).toBe(400)
  expect(answer.invalid.rejected).toBe(false)
  expect(answer.invalid.result).toEqual({ data: null, error: sanitizedError(answer.invalidRaw) })
}

/** CLI-COMMANDS-CLIENT-007 */
async function expectApiKeyRefusedInBrowser(page: Page, clientModule: string): Promise<void> {
  await openAppOrigin(page)
  const apiRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.url())
  })
  const answer = await page.evaluate(async (code) => {
    const mod = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    try {
      const sovrium = mod.createClient({ apiKey: 'sk_atelier_4f9a1c07e2b8d6' })
      // Reached only if the guard is missing: this call would carry the key
      await sovrium.from('tasks').list()
      return { threw: false, message: '' }
    } catch (error) {
      return { threw: true, message: error instanceof Error ? error.message : String(error) }
    }
  }, clientModule)
  expect(answer.threw).toBe(true)
  expect(answer.message).toMatch(/API key/i)
  expect(apiRequests).toEqual([])
}

/** CLI-COMMANDS-CLIENT-008 */
async function expectApiKeyWorksOutsideBrowser(
  dir: string,
  origin: string,
  apiKey: string
): Promise<void> {
  await writeFile(
    join(dir, 'sync.ts'),
    `import { createClient } from './sovrium-client'

const sovrium = createClient({ url: process.env.SOVRIUM_URL ?? '', apiKey: process.env.SOVRIUM_API_KEY })
const { data, error } = await sovrium.from('tasks').list({ sort: 'title:asc' })
console.log(JSON.stringify({ error, titles: data === null ? null : data.records.map((task) => task.fields.title) }))
`
  )
  const { stdout } = await execFileAsync('bun', ['run', 'sync.ts'], {
    cwd: dir,
    env: { ...process.env, SOVRIUM_URL: origin, SOVRIUM_API_KEY: apiKey },
  })
  const answer = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}')
  // The key acts as Awa: her two tasks, never Kofi's
  expect(answer).toEqual({
    error: null,
    titles: ['Envoyer la facture Moreau', 'Relire le devis Vidal'],
  })
}

/** CLI-COMMANDS-CLIENT-009 */
async function expectIdempotentRerun(): Promise<void> {
  const dir = await writeProject(WORKSHOP_APP)
  try {
    const first = await generateClient(dir)
    const second = await generateClient(dir)
    expect(second).toBe(first)
    expect((await readdir(dir)).toSorted()).toEqual(['app.yaml', CLIENT_FILE])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-010 */
async function expectCheckDetectsStaleClient(): Promise<void> {
  const dir = await writeProject(WORKSHOP_APP)
  try {
    // Missing: stale, and nothing is created
    const missing = await runClientVerb(dir, ['--check'])
    expect(missing.exitCode).toBe(1)
    expect(`${missing.stdout}${missing.stderr}`).toContain(CLIENT_FILE)
    expect(await fileExists(join(dir, CLIENT_FILE))).toBe(false)

    const written = await generateClient(dir)
    const current = await runClientVerb(dir, ['--check'])
    expect(current.exitCode, `${current.stdout}${current.stderr}`).toBe(0)

    // The config gains a field: the file on disk no longer describes it
    await writeFile(
      join(dir, 'app.yaml'),
      `${JSON.stringify(WORKSHOP_APP_WITH_PRIORITY, null, 2)}\n`
    )
    const stale = await runClientVerb(dir, ['--check'])
    expect(stale.exitCode).toBe(1)
    expect(`${stale.stdout}${stale.stderr}`).toContain(CLIENT_FILE)
    expect(`${stale.stdout}${stale.stderr}`).toContain('sovrium client')
    expect(await readFile(join(dir, CLIENT_FILE), 'utf8')).toBe(written)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-016 */
async function expectCheckGivenAValueOnlyReports(): Promise<void> {
  // GIVEN: a client written before the config gained a field
  const dir = await writeProject(WORKSHOP_APP)
  try {
    const written = await generateClient(dir)
    await writeFile(
      join(dir, 'app.yaml'),
      `${JSON.stringify(WORKSHOP_APP_WITH_PRIORITY, null, 2)}\n`
    )

    for (const asked of ['--check=true', '--check=false']) {
      // WHEN: the check is asked for, its flag given a value
      const { stdout, stderr, exitCode } = await runClientVerb(dir, [asked])

      // THEN: the file on disk is the one written before
      expect(await readFile(join(dir, CLIENT_FILE), 'utf8'), asked).toBe(written)

      // THEN: it fails naming the stale file, as the bare flag does
      expect(`${stdout}${stderr}`, asked).toContain(CLIENT_FILE)
      expect(exitCode, asked).toBe(1)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-011 */
async function expectInvalidConfigWritesNothing(): Promise<void> {
  const dir = await writeProject(INVALID_APP)
  try {
    const result = await runClientVerb(dir)
    expect(result.exitCode).toBe(1)
    expect(`${result.stdout}${result.stderr}`).toContain('single-line-txt')
    expect(await readdir(dir)).toEqual(['app.yaml'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Generate the workshop client and return it as a browser module. */
async function workshopClientModule(): Promise<{ dir: string; clientModule: string }> {
  const dir = await writeProject(WORKSHOP_APP)
  const source = await generateClient(dir)
  return { dir, clientModule: toBrowserModule(source) }
}

/** CLI-COMMANDS-CLIENT-012 */
async function expectDefaultAudienceHidesAdminOnlyParts(): Promise<void> {
  const dir = await writeProject(WORKSHOP_WITH_PRIVATE_PARTS)
  try {
    const source = await generateClient(dir)
    // What a signed-in member may read is there
    expect(source).toMatch(/\btasks: \{/)
    expect(source).toContain('readonly title')
    expect(source).toContain('"open"')
    expect(source).toMatch(/\bcatalogue: \{/)
    // What only an admin may read is not named at all
    for (const name of ADMIN_ONLY_NAMES) expect(source, name).not.toContain(name)
    // And a consumer naming the admin-only table does not compile
    await writeFile(
      join(dir, 'reach-payroll.ts'),
      `import { createClient } from './sovrium-client'\nexport const q = createClient({ url: 'https://a.example' }).from('payroll_runs').list()\n`
    )
    const reach = await typecheck(dir, 'reach-payroll.ts')
    expect(reach.exitCode).not.toBe(0)
    expect(reach.output).toContain('payroll_runs')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-013 */
async function expectAudienceFlagChoosesTheReader(): Promise<void> {
  const dir = await writeProject(WORKSHOP_WITH_PRIVATE_PARTS)
  try {
    // --audience admin: the back-office front-end names everything an admin reads
    const asAdmin = await runClientVerb(dir, ['--audience', 'admin', '--output', 'admin.ts'])
    expect(asAdmin.exitCode, `${asAdmin.stdout}${asAdmin.stderr}`).toBe(0)
    const adminSource = await readFile(join(dir, 'admin.ts'), 'utf8')
    for (const name of ADMIN_ONLY_NAMES) expect(adminSource, name).toContain(name)

    // --audience all: a visitor who is not signed in reads the catalogue only
    const asVisitor = await runClientVerb(dir, ['--audience', 'all', '--output', 'visitor.ts'])
    expect(asVisitor.exitCode, `${asVisitor.stdout}${asVisitor.stderr}`).toBe(0)
    const visitorSource = await readFile(join(dir, 'visitor.ts'), 'utf8')
    expect(visitorSource).toMatch(/\bcatalogue: \{/)
    expect(visitorSource).not.toMatch(/\btasks: \{/)
    for (const name of ADMIN_ONLY_NAMES) expect(visitorSource, name).not.toContain(name)

    // --check compares against the same audience it is given
    const current = await runClientVerb(dir, [
      '--audience',
      'all',
      '--output',
      'visitor.ts',
      '--check',
    ])
    expect(current.exitCode, `${current.stdout}${current.stderr}`).toBe(0)

    // A role the app does not declare is refused, naming the roles it does, and writes nothing
    const unknown = await runClientVerb(dir, ['--audience', 'accountant', '--output', 'unknown.ts'])
    expect(unknown.exitCode).toBe(1)
    const said = `${unknown.stdout}${unknown.stderr}`
    expect(said).toContain('accountant')
    expect(said).toContain('admin')
    expect(said).toContain('member')
    expect(await fileExists(join(dir, 'unknown.ts'))).toBe(false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-014 */
async function expectNoAuthAppWritesWhatAVisitorReads(): Promise<void> {
  const dir = await writeProject(CATALOGUE_SITE_WITHOUT_AUTH)
  try {
    const source = await generateClient(dir)
    expect(source).toMatch(/\bcatalogue: \{/)
    expect(source).toContain('readonly product')
    // Tables no visitor may read are not named, nor their fields or views
    expect(source).not.toMatch(/\btasks: \{/)
    expect(source).not.toContain('readonly title')
    expect(source).not.toContain('"open"')
    for (const name of ADMIN_ONLY_NAMES) expect(source, name).not.toContain(name)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-CLIENT-015 */
async function expectSilentServerTimesOut(): Promise<void> {
  // A server that accepts every request and never answers any of them
  const unanswered: ServerResponse[] = []
  const silent = createServer((_request, response) => {
    unanswered.push(response)
  })
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  const { port } = silent.address() as AddressInfo
  const dir = await writeProject(WORKSHOP_APP)
  try {
    await generateClient(dir)
    await writeFile(
      join(dir, 'silent.ts'),
      `import { createClient } from './sovrium-client'

const sovrium = createClient({ url: process.env.SOVRIUM_URL ?? '', timeoutMs: 400 })
const started = Date.now()
const { data, error } = await sovrium.from('tasks').list()
console.log(JSON.stringify({ data, error, waited: Date.now() - started }))
`
    )
    // Without a timeout the script never ends: the run is killed after 20 s
    const output = await execFileAsync('bun', ['run', 'silent.ts'], {
      cwd: dir,
      env: { ...process.env, SOVRIUM_URL: `http://127.0.0.1:${port}` },
      timeout: 20_000,
    }).then(
      ({ stdout }) => stdout,
      (failure: { killed?: boolean; stdout?: string; stderr?: string }) =>
        `run failed (killed: ${String(failure.killed)}) ${failure.stdout ?? ''}${failure.stderr ?? ''}`
    )
    expect(output, 'the call never resolved').not.toContain('run failed')
    const answer = JSON.parse(output.trim().split('\n').at(-1) ?? '{}')
    // The request did reach the server, which kept it open
    expect(unanswered).toHaveLength(1)
    expect(answer.data).toBeNull()
    expect(answer.error).toEqual({ status: 0, code: 'TIMEOUT', message: 'No answer within 400 ms' })
    // Given up at the limit the caller set, not at the 30-second default
    expect(answer.waited).toBeGreaterThanOrEqual(350)
    expect(answer.waited).toBeLessThan(10_000)
  } finally {
    for (const response of unanswered) response.destroy()
    await new Promise<void>((resolve) => silent.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// @spec tests
// ---------------------------------------------------------------------------

test.describe('US-CLI-COMMANDS-CLIENT: sovrium client writes a typed client for the records API', () => {
  test(
    'CLI-COMMANDS-CLIENT-001: client writes one dependency-free sovrium-client.ts, or the file --output names, opening with a do-not-edit banner and never naming Authorization',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory holding the workshop's app.yaml
      // WHEN: `sovrium client app.yaml` runs there, then again with --output
      // THEN: sovrium-client.ts is written with a banner naming the app, no import,
      //       no Authorization header, and --output writes the same file elsewhere
      await expectClientFileWritten()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-002: the generated file type-checks under strict with only the standard libraries, and a misspelled table, field, option or view, or a missing required field, is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the generated client beside a consumer using the declared table,
      //        view, fields and options
      // WHEN: TypeScript 6 compiles each consumer under --strict, libraries ES2022 and DOM
      // THEN: the correct consumer compiles clean, and each misspelling is an
      //       error naming the misspelled word
      await expectClientTypeChecks()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-003: in a browser, a person signed in through the client lists the records their row rule lets them read, through the table and one of its views',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signOut, executeQuery }) => {
      // GIVEN: the workshop app running, Awa owning two tasks and Kofi one
      await startServerWithSchema(WORKSHOP_APP)
      await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
      const { dir, clientModule } = await workshopClientModule()
      try {
        // WHEN: Awa signs in through the client on the app's origin and lists tasks
        // THEN: she reads her two tasks, and the `open` view returns her open one only
        await expectSignedInListThroughClient(page, clientModule)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-004: a record the signed-in person may not read answers through the client exactly as a record that does not exist',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signOut, executeQuery }) => {
      // GIVEN: Awa signed in through the client; task 130 is Kofi's
      await startServerWithSchema(WORKSHOP_APP)
      await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
      const { dir, clientModule } = await workshopClientModule()
      try {
        // WHEN: she asks for her task 101, Kofi's task 130 and a task that does not exist
        // THEN: 101 answers; 130 answers no data and the same 404 NOT_FOUND as the absent one
        await expectHiddenRecordIsNotFound(page, clientModule)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-005: through the client a person creates, updates with a fresh conflict token, deletes and batch-creates records, and a stale token answers 409 CONFLICT and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signOut, executeQuery }) => {
      // GIVEN: Awa signed in through the client
      await startServerWithSchema(WORKSHOP_APP)
      await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
      const { dir, clientModule } = await workshopClientModule()
      try {
        // WHEN: she creates a task, closes it with its token, retries an edit with
        //       the old token, deletes it, then creates two at once
        // THEN: every write lands except the stale one, which answers 409 CONFLICT
        //       and leaves the title as it was
        await expectWritesThroughClient(page, clientModule)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-006: a refused call resolves with the API sanitized error unchanged and never rejects, for a create missing a required field (400) and an anonymous read (401)',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, signOut, executeQuery }) => {
      // GIVEN: the workshop app and its client, no session yet
      await startServerWithSchema(WORKSHOP_APP)
      await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
      const { dir, clientModule } = await workshopClientModule()
      try {
        // WHEN: an anonymous list, then a signed-in create without a title, each
        //       made through the client and as a raw fetch
        // THEN: each client call resolves { data: null, error } where error is the
        //       raw answer's status, code, message and field errors
        await expectSanitizedErrors(page, clientModule)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-007: in a browser, createClient with an API key throws before any request leaves the page',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the client loaded in a page on the app's origin
      await startServerWithSchema(WORKSHOP_APP)
      const { dir, clientModule } = await workshopClientModule()
      try {
        // WHEN: front-end code passes an API key to createClient
        // THEN: it throws naming the API key, and no /api/ request is made
        await expectApiKeyRefusedInBrowser(page, clientModule)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-008: outside a browser, a client given an API key lists records with the key role',
    { tag: ['@spec', '@domain:cli'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
      executeQuery,
      signIn,
      createApiKey,
    }) => {
      // GIVEN: Awa's API key, and a server-side script beside the generated client
      await startServerWithSchema(WORKSHOP_APP)
      await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
      await signIn({ email: AWA.email, password: AWA.password })
      const { key } = await createApiKey({ name: 'atelier-sync' })
      const origin = await openAppOrigin(page)
      const dir = await writeProject(WORKSHOP_APP)
      try {
        await generateClient(dir)
        // WHEN: `bun run` executes the script, which lists tasks with the key
        // THEN: it reads Awa's two tasks and nothing else
        await expectApiKeyWorksOutsideBrowser(dir, origin, key)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-009: running client twice over the same config writes the same bytes and creates no other file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory holding only app.yaml
      // WHEN: `sovrium client` runs twice
      // THEN: both runs write identical bytes, and the directory holds the config and the client only
      await expectIdempotentRerun()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-010: client --check exits 0 when the file is current and 1 naming the file when the config changed, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: no client yet, then a fresh one, then a config that gained a field
      // WHEN: `sovrium client --check` runs at each stage
      // THEN: 1 then 0 then 1, naming sovrium-client.ts and the refresh command,
      //       and the file is never created or rewritten by the check
      await expectCheckDetectsStaleClient()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-016: client --check given a value still only reports, and leaves a stale file as it is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a client written before the config gained a field
      // WHEN: sovrium client is given --check=true, then --check=false
      // THEN: it fails naming the stale file, and the file is left as it was
      await expectCheckGivenAValueOnlyReports()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-011: an invalid config writes nothing and exits 1 with the validation report',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app.yaml with a misspelled field type
      // WHEN: `sovrium client` runs
      // THEN: it exits 1 naming the bad type, and no file is written
      await expectInvalidConfigWritesNothing()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-012: by default the file names only the tables, fields and views a person with the app default role may read, and never one only an admin may read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the workshop with an admin-only payroll table and view, an
      //        admin-only note on tasks, and a catalogue open to everyone
      // WHEN: `sovrium client` runs with no --audience
      // THEN: tasks, its title and view, and the catalogue are named; no
      //       admin-only table, field or view appears anywhere in the file, and a
      //       consumer naming the payroll table does not compile
      await expectDefaultAudienceHidesAdminOnlyParts()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-013: --audience <role> writes what that role may read, --audience all what a visitor who is not signed in may read, and an undeclared role is refused writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the same workshop
      // WHEN: client runs with --audience admin, then all, then --check, then an undeclared role
      // THEN: admin names every admin-only part; all names the catalogue only;
      //       --check of that file is current; `accountant` exits 1 naming the
      //       declared roles, and no file is written
      await expectAudienceFlagChoosesTheReader()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-014: on an app with no auth the file names only the tables a visitor may read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same tables in an app with no auth block
      // WHEN: `sovrium client` runs with no --audience
      // THEN: only the catalogue (read: all) and its field are named
      await expectNoAuthAppWritesWhatAVisitorReads()
    }
  )

  test(
    'CLI-COMMANDS-CLIENT-015: a request the server never answers is given up after timeoutMs and resolves to status 0, code TIMEOUT and the message naming the limit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a server that accepts requests and never answers, and a script
      //        beside the generated client that sets timeoutMs to 400
      // WHEN: `bun run` executes the script, which lists tasks from that server
      // THEN: the call resolves after about 400 ms with no data and
      //       { status: 0, code: 'TIMEOUT', message: 'No answer within 400 ms' }
      await expectSilentServerTimesOut()
    }
  )
})

// ---------------------------------------------------------------------------
// @regression — one boot of the workshop app serves every browser step
// ---------------------------------------------------------------------------

test(
  'CLI-COMMANDS-CLIENT-REGRESSION: a developer generates the client, builds a front-end on it, and refreshes it after the config changes',
  { tag: ['@regression', '@domain:cli'] },
  async ({
    page,
    startServerWithSchema,
    createAuthenticatedMember,
    signOut,
    executeQuery,
    signIn,
    createApiKey,
  }) => {
    test.setTimeout(300_000)

    await test.step('CLI-COMMANDS-CLIENT-001: one dependency-free file, with a banner, at the default or --output path', async () => {
      await expectClientFileWritten()
    })

    await test.step('CLI-COMMANDS-CLIENT-002: strict type-check, misspellings refused', async () => {
      await expectClientTypeChecks()
    })

    await test.step('CLI-COMMANDS-CLIENT-009: a re-run writes the same bytes', async () => {
      await expectIdempotentRerun()
    })

    await test.step('CLI-COMMANDS-CLIENT-010: --check tells current from stale', async () => {
      await expectCheckDetectsStaleClient()
    })

    await test.step('CLI-COMMANDS-CLIENT-016: --check given a value only reports, and leaves a stale file as it is', async () => {
      await expectCheckGivenAValueOnlyReports()
    })

    await test.step('CLI-COMMANDS-CLIENT-011: an invalid config writes nothing', async () => {
      await expectInvalidConfigWritesNothing()
    })

    await test.step('CLI-COMMANDS-CLIENT-012: by default only what the default role reads is named', async () => {
      await expectDefaultAudienceHidesAdminOnlyParts()
    })

    await test.step('CLI-COMMANDS-CLIENT-013: --audience chooses the reader, an undeclared role is refused', async () => {
      await expectAudienceFlagChoosesTheReader()
    })

    await test.step('CLI-COMMANDS-CLIENT-014: an app with no auth names what a visitor reads', async () => {
      await expectNoAuthAppWritesWhatAVisitorReads()
    })

    await test.step('CLI-COMMANDS-CLIENT-015: a silent server is given up after timeoutMs', async () => {
      await expectSilentServerTimesOut()
    })

    // One boot for every step that talks to the app
    await startServerWithSchema(WORKSHOP_APP)
    await seedWorkshop({ createAuthenticatedMember, signOut, executeQuery })
    const { dir, clientModule } = await workshopClientModule()
    try {
      await test.step('CLI-COMMANDS-CLIENT-007: an API key is refused in the browser', async () => {
        await expectApiKeyRefusedInBrowser(page, clientModule)
      })

      await test.step('CLI-COMMANDS-CLIENT-006: refusals resolve with the sanitized error', async () => {
        await expectSanitizedErrors(page, clientModule)
      })

      await test.step('CLI-COMMANDS-CLIENT-003: the signed-in list, through the table and a view', async () => {
        await expectSignedInListThroughClient(page, clientModule)
      })

      await test.step('CLI-COMMANDS-CLIENT-004: a hidden record answers as an absent one', async () => {
        await expectHiddenRecordIsNotFound(page, clientModule)
      })

      await test.step('CLI-COMMANDS-CLIENT-008: an API key works outside the browser', async () => {
        // Runs before 005 so the batch below cannot change Awa's list
        await signIn({ email: AWA.email, password: AWA.password })
        const { key } = await createApiKey({ name: 'atelier-sync' })
        const origin = await openAppOrigin(page)
        await expectApiKeyWorksOutsideBrowser(dir, origin, key)
      })

      await test.step('CLI-COMMANDS-CLIENT-005: writes, the conflict token and a batch', async () => {
        await expectWritesThroughClient(page, clientModule)
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)
