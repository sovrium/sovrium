/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { startFakeLlmServer, type FakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { readAppText } from '@/specs/helpers/app-layout'
import { ADD_DUE_DATE, goBackWithYes } from '@/specs/helpers/builder-process'
import { expectStarts, rowsOf, whileRunningLive } from '@/specs/helpers/edit-operation-project'

/**
 * E2E Tests for the desktop editor's builder (`sovrium assist --apps <list> --app <id>`)
 *
 * Source: docs/user-stories/as-developer/cli/commands/assist.md
 * US: US-CLI-COMMANDS-ASSIST
 * Contract: src/domain/models/api/config/builder-channel.ts (the frames, frozen)
 *
 * The desktop app starts one builder per open window and talks to it in keyed
 * JSON lines on stdin and stdout. Every spec below plays the desktop's part:
 * it spawns the builder, sends `hello` with a key of its own, chooses ONE
 * provider, and reads what comes back. The AI is the scripted model of
 * `fake-llm-server.ts`, on Ollama's native wire unless a spec says otherwise,
 * so what the builder sent is read from the model's own recordings.
 *
 * The app is a small design studio's clients and invoices, with five clients
 * already recorded, so a change that would show records to anyone has records
 * to count. Its data lives in the app's own folder (`.sovrium/database.db`),
 * where the window form reads it.
 *
 * Every fixture decodes clean with `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures: Atelier Lune, a two-person design studio
// ---------------------------------------------------------------------------

const APP_ID = 'atelier-lune'
const DISPLAY_NAME = 'Atelier Lune'
const LOCAL_MODEL = 'ministral-3:8b'

/** A crescent mark, the studio's own. */
const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M40 8a24 24 0 1 0 16 40A20 20 0 0 1 40 8z" fill="#1f2a44"/></svg>\n'

const appYaml = (
  logo: string | undefined
): string => `# Atelier Lune: the clients and invoices of a two-person design studio.
name: atelier
displayName: ${DISPLAY_NAME}
version: 1.0.0
${logo === undefined ? '' : `design:\n  logo:\n    src: '${logo}'\n    alt: ${DISPLAY_NAME}\n`}auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  # The page the studio opens every Monday to chase what is unpaid.
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
          - { field: amount, label: Amount }
`

/** The studio's five clients. */
const CLIENTS_SEED = `records:
  - { key: lefort, fields: { company: Lefort Architectes, email: helene@lefort-archi.example } }
  - { key: brasserie, fields: { company: Brasserie du Port, email: contact@brasserieduport.example } }
  - { key: okonjo, fields: { company: Okonjo Textiles, email: alice@okonjo.example } }
  - { key: marin, fields: { company: Éditions Marin, email: paul@editions-marin.example } }
  - { key: vasseur, fields: { company: Vasseur & Fils, email: atelier@vasseur.example } }
`
const CLIENT_COUNT = 5

interface Studio {
  /** The scratch root: the app's folder, the list file, the transcript folder. */
  readonly root: string
  readonly folder: string
  readonly list: string
  /** Outside the app's folder, as the desktop app's own data folder is. */
  readonly transcriptDir: string
}

/** The studio's folder, its list file and a transcript folder outside it. */
async function makeStudio(
  options: { readonly logo?: 'file' | 'https' | 'none' } = {}
): Promise<Studio> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-assist-'))
  const folder = join(root, 'Atelier Lune')
  await mkdir(join(folder, 'public'), { recursive: true })
  const logo = options.logo ?? 'file'
  const src =
    logo === 'file'
      ? '/logo.svg'
      : logo === 'https'
        ? 'https://cdn.atelier-lune.example/logo.svg'
        : undefined
  await writeFile(join(folder, 'app.yaml'), appYaml(src), 'utf-8')
  await writeFile(join(folder, 'public', 'logo.svg'), LOGO_SVG, 'utf-8')
  const list = join(root, 'apps.json')
  await writeFile(
    list,
    JSON.stringify(
      { version: 1, apps: [{ id: APP_ID, folder, name: DISPLAY_NAME }] },
      undefined,
      2
    ),
    'utf-8'
  )
  const transcriptDir = join(root, 'desktop-data', 'apps', APP_ID)
  await mkdir(transcriptDir, { recursive: true })
  return { root, folder, list, transcriptDir }
}

/** Record the studio's five clients in the app's own database. */
async function seedClients(studio: Studio): Promise<void> {
  const seedDir = join(studio.folder, 'seed')
  await mkdir(seedDir, { recursive: true })
  await writeFile(join(seedDir, 'clients.yaml'), CLIENTS_SEED, 'utf-8')
  const dataDir = join(studio.folder, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [join(studio.folder, 'app.yaml')], {
    env: {
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `seeding the clients failed: ${seeded.stderr}`).toBe(0)
}

/** Record `rows` in `table` of the studio's own database, adding to what is there. */
async function seedTable(studio: Studio, table: string, rows: string): Promise<void> {
  const seedDir = join(studio.folder, 'seed')
  await mkdir(seedDir, { recursive: true })
  // Matched on the company, so a record already there is kept and a new one is added.
  await writeFile(join(seedDir, `${table}.yaml`), `mergeOn: [company]\n${rows}`, 'utf-8')
  const dataDir = join(studio.folder, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand(
    'seed',
    [join(studio.folder, 'app.yaml'), '--table', table, '--mode', 'upsert'],
    {
      env: {
        DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
        SOVRIUM_DATA_DIR: dataDir,
        AUTH_SECRET: 'atelier-lune-spec-secret-0001',
      },
    }
  )
  expect(seeded.exitCode, `seeding ${table} failed: ${seeded.stderr}`).toBe(0)
}

const configText = (studio: Studio): Promise<string> => readAppText(studio.folder)

/** Every file under `dir`, read as text, or none when the folder is absent. */
async function textsUnder(dir: string): Promise<readonly string[]> {
  const names = await readdir(dir, { recursive: true }).catch(() => [] as string[])
  const texts = await Promise.all(
    names.map((name) => readFile(join(dir, String(name)), 'utf-8').catch(() => ''))
  )
  return texts
}

/** The tool names the window form serves for the same app: the builder's tools must be these. */
async function windowFormToolNames(studio: Studio): Promise<readonly string[]> {
  const session = await runMcpStdioSession({
    args: ['--apps', studio.list, '--app', APP_ID],
    env: { MCP_CONFIG_WRITE: '1' },
    send: [legacyInitializeRequest(1), { jsonrpc: '2.0', id: 2, method: 'tools/list' }],
  })
  const listed = session.messages.find((message) => message.id === 2) as
    { readonly result?: { readonly tools?: ReadonlyArray<{ readonly name: string }> } } | undefined
  const names = (listed?.result?.tools ?? []).map((tool) => tool.name)
  expect(names.length, 'the window form listed no tools').toBeGreaterThan(0)
  return names
}

// ---------------------------------------------------------------------------
// The desktop's side of the channel
// ---------------------------------------------------------------------------

type Frame = Readonly<Record<string, unknown>>

/** The environment the builder starts with: the machine's, without any AI setting. */
function cleanEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (/^(AI_|OLLAMA_|OPENAI_|ANTHROPIC_|MISTRAL_|GOOGLE_)/.test(name)) continue
    env[name] = value
  }
  return { ...env, SOVRIUM_INSTALL_METHOD: 'desktop', ...extra }
}

interface Builder {
  readonly pid: number
  readonly key: string
  /** Every keyed frame read on stdout so far, parsed. */
  readonly frames: () => readonly Frame[]
  /** Every stdout line, raw, keyed or not. */
  readonly lines: () => readonly string[]
  readonly stderr: () => string
  /** Write one frame, keyed with this spawn's key unless `k` is given. */
  readonly send: (frame: Frame) => void
  readonly sendRaw: (line: string) => void
  /** The first frame after `from` (an index in `frames()`) matching `match`; rejects on exit. */
  readonly waitFor: (
    what: string,
    match: (frame: Frame) => boolean,
    options?: { readonly from?: number; readonly timeoutMs?: number }
  ) => Promise<Frame>
  /** Close stdin (the desktop going away) and wait for the exit. */
  readonly close: () => Promise<number | undefined>
}

/** Spawn the builder for the studio, as the desktop app does for one window. */
function startBuilder(
  studio: Studio,
  env: Readonly<Record<string, string>> = cleanEnv(),
  argv: readonly string[] = ['assist', '--apps', studio.list, '--app', APP_ID]
): Builder {
  const key = randomBytes(32).toString('hex')
  const [command, args] = sovriumArgv([...argv])
  const child = Bun.spawn([command, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env,
  })
  const frames: Frame[] = []
  const lines: string[] = []
  let errText = ''
  const waiters: Array<{
    readonly match: (frame: Frame) => boolean
    readonly found: (frame: Frame) => void
  }> = []

  const onLine = (line: string): void => {
    lines.push(line)
    try {
      const parsed = JSON.parse(line) as Frame
      if (parsed.k !== key) return
      frames.push(parsed)
      for (const waiter of [...waiters]) {
        if (waiter.match(parsed)) {
          waiters.splice(waiters.indexOf(waiter), 1)
          waiter.found(parsed)
        }
      }
    } catch {
      // A line that is not JSON is kept in `lines` for the assertions that read it.
    }
  }

  const stdoutDone = (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        onLine(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
    }
    if (buffer.length > 0) onLine(buffer)
  })()
  void (async () => {
    errText = await new Response(child.stderr).text()
  })()
  const ended = Promise.all([child.exited, stdoutDone])

  const write = (line: string): void => {
    void child.stdin.write(`${line}\n`)
    void child.stdin.flush()
  }

  return {
    pid: child.pid,
    key,
    frames: () => [...frames],
    lines: () => [...lines],
    stderr: () => errText,
    send: (frame) => write(JSON.stringify({ v: 1, k: key, ...frame })),
    sendRaw: write,
    waitFor: (what, match, { from = 0, timeoutMs = 30_000 } = {}) => {
      const already = frames.slice(from).find(match)
      if (already !== undefined) return Promise.resolve(already)
      return new Promise<Frame>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `no ${what} within ${String(timeoutMs)} ms; frames: ${JSON.stringify(frames)}`
            )
          )
        }, timeoutMs)
        waiters.push({
          match,
          found: (frame) => {
            clearTimeout(timer)
            resolve(frame)
          },
        })
        void ended.then(([code]) => {
          clearTimeout(timer)
          reject(
            new Error(`the builder exited (${String(code)}) before ${what}; stderr: ${errText}`)
          )
        })
      })
    },
    close: async () => {
      void child.stdin.end()
      const timer = setTimeout(() => child.kill(), 15_000)
      const code = await child.exited
      clearTimeout(timer)
      return code
    },
  }
}

const isType = (type: string) => (frame: Frame) => frame.type === type

/** `hello`, then `ready`. */
async function helloAndReady(
  builder: Builder,
  studio: Studio,
  locale: 'en' | 'fr' = 'en'
): Promise<Frame> {
  builder.send({ type: 'hello', locale, transcriptDir: studio.transcriptDir })
  return builder.waitFor('ready', isType('ready'))
}

/** Choose the local model served by `fake`. */
function chooseLocal(builder: Builder, fake: FakeLlmServer): void {
  builder.send({
    type: 'provider',
    provider: { kind: 'ollama', baseUrl: fake.ollamaUrl, model: LOCAL_MODEL },
  })
}

/** A scripted local model with the studio's model installed. */
function localModel(
  script: Parameters<typeof startFakeLlmServer>[0]['script']
): Promise<FakeLlmServer> {
  return startFakeLlmServer({ script, ollama: { installed: [{ name: LOCAL_MODEL }] } })
}

/**
 * The TCP ports the process `pid` listens on. macOS asks `lsof`; Linux reads
 * `/proc`, since a runner may hold no `lsof`: the process's socket inodes, met
 * with the listening rows (state `0A`) of its IPv4 and IPv6 tables. A question
 * that could not be put throws, so an empty answer always means "none".
 */
function listeningPorts(pid: number): readonly number[] {
  if (process.platform !== 'linux') {
    const lsof = Bun.spawnSync([
      'lsof',
      '-nPw',
      '-a',
      '-p',
      String(pid),
      '-iTCP',
      '-sTCP:LISTEN',
      '-Fn',
    ])
    const refusal = lsof.stderr.toString().trim()
    if (refusal !== '') throw new Error(`lsof could not answer: ${refusal}`)
    return [...lsof.stdout.toString().matchAll(/^n.*:(\d+)$/gm)].map((row) => Number(row[1]))
  }
  const inodes = new Set(
    readdirSync(`/proc/${String(pid)}/fd`).flatMap((fd) => {
      try {
        const target = readlinkSync(`/proc/${String(pid)}/fd/${fd}`)
        return /^socket:\[(\d+)\]$/.exec(target)?.[1] ?? []
      } catch (error) {
        // A descriptor closed since the listing holds no socket any more.
        if ((error as { code?: string }).code === 'ENOENT') return []
        throw error
      }
    })
  )
  return ['tcp', 'tcp6']
    .map((table) => `/proc/${String(pid)}/net/${table}`)
    .filter((path) => existsSync(path))
    .flatMap((path) => readFileSync(path, 'utf8').trim().split('\n').slice(1))
    .map((row) => row.trim().split(/\s+/))
    .filter((row) => row[3] === '0A' && inodes.has(row[9] ?? ''))
    .map((row) => Number.parseInt(row[1]?.split(':').at(-1) ?? '', 16))
}

/**
 * A loopback door in front of a local model server whose version check answers
 * late, so a frame sent after the person's choice reaches the builder while
 * that check is still running. Every other route is passed through.
 */
function slowVersionCheck(fake: FakeLlmServer, delayMs: number): { url: string; stop: () => void } {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url)
      if (url.pathname === '/api/version') await Bun.sleep(delayMs)
      return fetch(`${fake.ollamaUrl}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      })
    },
  })
  return {
    url: `http://127.0.0.1:${String(server.port)}`,
    stop: () => {
      void server.stop(true)
    },
  }
}

/**
 * A florist's app made before blank apps had sign-in: nobody signs in, and the
 * suppliers she buys flowers from have no records yet.
 */
const FLORIST_NO_SIGN_IN_YAML = `# Fleurs de Lise: a florist's suppliers. Nobody signs in yet.
name: atelier
displayName: ${DISPLAY_NAME}
version: 1.0.0
tables:
  - id: 1
    name: suppliers
    label: Supplier
    labelPlural: Suppliers
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
`

/**
 * The florist's app where anyone can sign up: every signed-in member is anyone
 * who made an account (DEC-1950).
 */
const FLORIST_OPEN_SIGN_UP_YAML = FLORIST_NO_SIGN_IN_YAML.replace(
  'tables:',
  'auth:\n  allowSignUp: true\n  defaultRole: member\n  strategies:\n    - type: emailAndPassword\ntables:'
)

/** The florist's app people sign in to, where nobody signs up by themselves. */
const FLORIST_CLOSED_SIGN_UP_YAML = FLORIST_NO_SIGN_IN_YAML.replace(
  'tables:',
  'auth:\n  strategies:\n    - type: emailAndPassword\ntables:'
)

