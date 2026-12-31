/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  legacyInitializeRequest,
  runMcpStdioSession,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import { startFakeLlmServer, type FakeLlmTurn } from '@/specs/fixtures/fake-llm-server'
import { PROJECT_ADMIN_ENV, signInToProject } from '@/specs/fixtures/project-session'
import { generateTestDatabaseName, getTemplateManager } from '@/specs/fixtures/server'
import { isType, startBuilder, STUDIO_APP_ID, type Frame } from '@/specs/helpers/builder-process'
import { DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'

/**
 * E2E Tests for the number and the stored name of what is added to an app
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-numbers.md
 *         (US-AI-EDIT-OPERATIONS-NUMBERS)
 * The operations themselves: specs/ai/edit-operations.spec.ts
 * The questions a change asks: specs/ai/edit-operations-consent.spec.ts
 *
 * Each app is a folder with one `app.yaml` and a database of its own. Something
 * is taken out of the file as a person or an AI tool writes it, something else
 * is added by the engine, and the app is started on the records it held. Both
 * databases are used, one after the other, except where the window or the MCP
 * tools are the subject.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const NOTE_LINE = '      - { id: 3, name: note, label: Note, type: single-line-text }\n'

/** The studio's clients, with a city and a note, for the people who sign in. */
const CLIENTS_YAML = `# Atelier Lune: the clients of a two-person design studio.
name: ${APP_NAME}
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: city, label: City, type: single-line-text }
${NOTE_LINE}    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

const QUOTES_BLOCK = `  - id: 2
    name: quotes
    label: Quote
    labelPlural: Quotes
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
      comment: authenticated
`

/** The same clients, and the quotes the studio sends. */
const QUOTES_YAML = `${CLIENTS_YAML}${QUOTES_BLOCK}`

/** The same clients, the values of a detail taken out being let go. */
const LETTING_GO_YAML = CLIENTS_YAML.replace(
  '    labelPlural: Clients\n',
  '    labelPlural: Clients\n    allowDestructive: true\n'
)

/** The clients without their note: the values it held may go. */
const WITHOUT_NOTE_YAML = LETTING_GO_YAML.replace(NOTE_LINE, '')

/** The clients, their quotes, and the invoices the studio sends. */
const STUDIO_YAML = `${QUOTES_YAML}${QUOTES_BLOCK.replace('id: 2', 'id: 3')
  .replace('name: quotes', 'name: invoices')
  .replace('label: Quote', 'label: Invoice')
  .replace('labelPlural: Quotes', 'labelPlural: Invoices')}`

const NOTE = 'Prefers to be called in the morning'
const QUOTE = 'Poster series for the harbour fair'

/** A client with every detail filled. */
const LEFORT = { company: 'Lefort Architectes', city: 'Quimper', note: NOTE }

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** An app on disk with a database of its own. */
interface Project {
  readonly root: string
  readonly file: string
  readonly env: Readonly<Record<string, string>>
}

const readConfig = (project: Project): Promise<string> => readFile(project.file, 'utf-8')
const writeConfig = (project: Project, yaml: string): Promise<void> =>
  writeFile(project.file, yaml, 'utf-8')

/** Run `use` on an app holding `yaml`, on a new database of `engine`, then remove both. */
async function withProject(
  engine: DbEngine,
  yaml: string,
  use: (project: Project) => Promise<void>
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-numbers-'))
  const dataDir = join(root, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const databases = engine === 'postgres' ? await getTemplateManager() : undefined
  const database = generateTestDatabaseName(test.info())
  const databaseUrl =
    databases === undefined
      ? `file:${join(dataDir, 'database.db')}`
      : await databases.duplicateTemplate(database)
  const project: Project = {
    root,
    file: join(root, 'app.yaml'),
    env: {
      DATABASE_URL: databaseUrl,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  }
  try {
    await writeConfig(project, yaml)
    await use(project)
  } finally {
    await databases?.dropTestDatabase(database)
    await rm(root, { recursive: true, force: true })
    await rm(`${root}-desktop`, { recursive: true, force: true })
  }
}

/** The project keeps its own `.env`, as an app on a computer does. */
const writeEnvFile = (project: Project, databaseUrl?: string): Promise<void> =>
  writeFile(
    join(project.root, '.env'),
    `DATABASE_URL=${databaseUrl ?? project.env.DATABASE_URL ?? ''}\n`,
    'utf-8'
  )

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly losses?: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
}

/** Make one operation as an AI tool does, and expect it done. */
async function expectOpDone(
  project: Project,
  name: string,
  args: Record<string, unknown>
): Promise<void> {
  const run = await captureCliCommand(
    'op',
    [name, '--json', JSON.stringify(args), '--project', project.root],
    { env: project.env }
  )
  expect(run.stdout, `sovrium op ${name}: ${run.stderr}`).toContain('"status":"done"')
}

/** Make one operation as an AI tool does, and expect it refused for the records the app holds. */
async function expectOpRefusedByRecords(
  project: Project,
  name: string,
  args: Record<string, unknown>
): Promise<void> {
  const before = await readConfig(project)
  const run = await captureCliCommand(
    'op',
    [name, '--json', JSON.stringify(args), '--project', project.root],
    { env: project.env }
  )
  expect(run.stdout, `sovrium op ${name}: ${run.stderr}`).toContain(
    '"reason":"database-would-refuse"'
  )
  expect(await readConfig(project)).toBe(before)
}

/** The app takes the file on disk, as a start does. */
async function expectTaken(project: Project): Promise<void> {
  const migrated = await captureCliCommand('migrate', [project.file], { env: project.env })
  expect(migrated.exitCode, `${migrated.stdout}\n${migrated.stderr}`).toBe(0)
}

interface Named {
  readonly id?: number
  readonly name: string
  readonly label?: string
  readonly labelPlural?: string
}
type Kind = Named & { readonly fields: readonly Named[] }

/** The kinds of thing of the app, each read from the file that holds it. */
async function kindsOf(project: Project): Promise<readonly Kind[]> {
  const { tables } = Bun.YAML.parse(await readConfig(project)) as {
    readonly tables: ReadonlyArray<Kind | { readonly $ref: string }>
  }
  return Promise.all(
    tables.map(async (entry) =>
      '$ref' in entry
        ? (Bun.YAML.parse(await readFile(join(project.root, entry.$ref), 'utf-8')) as Kind)
        : entry
    )
  )
}

/** The detail of the clients shown as `label`, as the file holds it. */
async function detailShownAs(project: Project, label: string): Promise<Named> {
  const clients = (await kindsOf(project)).find((kind) => kind.name === 'clients')
  const found = clients?.fields.find((field) => field.label === label)
  expect(found, `no detail is shown as ${label}`).toBeDefined()
  return found as Named
}

interface RecordRow {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

/** One signed-in person of a running app. */
interface Person {
  readonly call: (method: string, path: string, body?: object) => Promise<Response>
  /** Every record of `table` she reads. */
  readonly records: (table: string) => Promise<readonly RecordRow[]>
  /** Record one, and answer its id. */
  readonly add: (table: string, fields: object) => Promise<string>
}

const MEMBER = { email: 'camille@atelier-lune.example', password: 'MemberPass123!' }

async function personOf(
  url: string,
  credentials?: { readonly email: string; readonly password: string }
): Promise<Person> {
  const { cookie } = await signInToProject(url, credentials)
  const call: Person['call'] = (method, path, body) =>
    fetch(`${url}${path}`, {
      method,
      headers: { cookie, Origin: url, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    call,
    records: async (table) => {
      const listed = await call('GET', `/api/tables/${table}/records`)
      expect(listed.status).toBe(200)
      return ((await listed.json()) as { records: readonly RecordRow[] }).records
    },
    add: async (table, fields) => {
      const created = await call('POST', `/api/tables/${table}/records`, { fields })
      expect(created.status, await created.clone().text()).toBe(201)
      return String(((await created.json()) as RecordRow).id)
    },
  }
}

const startProject = (project: Project) =>
  startCliWithConfigFile(project.file, {
    lockDir: join(project.root, '.sovrium'),
    env: { ...project.env, ...PROJECT_ADMIN_ENV },
  })

interface People {
  readonly admin: Person
  readonly member: Person
}

/** Start the app, use it as its admin and as a member who signs in, and stop it. */
async function whileRunning(
  project: Project,
  use: (people: People) => Promise<void>
): Promise<void> {
  const server = await startProject(project)
  try {
    const admin = await personOf(server.url)
    const signsIn = await signInToProject(server.url, MEMBER).catch(() => undefined)
    if (signsIn === undefined) {
      const created = await admin.call('POST', '/api/auth/admin/create-user', {
        ...MEMBER,
        name: 'Camille Roux',
        role: 'member',
      })
      expect(created.ok, await created.clone().text()).toBe(true)
    }
    await use({ admin, member: await personOf(server.url, MEMBER) })
  } finally {
    await server.cleanup()
  }
}

/** The app started once with one client whose note is written. */
const recordLefort = (project: Project): Promise<void> =>
  whileRunning(project, async ({ admin }) => {
    await admin.add('clients', LEFORT)
  })

/** The client is read by the member and by the admin: `label` is empty, the rest kept. */
async function expectEmpty(
  project: Project,
  { admin, member }: People,
  label: string
): Promise<void> {
  const { name } = await detailShownAs(project, label)
  for (const person of [member, admin]) {
    const [client] = await person.records('clients')
    expect(client?.fields).toMatchObject({ company: LEFORT.company, city: LEFORT.city })
    expect(client?.fields[name] ?? null, `${label} does not start empty`).toBeNull()
    expect(JSON.stringify(client)).not.toContain(NOTE)
  }
  // The new detail holds what is written in it from now on.
  const [client] = await member.records('clients')
  const written = await member.call('PATCH', `/api/tables/clients/records/${String(client?.id)}`, {
    fields: { [name]: 'Sends the files by post' },
  })
  expect(written.status).toBe(200)
  expect((await admin.records('clients'))[0]?.fields[name]).toBe('Sends the files by post')
}

/** Started again, the detail shown as `label` is empty. */
const expectStartsEmpty = (project: Project, label: string): Promise<void> =>
  whileRunning(project, (people) => expectEmpty(project, people, label))

/** One record of `kind` written, commented, changed, then deleted for good: the kind is empty. */
async function emptyKind({ admin }: People, kind: string): Promise<void> {
  const record = `/api/tables/${kind}/records/${await admin.add(kind, { title: QUOTE })}`
  expect(
    (await admin.call('POST', `${record}/comments`, { content: 'Sent on Monday' })).status
  ).toBe(201)
  expect(
    (await admin.call('PATCH', record, { fields: { title: `${QUOTE}, revised` } })).status
  ).toBe(200)
  expect((await admin.call('DELETE', record)).ok).toBe(true)
  expect((await admin.call('DELETE', `${record}?permanent=true`)).ok).toBe(true)
}

/** The app started once, and its quotes emptied. */
const emptyTheQuotes = (project: Project): Promise<void> =>
  whileRunning(project, (people) => emptyKind(people, 'quotes'))

interface HistoryPage {
  readonly history: ReadonlyArray<{ readonly action: string; readonly userName?: string }>
}

/** The first record of `kind` has only its own entry in its history, and no comment. */
async function expectFirstIsNew({ admin }: People, kind: string): Promise<void> {
  expect(await admin.records(kind)).toEqual([])
  const first = `/api/tables/${kind}/records/${await admin.add(kind, { title: 'Menu cards' })}`
  const { history } = (await (await admin.call('GET', `${first}/history`)).json()) as HistoryPage
  expect(history.map((entry) => entry.action)).toEqual(['create'])
  const comments = await admin.call('GET', `${first}/comments`)
  if (comments.ok) expect(await comments.json()).toMatchObject({ comments: [] })
}

/** Started again, the first record of the one kind of thing beside the clients is new. */
async function expectFirstQuoteIsNew(project: Project): Promise<void> {
  await whileRunning(project, async (people) => {
    const kinds = (await kindsOf(project)).filter((kind) => kind.name !== 'clients')
    expect(kinds).toHaveLength(1)
    await expectFirstIsNew(people, kinds[0]?.name ?? '')
  })
}

/** One `tools/call` of an MCP session. */
const toolCall = (id: number, name: string, args: Record<string, unknown>) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name: `${APP_NAME}_${name}`, arguments: args },
})

/** What an AI tool connected to the app is answered to each of `calls`, in order. */
async function callTools(
  project: Project,
  calls: ReadonlyArray<readonly [string, Record<string, unknown>]>
): Promise<readonly OpResult[]> {
  const session = await runMcpStdioSession({
    args: ['--project', project.root],
    env: { ...project.env, MCP_CONFIG_WRITE: '1' },
    send: [
      legacyInitializeRequest(1),
      ...calls.map(([name, args], index) => toolCall(index + 2, name, args)),
    ],
  })
  return calls.map(([name], index) => {
    const response = session.messages.find((message) => message.id === index + 2) as
      | {
          readonly result?: { readonly content?: ReadonlyArray<{ readonly text?: string }> }
          readonly error?: { readonly message: string }
        }
      | undefined
    // A whole file that loses values is refused in words, as an error of the call.
    if (response?.error !== undefined) return { status: 'refused', summary: response.error.message }
    const text = response?.result?.content?.[0]?.text
    expect(text, `no answer to ${name}: ${JSON.stringify(response)}`).toBeDefined()
    return JSON.parse(text as string) as OpResult
  })
}

/** What an AI tool is answered when it writes the whole file `content` over the one on disk. */
async function writeWholeFile(
  project: Project,
  content: string,
  allowed: Record<string, unknown> = {}
): Promise<OpResult> {
  const expectedSha = createHash('sha256')
    .update(await readConfig(project))
    .digest('hex')
  const [answer] = await callTools(project, [
    ['config_write_file', { path: 'app.yaml', content, expectedSha, ...allowed }],
  ])
  return answer as OpResult
}

const LOCAL_MODEL = 'ministral-3:8b'

/** The desktop app's window on a project, its model scripted. */
interface Window {
  /** Ask for one operation, saying yes to the card when one comes; the card, if any. */
  readonly ask: (name: string, args: Record<string, unknown>) => Promise<Frame | undefined>
  /** Go back to before the last change. */
  readonly goBack: () => Promise<void>
  /** The card shown when asked to go back to before the last change, left without a yes. */
  readonly cardOfGoingBack: () => Promise<Frame | undefined>
}

/** Open the window on the project, use it, and close it. */
async function inWindow(project: Project, use: (window: Window) => Promise<void>): Promise<void> {
  const outside = `${project.root}-desktop`
  const transcriptDir = join(outside, 'apps', STUDIO_APP_ID)
  await mkdir(transcriptDir, { recursive: true })
  const list = join(outside, 'apps.json')
  await writeFile(
    list,
    JSON.stringify({
      version: 1,
      apps: [{ id: STUDIO_APP_ID, folder: project.root, name: 'Atelier Lune' }],
    })
  )
  const next: { turn: FakeLlmTurn | undefined } = { turn: undefined }
  const fake = await startFakeLlmServer({
    script: () => {
      const { turn } = next
      next.turn = undefined
      return turn ?? { kind: 'text', content: 'It is done.' }
    },
    ollama: { installed: [{ name: LOCAL_MODEL }] },
  })
  const builder = startBuilder({ root: outside, folder: project.root, list, transcriptDir })
  /** Every frame since `from`, once what was asked before is over. */
  const settled = async (from: number): Promise<readonly Frame[]> => {
    builder.send({ type: 'read', id: randomUUID(), what: 'conversation' })
    await builder.waitFor('the end of what was asked', isType('conversation'), { from })
    return builder.frames().slice(from)
  }
  /** What the window answers when asked to go back to before the last change. */
  const answersToGoingBack = async (): Promise<readonly Frame[]> => {
    const from = builder.frames().length
    builder.send({ type: 'read', id: randomUUID(), what: 'history' })
    const history = await builder.waitFor('the history', isType('history'), { from })
    const change = (history.entries as readonly Frame[]).find((entry) => entry.canGoBack === true)
    expect(change, 'nothing to go back to').toBeDefined()
    builder.send({ type: 'restore', checkpointId: change?.id })
    return settled(from)
  }
  try {
    builder.send({ type: 'hello', locale: 'en', transcriptDir })
    await builder.waitFor('ready', isType('ready'))
    builder.send({
      type: 'provider',
      provider: { kind: 'ollama', baseUrl: fake.ollamaUrl, model: LOCAL_MODEL },
    })
    await use({
      ask: async (name, args) => {
        next.turn = { kind: 'tool_calls', calls: [{ name: `sovrium_${name}`, arguments: args }] }
        const from = builder.frames().length
        const id = randomUUID()
        const isOver = (frame: Frame): boolean => frame.type === 'done' && frame.turnId === id
        builder.send({ type: 'message', id, text: 'Please make this change to my app' })
        const first = await builder.waitFor(
          'a card or the end of the request',
          (frame) => frame.type === 'confirm' || isOver(frame),
          { from }
        )
        if (first.type !== 'confirm') return undefined
        builder.send({
          type: 'consent',
          planId: first.planId,
          planHash: first.planHash,
          token: randomBytes(32).toString('hex'),
        })
        await builder.waitFor('the end of the request', isOver, { from })
        const cards = builder.frames().slice(from).filter(isType('confirm'))
        expect(cards, 'the yes was not taken for the change that was shown').toHaveLength(1)
        return first
      },
      goBack: async () => {
        const card = (await answersToGoingBack()).find(isType('confirm'))
        expect(card, 'the person was not asked').toMatchObject({ kind: 'restore', losses: [] })
        const from = builder.frames().length
        builder.send({
          type: 'consent',
          planId: card?.planId,
          planHash: card?.planHash,
          token: randomBytes(32).toString('hex'),
        })
        const after = await settled(from)
        expect(after.filter((frame) => ['confirm', 'error'].includes(String(frame.type)))).toEqual(
          []
        )
      },
      cardOfGoingBack: async () => (await answersToGoingBack()).find(isType('confirm')),
    })
  } finally {
    await builder.close()
    await fake.close()
  }
}

// ---------------------------------------------------------------------------
// What each criterion expects
// ---------------------------------------------------------------------------

async function expectAnotherDetailStartsEmpty(engine: DbEngine): Promise<void> {
  await withProject(engine, CLIENTS_YAML, async (project) => {
    // GIVEN: a client whose note is written, and the note taken out of the file
    await recordLefort(project)
    await writeConfig(project, WITHOUT_NOTE_YAML)

    // WHEN: another detail is added, and the app starts
    await expectOpDone(project, 'add_field', { entity: 'Clients', name: 'Delivery', kind: 'text' })

    // THEN: the member and the admin both read it empty, and the rest is kept
    await expectStartsEmpty(project, 'Delivery')
  })
}

async function expectSameDetailStartsEmpty(engine: DbEngine): Promise<void> {
  await withProject(engine, CLIENTS_YAML, async (project) => {
    // GIVEN: a client whose note is written, and the note taken out of the file
    await recordLefort(project)
    await writeConfig(project, WITHOUT_NOTE_YAML)

    // WHEN: a note is added again, under the same words
    await expectOpDone(project, 'add_field', { entity: 'Clients', name: 'Note', kind: 'text' })

    // THEN: it is shown as said, and starts empty
    await expectStartsEmpty(project, 'Note')
  })
}

async function expectWindowDetailStartsEmpty(): Promise<void> {
  await withProject('sqlite', CLIENTS_YAML, async (project) => {
    // GIVEN: a client whose note is written
    await recordLefort(project)
    await inWindow(project, async (window) => {
      // WHEN: the note is removed with a yes, then another detail is added
      const card = await window.ask('remove', { thing: 'Note', in: 'Clients' })
      expect(card?.kind).toBe('data-loss')
      await window.ask('add_field', { entity: 'Clients', name: 'Delivery', kind: 'text' })
    })
    // THEN: the app starts, and the new detail is empty
    await expectStartsEmpty(project, 'Delivery')
  })
}

const QUOTE_AGAIN = { entities: [{ name: 'Quote', fields: [{ name: 'Title', kind: 'text' }] }] }
const SUPPLIER = { entities: [{ name: 'Supplier', fields: [{ name: 'Name', kind: 'text' }] }] }

async function expectSameKindStartsNew(engine: DbEngine): Promise<void> {
  await withProject(engine, QUOTES_YAML, async (project) => {
    // GIVEN: quotes emptied for good, taken out of the file, and the app started since
    await emptyTheQuotes(project)
    await writeConfig(project, CLIENTS_YAML)
    await expectTaken(project)

    // WHEN: quotes are added again
    await expectOpDone(project, 'add_entities', QUOTE_AGAIN)

    // THEN: they are shown under the words said, and the first one is new
    expect((await kindsOf(project))[1]).toMatchObject({ label: 'Quote', labelPlural: 'Quotes' })
    await expectFirstQuoteIsNew(project)
  })
}

/** The refusal to start that names the quotes and their one record. */
const QUOTES_HOLD_ONE = /quotes[^\n]*\(1 row\)/

async function expectStartRefused(engine: DbEngine): Promise<void> {
  await withProject(engine, QUOTES_YAML, async (project) => {
    // GIVEN: quotes that still hold a record, taken out of the file: the app does not start
    await whileRunning(project, async ({ admin }) => {
      await admin.add('quotes', { title: QUOTE })
    })
    await writeConfig(project, CLIENTS_YAML)
    await expect(startProject(project)).rejects.toThrow(QUOTES_HOLD_ONE)

    // WHEN: another kind of thing is added
    // THEN: nothing is written, and the start is refused as it was, naming the quotes and their record
    await expectOpRefusedByRecords(project, 'add_entities', SUPPLIER)
    await expect(startProject(project)).rejects.toThrow(QUOTES_HOLD_ONE)
  })
}

/** Import a spreadsheet named `sheet`. */
async function importSheet(project: Project, sheet: string): Promise<void> {
  const csv = join(project.root, `${sheet}.csv`)
  await writeFile(csv, 'Title,Sent on\nBusiness cards,2026-11-04\n', 'utf-8')
  const imported = await captureCliCommand('import', [csv, '--config', project.file, '--write'], {
    cwd: project.root,
    env: project.env,
  })
  expect(imported.exitCode, `${imported.stdout}\n${imported.stderr}`).toBe(0)
}

async function expectImportedKindStartsNew(engine: DbEngine): Promise<void> {
  await withProject(engine, QUOTES_YAML, async (project) => {
    // GIVEN: quotes emptied for good, taken out of the file, and the app started since
    await emptyTheQuotes(project)
    await writeConfig(project, CLIENTS_YAML)
    await expectTaken(project)

    // WHEN: a spreadsheet of quotes is imported
    await importSheet(project, 'quotes')

    // THEN: the app starts, and the first record of what was imported is new
    await expectFirstQuoteIsNew(project)
  })
}

const addDetail = (name: string): readonly [string, Record<string, unknown>] => [
  'add_field',
  { entity: 'Clients', name, kind: 'text' },
]

async function expectGoingBackLeavesNothing(): Promise<void> {
  const added = { entity: 'Clients', kind: 'text' }
  // GIVEN: a detail added in the window, taken by the app, then gone back on
  await withProject('sqlite', CLIENTS_YAML, async (project) => {
    await recordLefort(project)
    await inWindow(project, async (window) => {
      await window.ask('add_field', { ...added, name: 'Deadline' })
      const before = await detailShownAs(project, 'Deadline')
      await expectTaken(project)
      await window.goBack()
      expect(await readConfig(project)).toBe(CLIENTS_YAML)

      // WHEN: another detail is added
      await window.ask('add_field', { ...added, name: 'Delivery' })

      // THEN: it has a number of its own
      expect((await detailShownAs(project, 'Delivery')).id).not.toBe(before.id)
    })
    // AND: the app starts, and it is empty
    await whileRunning(project, async ({ member }) => {
      const [client] = await member.records('clients')
      expect(client?.fields).toMatchObject(LEFORT)
      expect(client?.fields.delivery ?? null).toBeNull()
    })
  })
  // The same by an AI tool, once the file is put back as it was
  await withProject('sqlite', CLIENTS_YAML, async (project) => {
    await callTools(project, [addDetail('Deadline')])
    const before = await detailShownAs(project, 'Deadline')
    await writeConfig(project, CLIENTS_YAML)
    await callTools(project, [addDetail('Delivery')])
    expect((await detailShownAs(project, 'Delivery')).id).not.toBe(before.id)
  })
}

// Clients with two details kept to the admins, the studio's sign-in open to anyone.

const DETAILS = [
  { id: 1, name: 'company', type: 'single-line-text' },
  { id: 2, name: 'city', type: 'single-line-text' },
  { id: 3, name: 'phone', type: 'single-line-text' },
  { id: 4, name: 'note', type: 'single-line-text' },
] as const

type Detail = { readonly id?: number; readonly name: string; readonly type: string }

/** The clients with `details`, those of `kept` for the admins alone. */
const deskYaml = (details: readonly Detail[], kept: readonly string[]): string => `name: ${APP_NAME}
version: 1.0.0
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    allowDestructive: true
    fields:
${details
  .map(
    ({ id, name, type }) =>
      `      - { ${id === undefined ? '' : `id: ${String(id)}, `}name: ${name}, type: ${type} }\n`
  )
  .join('')}    permissions:
      read: authenticated
      create: [admin]
      update: [admin]
      delete: [admin]
      fields:
${kept.map((name) => `        - { field: ${name}, read: [admin] }\n`).join('')}`

const BOTH_KEPT = ['phone', 'note']
const unnumbered: readonly Detail[] = DETAILS.map(({ name, type }) => ({ name, type }))
const numberedAgain = (names: readonly string[]): readonly Detail[] =>
  names.map((name, index) => ({ id: index + 1, name, type: 'single-line-text' }))

/** Use a project with one client recorded, whose phone and note are kept to the admins. */
const withRecordedDesk = (
  use: (project: Project) => Promise<void>,
  engine: DbEngine = 'sqlite'
): Promise<void> =>
  withProject(engine, deskYaml(DETAILS, BOTH_KEPT), async (project) => {
    await whileRunning(project, async ({ admin }) => {
      await admin.add('clients', { ...LEFORT, phone: '+33 2 61 91 11 02' })
    })
    await use(project)
  })

/** Asked of a project with one client recorded, whose phone and note are kept to the admins. */
async function expectOpenedDetailAsked(project: Project): Promise<void> {
  const cases: ReadonlyArray<{
    readonly what: string
    readonly before: readonly Detail[]
    readonly after: readonly Detail[]
  }> = [
    { what: 'nothing renumbered', before: DETAILS, after: DETAILS },
    {
      what: 'the numbers written as they are',
      before: unnumbered,
      after: numberedAgain(['company', 'city', 'phone', 'note']),
    },
    {
      what: 'the detail given another name, no number written',
      before: unnumbered,
      after: unnumbered.map((detail) =>
        detail.name === 'note' ? { ...detail, name: 'remark' } : detail
      ),
    },
    {
      what: 'the numbers written for the first time, one detail out',
      before: unnumbered,
      after: numberedAgain(['company', 'phone', 'note']),
    },
    {
      what: 'the numbers counted again, one detail out',
      before: DETAILS,
      after: numberedAgain(['company', 'phone', 'note']),
    },
    {
      what: 'one detail given another number',
      before: DETAILS,
      after: DETAILS.map((detail) => (detail.name === 'note' ? { ...detail, id: 9 } : detail)),
    },
    {
      what: 'one detail given another number, and its own given to the phone',
      before: DETAILS,
      after: DETAILS.map((detail) =>
        detail.name === 'note'
          ? { ...detail, id: 9 }
          : detail.name === 'phone'
            ? { ...detail, id: 4 }
            : detail
      ),
    },
  ]
  for (const { what, before, after } of cases) {
    const stored = deskYaml(before, BOTH_KEPT)
    await writeConfig(project, stored)

    // WHEN: one whole file opens the note to every member, the loss of values allowed
    const answer = await writeWholeFile(project, deskYaml(after, ['phone']), {
      acknowledgeDataLoss: true,
    })

    // THEN: the person is asked about the note first, and nothing is written
    expect(answer.status, `${what}: ${JSON.stringify(answer)}`).toBe('needs-consent')
    expect(JSON.stringify(answer.losses), what).toContain('note')
    expect(await readConfig(project), what).toBe(stored)
  }
}

/** Asked of the same project, on a file that numbers its details, then on one that numbers none. */
async function expectLossNamesWhatGoes(project: Project): Promise<void> {
  for (const before of [DETAILS, unnumbered]) {
    const stored = deskYaml(before, BOTH_KEPT)
    await writeConfig(project, stored)

    // WHEN: the city is taken out of a whole file that counts the numbers again
    const answer = await writeWholeFile(
      project,
      deskYaml(numberedAgain(['company', 'phone', 'note']), BOTH_KEPT)
    )

    // THEN: nothing is written, and what would be lost is the city alone
    const said = JSON.stringify(answer)
    expect(await readConfig(project)).toBe(stored)
    expect(said).toMatch(/\bcity\b/)
    expect(said).not.toMatch(/\b(?:note|phone)\b/)
  }
}

/** A whole file that takes the note out and works something out instead, under its name or its number. */
async function expectWorkedOutAsked(project: Project): Promise<void> {
  const stored = deskYaml(DETAILS, BOTH_KEPT)
  await writeConfig(project, stored)
  const instead = (line: string, kept: readonly string[]): string =>
    deskYaml(DETAILS, kept).replace(
      '      - { id: 4, name: note, type: single-line-text }\n',
      `      - { ${line} }\n`
    )
  const cases: ReadonlyArray<readonly [string, string]> = [
    [
      'the same name',
      instead('id: 4, name: note, type: formula, formula: company, resultType: text', BOTH_KEPT),
    ],
    [
      'the same number',
      instead('id: 4, name: town, type: formula, formula: company, resultType: text', ['phone']),
    ],
  ]
  for (const [what, content] of cases) {
    // WHEN: that whole file is written
    const answer = await writeWholeFile(project, content)

    // THEN: nothing is written, and the note is named as what would be lost, and nothing else
    const said = JSON.stringify(answer)
    expect(await readConfig(project), `${what}: ${said}`).toBe(stored)
    expect(said, what).toMatch(/removes note from clients\b/)
  }
}

const TOWN_WORKED_OUT = 'id: 5, name: town, type: formula, formula: company, resultType: text'

/** The clients' whole file with one more detail, written as `line`. */
const withTown = (line: string): string =>
  deskYaml(DETAILS, BOTH_KEPT).replace(
    '    permissions:\n',
    `      - { ${line} }\n    permissions:\n`
  )

/** A whole file where people fill in what was worked out, under its name or its number. */
async function expectFilledInAsked(project: Project): Promise<void> {
  // GIVEN: the clients with a town worked out for each, the app started since
  const stored = withTown(TOWN_WORKED_OUT)
  await writeConfig(project, stored)
  await expectTaken(project)
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['the same name and number', withTown('id: 5, name: town, type: single-line-text')],
    ['the same name', withTown('id: 9, name: town, type: single-line-text')],
    ['the same number', withTown('id: 5, name: district, type: single-line-text')],
  ]
  for (const [what, content] of cases) {
    // WHEN: that whole file is written
    const answer = await writeWholeFile(project, content)

    // THEN: nothing is written, and the town is named as what would be lost, and nothing else
    const said = JSON.stringify(answer)
    expect(await readConfig(project), `${what}: ${said}`).toBe(stored)
    expect(said, what).toMatch(/removes town from clients\b/)
  }

  // One people fill in beside it, with a name and a number of its own, is new: nobody is asked.
  const beside = withTown(TOWN_WORKED_OUT).replace(
    '    permissions:\n',
    '      - { id: 9, name: district, type: single-line-text }\n    permissions:\n'
  )
  const written = await writeWholeFile(project, beside)
  expect(await readConfig(project), JSON.stringify(written)).toBe(beside)
}

// Two kinds of thing: clients kept to the admins, and articles for every member.

interface Kinds {
  /** The number written for the clients, then for the articles; none written when undefined. */
  readonly numbers?: readonly [number, number]
  readonly clientsFor?: 'admins' | 'members'
  readonly details?: readonly string[]
}

const kindsYaml = ({
  numbers,
  clientsFor = 'admins',
  details = ['company', 'city', 'note'],
}: Kinds): string => {
  const kind = (index: 0 | 1, name: string, names: readonly string[], read: string): string =>
    `  - name: ${name}
${numbers === undefined ? '' : `    id: ${String(numbers[index])}\n`}    allowDestructive: true
    fields:
${names.map((detail) => `      - { name: ${detail}, type: single-line-text }\n`).join('')}    permissions:
      read: ${read}
      create: [admin]
      update: [admin]
      delete: [admin]
`
  return `name: ${APP_NAME}
version: 1.0.0
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
tables:
${kind(0, 'clients', details, clientsFor === 'admins' ? '[admin]' : 'authenticated')}${kind(1, 'articles', ['title', 'body'], 'authenticated')}`
}

/** The numbers of two kinds of thing before a whole file, and in it. */
const MOVED_NUMBERS: ReadonlyArray<{
  readonly what: string
  readonly before: readonly [number, number] | undefined
  readonly after: readonly [number, number]
  /** The database cannot tell which kind of thing is which: the file is refused, nobody is asked. */
  readonly untold?: true
}> = [
  { what: 'every number moved up by one', before: [1, 2], after: [2, 3] },
  { what: 'the two numbers exchanged', before: [1, 2], after: [2, 1], untold: true },
  { what: 'numbers written for the first time', before: undefined, after: [2, 3] },
]

/** What a file that exchanges the numbers of the two is answered. */
const NUMBERS_EXCHANGED =
  'Ambiguous table rename detected: [articles, clients] exchange names in a single config change'

/** Use a project with one client and one article recorded. */
const withRecordedKinds = (
  use: (project: Project) => Promise<void>,
  engine: DbEngine = 'sqlite'
): Promise<void> =>
  withProject(engine, kindsYaml({ numbers: [1, 2] }), async (project) => {
    await whileRunning(project, async ({ admin }) => {
      await admin.add('clients', LEFORT)
      await admin.add('articles', { title: 'On paper', body: 'Weights and grains' })
    })
    await use(project)
  })

async function expectOpenedKindAsked(project: Project): Promise<void> {
  for (const { what, before, after, untold } of MOVED_NUMBERS) {
    const stored = kindsYaml({ numbers: before })
    await writeConfig(project, stored)

    // WHEN: one whole file opens the clients to every member and moves the numbers
    const answer = await writeWholeFile(
      project,
      kindsYaml({ numbers: after, clientsFor: 'members' }),
      { acknowledgeDataLoss: true }
    )

    // THEN: the person is asked about the one client first, and nothing is written
    expect(await readConfig(project), what).toBe(stored)
    if (untold === true) {
      expect(answer.status, `${what}: ${JSON.stringify(answer)}`).toBe('refused')
      expect(answer.summary, what).toContain(NUMBERS_EXCHANGED)
      continue
    }
    expect(answer.status, `${what}: ${JSON.stringify(answer)}`).toBe('needs-consent')
    expect(answer.losses, what).toEqual([{ what: 'clients', count: 1 }])
  }
}

async function expectLossOfKindNamed(project: Project): Promise<void> {
  for (const { what, before, after, untold } of MOVED_NUMBERS) {
    const stored = kindsYaml({ numbers: before })
    await writeConfig(project, stored)

    // WHEN: the note is taken out of a whole file that moves the numbers of the two
    const answer = await writeWholeFile(
      project,
      kindsYaml({ numbers: after, details: ['company', 'city'] })
    )

    // THEN: nothing is written, and what would be lost is the note of the clients alone
    const said = JSON.stringify(answer)
    expect(await readConfig(project), `${what}: ${said}`).toBe(stored)
    expect(said, what).toContain(untold === true ? NUMBERS_EXCHANGED : 'removes note from clients,')
  }
}

/** The same project in the window: the file moves the numbers after a request, and the clients gain a remark. */
async function expectGoingBackNamesWhatGoes(project: Project): Promise<void> {
  await writeConfig(project, kindsYaml({ numbers: [1, 2] }))
  await writeEnvFile(project)
  await inWindow(project, async (window) => {
    // GIVEN: a change, then a whole file that moves the numbers and adds a remark, taken by the app
    await window.ask(...addDetail('Deadline'))
    await writeConfig(
      project,
      kindsYaml({ numbers: [2, 3], details: ['company', 'city', 'note', 'remark'] })
    )
    await whileRunning(project, async ({ admin }) => {
      await admin.add('clients', { company: 'Atelier Ouest', remark: 'Pays on time' })
    })

    // WHEN: the person asks to go back to before the change
    const card = await window.cardOfGoingBack()

    // THEN: the card names the remark, and none of the articles
    expect(card?.kind, JSON.stringify(card)).toBe('data-loss')
    expect(card?.losses).toEqual([{ what: 'remark of clients', count: 1 }])
  })
}

// Two writes, one after the other, the app not started between.

/** The clients, their note kept to the admins, and no value allowed to go. */
const guardedDeskYaml = (details: readonly Detail[], kept: readonly string[]): string =>
  deskYaml(details, kept).replace('    allowDestructive: true\n', '')

const WITHOUT_THE_NOTE = DETAILS.filter((detail) => detail.name !== 'note')

/** The note taken out of the file by hand, on a project whose app then does not start. */
async function takeTheNoteOut(project: Project): Promise<string> {
  const without = guardedDeskYaml(WITHOUT_THE_NOTE, ['phone'])
  await writeConfig(project, without)
  return without
}

/** The note taken out by a first whole file, its database out of reach. */
async function takeTheNoteOutUnread(project: Project): Promise<string> {
  await writeConfig(project, guardedDeskYaml(DETAILS, BOTH_KEPT))
  const without = guardedDeskYaml(WITHOUT_THE_NOTE, ['phone'])
  const answer = await writeWholeFile(project, without)
  expect(await readConfig(project), JSON.stringify(answer)).toBe(without)
  return without
}

async function expectSecondWriteAsked(project: Project): Promise<void> {
  const cases: ReadonlyArray<Detail> = [
    { id: 4, name: 'remark', type: 'single-line-text' },
    { id: 9, name: 'note', type: 'single-line-text' },
  ]
  for (const added of cases) {
    const without = await takeTheNoteOut(project)

    // WHEN: a second whole file adds a detail under its number, or under its name
    const answer = await writeWholeFile(
      project,
      guardedDeskYaml([...WITHOUT_THE_NOTE, added], ['phone'])
    )

    // THEN: the person is asked about the note's one value first, and nothing is written
    expect(answer.status, `${added.name}: ${JSON.stringify(answer)}`).toBe('needs-consent')
    expect(answer.losses, added.name).toEqual([{ what: 'note of clients', count: 1 }])
    expect(await readConfig(project)).toBe(without)
  }

  // A detail with a name and a number of its own is new: nobody is asked about it, and the
  // file is refused for the note alone, whose value the app does not let go.
  const without = await takeTheNoteOut(project)
  const own = guardedDeskYaml(
    [...WITHOUT_THE_NOTE, { id: 9, name: 'remark', type: 'single-line-text' }],
    ['phone']
  )
  const answer = await writeWholeFile(project, own)
  expect(answer.status, JSON.stringify(answer)).toBe('refused')
  expect(answer.summary).toContain('[note]')
  expect(await readConfig(project)).toBe(without)
}

async function expectSecondWriteNamesTheLoss(project: Project): Promise<void> {
  const without = await takeTheNoteOut(project)

  // WHEN: a second whole file lets the values of the clients go
  const answer = await writeWholeFile(project, deskYaml(WITHOUT_THE_NOTE, ['phone']))

  // THEN: nothing is written, and the note is named as what would be lost
  const said = JSON.stringify(answer)
  expect(await readConfig(project), said).toBe(without)
  expect(said).toMatch(/removes note from clients,/)

  // Once allowed, the next change is not asked about it again.
  await writeWholeFile(project, deskYaml(WITHOUT_THE_NOTE, ['phone']), {
    acknowledgeDataLoss: true,
  })
  await expectOpDone(project, 'add_field', { entity: 'Clients', name: 'Delivery', kind: 'text' })
}

/** The clients as a kind of thing the admins manage, before `set_access` changes it. */
const managedDeskYaml = guardedDeskYaml(DETAILS, BOTH_KEPT).replace(
  '      read: authenticated\n',
  '      read: [admin]\n'
)

const NOTE_AS_REMARK: Detail = { id: 4, name: 'remark', type: 'single-line-text' }

async function expectAskedWhenTheKindChanged(project: Project): Promise<void> {
  // GIVEN: the settings of the clients changed with a yes, then the note taken out by hand
  await writeConfig(project, managedDeskYaml)
  await expectTaken(project)
  await inWindow(project, async (window) => {
    const card = await window.ask('set_access', {
      entity: 'clients',
      can: 'see',
      who: 'signed-in',
    })
    expect(card, 'the change of settings is asked about').toBeDefined()
  })
  const changed = await readConfig(project)
  expect(changed).not.toBe(managedDeskYaml)
  const without = await takeTheNoteOut(project)

  // WHEN: a detail that takes its number is added by another whole file
  const answer = await writeWholeFile(
    project,
    guardedDeskYaml([...WITHOUT_THE_NOTE, NOTE_AS_REMARK], ['phone'])
  )

  // THEN: the person is asked about the note first, and nothing is written
  expect(answer.status, JSON.stringify(answer)).toBe('needs-consent')
  expect(answer.losses).toContainEqual({ what: 'note of clients', count: 1 })
  expect(await readConfig(project)).toBe(without)
}

async function expectRemovalNamesEveryDetail(project: Project): Promise<void> {
  await writeEnvFile(project)
  // GIVEN: the phone taken out of the file by hand, the app not started since
  const withoutPhone = guardedDeskYaml(
    DETAILS.filter((detail) => detail.name !== 'phone'),
    ['note']
  )
  await writeConfig(project, withoutPhone)
  const removal = ['remove', { thing: 'note', in: 'clients' }] as const
  const both = [
    { what: expect.stringMatching(/^note of\b/i), count: 1 },
    { what: expect.stringMatching(/^phone of\b/i), count: 1 },
  ]

  // WHEN: an AI tool asks to remove the note
  const [answer] = await callTools(project, [removal])

  // THEN: the question names the two details the next start lets go, and nothing is written
  expect(answer?.status, JSON.stringify(answer)).toBe('needs-consent')
  expect(answer?.losses).toHaveLength(2)
  expect(answer?.losses).toEqual(expect.arrayContaining(both))
  expect(await readConfig(project)).toBe(withoutPhone)

  // AND: so does the card of the window, and one yes is enough
  await inWindow(project, async (window) => {
    const card = await window.ask(...removal)
    expect(card?.kind).toBe('data-loss')
    expect(card?.losses, JSON.stringify(card)).toHaveLength(2)
    expect(card?.losses).toEqual(expect.arrayContaining(both))
  })
  expect(await readConfig(project)).not.toContain('name: note')

  // GIVEN: the phone taken out by a whole file instead, which lets the values go and says so
  await writeConfig(project, deskYaml(DETAILS, BOTH_KEPT))
  const allowed = deskYaml(
    DETAILS.filter((detail) => detail.name !== 'phone'),
    ['note']
  )
  const written = await writeWholeFile(project, allowed, { acknowledgeDataLoss: true })
  expect(await readConfig(project), JSON.stringify(written)).toBe(allowed)

  // WHEN: the tool asks to remove the note, the app not started since
  const [after] = await callTools(project, [removal])

  // THEN: the question names the two as well, and nothing is written
  expect(after?.status, JSON.stringify(after)).toBe('needs-consent')
  expect(after?.losses).toHaveLength(2)
  expect(after?.losses).toEqual(expect.arrayContaining(both))
  expect(await readConfig(project)).toBe(allowed)
}

/** A database nothing answers at. */
const OUT_OF_REACH = 'postgres://nobody:none@127.0.0.1:1/none'

/** The same project, its database out of reach of whoever changes the file. */
const outOfReach = (project: Project): Project => ({
  ...project,
  env: { ...project.env, DATABASE_URL: OUT_OF_REACH },
})

async function expectUsedNumberNotGivenAgain(engine: DbEngine): Promise<void> {
  await withProject(engine, CLIENTS_YAML, async (project) => {
    // GIVEN: a detail added while the database is out of reach, filled, then taken out by hand
    await expectOpDone(outOfReach(project), ...addDetail('Delivery'))
    const { name } = await detailShownAs(project, 'Delivery')
    await whileRunning(project, async ({ admin }) => {
      await admin.add('clients', { ...LEFORT, [name]: NOTE })
    })
    await writeConfig(project, LETTING_GO_YAML)

    // WHEN: the same one is added again, the database still out of reach
    await expectOpDone(outOfReach(project), ...addDetail('Delivery'))

    // THEN: it has a name and a number of its own, and starts empty
    expect((await detailShownAs(project, 'Delivery')).name).not.toBe(name)
    await whileRunning(project, async ({ admin, member }) => {
      const again = await detailShownAs(project, 'Delivery')
      for (const person of [member, admin]) {
        const [client] = await person.records('clients')
        expect(client?.fields.company).toBe(LEFORT.company)
        expect(client?.fields[again.name] ?? null).toBeNull()
      }
    })
  })
}

async function expectAskedWhileOutOfReach(project: Project): Promise<void> {
  // GIVEN: the note taken out by a whole file while the database is out of reach
  const away = outOfReach(project)
  for (const added of [NOTE_AS_REMARK, { id: 9, name: 'note', type: 'single-line-text' }]) {
    const without = await takeTheNoteOutUnread(away)

    // WHEN: a detail that takes its number, or its name, is added by another whole file
    const answer = await writeWholeFile(
      away,
      guardedDeskYaml([...WITHOUT_THE_NOTE, added], ['phone'])
    )

    // THEN: the person is asked about the note first, its records not counted, and nothing is written
    expect(answer.status, `${added.name}: ${JSON.stringify(answer)}`).toBe('needs-consent')
    expect(answer.losses, added.name).toEqual([{ what: 'note of clients', count: null }])
    expect(await readConfig(project)).toBe(without)
  }

  // A detail with a name and a number of its own is new: nobody is asked.
  await takeTheNoteOutUnread(away)
  const own = guardedDeskYaml([...WITHOUT_THE_NOTE, { ...NOTE_AS_REMARK, id: 9 }], ['phone'])
  const written = await writeWholeFile(away, own)
  expect(await readConfig(project), JSON.stringify(written)).toBe(own)
}

/** The files of the same project on another computer, where no database was ever made. */
const onLaptop = (project: Project): Project => ({
  ...project,
  env: { DATABASE_URL: '', SOVRIUM_DATA_DIR: join(project.root, 'laptop') },
})

async function expectUsedNameNotGivenAgain(engine: DbEngine): Promise<void> {
  await withProject(engine, CLIENTS_YAML, async (project) => {
    // GIVEN: the files on one computer, where no database was ever made, and a note taken out there
    await recordLefort(project)
    const laptop = onLaptop(project)
    await writeWholeFile(laptop, WITHOUT_NOTE_YAML, { acknowledgeDataLoss: true })
    expect(await readConfig(project)).toBe(WITHOUT_NOTE_YAML)

    // WHEN: a note is added there again, under the same words, and the app starts on its own database
    await expectOpDone(laptop, ...addDetail('Note'))

    // THEN: it is shown as said, and starts empty
    await expectStartsEmpty(project, 'Note')
  })
}

/** A note added from the folder of another app, to a project whose settings name its database from its own. */
async function addNoteFromElsewhere(project: Project): Promise<void> {
  await writeEnvFile(project, 'file:./.sovrium/database.db')
  const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-another-app-'))
  try {
    await writeFile(join(elsewhere, '.env'), 'DATABASE_URL=file:./none.db\n', 'utf-8')
    const [operation, args] = addDetail('Note')
    const run = await captureCliCommand(
      'op',
      [operation, '--json', JSON.stringify(args), '--project', project.root],
      { cwd: elsewhere, clearEnv: true }
    )
    expect(run.stdout, run.stderr).toContain('"status":"done"')
  } finally {
    await rm(elsewhere, { recursive: true, force: true })
  }
}

async function expectOwnDatabaseFound(): Promise<void> {
  await withProject('sqlite', CLIENTS_YAML, async (project) => {
    // GIVEN: an app with a database of its own, its note taken out
    await recordLefort(project)
    await writeConfig(project, WITHOUT_NOTE_YAML)

    // WHEN: a note is added again from the folder of another app
    await addNoteFromElsewhere(project)

    // THEN: the app's own database was read: the note is stored beside the earlier one, and empty
    expect((await detailShownAs(project, 'Note')).name).toBe('note_2')
    await expectStartsEmpty(project, 'Note')
  })
}

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-NUMBERS: what I add to my app starts empty', () => {
  test(
    'CLI-OP-NUMBERS-001: should start a new detail empty after another one was removed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: clients whose last detail holds a value and is taken out of the file
      // WHEN: another detail is added and the app starts
      // THEN: a signed-in member and the admin both read it empty
      for (const engine of DB_ENGINES) await expectAnotherDetailStartsEmpty(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-002: should start a detail empty when the same one is added again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that holds a value and is taken out of the file
      // WHEN: the same one is added again under the same words
      // THEN: it is empty, and shown as said
      for (const engine of DB_ENGINES) await expectSameDetailStartsEmpty(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-003: should start a detail empty when another one was removed in the same window',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the desktop window on an app with one client
      // WHEN: a detail is removed with a yes and another is added before the app starts
      // THEN: the app starts and the new detail is empty
      await expectWindowDetailStartsEmpty()
    }
  )

  test(
    'CLI-OP-NUMBERS-004: should start a kind of thing new when the same one was emptied and removed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing emptied for good and removed, the app started since
      // WHEN: the same one is added again
      // THEN: its first record has only its own entry in its history
      for (const engine of DB_ENGINES) await expectSameKindStartsNew(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-005: should refuse to start when a removed kind of thing still holds a record',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing that still holds a record, taken out of the file
      // WHEN: another one is added
      // THEN: the start is refused naming the first one and its record
      for (const engine of DB_ENGINES) await expectStartRefused(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-006: should start an imported kind of thing new when one of its name was removed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing emptied for good and removed, the app started since
      // WHEN: a file of the same name is imported
      // THEN: its first record has only its own entry in its history
      for (const engine of DB_ENGINES) await expectImportedKindStartsNew(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-007: should give a detail added after a going back a number of its own',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that was added, then gone back on
      // WHEN: another one is added
      // THEN: it has a number the first one never had, and is empty
      await expectGoingBackLeavesNothing()
    }
  )

  test(
    'CLI-OP-NUMBERS-008: should ask before a whole file opens a detail to more people, whatever its numbers',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: recorded clients
      // WHEN: one whole file opens a detail to more people and gives the details new numbers
      // THEN: the person is asked about that detail first
      await withRecordedDesk((project) => expectOpenedDetailAsked(project))
    }
  )

  test(
    'CLI-OP-NUMBERS-009: should name the detail that goes when the others are numbered again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: recorded clients
      // WHEN: a whole file takes one detail out and numbers the others again
      // THEN: what would be lost is that detail, and no other
      await withRecordedDesk((project) => expectLossNamesWhatGoes(project))
    }
  )

  test(
    'CLI-OP-NUMBERS-010: should ask before a whole file opens a kind of thing to more people, whatever its number',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two kinds of thing with records, one of them kept to the admins
      // WHEN: one whole file opens it to every member and moves the numbers of the two
      // THEN: the person is asked about its records first, and nothing is written
      for (const engine of DB_ENGINES) {
        await withRecordedKinds((project) => expectOpenedKindAsked(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-011: should name the detail that goes when the kinds of thing are numbered again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two kinds of thing with records
      // WHEN: a whole file takes a detail out of one and moves the numbers of the two
      // THEN: what would be lost is that detail of that kind of thing
      for (const engine of DB_ENGINES) {
        await withRecordedKinds((project) => expectLossOfKindNamed(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-012: should name what goes when going back over a file that moved the numbers',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a change in the window, then a file that moves the numbers and adds a detail, filled since
      // WHEN: the person asks to go back to before the change
      // THEN: the card counts that detail, and nothing the app keeps
      for (const engine of DB_ENGINES) {
        await withRecordedKinds((project) => expectGoingBackNamesWhatGoes(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-013: should ask before a worked-out detail takes the place of one that holds values',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: recorded clients
      // WHEN: a whole file works a detail out where one that holds values was, under its name or its number
      // THEN: the one that goes is named, and nothing is written
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectWorkedOutAsked(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-014: should ask about a detail taken out by an earlier write the app has not started on',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail that holds a value, taken out of the file by an earlier change, the app not started since
      // WHEN: a second one adds a detail that takes its number or its name
      // THEN: the person is asked first; about a detail with its own name and number, nobody is
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectSecondWriteAsked(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-015: should name a detail taken out by an earlier write when a later one lets its values go',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail taken out of the file by an earlier change, the app not started since
      // WHEN: a second one lets the values of that kind of thing go
      // THEN: that detail is named as what would be lost, and once allowed it is not asked again
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectSecondWriteNamesTheLoss(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-016: should never give a number again while the database is out of reach',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail added while the database is out of reach, filled, then taken out by hand
      // WHEN: the same one is added again, the database still out of reach
      // THEN: it has a name and a number of its own, and starts empty
      for (const engine of DB_ENGINES) await expectUsedNumberNotGivenAgain(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-017: should never give a name again where the app has no database yet',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the files of an app on a computer without its database, and a detail taken out there
      // WHEN: the same one is added there again, and the app starts on its own database
      // THEN: it is shown as said, and starts empty
      for (const engine of DB_ENGINES) await expectUsedNameNotGivenAgain(engine)
    }
  )

  test(
    'CLI-OP-NUMBERS-018: should read the database the project names, wherever the change is made from',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app whose settings name its database from its own folder, its note taken out
      // WHEN: a note is added again from the folder of another app
      // THEN: it is stored under another name than the earlier one, and starts empty
      await expectOwnDatabaseFound()
    }
  )

  test(
    'CLI-OP-NUMBERS-019: should ask about a detail taken out by an earlier write when its kind of thing was changed before',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the settings of a kind of thing changed with a yes, then a detail taken out of it
      // WHEN: a whole file adds a detail that takes its number, the app not started since
      // THEN: the person is asked about the first detail, and nothing is written
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectAskedWhenTheKindChanged(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-020: should name every detail that goes when one is removed after an earlier write took another out',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail taken out of the file by an earlier change, the app not started since
      // WHEN: another one is removed, by an AI tool, then in the window
      // THEN: the question names the two, and one yes is enough
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectRemovalNamesEveryDetail(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-021: should ask about a detail a saved version held when the database is out of reach',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a detail taken out by a whole file, the database out of reach
      // WHEN: another one adds a detail that takes its number or its name
      // THEN: the person is asked, the records not counted; one with its own name and number is written
      await withRecordedDesk((project) => expectAskedWhileOutOfReach(project))
    }
  )

  test(
    'CLI-OP-NUMBERS-022: should ask before a detail people fill in takes the place of a worked-out one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: recorded clients, with a detail worked out for each
      // WHEN: a whole file has people fill it in, under its name or its number
      // THEN: the worked-out one is named as what goes, and nothing is written
      for (const engine of DB_ENGINES) {
        await withRecordedDesk((project) => expectFilledInAsked(project), engine)
      }
    }
  )

  test(
    'CLI-OP-NUMBERS-REGRESSION: what is added to an app starts empty, whatever was removed before',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      await withProject('sqlite', STUDIO_YAML, async (project) => {
        await test.step('Setup: one client recorded, its note, the quotes and the invoices taken out', async () => {
          await whileRunning(project, async (people) => {
            await people.admin.add('clients', LEFORT)
            await emptyKind(people, 'quotes')
            await emptyKind(people, 'invoices')
          })
          await writeConfig(project, WITHOUT_NOTE_YAML)
        })

        await test.step('CLI-OP-NUMBERS-001 + CLI-OP-NUMBERS-002: another detail and the same one start empty', async () => {
          await expectOpDone(project, ...addDetail('Delivery'))
          await expectOpDone(project, ...addDetail('Note'))
          await whileRunning(project, async (people) => {
            await expectEmpty(project, people, 'Delivery')
            await expectEmpty(project, people, 'Note')
          })
        })

        await test.step('CLI-OP-NUMBERS-004 + CLI-OP-NUMBERS-006: a kind of thing added or imported again starts new', async () => {
          await expectOpDone(project, 'add_entities', QUOTE_AGAIN)
          await importSheet(project, 'invoices')
          const kinds = await kindsOf(project)
          expect(kinds).toHaveLength(3)
          expect(kinds[1]).toMatchObject({ label: 'Quote', labelPlural: 'Quotes' })
          await whileRunning(project, async (people) => {
            for (const kind of kinds.slice(1)) await expectFirstIsNew(people, kind.name)
          })
        })

        await test.step('CLI-OP-NUMBERS-007: a detail added after a going back has its own number', async () => {
          // The note is gone from the database: nothing else may go without a yes.
          const kept = (await readConfig(project)).replace('    allowDestructive: true\n', '')
          await writeConfig(project, kept)
          await inWindow(project, async (window) => {
            await window.ask(...addDetail('Deadline'))
            const before = await detailShownAs(project, 'Deadline')
            await expectTaken(project)
            await window.goBack()
            expect(await readConfig(project)).toBe(kept)
            await window.ask(...addDetail('Address'))
            expect((await detailShownAs(project, 'Address')).id).not.toBe(before.id)
          })
        })

        await test.step('CLI-OP-NUMBERS-003: a detail added after a removal in the window is empty', async () => {
          await inWindow(project, async (window) => {
            const card = await window.ask('remove', { thing: 'Delivery', in: 'Clients' })
            expect(card?.kind).toBe('data-loss')
            await window.ask(...addDetail('Material'))
          })
          await whileRunning(project, async (people) => {
            await expectEmpty(project, people, 'Material')
            await expectEmpty(project, people, 'Address')
          })
        })

        await test.step('CLI-OP-NUMBERS-005: the start is refused naming the quotes and their record', async () => {
          const { pages: _pages, ...app } = Bun.YAML.parse(await readConfig(project)) as {
            readonly pages?: unknown
            readonly tables: readonly unknown[]
          }
          // Their page goes with them.
          const kinds = await kindsOf(project)
          const tables = app.tables.filter((_, index) => kinds[index]?.label !== 'Quote')
          await writeConfig(project, Bun.YAML.stringify({ ...app, tables }, null, 2))
          await expectOpRefusedByRecords(project, 'add_entities', SUPPLIER)
          await expect(startProject(project)).rejects.toThrow(QUOTES_HOLD_ONE)
        })
      })

      // Clients whose phone and note are kept to the admins: another app, one start.
      await withRecordedDesk(async (project) => {
        await test.step('CLI-OP-NUMBERS-008: a detail opened to more people is asked about first', async () => {
          await expectOpenedDetailAsked(project)
        })

        await test.step('CLI-OP-NUMBERS-009: the detail that goes is named, and no other', async () => {
          await expectLossNamesWhatGoes(project)
        })

        await test.step('CLI-OP-NUMBERS-013: a worked-out detail in the place of another is asked about', async () => {
          await expectWorkedOutAsked(project)
        })

        await test.step('CLI-OP-NUMBERS-022: a detail people fill in, in the place of a worked-out one, is asked about', async () => {
          await expectFilledInAsked(project)
          // The steps after this one share the database: the app lets the town go.
          await writeConfig(project, deskYaml(DETAILS, BOTH_KEPT))
          await expectTaken(project)
        })

        await test.step('CLI-OP-NUMBERS-014: a detail taken out by an earlier write is still asked about', async () => {
          await expectSecondWriteAsked(project)
        })

        await test.step('CLI-OP-NUMBERS-015: a later write that lets it go names it, once', async () => {
          await expectSecondWriteNamesTheLoss(project)
        })

        await test.step('CLI-OP-NUMBERS-021: a detail a saved version held is asked about with no database', async () => {
          await expectAskedWhileOutOfReach(project)
        })

        await test.step('CLI-OP-NUMBERS-020: a removal names every detail that goes with it', async () => {
          await expectRemovalNamesEveryDetail(project)
        })

        await test.step('CLI-OP-NUMBERS-019: a detail taken out is asked about when its kind of thing changed before', async () => {
          await expectAskedWhenTheKindChanged(project)
        })
      })

      // Two kinds of thing with records, their numbers moved by whole files.
      await withRecordedKinds(async (project) => {
        await test.step('CLI-OP-NUMBERS-010: a kind of thing opened to more people is asked about first', async () => {
          await expectOpenedKindAsked(project)
        })

        await test.step('CLI-OP-NUMBERS-011: the detail that goes is named with its kind of thing', async () => {
          await expectLossOfKindNamed(project)
        })

        await test.step('CLI-OP-NUMBERS-012: going back names what goes, and nothing the app keeps', async () => {
          await expectGoingBackNamesWhatGoes(project)
        })

        await test.step('CLI-OP-NUMBERS-017: a name is not given again where the app has no database', async () => {
          const laptop = onLaptop(project)
          await writeConfig(project, kindsYaml({ details: ['company', 'city', 'note', 'remark'] }))
          await writeWholeFile(laptop, kindsYaml({ details: ['company', 'city', 'note'] }), {
            acknowledgeDataLoss: true,
          })
          await expectOpDone(laptop, ...addDetail('Remark'))
          expect((await detailShownAs(project, 'Remark')).name).toBe('remark_2')
        })

        await test.step("CLI-OP-NUMBERS-018: the project's own database is read from another app's folder", async () => {
          await writeConfig(
            project,
            (await readConfig(project)).replace(
              '      - { name: note, type: single-line-text }\n',
              ''
            )
          )
          await addNoteFromElsewhere(project)
          expect((await detailShownAs(project, 'Note')).name).toBe('note_2')
        })

        await test.step('CLI-OP-NUMBERS-016: a number is not given again while the database is out of reach', async () => {
          const before = await readConfig(project)
          await expectOpDone(outOfReach(project), ...addDetail('Delivery'))
          const { id, name } = await detailShownAs(project, 'Delivery')
          await writeWholeFile(outOfReach(project), before, { acknowledgeDataLoss: true })
          await expectOpDone(outOfReach(project), ...addDetail('Delivery'))
          const again = await detailShownAs(project, 'Delivery')
          expect([again.id, again.name]).not.toContain(id)
          expect(again.name).not.toBe(name)

          // Everything added since starts empty, for the one client and the other.
          await whileRunning(project, async ({ admin }) => {
            const clients = await admin.records('clients')
            expect(clients).toHaveLength(2)
            const added = await Promise.all(
              ['Remark', 'Note', 'Delivery'].map((label) => detailShownAs(project, label))
            )
            for (const { fields } of clients)
              expect(added.map((detail) => fields[detail.name] ?? null)).toEqual([null, null, null])
          })
        })
      })
    }
  )
})