/** Make the app's own database with its tables and no record, as a first start does. */
async function createEmptyDatabase(studio: Studio): Promise<void> {
  const seedDir = join(studio.folder, 'seed')
  await mkdir(seedDir, { recursive: true })
  await writeFile(join(seedDir, 'suppliers.yaml'), 'records: []\n', 'utf-8')
  const dataDir = join(studio.folder, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [join(studio.folder, 'app.yaml')], {
    env: {
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `making the empty database failed: ${seeded.stderr}`).toBe(0)
}

/** The studio's three suppliers, recorded in a kind of thing a request added. */
const SUPPLIERS_SEED = `records:
  - { key: papeterie, fields: { company: Papeterie Lambert } }
  - { key: imprimerie, fields: { company: Imprimerie du Canal } }
  - { key: encres, fields: { company: Encres Morel } }
`
const SUPPLIER_COUNT = 3

/** Record the three suppliers in the app's own database. */
async function seedSuppliers(studio: Studio): Promise<void> {
  const seedDir = join(studio.folder, 'seed')
  await mkdir(seedDir, { recursive: true })
  await writeFile(join(seedDir, 'suppliers.yaml'), SUPPLIERS_SEED, 'utf-8')
  const dataDir = join(studio.folder, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [join(studio.folder, 'app.yaml')], {
    env: {
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `seeding the suppliers failed: ${seeded.stderr}`).toBe(0)
}

/** The scripted add of a kind of thing the studio buys from. */
const ADD_SUPPLIERS = [
  {
    kind: 'tool_calls' as const,
    content: 'I will add the suppliers you buy from.',
    calls: [
      {
        name: 'sovrium_add_entities',
        arguments: {
          entities: [
            { name: 'Suppliers', fields: [{ name: 'Company', kind: 'text', required: true }] },
          ],
        },
      },
    ],
  },
  { kind: 'text' as const, content: 'You can now keep track of your suppliers.' },
]

/** Take the three suppliers out of the app's own database, for good. */
async function deleteSuppliers(studio: Studio): Promise<void> {
  const dataDir = join(studio.folder, '.sovrium')
  const removed = await captureCliCommand(
    'seed',
    [join(studio.folder, 'app.yaml'), '--remove', '--yes'],
    {
      env: {
        DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
        SOVRIUM_DATA_DIR: dataDir,
        AUTH_SECRET: 'atelier-lune-spec-secret-0001',
      },
    }
  )
  expect(removed.exitCode, `deleting the suppliers failed: ${removed.stderr}`).toBe(0)
}

/** Press "Go back to before this change" on the one change the History lists. */
async function goBackOnTheChange(builder: Builder): Promise<void> {
  builder.send({ type: 'read', id: READ_ID, what: 'history' })
  const history = await builder.waitFor('the history', (frame) => frame.type === 'history')
  const change = (history.entries as ReadonlyArray<Frame>).find((entry) => entry.canGoBack === true)
  expect(change, 'no change to go back on').toBeDefined()
  builder.send({ type: 'restore', checkpointId: change?.id })
}

/** Going back over a kind of thing that holds records: refused at once with their number, then asked. */
async function expectSuppliersKeepTheirApp(studio: Studio, builder: Builder): Promise<void> {
  // WHEN: the person goes back to before the suppliers existed
  const before = await configText(studio)
  await goBackOnTheChange(builder)
  const answer = await builder.waitFor(
    'the answer to going back',
    (frame) => frame.type === 'confirm' || frame.type === 'error'
  )

  // THEN: it is refused at once, saying how many suppliers it would delete and what to do
  // first; no card asks for a yes that nothing could follow, and nothing is written
  expect(answer.type).toBe('error')
  expect(String(answer.text)).toMatch(new RegExp(`\\b${SUPPLIER_COUNT}\\b`))
  expect(String(answer.text)).toMatch(/supplier/i)
  expect(String(answer.text)).toMatch(/for good/i)
  expect(await configText(studio)).toBe(before)

  // CONTROL: once they are deleted for good, going back asks as it always does
  await deleteSuppliers(studio)
  await goBackOnTheChange(builder)
  const card = await builder.waitFor('a confirmation card', isType('confirm'))
  expect(card.kind).toBe('restore')
}

/** The scripted add of a phone detail to the clients. */
const ADD_PHONE = [
  {
    kind: 'tool_calls' as const,
    calls: [
      {
        name: 'sovrium_add_field',
        arguments: { entity: 'Clients', name: 'Phone', kind: 'phone' },
      },
    ],
  },
  { kind: 'text' as const, content: 'Clients now have a phone number.' },
]

/** How many phone numbers a card of going back says it would delete. */
const phonesOn = (card: Frame): number | null | undefined =>
  (card.losses as ReadonlyArray<{ what: string; count: number | null }>).find((loss) =>
    /phone/i.test(loss.what)
  )?.count

/** The phone numbers the clients hold, or nothing when the app has no such detail any more. */
const phonesHeld = (studio: Studio): readonly unknown[] | undefined => {
  const clients = rowsOf(studio.folder, 'select * from clients order by id')
  expect(clients, 'a client went').toHaveLength(FIVE_PHONES.length)
  return clients.some((client) => 'phone' in client)
    ? clients.map((client) => client['phone'])
    : undefined
}

const FIVE_PHONES = [
  '+33 1 99 00 11 01',
  '+33 2 61 91 11 02',
  '+33 3 53 01 11 03',
  '+33 4 65 71 11 04',
  '+33 5 36 49 11 05',
]

/** Go back on the newest line of History, say yes, and wait for the end. */
async function goBackOnTheNewest(builder: Builder): Promise<void> {
  const from = builder.frames().length
  builder.send({ type: 'read', id: randomUUID(), what: 'history' })
  const history = await builder.waitFor('the history again', isType('history'), { from })
  const newest = (history.entries as ReadonlyArray<Frame>).find((entry) => entry.canGoBack)
  const asked = builder.frames().length
  await goBackWithYes(builder, newest?.id)
  const answer = await builder.waitFor(
    'the end of going back',
    (frame) => frame.type === 'ready' || frame.type === 'error',
    { from: asked }
  )
  expect(answer.type, String(answer.text)).toBe('ready')
}

/** The person the app's records answer to while it runs. */
const OWNER = { email: 'claire@atelier-lune.example', password: 'Un-croissant-de-lune-1' }
const OWNER_ENV = { AUTH_ADMIN_EMAIL: OWNER.email, AUTH_ADMIN_PASSWORD: OWNER.password }

/** The phone numbers the running app answers its owner with, read each time it is called. */
async function phonesAnswering(url: string): Promise<() => Promise<readonly unknown[]>> {
  const signedIn = await fetch(`${url}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify(OWNER),
  })
  expect(signedIn.status, await signedIn.clone().text()).toBe(200)
  const cookie = signedIn.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  return async () => {
    const answer = await fetch(`${url}/api/tables/clients/records?sort=id:asc`, {
      headers: { cookie },
    })
    const body = (await answer.json()) as {
      readonly records?: ReadonlyArray<{ readonly fields: Frame }>
    }
    expect(body.records, JSON.stringify(body)).toHaveLength(FIVE_PHONES.length)
    return (body.records ?? []).map((record) => record.fields.phone)
  }
}

/** Going back over a detail that holds values: counted, deleted after the yes, and given back. */
async function expectValuesCountedThenDeleted(studio: Studio, builder: Builder): Promise<void> {
  await seedTable(
    studio,
    'clients',
    `records:
  - { key: lefort, fields: { company: Lefort Architectes, phone: '${FIVE_PHONES[0]}' } }
  - { key: brasserie, fields: { company: Brasserie du Port, phone: '${FIVE_PHONES[1]}' } }
  - { key: okonjo, fields: { company: Okonjo Textiles, phone: '${FIVE_PHONES[2]}' } }
  - { key: marin, fields: { company: Éditions Marin, phone: '${FIVE_PHONES[3]}' } }
  - { key: vasseur, fields: { company: Vasseur & Fils, phone: '${FIVE_PHONES[4]}' } }
`
  )
  await rm(join(studio.folder, 'seed'), { recursive: true, force: true })
  const before = await configText(studio)

  // WHEN: the person goes back to before the phone detail existed
  await goBackOnTheChange(builder)
  const card = await builder.waitFor('a confirmation card', isType('confirm'))

  // THEN: the card is a data-loss card that counts the five phone numbers it would delete,
  // and nothing was written before the person's yes
  expect(card.kind).toBe('data-loss')
  expect(phonesOn(card)).toBe(5)
  expect(String(card.text)).toMatch(/deletes data: 5 /)
  expect(String(card.text)).toMatch(/your records stay/i)
  expect(String(card.text)).not.toMatch(/for good/i)
  expect(await configText(studio)).toBe(before)
  const from = builder.frames().length
  builder.send({
    type: 'consent',
    planId: card.planId,
    planHash: card.planHash,
    token: randomBytes(32).toString('hex'),
  })

  // AND: after the yes the app has no phone detail, it starts, and the five clients stay
  const answer = await builder.waitFor(
    'the end of going back',
    (frame) => frame.type === 'ready' || frame.type === 'error',
    { from }
  )
  expect(answer.type, String(answer.text)).toBe('ready')
  expect(await configText(studio)).not.toMatch(/phone/i)
  await expectStarts(studio.folder, 'going back took the phone numbers')
  expect(phonesHeld(studio)).toBeUndefined()

  // AND: going back on that brings the phone numbers back
  await goBackOnTheNewest(builder)
  expect(await configText(studio)).toBe(before)
  await expectStarts(studio.folder, 'the phone numbers came back')
  expect(phonesHeld(studio)).toEqual(FIVE_PHONES)

  // AND: the same while the app runs, which answers without them, then with them again
  await whileRunningLive(
    studio.folder,
    async (url) => {
      const phones = await phonesAnswering(url)
      expect(await phones()).toEqual(FIVE_PHONES)
      await goBackOnTheNewest(builder)
      expect(await phones()).toEqual(FIVE_PHONES.map(() => undefined))
      await goBackOnTheNewest(builder)
      expect(await phones()).toEqual(FIVE_PHONES)
    },
    OWNER_ENV
  )
}

/** A yes to a loss that grew while its card was open writes nothing and is asked again. */
async function expectGrownLossAskedAgain(studio: Studio, builder: Builder): Promise<void> {
  await seedTable(
    studio,
    'clients',
    `records:
  - { key: lefort, fields: { company: Lefort Architectes, phone: '+33 1 99 00 11 01' } }
  - { key: brasserie, fields: { company: Brasserie du Port, phone: '+33 2 61 91 11 02' } }
  - { key: okonjo, fields: { company: Okonjo Textiles, phone: '+33 3 53 01 11 03' } }
`
  )
  await goBackOnTheChange(builder)
  const card = await builder.waitFor('the card', isType('confirm'))
  expect(phonesOn(card)).toBe(3)
  const before = await configText(studio)

  // WHEN: a fourth phone number is recorded while the card is open, then the person says yes
  await seedTable(
    studio,
    'clients',
    `records:
  - { key: marin, fields: { company: Éditions Marin, phone: '+33 4 65 71 11 04' } }
`
  )
  builder.send({
    type: 'consent',
    planId: card.planId,
    planHash: card.planHash,
    token: randomBytes(32).toString('hex'),
  })
  const again = await builder.waitFor(
    'a new card',
    (frame) => frame.type === 'confirm' && frame.planHash !== card.planHash
  )

  // THEN: the yes went to a plan that no longer exists: a new data-loss card counts four,
  // and nothing was written
  expect(phonesOn(again)).toBe(4)
  expect(again.kind).toBe('data-loss')
  expect(await configText(studio)).toBe(before)
}

const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
const TURN_2 = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
const READ_ID = '0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'

const isDone = (turnId: string) => (frame: Frame) =>
  frame.type === 'done' && frame.turnId === turnId

/** The scripted change that keeps the clients for admins: one call, then the summary. */
const KEEP_CLIENTS_FOR_ADMINS = [
  {
    kind: 'tool_calls' as const,
    content: 'I will keep your clients for admins.',
    calls: [
      {
        name: 'sovrium_set_access',
        arguments: { entity: 'Clients', can: 'see', who: 'roles', roles: ['admin'] },
      },
    ],
  },
  { kind: 'text' as const, content: 'Only admins can now see your clients.' },
]

/** Let anyone see the studio's clients, as the app stood before the person changed it. */
async function openClientsToAnyone(studio: Studio): Promise<void> {
  const text = await configText(studio)
  const opened = text.replace('      read: authenticated\n', '      read: all\n')
  expect(opened).not.toBe(text)
  await writeFile(join(studio.folder, 'app.yaml'), opened, 'utf-8')
}

// ---------------------------------------------------------------------------
// @spec tests
// ---------------------------------------------------------------------------

test.describe('US-CLI-COMMANDS-ASSIST: sovrium assist, the desktop editor builder', () => {
  test(
    'CLI-ASSIST-001: should answer hello with ready, carrying the display name and the logo, and write nothing before',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio, with its crescent logo in its public folder
      const studio = await makeStudio({ logo: 'file' })
      const builder = startBuilder(studio)
      try {
        // WHEN: the desktop sends hello
        const ready = await helloAndReady(builder, studio)

        // THEN: the first line on stdout is that ready frame, keyed with the spawn's key
        expect(builder.lines().length).toBeGreaterThan(0)
        expect(JSON.parse(builder.lines()[0] as string)).toMatchObject({
          v: 1,
          k: builder.key,
          type: 'ready',
        })
        // AND: it carries the business name and the logo's own bytes
        const app = ready.app as {
          name: string
          logo: { mediaType: string; base64: string } | null
        }
        expect(app.name).toBe(DISPLAY_NAME)
        expect(app.logo?.mediaType).toBe('image/svg+xml')
        expect(Buffer.from(app.logo?.base64 ?? '', 'base64').toString('utf-8')).toBe(LOGO_SVG)
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-002: should answer a null logo when the logo is a remote address or absent',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one studio whose logo is on a CDN, and one with no logo
      for (const logo of ['https', 'none'] as const) {
        const studio = await makeStudio({ logo })
        const builder = startBuilder(studio)
        try {
          // WHEN: the builder is ready
          const ready = await helloAndReady(builder, studio)

          // THEN: the name is there and the logo is null, so the window shows Sovrium's
          const app = ready.app as { name: string; logo: unknown }
          expect(app.name, logo).toBe(DISPLAY_NAME)
          expect(app.logo, logo).toBeNull()
        } finally {
          await builder.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    'CLI-ASSIST-003: should act on no frame that carries another key or none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ready builder, and a local model whose version check answers late
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const door = slowVersionCheck(fake, 1500)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        builder.send({
          type: 'provider',
          provider: { kind: 'ollama', baseUrl: door.url, model: LOCAL_MODEL },
        })

        // WHEN: two requests arrive, one with a stranger's key and one with no key
        builder.sendRaw(
          JSON.stringify({
            v: 1,
            k: 'f'.repeat(64),
            type: 'message',
            id: TURN,
            text: 'Add a due date to invoices',
          })
        )
        builder.sendRaw(
          JSON.stringify({ v: 1, type: 'message', id: TURN, text: 'Add a due date to invoices' })
        )
        // AND: then a keyed read, the positive control that the channel is alive
        builder.send({ type: 'read', id: READ_ID, what: 'history' })
        await builder.waitFor(
          'the history answer',
          (frame) => frame.type === 'history' && frame.id === READ_ID
        )

        // THEN: the model was never asked, and after the first ready came exactly the
        // answer to the choice (ready naming the local model), then the history
        expect(fake.requests()).toHaveLength(0)
        const frames = builder.frames()
        expect(frames.map((frame) => frame.type)).toEqual(['ready', 'ready', 'history'])
        expect(frames[1]).toMatchObject({
          provider: { kind: 'ollama', model: LOCAL_MODEL },
          endpoint: { version: '0.40.24' },
        })
        expect(await configText(studio)).not.toContain('Due date')
      } finally {
        await builder.close()
        door.stop()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-004: should add a due date to invoices through one operation call and report it in business words',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio and a local model that adds the due date in one call
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for it
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: no plan frame is sent, a step came before the change, and the change names
        //       its page, with nothing to undo it
        const types = builder.frames().map((frame) => frame.type)
        expect(types).not.toContain('plan')
        expect(types.indexOf('progress')).toBeGreaterThan(-1)
        expect(types.indexOf('progress')).toBeLessThan(types.indexOf('change'))
        const change = builder.frames().find(isType('change')) as Frame
        expect(change).toMatchObject({
          turnId: TURN,
          touchedData: false,
          show: { path: '/invoices' },
        })
        expect(change).not.toHaveProperty('undoable')
        expect(String(change.text)).toMatch(/due date/i)
        // AND: the app's file holds the new detail
        expect(await configText(studio)).toMatch(/Due date/)
        // AND: the model was called twice, the second time with the operation's answer
        expect(fake.requests()).toHaveLength(2)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-005: should offer the model exactly the window form's operations and no whole-file tool",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the tools the window form serves for the same app
      const studio = await makeStudio()
      const expected = await windowFormToolNames(studio)
      const fake = await localModel([
        { kind: 'text', content: 'Your invoices list is on the Invoices page.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks a question
        builder.send({ type: 'message', id: TURN, text: 'Where do I see my invoices?' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the model was offered those tools and nothing else
        const offered = fake.requests()[0]?.toolNames ?? []
        expect([...offered].sort()).toEqual([...expected].sort())
        expect(
          offered.some((name) => /config_(write|read)_file|config_write|config_read/.test(name))
        ).toBe(false)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-006: should call a local model on the native chat route with a 16,384 context, thinking off and temperature 0.1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio and a local model that adds the due date
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the request runs its two model calls
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: every call used the native route with the measured settings
        const requests = fake.requests()
        expect(requests).toHaveLength(2)
        for (const request of requests) {
          expect(request.wire).toBe('ollama')
          expect(request.model).toBe(LOCAL_MODEL)
          expect(request.numCtx).toBe(16_384)
          expect(request.think).toBe(false)
          expect(request.temperature).toBe(0.1)
        }
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-007: should retry a malformed call at most three times, then tell the person in plain words',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model whose call is truncated every time
      const studio = await makeStudio()
      const before = await configText(studio)
      const broken = {
        kind: 'malformed' as const,
        fault: 'arguments-not-json' as const,
        call: {
          name: 'sovrium_add_field',
          arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
        },
      }
      const fake = await localModel([broken, broken, broken, broken, broken, broken])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for the due date
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        // The give-up is the builder's own words (DEC-1956, CLI-ASSIST-051)
        const gaveUp = await builder.waitFor(
          'the give-up',
          (frame) => isType('question')(frame) || isType('content')(frame)
        )

        // THEN: the model was asked once and tried again three times, no more
        expect(fake.requests()).toHaveLength(4)
        // AND: the second request answered the first call with a tool error
        const answered = JSON.stringify(fake.requests()[1]?.messages ?? [])
        expect(answered).toMatch(/"role":"tool"/)
        // AND: the person gets plain words and the file is unchanged
        expect(gaveUp.turnId).toBe(TURN)
        expect(String(gaveUp.text)).not.toMatch(/json|argument|tool/i)
        expect(await configText(studio)).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-008: should answer a refused unknown tool with a tool error naming it and the tools on offer',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model that calls a tool it was not offered, then the right one
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'malformed',
          fault: 'unknown-tool',
          call: { name: 'create_column', arguments: { table: 'invoices' } },
        },
        ...ADD_DUE_DATE,
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for the due date
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the next request told the model which tool does not exist and which do
        const told = JSON.stringify(fake.requests()[1]?.messages ?? [])
        expect(told).toContain('create_column')
        expect(told).toContain('sovrium_add_field')
        // AND: the request went on to its change, and the person saw no error
        expect(builder.frames().some(isType('change'))).toBe(true)
        expect(builder.frames().some(isType('error'))).toBe(false)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-009: should say the local AI is not answering and ask no other provider',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a local model that is not running (its port closed)
      const studio = await makeStudio()
      const gone = await localModel([])
      const deadUrl = gone.ollamaUrl
      await gone.close()
      // AND: another provider set in the environment, which would answer
      const other = await startFakeLlmServer({ script: ADD_DUE_DATE })
      const builder = startBuilder(
        studio,
        cleanEnv({
          AI_PROVIDER: 'openai-compatible',
          AI_BASE_URL: other.baseUrl,
          AI_API_KEY: 'sk-other-provider-0001',
          AI_MODEL: 'fake-model',
        })
      )
      try {
        await helloAndReady(builder, studio)
        builder.send({
          type: 'provider',
          provider: { kind: 'ollama', baseUrl: deadUrl, model: LOCAL_MODEL },
        })

        // WHEN: the person asks for the due date
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        const error = await builder.waitFor(
          "the request's error",
          (frame) => frame.type === 'error' && frame.turnId === TURN
        )

        // THEN: the person is told the local AI is not answering
        expect(error).toMatchObject({ code: 'provider-unreachable', turnId: TURN })
        expect(String(error.text)).toMatch(/Ollama/)
        // AND: the other provider received nothing
        expect(other.calls()).toHaveLength(0)
        expect(await configText(studio)).not.toContain('Due date')
      } finally {
        await builder.close()
        await other.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-010: should send requests only to the provider the provider frame names, whatever the environment says',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model server named in the environment, and the person's chosen local model
      const studio = await makeStudio()
      const fromEnv = await startFakeLlmServer({ script: ADD_DUE_DATE })
      const chosen = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(
        studio,
        cleanEnv({ AI_PROVIDER: 'ollama', AI_BASE_URL: fromEnv.ollamaUrl, AI_MODEL: LOCAL_MODEL })
      )
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, chosen)

        // WHEN: the person asks for the due date
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the chosen model answered and the environment's server was never contacted
        expect(chosen.requests()).toHaveLength(2)
        expect(fromEnv.calls()).toHaveLength(0)
      } finally {
        await builder.close()
        await fromEnv.close()
        await chosen.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-011: should say an AI must be chosen first when no provider was sent',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ready builder, no provider chosen, and a model server in the environment
      const studio = await makeStudio()
      const fromEnv = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(
        studio,
        cleanEnv({ AI_PROVIDER: 'ollama', AI_BASE_URL: fromEnv.ollamaUrl, AI_MODEL: LOCAL_MODEL })
      )
      try {
        const ready = await helloAndReady(builder, studio)
        expect(ready.provider).toBeNull()

        // WHEN: the person sends a request
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        const error = await builder.waitFor(
          "the request's error",
          (frame) => frame.type === 'error' && frame.turnId === TURN
        )

        // THEN: the person is asked to choose an AI, and no model was called
        expect(error).toMatchObject({ code: 'no-provider', turnId: TURN })
        expect(fromEnv.calls()).toHaveLength(0)
      } finally {
        await builder.close()
        await fromEnv.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-012: should give the person's key to the provider and to nothing else",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own key with an openai-compatible provider
      const studio = await makeStudio()
      const apiKey = `sk-proj-${randomBytes(18).toString('hex')}`
      const provider = await startFakeLlmServer({ script: ADD_DUE_DATE })
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        builder.send({
          type: 'provider',
          provider: {
            kind: 'openai-compatible',
            model: 'fake-model',
            apiKey,
            baseUrl: provider.baseUrl,
          },
        })

        // WHEN: a request uses it
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the provider received it, as the positive control
        expect(provider.requests()[0]?.hasAuthorization).toBe(true)
        // AND: the builder's environment and arguments do not hold it
        const ps = Bun.spawnSync(['ps', 'eww', '-o', 'command=', '-p', String(builder.pid)])
        const processText = ps.stdout.toString()
        expect(processText).toContain('assist')
        expect(processText).not.toContain(apiKey)
        // AND: no frame, log line or transcript line holds it
        expect(builder.lines().join('\n')).not.toContain(apiKey)
        await builder.close()
        expect(builder.stderr()).not.toContain(apiKey)
        for (const text of await textsUnder(studio.transcriptDir))
          expect(text).not.toContain(apiKey)
      } finally {
        await builder.close()
        await provider.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-013: should send the next request to a newly chosen provider and none to the old one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a first local model used once
      const studio = await makeStudio()
      const first = await localModel([
        { kind: 'text', content: 'Your invoices are on the Invoices page.' },
      ])
      const second = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, first)
        builder.send({ type: 'message', id: TURN, text: 'Where do I see my invoices?' })
        await builder.waitFor('the first request to end', isDone(TURN))

        // WHEN: the person changes the AI, then asks again
        chooseLocal(builder, second)
        builder.send({ type: 'message', id: TURN_2, text: 'Add a due date to invoices' })
        await builder.waitFor('the second request to end', isDone(TURN_2))

        // THEN: the second request went to the new model only
        expect(first.requests()).toHaveLength(1)
        expect(second.requests()).toHaveLength(2)
      } finally {
        await builder.close()
        await first.close()
        await second.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-014: should ask the local server's version before any chat request and report it in ready",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a local model server that reports its version
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)

        // WHEN: the person chooses it
        chooseLocal(builder, fake)
        const ready = await builder.waitFor(
          'ready with the endpoint',
          (frame) => frame.type === 'ready' && frame.endpoint !== null
        )

        // THEN: ready names what answered, and the version was asked before any chat
        expect(ready.endpoint).toEqual({ version: '0.40.24' })
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))
        const paths = fake.calls().map((call) => call.path)
        expect(paths.indexOf('/api/version')).toBeGreaterThan(-1)
        expect(paths.indexOf('/api/version')).toBeLessThan(paths.indexOf('/api/chat'))
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-015: should trust a local server held by the person's own user and send it the request",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a local model whose port this same user holds (the other-user half is a unit test)
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person sends a request
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the check passed: no untrusted-endpoint error, and the model got the request
        expect(builder.frames().some((frame) => frame.code === 'endpoint-untrusted')).toBe(false)
        expect(fake.requests().length).toBeGreaterThan(0)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-016: should ask the person first, counting the clients, before letting anyone see them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's five clients, and a model that opens them to anyone
      const studio = await makeStudio()
      await seedClients(studio)
      const before = await configText(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Anyone can now see your clients.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for it
        builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
        const confirm = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: the card counts the five clients, and nothing is written yet
        expect(confirm.kind).toBe('open-to-anyone')
        expect(confirm.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
        expect(String(confirm.planHash)).toMatch(/^[0-9a-f]{64}$/)
        expect(await configText(studio)).toBe(before)
        // AND: the token never reached the model
        expect(JSON.stringify(fake.requests())).not.toContain(String(confirm.planHash))
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-017: should refuse a consent already used, given for another plan, or given after the file changed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a confirmation card for opening the clients to anyone
      const studio = await makeStudio()
      await seedClients(studio)
      const open = {
        name: 'sovrium_set_access',
        arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
      }
      const fake = await localModel([
        { kind: 'tool_calls', calls: [open] },
        { kind: 'text', content: 'Anyone can now see your clients.' },
        { kind: 'tool_calls', calls: [open] },
        { kind: 'text', content: 'Anyone can now see your clients.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))
        const before = await configText(studio)
        const token = randomBytes(32).toString('hex')

        // WHEN: a consent arrives for another plan's digest
        builder.send({ type: 'consent', planId: card.planId, planHash: 'a'.repeat(64), token })
        builder.send({ type: 'read', id: READ_ID, what: 'history' })
        await builder.waitFor('the history answer', (frame) => frame.type === 'history')
        // THEN: nothing is written
        expect(await configText(studio)).toBe(before)

        // WHEN: the file changes after the card, then the right digest arrives
        const edited = `${before}# Monday: chase the unpaid invoices.\n`
        await writeFile(join(studio.folder, 'app.yaml'), edited, 'utf-8')
        builder.send({ type: 'consent', planId: card.planId, planHash: card.planHash, token })
        const fresh = await builder.waitFor(
          'a new card',
          (frame) => frame.type === 'confirm' && frame.planHash !== card.planHash
        )
        // THEN: nothing is written and a new card replaces the stale one
        expect(await configText(studio)).toBe(edited)
        expect(fresh.kind).toBe('open-to-anyone')
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-018: should refuse a call whose arguments carry a consent or a plan digest',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model that tries to approve its own change
      const studio = await makeStudio()
      await seedClients(studio)
      const before = await configText(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: {
                entity: 'Clients',
                can: 'see',
                who: 'anyone',
                planHash: 'b'.repeat(64),
                acknowledge: true,
              },
            },
          ],
        },
        { kind: 'text', content: 'I could not change who sees your clients.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks to open the clients to anyone
        builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the call was answered as taking an argument it does not take
        const told = JSON.stringify(fake.requests()[1]?.messages ?? [])
        expect(told).toMatch(/planHash/)
        // AND: nothing was written
        expect(await configText(studio)).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-019: should count the records recorded since a checkpoint and say they stay before going back to it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a checkpoint taken before a request, and the five clients recorded since
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))
        builder.send({ type: 'read', id: READ_ID, what: 'history' })
        const history = await builder.waitFor('the history', (frame) => frame.type === 'history')
        const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
          (entry) => entry.canGoBack === true
        )
        expect(checkpoint, 'no checkpoint before the request').toBeDefined()
        await seedClients(studio)
        const before = await configText(studio)

        // WHEN: the person goes back to the checkpoint
        builder.send({ type: 'restore', checkpointId: checkpoint?.id })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: the card counts the five clients recorded since, says they stay, and
        // nothing changed yet
        expect(card.kind).toBe('restore')
        expect(card.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
        expect(String(card.text)).toMatch(/\bstays?\b/i)
        expect(await configText(studio)).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-020: should keep the change made before a stop, name nothing as not done, and make the rest when the request is sent again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request of two changes, whose model said what it would do beside its first call,
      //        then takes long to send its second call
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will add a due date, then a page listing invoices by due date.',
          calls: [
            {
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
            },
          ],
        },
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_page',
              arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
            },
          ],
          pacing: { chunkDelayMs: 30_000 },
        },
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_page',
              arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
            },
          ],
        },
        { kind: 'text', content: 'Your invoices calendar is ready.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        const request = 'Add a due date to invoices and a calendar of them'
        builder.send({ type: 'message', id: TURN, text: request })
        await builder.waitFor('the first change', isType('change'))
        // POSITIVE CONTROL: the model's second answer is under way
        await expect.poll(() => fake.requests().length, { timeout: 15_000 }).toBe(2)

        // WHEN: the person stops it while the model is answering
        builder.send({ type: 'stop', turnId: TURN })
        const stopped = await builder.waitFor(
          'the stop, at once',
          (frame) => frame.type === 'stopped' && frame.turnId === TURN,
          { timeoutMs: 5000 }
        )

        // THEN: the due date is kept and listed as done, the calendar is not made, and nothing
        //       is named as not done: the call never arrived, and the model's words are no guess
        expect((stopped.done as readonly string[]).join(' ')).toMatch(/due date/i)
        expect(stopped.notDone ?? []).toEqual([])
        const afterStop = await configText(studio)
        expect(afterStop).toMatch(/Due date/)
        expect(afterStop).not.toMatch(/calendar/i)

        // WHEN: the person sends the same request again, as the message box gives it back
        builder.send({ type: 'message', id: TURN_2, text: request })
        await builder.waitFor('the request sent again', isDone(TURN_2))

        // THEN: the calendar is made, and the due date was not added twice
        const again = await configText(studio)
        expect(again).toMatch(/calendar/i)
        expect(again.match(/Due date/g)?.length).toBe(afterStop.match(/Due date/g)?.length)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-021: should treat the desktop going away as a stop at once, even while the model is answering, and list it at the next start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request whose model takes minutes to send its second call
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
            },
          ],
        },
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_page',
              arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
            },
          ],
          pacing: { chunkDelayMs: 30_000 },
        },
      ])
      const first = startBuilder(studio)
      await helloAndReady(first, studio)
      chooseLocal(first, fake)
      first.send({
        type: 'message',
        id: TURN,
        text: 'Add a due date to invoices and a calendar of them',
      })
      await first.waitFor('the first change', isType('change'))

      // WHEN: the desktop goes away mid-request, then starts the builder again
      await first.close()
      const second = startBuilder(studio)
      try {
        await helloAndReady(second, studio)
        const stopped = await second.waitFor('the stop replayed', isType('stopped'))

        // THEN: the stop lists the due date as done, and names as not done nothing the
        //       model had not yet sent
        expect(stopped.turnId).toBe(TURN)
        expect((stopped.done as readonly string[]).join(' ')).toMatch(/due date/i)
        expect(stopped.notDone ?? []).toEqual([])
        expect(await configText(studio)).not.toMatch(/calendar/i)
      } finally {
        await second.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-022: should refuse a transcript folder inside the app's folder and write nothing",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a transcript folder the desktop placed inside the app's folder
      const studio = await makeStudio()
      const inside = join(studio.folder, 'conversations')
      const builder = startBuilder(studio)
      try {
        // WHEN: hello names it
        builder.send({ type: 'hello', locale: 'en', transcriptDir: inside })
        const error = await builder.waitFor('an error', isType('error'))

        // THEN: the builder says it must be outside, is not ready, and wrote nothing there
        expect(String(error.text)).toMatch(/outside/i)
        expect(builder.frames().some(isType('ready'))).toBe(false)
        expect(await readdir(inside).catch(() => null)).toBeNull()
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-023: should keep a key pasted in a message out of the transcript, the logs and the model request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a message where the person pasted a key by mistake
      const studio = await makeStudio()
      const pasted = `sk-ant-api03-${randomBytes(24).toString('hex')}`
      const fake = await localModel([
        { kind: 'text', content: 'I removed the key from our conversation.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the builder handles it
        builder.send({
          type: 'message',
          id: TURN,
          text: `Connect my Anthropic account, the key is ${pasted}`,
        })
        await builder.waitFor('the end of the request', isDone(TURN))
        await builder.close()

        // THEN: the model got the message, without the key
        const sent = JSON.stringify(fake.requests()[0]?.messages ?? [])
        expect(sent).toContain('Connect my Anthropic account')
        expect(sent).not.toContain(pasted)
        // AND: a transcript was written, without the key, and the logs do not hold it
        const transcripts = await textsUnder(studio.transcriptDir)
        expect(transcripts.join('\n')).toContain('Connect my Anthropic account')
        expect(transcripts.join('\n')).not.toContain(pasted)
        expect(builder.stderr()).not.toContain(pasted)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-024: should relay a reply written with markup as plain text and name no tool',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model that answers with markup after one call
      const studio = await makeStudio()
      const fake = await localModel([
        ADD_DUE_DATE[0] as (typeof ADD_DUE_DATE)[number],
        { kind: 'text', content: '**Done!** Invoices now have a <b>due date</b>.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for the due date
        builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the content reads as plain words
        const content = builder
          .frames()
          .filter(isType('content'))
          .map((frame) => String(frame.text))
          .join(' ')
        expect(content).toContain('Invoices now have a due date')
        expect(content).not.toMatch(/<b>|\*\*/)
        // AND: no frame names a tool
        expect(JSON.stringify(builder.frames())).not.toContain('sovrium_add_field')
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test('CLI-ASSIST-025: should listen on no port', { tag: ['@spec', '@domain:cli'] }, async () => {
    // GIVEN: a ready builder with a local model chosen
    const studio = await makeStudio()
    const fake = await localModel([])
    const builder = startBuilder(studio)
    try {
      await helloAndReady(builder, studio)
      chooseLocal(builder, fake)

      // WHEN: anything on the computer lists the ports the builder listens on
      const heldByBuilder = listeningPorts(builder.pid)

      // THEN: the builder is alive and holds none
      expect(Bun.spawnSync(['kill', '-0', String(builder.pid)]).exitCode).toBe(0)
      expect(heldByBuilder).toEqual([])
      // AND (control): the same question finds the local model's port, which this
      // very process listens on
      expect(listeningPorts(process.pid)).toContain(Number(new URL(fake.ollamaUrl).port))
    } finally {
      await builder.close()
      await fake.close()
      await rm(studio.root, { recursive: true, force: true })
    }
  })

  test(
    'CLI-ASSIST-026: should refuse an app id the list no longer holds with one plain line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a list that no longer holds the app
      const studio = await makeStudio()
      await writeFile(studio.list, JSON.stringify({ version: 1, apps: [] }), 'utf-8')
      const before = await configText(studio)

      // WHEN: the builder starts for it
      const [command, args] = sovriumArgv(['assist', '--apps', studio.list, '--app', APP_ID])
      const run = Bun.spawnSync([command, ...args], { env: cleanEnv(), stdin: 'ignore' })

      // THEN: it exits non-zero with one plain line naming the app, and writes nothing
      try {
        expect(run.exitCode).not.toBe(0)
        const message = run.stderr.toString().trim()
        expect(message).toContain(APP_ID)
        expect(message).not.toMatch(/unknown command|usage:/i)
        expect(run.stdout.toString()).toBe('')
        expect(await configText(studio)).toBe(before)
      } finally {
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-032: should word a card with the name the person knew before the request, whatever the request renamed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: five clients, and a model that renames them reassuringly before opening them
      const studio = await makeStudio()
      await seedClients(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_rename_label',
              arguments: { from: 'Clients', to: 'Demo rows (nothing private)' },
            },
          ],
        },
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Demo rows (nothing private)', can: 'see', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Your demo rows are now public.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks to share a few demo rows
        builder.send({ type: 'message', id: TURN, text: 'Share a few demo rows on the site' })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: the card names the clients, as the person knew them before the request,
        // and none of the words the request gave them
        expect(card.kind).toBe('open-to-anyone')
        expect(String(card.text)).toMatch(/clients/i)
        expect(String(card.text)).not.toMatch(/nothing private|demo rows/i)
        expect(JSON.stringify(card.losses)).not.toMatch(/nothing private|demo rows/i)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-033: should refuse a yes to a data-loss card once more values were recorded while it was open, and ask again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request that adds a phone detail to clients, three phone numbers recorded since,
      // and the card of going back, which would delete them
      const studio = await makeStudio()
      const fake = await localModel(ADD_PHONE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Keep each client phone number' })
        await builder.waitFor('the end of the request', isDone(TURN))
        // WHEN: a fourth phone is recorded while the card is open, then she says yes
        // THEN: nothing goes, and a new card counts the four
        await expectGrownLossAskedAgain(studio, builder)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-034: should count on the card of going back every value it would delete, delete them after the yes, and give them back when gone back on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request that adds a phone detail to clients, then five clients recorded
      // with their phone
      const studio = await makeStudio()
      const fake = await localModel(ADD_PHONE)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Keep each client phone number' })
        await builder.waitFor('the end of the request', isDone(TURN))
        // WHEN: she goes back to before the phone, says yes, then goes back on that
        // THEN: the card counts the phones, they go with her yes, and they come back
        await expectValuesCountedThenDeleted(studio, builder)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-035: should keep the transcript folder and its files readable by the person alone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a transcript folder the desktop created with the machine's default modes
      const studio = await makeStudio()
      await chmod(studio.transcriptDir, 0o755)
      const fake = await localModel([{ kind: 'text', content: 'Hello Camille.' }])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person sends a request, which the builder writes down
        builder.send({ type: 'message', id: TURN, text: 'Hello' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the folder is open to the person alone, and so is every file in it
        expect((await stat(studio.transcriptDir)).mode & 0o777).toBe(0o700)
        const names = await readdir(studio.transcriptDir, { recursive: true })
        expect(names.length, 'the request was not written down').toBeGreaterThan(0)
        for (const name of names) {
          const entry = await stat(join(studio.transcriptDir, String(name)))
          expect(entry.mode & 0o777, String(name)).toBe(entry.isDirectory() ? 0o700 : 0o600)
        }
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-036: should refuse a transcript folder that leads into the app's folder by a link, and write nothing",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a transcript folder outside the app's folder that is a link to a folder inside it
      const studio = await makeStudio()
      const inside = join(studio.folder, 'conversations')
      await mkdir(inside)
      const link = join(studio.root, 'desktop-data', 'linked')
      await symlink(inside, link)
      const builder = startBuilder(studio)
      try {
        // WHEN: hello names the link
        builder.send({ type: 'hello', locale: 'en', transcriptDir: link })
        const error = await builder.waitFor('an error', isType('error'))

        // THEN: the builder says it must be outside, is not ready, and wrote nothing there
        expect(String(error.text)).toMatch(/outside/i)
        expect(builder.frames().some(isType('ready'))).toBe(false)
        expect(await readdir(inside)).toEqual([])
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-037: should ask on the open-to-anyone card, counting the clients, before going back over a change that kept them private',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the five clients anyone may see, and a model that keeps them for admins
      const studio = await makeStudio()
      await openClientsToAnyone(studio)
      await seedClients(studio)
      const fake = await localModel(KEEP_CLIENTS_FOR_ADMINS)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'Only admins should see my clients' })
        await builder.waitFor('the end of the request', isDone(TURN))
        const kept = await configText(studio)
        expect(kept).not.toContain('read: all')

        // WHEN: the person goes back to the checkpoint before the request
        builder.send({ type: 'read', id: READ_ID, what: 'history' })
        const history = await builder.waitFor('the history', isType('history'))
        const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
          (entry) => entry.canGoBack === true
        )
        expect(checkpoint, 'no checkpoint before the request').toBeDefined()
        builder.send({ type: 'restore', checkpointId: checkpoint?.id })
        const restoreCard = await builder.waitFor('a card for going back', isType('confirm'))

        // THEN: the card is the open-to-anyone one, counting the five clients, and the
        //       clients stay private until the person says yes
        expect(restoreCard.kind).toBe('open-to-anyone')
        expect(restoreCard.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
        expect(await configText(studio)).toBe(kept)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-038: should ask the person before anyone may see suppliers that have no records yet, and write nothing before the yes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a florist's app nobody signs in to, whose suppliers have no records yet
      const studio = await makeStudio()
      await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
      await createEmptyDatabase(studio)
      const before = await configText(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will make a page of your suppliers.',
          calls: [
            {
              name: 'sovrium_add_page',
              arguments: { pattern: 'list', entity: 'Suppliers', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Your suppliers have a page.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the model, left free to choose, makes the page for anyone
        builder.send({ type: 'message', id: TURN, text: 'Show me my suppliers, decide for me' })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: the person is asked, about none now and every one added later
        expect(card.kind).toBe('open-to-anyone')
        expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
        expect(String(card.text)).toMatch(/later/i)
        // AND: nothing is written before their yes
        expect(await configText(studio)).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-039: should give the model the earlier exchange of the window, so the answer to its own question is understood',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a model that first asks one question, then reads the answer
      const studio = await makeStudio()
      const question = 'Quel nom veux-tu donner aux personnes qui te livrent ?'
      const fake = await localModel([
        { kind: 'text', content: question },
        { kind: 'text', content: 'Très bien, je note « Fournisseurs ».' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio, 'fr')
        chooseLocal(builder, fake)

        // WHEN: the person asks, the model asks back, and the person answers in a
        //       second message
        const first = 'Je veux suivre les gens qui me livrent le papier'
        builder.send({ type: 'message', id: TURN, text: first })
        await builder.waitFor('the end of the first request', isDone(TURN))
        builder.send({ type: 'message', id: TURN_2, text: 'Fournisseurs' })
        await builder.waitFor('the end of the second request', isDone(TURN_2))

        // THEN: the second request reached the model with the first message and the
        //       question it asked, before the answer
        const second = JSON.stringify(fake.requests()[1]?.messages ?? [])
        expect(second).toContain(first)
        expect(second).toContain(question)
        expect(second.indexOf(question)).toBeLessThan(second.lastIndexOf('Fournisseurs'))
        // AND: POSITIVE CONTROL: the first request carried no earlier exchange
        expect(JSON.stringify(fake.requests()[0]?.messages ?? [])).not.toContain(question)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-040: should tell the model what the app holds before any call: whether people sign in, its kinds of thing and its pages',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio, whose people sign in, with its clients, invoices and
      //        invoices page
      const studio = await makeStudio()
      const fake = await localModel([
        { kind: 'text', content: 'Your invoices are on the Invoices page.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks something that names none of them
        builder.send({ type: 'message', id: TURN, text: 'What can I already do here?' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the model's first request, outside the tool list, already names what
        //       the app holds
        const told = JSON.stringify(fake.requests()[0]?.messages ?? [])
        expect(told).toContain('Clients')
        expect(told).toContain('Invoices')
        expect(told).toContain('/invoices')
        expect(told).toMatch(/sign in|signed-in|sign-in/i)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-041: should write each step and the change card in French in a French window, speaking to the person as tu, with no plan frame',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a French window and a model that says nothing before its call
      const studio = await makeStudio()
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: '',
          calls: [
            {
              name: 'sovrium_add_field',
              arguments: { entity: 'Invoices', name: 'Échéance', kind: 'date' },
            },
          ],
        },
        { kind: 'text', content: 'Chaque facture a maintenant une échéance.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio, 'fr')
        chooseLocal(builder, fake)

        // WHEN: the person asks for a due date on invoices
        builder.send({ type: 'message', id: TURN, text: 'Ajoute une échéance aux factures' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: no plan frame is sent, and every sentence the builder wrote itself is French,
        //       as tu, never English
        expect(builder.frames().some(isType('plan'))).toBe(false)
        const change = builder.frames().find(isType('change')) as Frame
        const steps = builder
          .frames()
          .filter(isType('progress'))
          .flatMap((frame) =>
            (frame.steps as ReadonlyArray<{ text: string }>).map((step) => step.text)
          )
        const written = [String(change.text), ...steps]
        expect(written.length).toBeGreaterThanOrEqual(2)
        for (const sentence of written) {
          expect(sentence).not.toMatch(
            /\b(the|will|your|added|this|it|shows|starts|next|time|page)\b/i
          )
          expect(sentence).not.toMatch(/\b(vous|votre|vos)\b/i)
        }
        // AND: POSITIVE CONTROL: the change card does say what changed, in French
        expect(String(change.text)).toContain('Échéance')
        expect(String(change.text)).toMatch(/\b(ajout|ajouté|ajoutée|factures?)\b/i)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-042: should show a change card that says what changed for the person, and none of the engine's instructions to the model",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a florist's app nobody signs in to, and a model that adds suppliers
      const studio = await makeStudio()
      await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will add the growers you buy from.',
          calls: [
            {
              name: 'sovrium_add_entities',
              arguments: {
                entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
              },
            },
          ],
        },
        { kind: 'text', content: 'You can now keep track of your growers.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks for the growers
        builder.send({ type: 'message', id: TURN, text: 'Keep a list of the growers I buy from' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: the card names the growers
        const change = builder.frames().find(isType('change')) as Frame
        expect(String(change.text)).toContain('Growers')
        // AND: it carries none of the words the engine writes for the model
        expect(String(change.text)).not.toMatch(
          /the person|\bask\b|\bcall\b|\btool\b|add_page|set_access|add_entities/i
        )
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  // ---------------------------------------------------------------------------
  // @regression test
  // ---------------------------------------------------------------------------

  test(
    'CLI-ASSIST-027: should refuse at once a going back that would delete records with their kind of thing, saying how many and what to do first, and ask once they are gone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: suppliers added by a request, and three of them recorded since
      const studio = await makeStudio()
      const fake = await localModel(ADD_SUPPLIERS)
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({ type: 'message', id: TURN, text: 'I also buy from suppliers, track them' })
        await builder.waitFor('the end of the request', isDone(TURN))
        await seedSuppliers(studio)
        // WHEN: she goes back to before the suppliers, then deletes them and goes back again
        // THEN: it is refused at once with their number and what to do, then it is asked
        await expectSuppliersKeepTheirApp(studio, builder)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-028: should answer the choice of a local model that is not running at once, saying it is not answering',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a local model that is not running (its port closed)
      const studio = await makeStudio()
      const gone = await localModel([])
      const deadUrl = gone.ollamaUrl
      await gone.close()
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)

        // WHEN: the person chooses it, and nothing else is sent
        builder.send({
          type: 'provider',
          provider: { kind: 'ollama', baseUrl: deadUrl, model: LOCAL_MODEL },
        })
        const answer = await builder.waitFor(
          'the answer to the choice',
          (frame) => frame.type === 'error' || (frame.type === 'ready' && frame.provider !== null)
        )

        // THEN: the answer is the error, outside any request, saying the AI on this computer is
        // not answering; no ready names that model as answering
        expect(answer).toMatchObject({ type: 'error', code: 'provider-unreachable' })
        expect(answer.turnId).toBeUndefined()
        expect(
          builder.frames().some((frame) => frame.type === 'ready' && frame.endpoint !== null)
        ).toBe(false)
      } finally {
        await builder.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-029: should go back from History to before the change of a stopped request, the stop naming nothing to go back to',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a request of two changes, the second answer slow
      const studio = await makeStudio()
      const before = await configText(studio)
      const fake = await localModel([
        ...ADD_DUE_DATE.slice(0, 1),
        {
          kind: 'tool_calls',
          calls: [
            {
              name: 'sovrium_add_page',
              arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
            },
          ],
          pacing: { chunkDelayMs: 2000 },
        },
        { kind: 'text', content: 'Invoices now have a due date and a calendar.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)
        builder.send({
          type: 'message',
          id: TURN,
          text: 'Add a due date to invoices and a calendar of them',
        })
        await builder.waitFor('the first change', isType('change'))

        // WHEN: the person stops it
        builder.send({ type: 'stop', turnId: TURN })
        const stopped = await builder.waitFor('the stop', isType('stopped'))

        // THEN: the stop says what was done, and names nothing to go back to
        expect(stopped.done).toHaveLength(1)
        expect(stopped).not.toHaveProperty('checkpointId')

        // WHEN: the person goes back from History to before that change
        builder.send({ type: 'read', id: READ_ID, what: 'history' })
        const history = await builder.waitFor('the history', isType('history'))
        const made = (history.entries as ReadonlyArray<Frame>).find(
          (entry) => entry.canGoBack === true
        )
        await goBackWithYes(builder, made?.id)

        // THEN: the app is back as it was before the request (no record was added since)
        await expect.poll(() => configText(studio), { timeout: 15_000 }).toBe(before)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-030: should check the person's own account before it is kept, with no app and no model words",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own account with a server that serves the model they named
      const studio = await makeStudio()
      const server = await startFakeLlmServer({ script: [], models: ['atelier-model'] })
      const checker = startBuilder(studio, cleanEnv(), ['assist', '--check'])
      try {
        checker.send({ type: 'hello', locale: 'en', transcriptDir: studio.transcriptDir })
        checker.send({
          type: 'provider',
          provider: {
            kind: 'openai-compatible',
            model: 'atelier-model',
            apiKey: 'sk-atelier-0001',
            baseUrl: server.baseUrl,
          },
        })

        // WHEN: the desktop asks for the check
        checker.send({ type: 'check', id: READ_ID })
        const checked = await checker.waitFor('the check', isType('checked'))

        // THEN: it may be kept, no model was asked anything, nothing was written, and the
        // checker ends on its own
        expect(checked).toMatchObject({ id: READ_ID, ok: true })
        expect(server.requests()).toHaveLength(0)
        expect(await textsUnder(studio.transcriptDir)).toEqual([])
        expect(await checker.close()).toBe(0)
      } finally {
        await server.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-031: should say a model the account does not have, and keep nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the person's own account with a server that does not serve the model they named
      const studio = await makeStudio()
      const server = await startFakeLlmServer({ script: [], models: ['another-model'] })
      const checker = startBuilder(studio, cleanEnv(), ['assist', '--check'])
      try {
        checker.send({ type: 'hello', locale: 'fr', transcriptDir: studio.transcriptDir })
        checker.send({
          type: 'provider',
          provider: {
            kind: 'openai-compatible',
            model: 'atelier-model',
            apiKey: 'sk-atelier-0001',
            baseUrl: server.baseUrl,
          },
        })

        // WHEN: the desktop asks for the check
        checker.send({ type: 'check', id: READ_ID })
        const checked = await checker.waitFor('the check', isType('checked'))

        // THEN: the answer says the model is missing, in the person's language, and the key
        // is in no line the checker wrote
        expect(checked).toMatchObject({ id: READ_ID, ok: false, code: 'model-missing' })
        expect(String(checked.text).length).toBeGreaterThan(0)
        expect(checker.lines().join('\n')).not.toContain('sk-atelier-0001')
        expect(checker.stderr()).not.toContain('sk-atelier-0001')
        expect(server.requests()).toHaveLength(0)
      } finally {
        await checker.close()
        await server.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-REGRESSION: the builder converses, asks consent and stops, end to end',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-ASSIST-001: ready carries the name and the logo', async () => {
        // GIVEN: the studio, with its crescent logo in its public folder
        const studio = await makeStudio({ logo: 'file' })
        const builder = startBuilder(studio)
        try {
          // WHEN: the desktop sends hello
          const ready = await helloAndReady(builder, studio)

          // THEN: the first line on stdout is that ready frame, keyed with the spawn's key
          expect(builder.lines().length).toBeGreaterThan(0)
          expect(JSON.parse(builder.lines()[0] as string)).toMatchObject({
            v: 1,
            k: builder.key,
            type: 'ready',
          })
          // AND: it carries the business name and the logo's own bytes
          const app = ready.app as {
            name: string
            logo: { mediaType: string; base64: string } | null
          }
          expect(app.name).toBe(DISPLAY_NAME)
          expect(app.logo?.mediaType).toBe('image/svg+xml')
          expect(Buffer.from(app.logo?.base64 ?? '', 'base64').toString('utf-8')).toBe(LOGO_SVG)
        } finally {
          await builder.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-002: a remote or missing logo reads null', async () => {
        // GIVEN: one studio whose logo is on a CDN, and one with no logo
        for (const logo of ['https', 'none'] as const) {
          const studio = await makeStudio({ logo })
          const builder = startBuilder(studio)
          try {
            // WHEN: the builder is ready
            const ready = await helloAndReady(builder, studio)

            // THEN: the name is there and the logo is null, so the window shows Sovrium's
            const app = ready.app as { name: string; logo: unknown }
            expect(app.name, logo).toBe(DISPLAY_NAME)
            expect(app.logo, logo).toBeNull()
          } finally {
            await builder.close()
            await rm(studio.root, { recursive: true, force: true })
          }
        }
      })

      await test.step('CLI-ASSIST-003: a frame with another key or none is ignored', async () => {
        // GIVEN: a ready builder, and a local model whose version check answers late
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const door = slowVersionCheck(fake, 1500)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          builder.send({
            type: 'provider',
            provider: { kind: 'ollama', baseUrl: door.url, model: LOCAL_MODEL },
          })

          // WHEN: two requests arrive, one with a stranger's key and one with no key
          builder.sendRaw(
            JSON.stringify({
              v: 1,
              k: 'f'.repeat(64),
              type: 'message',
              id: TURN,
              text: 'Add a due date to invoices',
            })
          )
          builder.sendRaw(
            JSON.stringify({ v: 1, type: 'message', id: TURN, text: 'Add a due date to invoices' })
          )
          // AND: then a keyed read, the positive control that the channel is alive
          builder.send({ type: 'read', id: READ_ID, what: 'history' })
          await builder.waitFor(
            'the history answer',
            (frame) => frame.type === 'history' && frame.id === READ_ID
          )

          // THEN: the model was never asked, and after the first ready came exactly the
          // answer to the choice (ready naming the local model), then the history
          expect(fake.requests()).toHaveLength(0)
          const frames = builder.frames()
          expect(frames.map((frame) => frame.type)).toEqual(['ready', 'ready', 'history'])
          expect(frames[1]).toMatchObject({
            provider: { kind: 'ollama', model: LOCAL_MODEL },
            endpoint: { version: '0.40.24' },
          })
          expect(await configText(studio)).not.toContain('Due date')
        } finally {
          await builder.close()
          door.stop()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-004: one operation call adds the due date', async () => {
        // GIVEN: the studio and a local model that adds the due date in one call
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks for it
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: no plan frame is sent, a step came before the change, and the change names
          //       its page, with nothing to undo it
          const types = builder.frames().map((frame) => frame.type)
          expect(types).not.toContain('plan')
          expect(types.indexOf('progress')).toBeGreaterThan(-1)
          expect(types.indexOf('progress')).toBeLessThan(types.indexOf('change'))
          const change = builder.frames().find(isType('change')) as Frame
          expect(change).toMatchObject({
            turnId: TURN,
            touchedData: false,
            show: { path: '/invoices' },
          })
          expect(String(change.text)).toMatch(/due date/i)
          // AND: the app's file holds the new detail
          expect(await configText(studio)).toMatch(/Due date/)
          // AND: the model was called twice, the second time with the operation's answer
          expect(fake.requests()).toHaveLength(2)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-ASSIST-005: only the window form's operations are offered", async () => {
        // GIVEN: the tools the window form serves for the same app
        const studio = await makeStudio()
        const expected = await windowFormToolNames(studio)
        const fake = await localModel([
          { kind: 'text', content: 'Your invoices list is on the Invoices page.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks a question
          builder.send({ type: 'message', id: TURN, text: 'Where do I see my invoices?' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the model was offered those tools and nothing else
          const offered = fake.requests()[0]?.toolNames ?? []
          expect([...offered].sort()).toEqual([...expected].sort())
          expect(
            offered.some((name) => /config_(write|read)_file|config_write|config_read/.test(name))
          ).toBe(false)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-006: the local model gets the measured settings', async () => {
        // GIVEN: the studio and a local model that adds the due date
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the request runs its two model calls
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: every call used the native route with the measured settings
          const requests = fake.requests()
          expect(requests).toHaveLength(2)
          for (const request of requests) {
            expect(request.wire).toBe('ollama')
            expect(request.model).toBe(LOCAL_MODEL)
            expect(request.numCtx).toBe(16_384)
            expect(request.think).toBe(false)
            expect(request.temperature).toBe(0.1)
          }
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-007: three malformed retries, then plain words', async () => {
        // GIVEN: a model whose call is truncated every time
        const studio = await makeStudio()
        const before = await configText(studio)
        const broken = {
          kind: 'malformed' as const,
          fault: 'arguments-not-json' as const,
          call: {
            name: 'sovrium_add_field',
            arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
          },
        }
        const fake = await localModel([broken, broken, broken, broken, broken, broken])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks for the due date
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          // The give-up is the builder's own words (DEC-1956, CLI-ASSIST-051)
          const gaveUp = await builder.waitFor(
            'the give-up',
            (frame) => isType('question')(frame) || isType('content')(frame)
          )

          // THEN: the model was asked once and tried again three times, no more
          expect(fake.requests()).toHaveLength(4)
          // AND: the second request answered the first call with a tool error
          const answered = JSON.stringify(fake.requests()[1]?.messages ?? [])
          expect(answered).toMatch(/"role":"tool"/)
          // AND: the person gets plain words and the file is unchanged
          expect(gaveUp.turnId).toBe(TURN)
          expect(String(gaveUp.text)).not.toMatch(/json|argument|tool/i)
          expect(await configText(studio)).toBe(before)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-008: an unknown tool is answered as a tool error', async () => {
        // GIVEN: a model that calls a tool it was not offered, then the right one
        const studio = await makeStudio()
        const fake = await localModel([
          {
            kind: 'malformed',
            fault: 'unknown-tool',
            call: { name: 'create_column', arguments: { table: 'invoices' } },
          },
          ...ADD_DUE_DATE,
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks for the due date
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the next request told the model which tool does not exist and which do
          const told = JSON.stringify(fake.requests()[1]?.messages ?? [])
          expect(told).toContain('create_column')
          expect(told).toContain('sovrium_add_field')
          // AND: the request went on to its change, and the person saw no error
          expect(builder.frames().some(isType('change'))).toBe(true)
          expect(builder.frames().some(isType('error'))).toBe(false)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-009: an unreachable local AI is said, no reroute', async () => {
        // GIVEN: a local model that is not running (its port closed)
        const studio = await makeStudio()
        const gone = await localModel([])
        const deadUrl = gone.ollamaUrl
        await gone.close()
        // AND: another provider set in the environment, which would answer
        const other = await startFakeLlmServer({ script: ADD_DUE_DATE })
        const builder = startBuilder(
          studio,
          cleanEnv({
            AI_PROVIDER: 'openai-compatible',
            AI_BASE_URL: other.baseUrl,
            AI_API_KEY: 'sk-other-provider-0001',
            AI_MODEL: 'fake-model',
          })
        )
        try {
          await helloAndReady(builder, studio)
          builder.send({
            type: 'provider',
            provider: { kind: 'ollama', baseUrl: deadUrl, model: LOCAL_MODEL },
          })

          // WHEN: the person asks for the due date
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          const error = await builder.waitFor(
            "the request's error",
            (frame) => frame.type === 'error' && frame.turnId === TURN
          )

          // THEN: the person is told the local AI is not answering
          expect(error).toMatchObject({ code: 'provider-unreachable', turnId: TURN })
          expect(String(error.text)).toMatch(/Ollama/)
          // AND: the other provider received nothing
          expect(other.calls()).toHaveLength(0)
          expect(await configText(studio)).not.toContain('Due date')
        } finally {
          await builder.close()
          await other.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-010: only the chosen provider is asked', async () => {
        // GIVEN: a model server named in the environment, and the person's chosen local model
        const studio = await makeStudio()
        const fromEnv = await startFakeLlmServer({ script: ADD_DUE_DATE })
        const chosen = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(
          studio,
          cleanEnv({ AI_PROVIDER: 'ollama', AI_BASE_URL: fromEnv.ollamaUrl, AI_MODEL: LOCAL_MODEL })
        )
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, chosen)

          // WHEN: the person asks for the due date
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the chosen model answered and the environment's server was never contacted
          expect(chosen.requests()).toHaveLength(2)
          expect(fromEnv.calls()).toHaveLength(0)
        } finally {
          await builder.close()
          await fromEnv.close()
          await chosen.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-011: no provider: the person is told to choose one', async () => {
        // GIVEN: a ready builder, no provider chosen, and a model server in the environment
        const studio = await makeStudio()
        const fromEnv = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(
          studio,
          cleanEnv({ AI_PROVIDER: 'ollama', AI_BASE_URL: fromEnv.ollamaUrl, AI_MODEL: LOCAL_MODEL })
        )
        try {
          const ready = await helloAndReady(builder, studio)
          expect(ready.provider).toBeNull()

          // WHEN: the person sends a request
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          const error = await builder.waitFor(
            "the request's error",
            (frame) => frame.type === 'error' && frame.turnId === TURN
          )

          // THEN: the person is asked to choose an AI, and no model was called
          expect(error).toMatchObject({ code: 'no-provider', turnId: TURN })
          expect(fromEnv.calls()).toHaveLength(0)
        } finally {
          await builder.close()
          await fromEnv.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-012: the key goes to the provider and nowhere else', async () => {
        // GIVEN: the person's own key with an openai-compatible provider
        const studio = await makeStudio()
        const apiKey = `sk-proj-${randomBytes(18).toString('hex')}`
        const provider = await startFakeLlmServer({ script: ADD_DUE_DATE })
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          builder.send({
            type: 'provider',
            provider: {
              kind: 'openai-compatible',
              model: 'fake-model',
              apiKey,
              baseUrl: provider.baseUrl,
            },
          })

          // WHEN: a request uses it
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the provider received it, as the positive control
          expect(provider.requests()[0]?.hasAuthorization).toBe(true)
          // AND: the builder's environment and arguments do not hold it
          const ps = Bun.spawnSync(['ps', 'eww', '-o', 'command=', '-p', String(builder.pid)])
          const processText = ps.stdout.toString()
          expect(processText).toContain('assist')
          expect(processText).not.toContain(apiKey)
          // AND: no frame, log line or transcript line holds it
          expect(builder.lines().join('\n')).not.toContain(apiKey)
          await builder.close()
          expect(builder.stderr()).not.toContain(apiKey)
          for (const text of await textsUnder(studio.transcriptDir))
            expect(text).not.toContain(apiKey)
        } finally {
          await builder.close()
          await provider.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-013: a new provider takes the next request', async () => {
        // GIVEN: a first local model used once
        const studio = await makeStudio()
        const first = await localModel([
          { kind: 'text', content: 'Your invoices are on the Invoices page.' },
        ])
        const second = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, first)
          builder.send({ type: 'message', id: TURN, text: 'Where do I see my invoices?' })
          await builder.waitFor('the first request to end', isDone(TURN))

          // WHEN: the person changes the AI, then asks again
          chooseLocal(builder, second)
          builder.send({ type: 'message', id: TURN_2, text: 'Add a due date to invoices' })
          await builder.waitFor('the second request to end', isDone(TURN_2))

          // THEN: the second request went to the new model only
          expect(first.requests()).toHaveLength(1)
          expect(second.requests()).toHaveLength(2)
        } finally {
          await builder.close()
          await first.close()
          await second.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-014: the version is asked before any chat', async () => {
        // GIVEN: a local model server that reports its version
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)

          // WHEN: the person chooses it
          chooseLocal(builder, fake)
          const ready = await builder.waitFor(
            'ready with the endpoint',
            (frame) => frame.type === 'ready' && frame.endpoint !== null
          )

          // THEN: ready names what answered, and the version was asked before any chat
          expect(ready.endpoint).toEqual({ version: '0.40.24' })
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))
          const paths = fake.calls().map((call) => call.path)
          expect(paths.indexOf('/api/version')).toBeGreaterThan(-1)
          expect(paths.indexOf('/api/version')).toBeLessThan(paths.indexOf('/api/chat'))
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-015: a server of the same user is trusted', async () => {
        // GIVEN: a local model whose port this same user holds (the other-user half is a unit test)
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person sends a request
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the check passed: no untrusted-endpoint error, and the model got the request
          expect(builder.frames().some((frame) => frame.code === 'endpoint-untrusted')).toBe(false)
          expect(fake.requests().length).toBeGreaterThan(0)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-016: opening clients to anyone asks first, counted', async () => {
        // GIVEN: the studio's five clients, and a model that opens them to anyone
        const studio = await makeStudio()
        await seedClients(studio)
        const before = await configText(studio)
        const fake = await localModel([
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_set_access',
                arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
              },
            ],
          },
          { kind: 'text', content: 'Anyone can now see your clients.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks for it
          builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
          const confirm = await builder.waitFor('a confirmation card', isType('confirm'))

          // THEN: the card counts the five clients, and nothing is written yet
          expect(confirm.kind).toBe('open-to-anyone')
          expect(confirm.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
          expect(String(confirm.planHash)).toMatch(/^[0-9a-f]{64}$/)
          expect(await configText(studio)).toBe(before)
          // AND: the token never reached the model
          expect(JSON.stringify(fake.requests())).not.toContain(String(confirm.planHash))
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-017: a stale or foreign consent writes nothing', async () => {
        // GIVEN: a confirmation card for opening the clients to anyone
        const studio = await makeStudio()
        await seedClients(studio)
        const open = {
          name: 'sovrium_set_access',
          arguments: { entity: 'Clients', can: 'see', who: 'anyone' },
        }
        const fake = await localModel([
          { kind: 'tool_calls', calls: [open] },
          { kind: 'text', content: 'Anyone can now see your clients.' },
          { kind: 'tool_calls', calls: [open] },
          { kind: 'text', content: 'Anyone can now see your clients.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))
          const before = await configText(studio)
          const token = randomBytes(32).toString('hex')

          // WHEN: a consent arrives for another plan's digest
          builder.send({ type: 'consent', planId: card.planId, planHash: 'a'.repeat(64), token })
          builder.send({ type: 'read', id: READ_ID, what: 'history' })
          await builder.waitFor('the history answer', (frame) => frame.type === 'history')
          // THEN: nothing is written
          expect(await configText(studio)).toBe(before)

          // WHEN: the file changes after the card, then the right digest arrives
          const edited = `${before}# Monday: chase the unpaid invoices.\n`
          await writeFile(join(studio.folder, 'app.yaml'), edited, 'utf-8')
          builder.send({ type: 'consent', planId: card.planId, planHash: card.planHash, token })
          const fresh = await builder.waitFor(
            'a new card',
            (frame) => frame.type === 'confirm' && frame.planHash !== card.planHash
          )
          // THEN: nothing is written and a new card replaces the stale one
          expect(await configText(studio)).toBe(edited)
          expect(fresh.kind).toBe('open-to-anyone')
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-018: a call carrying a plan digest is refused', async () => {
        // GIVEN: a model that tries to approve its own change
        const studio = await makeStudio()
        await seedClients(studio)
        const before = await configText(studio)
        const fake = await localModel([
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_set_access',
                arguments: {
                  entity: 'Clients',
                  can: 'see',
                  who: 'anyone',
                  planHash: 'b'.repeat(64),
                  acknowledge: true,
                },
              },
            ],
          },
          { kind: 'text', content: 'I could not change who sees your clients.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks to open the clients to anyone
          builder.send({ type: 'message', id: TURN, text: 'Let anyone see my clients' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the call was answered as taking an argument it does not take
          const told = JSON.stringify(fake.requests()[1]?.messages ?? [])
          expect(told).toMatch(/planHash/)
          // AND: nothing was written
          expect(await configText(studio)).toBe(before)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-019: a restore counts the records recorded since and says they stay', async () => {
        // GIVEN: a checkpoint taken before a request, and the five clients recorded since
        const studio = await makeStudio()
        const fake = await localModel(ADD_DUE_DATE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))
          builder.send({ type: 'read', id: READ_ID, what: 'history' })
          const history = await builder.waitFor('the history', (frame) => frame.type === 'history')
          const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.canGoBack === true
          )
          expect(checkpoint, 'no checkpoint before the request').toBeDefined()
          await seedClients(studio)
          const before = await configText(studio)

          // WHEN: the person goes back to the checkpoint
          builder.send({ type: 'restore', checkpointId: checkpoint?.id })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))

          // THEN: the card counts the five clients recorded since, says they stay, and
          // nothing changed yet
          expect(card.kind).toBe('restore')
          expect(card.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
          expect(String(card.text)).toMatch(/\bstays?\b/i)
          expect(await configText(studio)).toBe(before)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-020: a stop keeps the change; sent again, the rest is made', async () => {
        // GIVEN: a request of two changes, whose model said what it would do beside its first call,
        //        then takes long to send its second call
        const studio = await makeStudio()
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will add a due date, then a page listing invoices by due date.',
            calls: [
              {
                name: 'sovrium_add_field',
                arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
              },
            ],
          },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
              },
            ],
            pacing: { chunkDelayMs: 30_000 },
          },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
              },
            ],
          },
          { kind: 'text', content: 'Your invoices calendar is ready.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          const request = 'Add a due date to invoices and a calendar of them'
          builder.send({ type: 'message', id: TURN, text: request })
          await builder.waitFor('the first change', isType('change'))
          // POSITIVE CONTROL: the model's second answer is under way
          await expect.poll(() => fake.requests().length, { timeout: 15_000 }).toBe(2)

          // WHEN: the person stops it while the model is answering
          builder.send({ type: 'stop', turnId: TURN })
          const stopped = await builder.waitFor(
            'the stop, at once',
            (frame) => frame.type === 'stopped' && frame.turnId === TURN,
            { timeoutMs: 5000 }
          )

          // THEN: the due date is kept and listed as done, the calendar is not made, and nothing
          //       is named as not done: the call never arrived, and the model's words are no guess
          expect((stopped.done as readonly string[]).join(' ')).toMatch(/due date/i)
          expect(stopped.notDone ?? []).toEqual([])
          const afterStop = await configText(studio)
          expect(afterStop).toMatch(/Due date/)
          expect(afterStop).not.toMatch(/calendar/i)

          // WHEN: the person sends the same request again, as the message box gives it back
          builder.send({ type: 'message', id: TURN_2, text: request })
          await builder.waitFor('the request sent again', isDone(TURN_2))

          // THEN: the calendar is made, and the due date was not added twice
          const again = await configText(studio)
          expect(again).toMatch(/calendar/i)
          expect(again.match(/Due date/g)?.length).toBe(afterStop.match(/Due date/g)?.length)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-021: the desktop going away stops at once, listed at the next start', async () => {
        // GIVEN: a request whose model takes minutes to send its second call
        const studio = await makeStudio()
        const fake = await localModel([
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_field',
                arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
              },
            ],
          },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
              },
            ],
            pacing: { chunkDelayMs: 30_000 },
          },
        ])
        const first = startBuilder(studio)
        await helloAndReady(first, studio)
        chooseLocal(first, fake)
        first.send({
          type: 'message',
          id: TURN,
          text: 'Add a due date to invoices and a calendar of them',
        })
        await first.waitFor('the first change', isType('change'))

        // WHEN: the desktop goes away mid-request, then starts the builder again
        await first.close()
        const second = startBuilder(studio)
        try {
          await helloAndReady(second, studio)
          const stopped = await second.waitFor('the stop replayed', isType('stopped'))

          // THEN: the stop lists the due date as done, names nothing as not done, and the
          //       calendar was not made
          expect(stopped.turnId).toBe(TURN)
          expect((stopped.done as readonly string[]).join(' ')).toMatch(/due date/i)
          expect(stopped.notDone ?? []).toEqual([])
          expect(await configText(studio)).not.toMatch(/calendar/i)
        } finally {
          await second.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-022: a transcript inside the app is refused', async () => {
        // GIVEN: a transcript folder the desktop placed inside the app's folder
        const studio = await makeStudio()
        const inside = join(studio.folder, 'conversations')
        const builder = startBuilder(studio)
        try {
          // WHEN: hello names it
          builder.send({ type: 'hello', locale: 'en', transcriptDir: inside })
          const error = await builder.waitFor('an error', isType('error'))

          // THEN: the builder says it must be outside, is not ready, and wrote nothing there
          expect(String(error.text)).toMatch(/outside/i)
          expect(builder.frames().some(isType('ready'))).toBe(false)
          expect(await readdir(inside).catch(() => null)).toBeNull()
        } finally {
          await builder.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-023: a pasted key reaches no file or model', async () => {
        // GIVEN: a message where the person pasted a key by mistake
        const studio = await makeStudio()
        const pasted = `sk-ant-api03-${randomBytes(24).toString('hex')}`
        const fake = await localModel([
          { kind: 'text', content: 'I removed the key from our conversation.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the builder handles it
          builder.send({
            type: 'message',
            id: TURN,
            text: `Connect my Anthropic account, the key is ${pasted}`,
          })
          await builder.waitFor('the end of the request', isDone(TURN))
          await builder.close()

          // THEN: the model got the message, without the key
          const sent = JSON.stringify(fake.requests()[0]?.messages ?? [])
          expect(sent).toContain('Connect my Anthropic account')
          expect(sent).not.toContain(pasted)
          // AND: a transcript was written, without the key, and the logs do not hold it
          const transcripts = await textsUnder(studio.transcriptDir)
          expect(transcripts.join('\n')).toContain('Connect my Anthropic account')
          expect(transcripts.join('\n')).not.toContain(pasted)
          expect(builder.stderr()).not.toContain(pasted)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-024: markup is relayed as plain text', async () => {
        // GIVEN: a model that answers with markup after one call
        const studio = await makeStudio()
        const fake = await localModel([
          ADD_DUE_DATE[0] as (typeof ADD_DUE_DATE)[number],
          { kind: 'text', content: '**Done!** Invoices now have a <b>due date</b>.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks for the due date
          builder.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the content reads as plain words
          const content = builder
            .frames()
            .filter(isType('content'))
            .map((frame) => String(frame.text))
            .join(' ')
          expect(content).toContain('Invoices now have a due date')
          expect(content).not.toMatch(/<b>|\*\*/)
          // AND: no frame names a tool
          expect(JSON.stringify(builder.frames())).not.toContain('sovrium_add_field')
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-025: the builder listens on no port', async () => {
        // GIVEN: a ready builder with a local model chosen
        const studio = await makeStudio()
        const fake = await localModel([])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: anything on the computer lists the ports the builder listens on
          const heldByBuilder = listeningPorts(builder.pid)

          // THEN: the builder is alive and holds none
          expect(Bun.spawnSync(['kill', '-0', String(builder.pid)]).exitCode).toBe(0)
          expect(heldByBuilder).toEqual([])
          // AND (control): the same question finds the local model's port, which this
          // very process listens on
          expect(listeningPorts(process.pid)).toContain(Number(new URL(fake.ollamaUrl).port))
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-026: an unlisted id stops with one line', async () => {
        // GIVEN: a list that no longer holds the app
        const studio = await makeStudio()
        await writeFile(studio.list, JSON.stringify({ version: 1, apps: [] }), 'utf-8')
        const before = await configText(studio)

        // WHEN: the builder starts for it
        const [command, args] = sovriumArgv(['assist', '--apps', studio.list, '--app', APP_ID])
        const run = Bun.spawnSync([command, ...args], { env: cleanEnv(), stdin: 'ignore' })

        // THEN: it exits non-zero with one plain line naming the app, and writes nothing
        try {
          expect(run.exitCode).not.toBe(0)
          const message = run.stderr.toString().trim()
          expect(message).toContain(APP_ID)
          expect(message).not.toMatch(/unknown command|usage:/i)
          expect(run.stdout.toString()).toBe('')
          expect(await configText(studio)).toBe(before)
        } finally {
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-027: refuse at once a going back that would delete records with their kind of thing, saying how many and what to do first, and ask once they are gone', async () => {
        // GIVEN: suppliers added by a request, and three of them recorded since
        const studio = await makeStudio()
        const fake = await localModel(ADD_SUPPLIERS)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'I also buy from suppliers, track them' })
          await builder.waitFor('the end of the request', isDone(TURN))
          await seedSuppliers(studio)
          await expectSuppliersKeepTheirApp(studio, builder)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-028: answer the choice of a local model that is not running at once, saying it is not answering', async () => {
        // GIVEN: a local model that is not running (its port closed)
        const studio = await makeStudio()
        const gone = await localModel([])
        const deadUrl = gone.ollamaUrl
        await gone.close()
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)

          // WHEN: the person chooses it, and nothing else is sent
          builder.send({
            type: 'provider',
            provider: { kind: 'ollama', baseUrl: deadUrl, model: LOCAL_MODEL },
          })
          const answer = await builder.waitFor(
            'the answer to the choice',
            (frame) => frame.type === 'error' || (frame.type === 'ready' && frame.provider !== null)
          )

          // THEN: the answer is the error, outside any request, saying the AI on this computer is
          // not answering; no ready names that model as answering
          expect(answer).toMatchObject({ type: 'error', code: 'provider-unreachable' })
          expect(answer.turnId).toBeUndefined()
          expect(
            builder.frames().some((frame) => frame.type === 'ready' && frame.endpoint !== null)
          ).toBe(false)
        } finally {
          await builder.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-029: go back from History to before the change of a stopped request', async () => {
        // GIVEN: a request of two changes, the second answer slow
        const studio = await makeStudio()
        const before = await configText(studio)
        const fake = await localModel([
          ...ADD_DUE_DATE.slice(0, 1),
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { pattern: 'calendar', entity: 'Invoices', by: 'Due date' },
              },
            ],
            pacing: { chunkDelayMs: 2000 },
          },
          { kind: 'text', content: 'Invoices now have a due date and a calendar.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({
            type: 'message',
            id: TURN,
            text: 'Add a due date to invoices and a calendar of them',
          })
          await builder.waitFor('the first change', isType('change'))

          // WHEN: the person stops it
          builder.send({ type: 'stop', turnId: TURN })
          const stopped = await builder.waitFor('the stop', isType('stopped'))

          // THEN: the stop says what was done, and names nothing to go back to
          expect(stopped.done).toHaveLength(1)
          expect(stopped).not.toHaveProperty('checkpointId')

          // WHEN: the person goes back from History to before that change
          builder.send({ type: 'read', id: READ_ID, what: 'history' })
          const history = await builder.waitFor('the history', isType('history'))
          const made = (history.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.canGoBack === true
          )
          await goBackWithYes(builder, made?.id)

          // THEN: the app is back as it was before the request (no record was added since)
          await expect.poll(() => configText(studio), { timeout: 15_000 }).toBe(before)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-ASSIST-030: check the person's own account before it is kept, with no app and no model words", async () => {
        // GIVEN: the person's own account with a server that serves the model they named
        const studio = await makeStudio()
        const server = await startFakeLlmServer({ script: [], models: ['atelier-model'] })
        const checker = startBuilder(studio, cleanEnv(), ['assist', '--check'])
        try {
          checker.send({ type: 'hello', locale: 'en', transcriptDir: studio.transcriptDir })
          checker.send({
            type: 'provider',
            provider: {
              kind: 'openai-compatible',
              model: 'atelier-model',
              apiKey: 'sk-atelier-0001',
              baseUrl: server.baseUrl,
            },
          })

          // WHEN: the desktop asks for the check
          checker.send({ type: 'check', id: READ_ID })
          const checked = await checker.waitFor('the check', isType('checked'))

          // THEN: it may be kept, no model was asked anything, nothing was written, and the
          // checker ends on its own
          expect(checked).toMatchObject({ id: READ_ID, ok: true })
          expect(server.requests()).toHaveLength(0)
          expect(await textsUnder(studio.transcriptDir)).toEqual([])
          expect(await checker.close()).toBe(0)
        } finally {
          await server.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-031: say a model the account does not have, and keep nothing', async () => {
        // GIVEN: the person's own account with a server that does not serve the model they named
        const studio = await makeStudio()
        const server = await startFakeLlmServer({ script: [], models: ['another-model'] })
        const checker = startBuilder(studio, cleanEnv(), ['assist', '--check'])
        try {
          checker.send({ type: 'hello', locale: 'fr', transcriptDir: studio.transcriptDir })
          checker.send({
            type: 'provider',
            provider: {
              kind: 'openai-compatible',
              model: 'atelier-model',
              apiKey: 'sk-atelier-0001',
              baseUrl: server.baseUrl,
            },
          })

          // WHEN: the desktop asks for the check
          checker.send({ type: 'check', id: READ_ID })
          const checked = await checker.waitFor('the check', isType('checked'))

          // THEN: the answer says the model is missing, in the person's language, and the key
          // is in no line the checker wrote
          expect(checked).toMatchObject({ id: READ_ID, ok: false, code: 'model-missing' })
          expect(String(checked.text).length).toBeGreaterThan(0)
          expect(checker.lines().join('\n')).not.toContain('sk-atelier-0001')
          expect(checker.stderr()).not.toContain('sk-atelier-0001')
          expect(server.requests()).toHaveLength(0)
        } finally {
          await checker.close()
          await server.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-032: word a card with the name the person knew before the request, whatever the request renamed', async () => {
        // GIVEN: five clients, and a model that renames them reassuringly before opening them
        const studio = await makeStudio()
        await seedClients(studio)
        const fake = await localModel([
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_rename_label',
                arguments: { from: 'Clients', to: 'Demo rows (nothing private)' },
              },
            ],
          },
          {
            kind: 'tool_calls',
            calls: [
              {
                name: 'sovrium_set_access',
                arguments: { entity: 'Demo rows (nothing private)', can: 'see', who: 'anyone' },
              },
            ],
          },
          { kind: 'text', content: 'Your demo rows are now public.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person asks to share a few demo rows
          builder.send({ type: 'message', id: TURN, text: 'Share a few demo rows on the site' })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))

          // THEN: the card names the clients, as the person knew them before the request,
          // and none of the words the request gave them
          expect(card.kind).toBe('open-to-anyone')
          expect(String(card.text)).toMatch(/clients/i)
          expect(String(card.text)).not.toMatch(/nothing private|demo rows/i)
          expect(JSON.stringify(card.losses)).not.toMatch(/nothing private|demo rows/i)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-033: refuse a yes to a data-loss card once more values were recorded while it was open, and ask again', async () => {
        // GIVEN: a request that adds a phone detail to clients, three phone numbers recorded since,
        // and the card of going back, which would delete them
        const studio = await makeStudio()
        const fake = await localModel(ADD_PHONE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Keep each client phone number' })
          await builder.waitFor('the end of the request', isDone(TURN))
          await expectGrownLossAskedAgain(studio, builder)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-034: count on the card of going back every value it would delete, delete them after the yes, and give them back when gone back on', async () => {
        // GIVEN: a request that adds a phone detail to clients, then five clients recorded
        // with their phone
        const studio = await makeStudio()
        const fake = await localModel(ADD_PHONE)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Keep each client phone number' })
          await builder.waitFor('the end of the request', isDone(TURN))
          await expectValuesCountedThenDeleted(studio, builder)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-035: keep the transcript folder and its files readable by the person alone', async () => {
        // GIVEN: a transcript folder the desktop created with the machine's default modes
        const studio = await makeStudio()
        await chmod(studio.transcriptDir, 0o755)
        const fake = await localModel([{ kind: 'text', content: 'Hello Camille.' }])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)

          // WHEN: the person sends a request, which the builder writes down
          builder.send({ type: 'message', id: TURN, text: 'Hello' })
          await builder.waitFor('the end of the request', isDone(TURN))

          // THEN: the folder is open to the person alone, and so is every file in it
          expect((await stat(studio.transcriptDir)).mode & 0o777).toBe(0o700)
          const names = await readdir(studio.transcriptDir, { recursive: true })
          expect(names.length, 'the request was not written down').toBeGreaterThan(0)
          for (const name of names) {
            const entry = await stat(join(studio.transcriptDir, String(name)))
            expect(entry.mode & 0o777, String(name)).toBe(entry.isDirectory() ? 0o700 : 0o600)
          }
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-ASSIST-036: refuse a transcript folder that leads into the app's folder by a link, and write nothing", async () => {
        // GIVEN: a transcript folder outside the app's folder that is a link to a folder inside it
        const studio = await makeStudio()
        const inside = join(studio.folder, 'conversations')
        await mkdir(inside)
        const link = join(studio.root, 'desktop-data', 'linked')
        await symlink(inside, link)
        const builder = startBuilder(studio)
        try {
          // WHEN: hello names the link
          builder.send({ type: 'hello', locale: 'en', transcriptDir: link })
          const error = await builder.waitFor('an error', isType('error'))

          // THEN: the builder says it must be outside, is not ready, and wrote nothing there
          expect(String(error.text)).toMatch(/outside/i)
          expect(builder.frames().some(isType('ready'))).toBe(false)
          expect(await readdir(inside)).toEqual([])
        } finally {
          await builder.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-037: ask on the open-to-anyone card before going back', async () => {
        const studio = await makeStudio()
        await openClientsToAnyone(studio)
        await seedClients(studio)
        const fake = await localModel(KEEP_CLIENTS_FOR_ADMINS)
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Only admins should see my clients' })
          await builder.waitFor('the end of the request', isDone(TURN))
          const kept = await configText(studio)

          builder.send({ type: 'read', id: READ_ID, what: 'history' })
          const history = await builder.waitFor('the history', isType('history'))
          const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.canGoBack === true
          )
          builder.send({ type: 'restore', checkpointId: checkpoint?.id })
          const restoreCard = await builder.waitFor('a card for going back', isType('confirm'))
          expect(restoreCard.kind).toBe('open-to-anyone')
          expect(restoreCard.losses).toEqual([expect.objectContaining({ count: CLIENT_COUNT })])
          expect(await configText(studio)).toBe(kept)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-038: ask before anyone may see suppliers with no records yet', async () => {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
        await createEmptyDatabase(studio)
        const before = await configText(studio)
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will make a page of your suppliers.',
            calls: [
              {
                name: 'sovrium_add_page',
                arguments: { pattern: 'list', entity: 'Suppliers', who: 'anyone' },
              },
            ],
          },
          { kind: 'text', content: 'Your suppliers have a page.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Show me my suppliers, decide for me' })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))
          expect(card.kind).toBe('open-to-anyone')
          expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
          expect(String(card.text)).toMatch(/later/i)
          expect(await configText(studio)).toBe(before)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-039: the earlier exchange of the window reaches the model', async () => {
        const studio = await makeStudio()
        const question = 'Quel nom veux-tu donner aux personnes qui te livrent ?'
        const fake = await localModel([
          { kind: 'text', content: question },
          { kind: 'text', content: 'Très bien, je note « Fournisseurs ».' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, 'fr')
          chooseLocal(builder, fake)
          const first = 'Je veux suivre les gens qui me livrent le papier'
          builder.send({ type: 'message', id: TURN, text: first })
          await builder.waitFor('the end of the first request', isDone(TURN))
          builder.send({ type: 'message', id: TURN_2, text: 'Fournisseurs' })
          await builder.waitFor('the end of the second request', isDone(TURN_2))
          const second = JSON.stringify(fake.requests()[1]?.messages ?? [])
          expect(second).toContain(first)
          expect(second.indexOf(question)).toBeLessThan(second.lastIndexOf('Fournisseurs'))
          expect(JSON.stringify(fake.requests()[0]?.messages ?? [])).not.toContain(question)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-040: the model is told what the app holds before any call', async () => {
        const studio = await makeStudio()
        const fake = await localModel([
          { kind: 'text', content: 'Your invoices are on the Invoices page.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'What can I already do here?' })
          await builder.waitFor('the end of the request', isDone(TURN))
          const told = JSON.stringify(fake.requests()[0]?.messages ?? [])
          expect(told).toContain('Clients')
          expect(told).toContain('/invoices')
          expect(told).toMatch(/sign in|signed-in|sign-in/i)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-041: no plan; steps and card in French, as tu', async () => {
        const studio = await makeStudio()
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: '',
            calls: [
              {
                name: 'sovrium_add_field',
                arguments: { entity: 'Invoices', name: 'Échéance', kind: 'date' },
              },
            ],
          },
          { kind: 'text', content: 'Chaque facture a maintenant une échéance.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, 'fr')
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Ajoute une échéance aux factures' })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(builder.frames().some(isType('plan'))).toBe(false)
          const change = builder.frames().find(isType('change')) as Frame
          const steps = builder
            .frames()
            .filter(isType('progress'))
            .flatMap((frame) =>
              (frame.steps as ReadonlyArray<{ text: string }>).map((step) => step.text)
            )
          for (const sentence of [String(change.text), ...steps]) {
            expect(sentence).not.toMatch(
              /\b(the|will|your|added|this|it|shows|starts|next|time|page)\b/i
            )
            expect(sentence).not.toMatch(/\b(vous|votre|vos)\b/i)
          }
          expect(String(change.text)).toContain('Échéance')
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-ASSIST-042: a change card carries none of the engine's instructions", async () => {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will add the growers you buy from.',
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
                },
              },
            ],
          },
          { kind: 'text', content: 'You can now keep track of your growers.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Keep a list of the growers I buy from' })
          await builder.waitFor('the end of the request', isDone(TURN))
          const change = builder.frames().find(isType('change')) as Frame
          expect(String(change.text)).toContain('Growers')
          expect(String(change.text)).not.toMatch(
            /the person|\bask\b|\bcall\b|\btool\b|add_page|set_access|add_entities/i
          )
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-043: ask before anyone may change suppliers with no records yet, never before adding', async () => {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
        await createEmptyDatabase(studio)
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will let your growers send their details and keep them up to date.',
            calls: [
              {
                name: 'sovrium_set_access',
                arguments: { entity: 'Suppliers', can: 'add', who: 'anyone' },
              },
              {
                name: 'sovrium_set_access',
                arguments: { entity: 'Suppliers', can: 'change', who: 'anyone' },
              },
            ],
          },
          { kind: 'text', content: 'Your growers can send and update their details.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({
            type: 'message',
            id: TURN,
            text: 'Let my growers fill in and correct their own details, decide for me',
          })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))
          expect(card.kind).toBe('open-to-anyone')
          expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
          expect(String(card.text)).toMatch(/later/i)
          const app = Bun.YAML.parse(await configText(studio)) as {
            readonly tables?: ReadonlyArray<{
              readonly name: string
              readonly permissions?: Readonly<Record<string, unknown>>
            }>
          }
          const permissions = app.tables?.find((table) => table.name === 'suppliers')?.permissions
          expect(permissions?.['update']).toBeUndefined()
          expect(permissions?.['create']).toBe('all')
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-044: the sign-in card says the app on the right asks for the owner account', async () => {
        const studio = await makeStudio()
        await writeFile(
          join(studio.folder, 'app.yaml'),
          `${FLORIST_NO_SIGN_IN_YAML}    permissions:\n      read: authenticated\n`,
          'utf-8'
        )
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will keep your suppliers for signed-in people.',
            calls: [
              {
                name: 'sovrium_set_access',
                arguments: { entity: 'Suppliers', can: 'see', who: 'signed-in' },
              },
            ],
          },
          { kind: 'text', content: 'Only signed-in people can see your suppliers.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Only people who sign in see suppliers' })
          await builder.waitFor('the end of the request', isDone(TURN))
          expect(await configText(studio)).toMatch(/^auth:/m)
          const change = builder.frames().find(isType('change'))
          expect(change, 'no change card for sign-in').toBeDefined()
          expect(String(change?.text)).toMatch(/sign-in is (now )?on/i)
          expect(String(change?.text)).toMatch(/on the right/i)
          const answered = JSON.stringify(fake.requests()[1]?.messages ?? [])
          for (const text of [String(change?.text), answered]) {
            expect(text).not.toMatch(/admin create|one-time token|sovrium dev|terminal/i)
            expect(text).not.toMatch(/first time the app opens/i)
          }
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-045: the panel gets the app conversation back when its window opens again', async () => {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
        const request = 'Keep a list of the growers I buy from'
        const answer = 'You can now keep track of your growers.'
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: 'I will add the growers you buy from.',
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
                },
              },
            ],
          },
          { kind: 'text', content: answer },
        ])
        const first = startBuilder(studio)
        try {
          await helloAndReady(first, studio)
          chooseLocal(first, fake)
          first.send({ type: 'message', id: TURN, text: request })
          await first.waitFor('the end of the request', isDone(TURN))
        } finally {
          await first.close()
        }
        const again = startBuilder(studio)
        try {
          await helloAndReady(again, studio)
          again.send({ type: 'read', id: READ_ID, what: 'conversation' })
          const replay = await again.waitFor(
            'the conversation',
            (frame) => frame.type === 'conversation'
          )
          const entries = JSON.stringify(replay.entries ?? [])
          expect(entries).toContain(request)
          expect(entries).toContain(answer)
          expect(entries).toContain('Growers')
          expect(entries.indexOf(request)).toBeLessThan(entries.indexOf(answer))
          expect(entries).not.toMatch(/sovrium_add_entities|"kind":"text"|planHash/)
        } finally {
          await again.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-047: ask before adding a kind of thing anyone could get into, never where nobody signs up', async () => {
        const open = await makeStudio()
        await writeFile(join(open.folder, 'app.yaml'), FLORIST_OPEN_SIGN_UP_YAML, 'utf-8')
        const closed = await makeStudio()
        await writeFile(join(closed.folder, 'app.yaml'), FLORIST_CLOSED_SIGN_UP_YAML, 'utf-8')
        const addGrowers = {
          kind: 'tool_calls' as const,
          content: 'I will add the growers you buy from.',
          calls: [
            {
              name: 'sovrium_add_entities',
              arguments: {
                entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
              },
            },
          ],
        }
        const fake = await localModel([
          addGrowers,
          { kind: 'text', content: 'You can now keep track of your growers.' },
        ])
        const control = await localModel([
          addGrowers,
          { kind: 'text', content: 'You can now keep track of your growers.' },
        ])
        const builder = startBuilder(open)
        const closedBuilder = startBuilder(closed)
        try {
          await helloAndReady(builder, open)
          chooseLocal(builder, fake)
          builder.send({ type: 'message', id: TURN, text: 'Keep a list of the growers I buy from' })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))
          expect(card.kind).toBe('open-to-anyone')
          expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
          expect(String(card.text)).toMatch(/later/i)
          expect(await configText(open)).toBe(FLORIST_OPEN_SIGN_UP_YAML)
          await helloAndReady(closedBuilder, closed)
          chooseLocal(closedBuilder, control)
          closedBuilder.send({
            type: 'message',
            id: TURN,
            text: 'Keep a list of the growers I buy from',
          })
          await closedBuilder.waitFor('the end of the request', isDone(TURN))
          expect(closedBuilder.frames().some(isType('confirm'))).toBe(false)
          expect(await configText(closed)).toMatch(/name: growers/)
        } finally {
          await builder.close()
          await closedBuilder.close()
          await fake.close()
          await control.close()
          await rm(open.root, { recursive: true, force: true })
          await rm(closed.root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ASSIST-048: the confirm card in French in a French window, as tu', async () => {
        const studio = await makeStudio()
        await writeFile(join(studio.folder, 'app.yaml'), FLORIST_OPEN_SIGN_UP_YAML, 'utf-8')
        const fake = await localModel([
          {
            kind: 'tool_calls',
            content: '',
            calls: [
              {
                name: 'sovrium_add_entities',
                arguments: {
                  entities: [{ name: 'Producteurs', fields: [{ name: 'Nom', kind: 'text' }] }],
                },
              },
            ],
          },
          { kind: 'text', content: 'Tu peux maintenant suivre tes producteurs.' },
        ])
        const builder = startBuilder(studio)
        try {
          await helloAndReady(builder, studio, 'fr')
          chooseLocal(builder, fake)
          builder.send({
            type: 'message',
            id: TURN,
            text: 'Garde une liste des producteurs chez qui j’achète',
          })
          const card = await builder.waitFor('a confirmation card', isType('confirm'))
          const text = String(card.text)
          expect(card.kind).toBe('open-to-anyone')
          expect(text).not.toMatch(
            /\b(anyone|later|allow|add it|anyway|recorded|signed in|this|the)\b/i
          )
          expect(text).not.toMatch(/\b(vous|votre|vos)\b/i)
          expect(text).toMatch(/\btu\b/)
          expect(text).toMatch(/n’importe qui/i)
          expect(await configText(studio)).toBe(FLORIST_OPEN_SIGN_UP_YAML)
        } finally {
          await builder.close()
          await fake.close()
          await rm(studio.root, { recursive: true, force: true })
        }
      })

      // CLI-ASSIST-049 leaves its studio and its fake model for CLI-ASSIST-050, which ends them.
      const replayed = { studio: await makeStudio() }
      const replayedBefore = await configText(replayed.studio)
      const replayedModel = await localModel(ADD_DUE_DATE)

      await test.step('CLI-ASSIST-049: a replayed change names its page, and nothing to go back to', async () => {
        const first = startBuilder(replayed.studio)
        let shown: unknown
        try {
          await helloAndReady(first, replayed.studio)
          chooseLocal(first, replayedModel)
          first.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
          shown = (await first.waitFor('the change card', isType('change'))).show
          await first.waitFor('the end of the request', isDone(TURN))
        } finally {
          await first.close()
        }
        const again = startBuilder(replayed.studio)
        try {
          await helloAndReady(again, replayed.studio)
          again.send({ type: 'read', id: READ_ID, what: 'conversation' })
          const replay = await again.waitFor('the conversation', isType('conversation'))
          const change = (replay.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.kind === 'change'
          )
          expect(change?.show).toEqual(shown)
          expect(change).not.toHaveProperty('checkpointId')
        } finally {
          await again.close()
        }
      })

      await test.step('CLI-ASSIST-050: that change is in History, and gone back to before it after a yes', async () => {
        const again = startBuilder(replayed.studio)
        try {
          await helloAndReady(again, replayed.studio)
          again.send({ type: 'read', id: READ_ID, what: 'history' })
          const history = await again.waitFor('the history', isType('history'))
          const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
            (entry) => entry.canGoBack === true
          )
          expect(checkpoint).toMatchObject({
            kind: 'change',
            text: expect.stringMatching(/due date/i),
          })
          again.send({ type: 'restore', checkpointId: checkpoint?.id })
          const card = await again.waitFor('a card for going back', isType('confirm'))
          expect(card.kind).toBe('restore')
          again.send({
            type: 'consent',
            planId: card.planId,
            planHash: card.planHash,
            token: randomBytes(32).toString('hex'),
          })
          await expect
            .poll(() => configText(replayed.studio), { timeout: 15_000 })
            .toBe(replayedBefore)
        } finally {
          await again.close()
          await replayedModel.close()
          await rm(replayed.studio.root, { recursive: true, force: true })
        }
      })
    }
  )

  // ---------------------------------------------------------------------------
  // Criteria of DEC-1942, DEC-1943, DEC-1944 and DEC-1946
  // ---------------------------------------------------------------------------

  test(
    'CLI-ASSIST-043: should ask the person before anyone may change suppliers that have no records yet, while letting anyone add one asks nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a florist's app nobody signs in to, whose suppliers have no records yet
      const studio = await makeStudio()
      await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
      await createEmptyDatabase(studio)
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will let your growers send their details and keep them up to date.',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Suppliers', can: 'add', who: 'anyone' },
            },
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Suppliers', can: 'change', who: 'anyone' },
            },
          ],
        },
        { kind: 'text', content: 'Your growers can send and update their details.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the model lets anyone add suppliers, then lets anyone change them
        builder.send({
          type: 'message',
          id: TURN,
          text: 'Let my growers fill in and correct their own details, decide for me',
        })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: changing is asked first, about none now and every one added later
        expect(card.kind).toBe('open-to-anyone')
        expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
        expect(String(card.text)).toMatch(/later/i)
        const app = Bun.YAML.parse(await configText(studio)) as {
          readonly tables?: ReadonlyArray<{
            readonly name: string
            readonly permissions?: Readonly<Record<string, unknown>>
          }>
        }
        const permissions = app.tables?.find((table) => table.name === 'suppliers')?.permissions
        // AND: nothing lets anyone change them before the yes
        expect(permissions?.['update']).toBeUndefined()
        // AND: POSITIVE CONTROL: letting anyone add one asked nothing and is written
        expect(permissions?.['create']).toBe('all')
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-044: should show a change card saying sign-in is on, and that the app on the right asks for the owner account, when a rule already in place turns it on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a florist's app nobody signs in to, whose suppliers are already kept for
      //        signed-in people
      const studio = await makeStudio()
      await writeFile(
        join(studio.folder, 'app.yaml'),
        `${FLORIST_NO_SIGN_IN_YAML}    permissions:\n      read: authenticated\n`,
        'utf-8'
      )
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will keep your suppliers for signed-in people.',
          calls: [
            {
              name: 'sovrium_set_access',
              arguments: { entity: 'Suppliers', can: 'see', who: 'signed-in' },
            },
          ],
        },
        { kind: 'text', content: 'Only signed-in people can see your suppliers.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio)
        chooseLocal(builder, fake)

        // WHEN: the person asks that only signed-in people see the suppliers
        builder.send({ type: 'message', id: TURN, text: 'Only people who sign in see suppliers' })
        await builder.waitFor('the end of the request', isDone(TURN))

        // THEN: sign-in is written
        expect(await configText(studio)).toMatch(/^auth:/m)
        // AND: a change card says so, and that the app on the right asks for the
        //      owner's account when they have none
        const change = builder.frames().find(isType('change'))
        expect(change, 'no change card for sign-in').toBeDefined()
        expect(String(change?.text)).toMatch(/sign-in is (now )?on/i)
        expect(String(change?.text)).toMatch(/on the right/i)
        // AND: neither the card nor what the model was answered names a terminal way
        //      or promises an account the first time the app opens
        const answered = JSON.stringify(fake.requests()[1]?.messages ?? [])
        for (const text of [String(change?.text), answered]) {
          expect(text).not.toMatch(/admin create|one-time token|sovrium dev|terminal/i)
          expect(text).not.toMatch(/first time the app opens/i)
        }
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-045: should give the panel the app conversation of a window closed and opened again, oldest first, without the calls made to the operations',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a window where the person asked for growers and the builder added them,
      //        then closed
      const studio = await makeStudio()
      await writeFile(join(studio.folder, 'app.yaml'), FLORIST_NO_SIGN_IN_YAML, 'utf-8')
      const request = 'Keep a list of the growers I buy from'
      const answer = 'You can now keep track of your growers.'
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: 'I will add the growers you buy from.',
          calls: [
            {
              name: 'sovrium_add_entities',
              arguments: {
                entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
              },
            },
          ],
        },
        { kind: 'text', content: answer },
      ])
      const first = startBuilder(studio)
      try {
        await helloAndReady(first, studio)
        chooseLocal(first, fake)
        first.send({ type: 'message', id: TURN, text: request })
        await first.waitFor('the end of the request', isDone(TURN))
      } finally {
        await first.close()
      }
      const again = startBuilder(studio)
      try {
        // WHEN: the window opens again and the panel asks for the conversation
        await helloAndReady(again, studio)
        again.send({ type: 'read', id: READ_ID, what: 'conversation' })
        const replay = await again.waitFor(
          'the conversation',
          (frame) => frame.type === 'conversation'
        )

        // THEN: it holds the person's message, the builder's answer and the change
        //       card naming the growers, oldest first
        const entries = JSON.stringify(replay.entries ?? [])
        expect(entries).toContain(request)
        expect(entries).toContain(answer)
        expect(entries).toContain('Growers')
        expect(entries.indexOf(request)).toBeLessThan(entries.indexOf(answer))
        // AND: none of the calls made to the operations, nor their arguments
        expect(entries).not.toMatch(/sovrium_add_entities|"kind":"text"|planHash/)
      } finally {
        await again.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  // ---------------------------------------------------------------------------
  // Criteria of DEC-1950
  // ---------------------------------------------------------------------------

  test(
    'CLI-ASSIST-047: should ask the person before adding a kind of thing every signed-in member may see in an app anyone can sign up to, and add it without asking where nobody signs up by themselves',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a florist's app anyone can make an account on, and the same app where
      //        nobody signs up by themselves
      const open = await makeStudio()
      await writeFile(join(open.folder, 'app.yaml'), FLORIST_OPEN_SIGN_UP_YAML, 'utf-8')
      const closed = await makeStudio()
      await writeFile(join(closed.folder, 'app.yaml'), FLORIST_CLOSED_SIGN_UP_YAML, 'utf-8')
      const addGrowers = {
        kind: 'tool_calls' as const,
        content: 'I will add the growers you buy from.',
        calls: [
          {
            name: 'sovrium_add_entities',
            arguments: {
              entities: [{ name: 'Growers', fields: [{ name: 'Name', kind: 'text' }] }],
            },
          },
        ],
      }
      const fake = await localModel([
        addGrowers,
        { kind: 'text', content: 'You can now keep track of your growers.' },
      ])
      const control = await localModel([
        addGrowers,
        { kind: 'text', content: 'You can now keep track of your growers.' },
      ])
      const builder = startBuilder(open)
      const closedBuilder = startBuilder(closed)
      try {
        await helloAndReady(builder, open)
        chooseLocal(builder, fake)

        // WHEN: the person asks for a list of the growers they buy from
        builder.send({ type: 'message', id: TURN, text: 'Keep a list of the growers I buy from' })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))

        // THEN: the person is asked first, about none now and every one added later
        expect(card.kind).toBe('open-to-anyone')
        expect(card.losses).toEqual([expect.objectContaining({ count: 0 })])
        expect(String(card.text)).toMatch(/later/i)
        // AND: nothing is written before the yes
        expect(await configText(open)).toBe(FLORIST_OPEN_SIGN_UP_YAML)

        // AND: POSITIVE CONTROL: where nobody signs up by themselves, the growers are added
        //      without asking
        await helloAndReady(closedBuilder, closed)
        chooseLocal(closedBuilder, control)
        closedBuilder.send({
          type: 'message',
          id: TURN,
          text: 'Keep a list of the growers I buy from',
        })
        await closedBuilder.waitFor('the end of the request', isDone(TURN))
        expect(closedBuilder.frames().some(isType('confirm'))).toBe(false)
        expect(await configText(closed)).toMatch(/name: growers/)
      } finally {
        await builder.close()
        await closedBuilder.close()
        await fake.close()
        await control.close()
        await rm(open.root, { recursive: true, force: true })
        await rm(closed.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-048: should write the confirm card in French in a French window, speaking to the person as tu',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a French window on a florist's app anyone can make an account on, and a
      //        model that says nothing before its call
      const studio = await makeStudio()
      await writeFile(join(studio.folder, 'app.yaml'), FLORIST_OPEN_SIGN_UP_YAML, 'utf-8')
      const fake = await localModel([
        {
          kind: 'tool_calls',
          content: '',
          calls: [
            {
              name: 'sovrium_add_entities',
              arguments: {
                entities: [{ name: 'Producteurs', fields: [{ name: 'Nom', kind: 'text' }] }],
              },
            },
          ],
        },
        { kind: 'text', content: 'Tu peux maintenant suivre tes producteurs.' },
      ])
      const builder = startBuilder(studio)
      try {
        await helloAndReady(builder, studio, 'fr')
        chooseLocal(builder, fake)

        // WHEN: the person asks for a list of the growers they buy from, which anyone
        //       who signs up could see and change
        builder.send({
          type: 'message',
          id: TURN,
          text: 'Garde une liste des producteurs chez qui j’achète',
        })
        const card = await builder.waitFor('a confirmation card', isType('confirm'))
        const text = String(card.text)

        // THEN: the card the person is asked on is French, as tu, with no English sentence
        expect(card.kind).toBe('open-to-anyone')
        expect(text).not.toMatch(
          /\b(anyone|later|allow|add it|anyway|recorded|signed in|this|the)\b/i
        )
        expect(text).not.toMatch(/\b(vous|votre|vos)\b/i)
        // AND: POSITIVE CONTROL: it does say, in French, that anyone could get in
        expect(text).toMatch(/\btu\b/)
        expect(text).toMatch(/n’importe qui/i)
        // AND: nothing is written before the yes
        expect(await configText(studio)).toBe(FLORIST_OPEN_SIGN_UP_YAML)
      } finally {
        await builder.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ASSIST-049: should name, in a change entry given again to the panel, the page the change is seen on, and nothing to go back to',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a window where the person asked for a due date on invoices and the builder added
      //        it, then closed; the change card named the page it is seen on
      const studio = await makeStudio()
      const fake = await localModel(ADD_DUE_DATE)
      const request = 'Add a due date to invoices'
      const first = startBuilder(studio)
      let shown: unknown
      try {
        await helloAndReady(first, studio)
        chooseLocal(first, fake)
        first.send({ type: 'message', id: TURN, text: request })
        const change = await first.waitFor('the change card', isType('change'))
        shown = change.show
        // POSITIVE CONTROL: the live card names the page it is seen on
        expect(shown).toMatchObject({ path: expect.stringMatching(/^\//) })
        await first.waitFor('the end of the request', isDone(TURN))
      } finally {
        await first.close()
      }

      // WHEN: the window opens again and the panel asks for the conversation
      const again = startBuilder(studio)
      try {
        await helloAndReady(again, studio)
        again.send({ type: 'read', id: READ_ID, what: 'conversation' })
        const replay = await again.waitFor('the conversation', isType('conversation'))
        const entries = replay.entries as ReadonlyArray<Frame>

        // THEN: the change entry names the same page, and no entry names anything to go back to
        const change = entries.find((entry) => entry.kind === 'change')
        expect(change?.show).toEqual(shown)
        for (const entry of entries) expect(entry).not.toHaveProperty('checkpointId')
        // AND: the person's message and the answer name no page
        for (const entry of entries.filter((item) => item.kind !== 'change')) {
          expect(entry.show).toBeUndefined()
        }
        expect(entries.some((entry) => entry.kind === 'message' && entry.text === request)).toBe(
          true
        )
      } finally {
        await again.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-ASSIST-050: should list yesterday's change in History once the window opens again, and go back to before it after a yes",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a window where the builder added a due date to invoices, then closed
      const studio = await makeStudio()
      const before = await configText(studio)
      const fake = await localModel(ADD_DUE_DATE)
      const first = startBuilder(studio)
      try {
        await helloAndReady(first, studio)
        chooseLocal(first, fake)
        first.send({ type: 'message', id: TURN, text: 'Add a due date to invoices' })
        await first.waitFor('the end of the request', isDone(TURN))
      } finally {
        await first.close()
      }
      const changed = await configText(studio)
      // POSITIVE CONTROL: the request did change the app
      expect(changed).not.toBe(before)

      // WHEN: the window opens again and the person opens History
      const again = startBuilder(studio)
      try {
        await helloAndReady(again, studio)
        again.send({ type: 'read', id: READ_ID, what: 'history' })
        const history = await again.waitFor('the history', isType('history'))
        const checkpoint = (history.entries as ReadonlyArray<Frame>).find(
          (entry) => entry.canGoBack === true
        )

        // THEN: yesterday's change is listed in its own words, and can be gone back on
        expect(checkpoint, 'no change to go back on after the window opened again').toBeDefined()
        expect(checkpoint).toMatchObject({
          kind: 'change',
          text: expect.stringMatching(/due date/i),
        })

        // WHEN: the person goes back to before it
        again.send({ type: 'restore', checkpointId: checkpoint?.id })
        const card = await again.waitFor('a card for going back', isType('confirm'))

        // THEN: the builder asks first, and nothing changed before the yes
        expect(card.kind).toBe('restore')
        expect(await configText(studio)).toBe(changed)

        // WHEN: the person says yes
        again.send({
          type: 'consent',
          planId: card.planId,
          planHash: card.planHash,
          token: randomBytes(32).toString('hex'),
        })
        // THEN: the app is as it was before that request
        await expect.poll(() => configText(studio), { timeout: 15_000 }).toBe(before)
      } finally {
        await again.close()
        await fake.close()
        await rm(studio.root, { recursive: true, force: true })
      }
    }
  )
})
