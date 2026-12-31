/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for one `sovrium mcp` serving every app in "Your apps"
 *
 * Source: docs/user-stories/as-developer/cli/commands/mcp-several-apps.md
 * US: US-CLI-COMMANDS-MCP-SEVERAL-APPS
 * The person's side (Connect, the consent, Disconnect):
 * docs/user-stories/as-business-owner/desktop/connect-ai-client.md
 *
 * The person's AI tool holds ONE Sovrium entry, `sovrium mcp --apps <list>`, and
 * that one process reaches every app the desktop app lists. The hard bound is
 * isolation: a change asked for one app lands in that app's folder and nowhere
 * else, an app not in the list is out of reach, and two apps with the same name
 * are told apart. Every app below therefore holds the SAME `clients` table, so
 * a change routed to the wrong app would succeed there instead of failing: the
 * specs read which file changed, never only what the answer said.
 *
 * The one-project form (`--project`) is proved by its own files (`mcp.spec.ts`,
 * `mcp-config-write.spec.ts`, `op.spec.ts`).
 *
 * Every fixture decodes clean with `sovrium validate`.
 */

test.use({ serverMode: 'inprocess' })

/** The operations, as this form names them: never after an app. */
const OPERATIONS = [
  'add_entities',
  'add_field',
  'set_access',
  'add_page',
  'rename_label',
  'where_is',
] as const

/** The bytes each served operation may spend on average (DEC-1918). */
const OPERATION_ALLOWANCE = 1024

/** The two operations served after the first six (DEC-1918). */
const ANSWER_OPERATIONS = ['add_automation', 'add_summary'] as const

/** The operation the glossary register adds after the eight (DEC-1929, DEC-1954). */
const MEMORY_OPERATIONS = ['remember'] as const

/** The operations that change or remove what the app has, served beside the nine (DEC-1966). */
const CHANGE_OPERATIONS = ['change', 'remove'] as const

/** Every operation served: the six, the two after them, `remember`, then `change` and `remove`. */
const SERVED_OPERATIONS = [
  ...OPERATIONS,
  ...ANSWER_OPERATIONS,
  ...MEMORY_OPERATIONS,
  ...CHANGE_OPERATIONS,
] as const

/** The several-apps list's budget: the operations' allowance, plus one for `app` and `sovrium_apps`. */
const TOOL_LIST_BUDGET = OPERATION_ALLOWANCE * SERVED_OPERATIONS.length + OPERATION_ALLOWANCE

// ---------------------------------------------------------------------------
// Fixtures: three small businesses, each with the same `clients` table
// ---------------------------------------------------------------------------

interface AppFixture {
  /** The configuration `name`. */
  readonly name: string
  /** The business name the person reads. */
  readonly displayName: string
  /** One line of the person's own, so a file can be told apart from its twin. */
  readonly comment: string
}

const ATELIER: AppFixture = {
  name: 'atelier',
  displayName: 'Atelier Lune',
  comment: "Atelier Lune: the studio's clients, by company.",
}
const BAKERY: AppFixture = {
  name: 'bakery',
  displayName: 'Boulangerie Martin',
  comment: "Boulangerie Martin: the bakery's customers and their standing orders.",
}
const GARAGE: AppFixture = {
  name: 'garage',
  displayName: 'Garage Dupont',
  comment: "Garage Dupont: the garage's customers, for the yearly service reminder.",
}

const appYaml = (app: AppFixture): string => `# ${app.comment}
name: ${app.name}
displayName: ${app.displayName}
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
`

/** One entry of the list file the desktop app keeps. */
interface ListedApp {
  readonly id: string
  readonly folder: string
  readonly name: string
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A scratch root holding the apps' folders and the list file. */
async function makeRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'sovrium-mcp-apps-'))
}

/** An app folder named `folderName` under `root`, holding `app.yaml`. */
async function makeApp(root: string, folderName: string, app: AppFixture): Promise<string> {
  const folder = join(root, folderName)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'app.yaml'), appYaml(app), 'utf-8')
  return folder
}

/** Write the list file the desktop app keeps, and answer its path. */
async function writeList(root: string, apps: readonly ListedApp[]): Promise<string> {
  const path = join(root, 'apps.json')
  await writeFile(path, JSON.stringify({ version: 1, apps }, undefined, 2), 'utf-8')
  return path
}

const configOf = (folder: string): string => join(folder, 'app.yaml')

const sha256Of = async (path: string): Promise<string> =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')

/** The digest of every app's config, keyed by folder, to prove which ones moved. */
async function digests(folders: readonly string[]): Promise<Record<string, string>> {
  const entries = await Promise.all(
    folders.map(async (folder) => [folder, await sha256Of(configOf(folder))] as const)
  )
  return Object.fromEntries(entries)
}

/** Whether `path` exists. */
async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** The snapshot folders in an app's history, or none when it has no history. */
async function historyOf(folder: string): Promise<readonly string[]> {
  return readdir(join(folder, '.sovrium', 'history')).catch(() => [])
}

function callTool(id: number, name: string, args: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }
}

const LIST_TOOLS = { jsonrpc: '2.0', id: 2, method: 'tools/list' } as const

/** The tool descriptors of the `tools/list` response carrying `id`. */
function toolsOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): ReadonlyArray<Record<string, unknown>> {
  const result = findJsonRpcResponse(messages, id)?.result as
    { readonly tools?: ReadonlyArray<Record<string, unknown>> } | undefined
  return result?.tools ?? []
}

/** The most bytes one answer of the stdio MCP may hold (see `mcp.spec.ts`). */
const APPS_ANSWER_CEILING_BYTES = 4096

/** What a part of an answer that is not whole says about the rest. */
interface PartialNote {
  readonly total?: number
  readonly next?: Record<string, unknown>
  readonly how?: string
}

/** An operation's result object, as the tool result carries it. */
interface OpResult {
  readonly status?: string
  readonly reason?: string
  readonly summary?: string
  readonly suggestions?: readonly string[]
  readonly apps?: ReadonlyArray<Record<string, unknown>>
}

/** The `result` of a `tools/call` response, asserting it was not a protocol error. */
function toolResultOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): { readonly isError?: boolean; readonly payload: OpResult; readonly text: string } {
  const response = findJsonRpcResponse(messages, id)
  expect(response, `no JSON-RPC response for id=${String(id)}`).toBeDefined()
  expect(response?.error, `id=${String(id)} answered a protocol error`).toBeUndefined()
  const result = response?.result as
    | { readonly isError?: boolean; readonly content?: ReadonlyArray<{ readonly text?: string }> }
    | undefined
  const text = result?.content?.[0]?.text
  expect(text, `tools/call id=${String(id)} returned no text content`).toBeDefined()
  return {
    isError: result?.isError,
    payload: JSON.parse(text as string) as OpResult,
    text: text as string,
  }
}

/** `sovrium_add_field` adding a phone number to the clients, in the app named by `app`. */
const addPhone = (id: number, app?: string) =>
  callTool(id, 'sovrium_add_field', {
    ...(app === undefined ? {} : { app }),
    entity: 'Clients',
    name: 'Phone',
    kind: 'phone',
  })

/** One session of `sovrium mcp --apps <list>` with the write opt-in. */
async function appsSession(
  list: string,
  send: ReadonlyArray<Record<string, unknown>>,
  options: { readonly write?: boolean; readonly cwd?: string } = {}
) {
  return runMcpStdioSession({
    args: ['--apps', list],
    env: options.write === false ? {} : { MCP_CONFIG_WRITE: '1' },
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    send: [legacyInitializeRequest(1), ...send],
  })
}

/**
 * A session kept open, so the list file can move between two calls.
 *
 * `runMcpStdioSession` writes every message and closes stdin at once; a list
 * that changes under a RUNNING server needs a pipe that stays open between the
 * calls. Each `request` writes one line and waits for the answer carrying its id.
 */
async function openLiveSession(list: string) {
  const [command, args] = sovriumArgv(['mcp', '--apps', list])
  const child = Bun.spawn([command, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, MCP_CONFIG_WRITE: '1' } as Record<string, string>,
  })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  const received: Array<Record<string, unknown>> = []
  let buffer = ''

  async function readUntil(id: number): Promise<Record<string, unknown>> {
    const deadline = Date.now() + 30_000
    for (;;) {
      const found = received.find((message) => message.id === id)
      if (found !== undefined) return found
      if (Date.now() > deadline) throw new Error(`no answer for id=${String(id)}`)
      const chunk = await reader.read()
      if (chunk.done) throw new Error(`stdout closed before id=${String(id)} was answered`)
      buffer += decoder.decode(chunk.value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line.trim() !== '') received.push(JSON.parse(line) as Record<string, unknown>)
      }
    }
  }

  return {
    received,
    async request(message: Record<string, unknown>): Promise<Record<string, unknown>> {
      child.stdin.write(`${JSON.stringify(message)}\n`)
      return readUntil(message.id as number)
    },
    async close(): Promise<void> {
      await child.stdin.end()
      await child.exited
    },
  }
}

test.describe('US-CLI-COMMANDS-MCP-SEVERAL-APPS: one sovrium mcp serves every app in Your apps', () => {
  // ============================================================================
  // The tool list: names that do not multiply, within the budget
  // ============================================================================

  test(
    'CLI-MCP-APPS-001: should list sovrium_apps and every operation once, named after no app, the same bytes for one app or three, within the per-operation allowance',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three businesses in "Your apps", and a second list holding only one of them
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const three = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const oneRoot = await makeRoot()
        const one = await writeList(oneRoot, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
        ])

        // WHEN: A client lists the tools of each
        const withThree = await appsSession(three, [LIST_TOOLS])
        const withOne = await appsSession(one, [LIST_TOOLS])
        await rm(oneRoot, { recursive: true, force: true })
        const tools = toolsOf(withThree.messages, 2)
        const names = tools.map((tool) => String(tool.name))

        // THEN: The apps tool and each operation, under the one `sovrium_` prefix
        expect(names).toContain('sovrium_apps')
        for (const operation of OPERATIONS) {
          expect(names, `sovrium_${operation} missing`).toContain(`sovrium_${operation}`)
          const schema = tools.find((tool) => tool.name === `sovrium_${operation}`)?.inputSchema as
            | { readonly properties?: Record<string, unknown>; readonly required?: string[] }
            | undefined
          // AND: each takes an optional `app`
          expect(schema?.properties?.['app'], `sovrium_${operation} takes no app`).toBeDefined()
          expect(schema?.required ?? []).not.toContain('app')
        }

        // AND: No tool is named after an app, and no whole-file tool is served
        for (const app of [ATELIER, BAKERY, GARAGE]) {
          expect(names.filter((name) => name.startsWith(`${app.name}_`))).toEqual([])
        }
        for (const wholeFile of ['config_read_file', 'config_write_file', 'config_undo']) {
          expect(names.filter((name) => name.endsWith(wholeFile))).toEqual([])
        }

        // AND: One app or three, the list is the same bytes
        const listed = JSON.stringify(
          tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
        )
        const listedForOne = JSON.stringify(
          toolsOf(withOne.messages, 2).map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          }))
        )
        expect(listedForOne).toBe(listed)

        // AND: The whole list fits the operations' budget
        expect(Buffer.byteLength(listed, 'utf-8')).toBeLessThanOrEqual(TOOL_LIST_BUDGET)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-002: should answer each listed app with its id, business name and folder name, and never a path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two businesses in "Your apps"
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])

        // WHEN: The AI asks which apps it can reach
        const session = await appsSession(list, [callTool(3, 'sovrium_apps')])
        const { payload, text } = toolResultOf(session.messages, 3)

        // THEN: Each app, by the name the person reads, with its id and its folder's name
        expect(payload.apps).toEqual([
          { id: 'atl1', name: 'Atelier Lune', folder: 'Atelier Lune', reachable: true },
          { id: 'bkr2', name: 'Boulangerie Martin', folder: 'Boulangerie', reachable: true },
        ])

        // AND: No path reaches the AI: not the root, not a folder's full place
        expect(text).not.toContain(root)
        expect(text).not.toContain(atelier)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Naming an app
  // ============================================================================

  test(
    'CLI-MCP-APPS-003: should make the change in the one listed app when the call names none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "Your apps" holds one business
      const root = await makeRoot()
      try {
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await sha256Of(configOf(bakery))

        // WHEN: The AI adds a phone number to the clients without naming an app
        const session = await appsSession(list, [addPhone(3)])

        // THEN: It is done, in that app's file
        const { isError, payload } = toolResultOf(session.messages, 3)
        expect(isError ?? false).toBe(false)
        expect(payload.status).toBe('done')
        expect(await sha256Of(configOf(bakery))).not.toBe(before)
        expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Phone/)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-004: should ask which app, naming every app, and change nothing when several are listed and none is named',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three businesses in "Your apps"
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const before = await digests([atelier, bakery, garage])

        // WHEN: The AI asks for a phone number on the clients without naming an app
        const session = await appsSession(list, [addPhone(3)])

        // THEN: Refused as a tool result the model reads, asking which app
        const { isError, payload } = toolResultOf(session.messages, 3)
        expect(isError).toBe(true)
        expect(payload.status).toBe('refused')
        expect(payload.reason).toBe('ambiguous-name')

        // AND: The summary names every app by the name the person reads
        for (const name of ['Atelier Lune', 'Boulangerie Martin', 'Garage Dupont']) {
          expect(payload.summary).toContain(name)
        }

        // AND: No app's file moved, and no history was started anywhere
        expect(await digests([atelier, bakery, garage])).toEqual(before)
        for (const folder of [atelier, bakery, garage]) {
          expect(await historyOf(folder)).toEqual([])
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-005: should land each change in the app named, in turn, and in its history, the others keeping their bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three businesses in "Your apps"
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const garageBefore = await sha256Of(configOf(garage))

        // WHEN: In one session, a phone number for the bakery (by name, another
        //       letter case), a website for the studio (by id), then a mobile
        //       number for the bakery again: the order that would expose a jail
        //       or a data directory left over from the previous call
        const session = await appsSession(list, [
          addPhone(3, 'boulangerie martin'),
          callTool(4, 'sovrium_add_field', {
            app: 'atl1',
            entity: 'Clients',
            name: 'Website',
            kind: 'web-address',
          }),
          callTool(5, 'sovrium_add_field', {
            app: 'Boulangerie Martin',
            entity: 'Clients',
            name: 'Mobile',
            kind: 'phone',
          }),
        ])

        // THEN: Each call is done
        for (const id of [3, 4, 5]) {
          expect(toolResultOf(session.messages, id).payload.status, `id=${String(id)}`).toBe('done')
        }

        // AND: Each change is in the app it named, and only there
        const bakeryYaml = await readFile(configOf(bakery), 'utf-8')
        const atelierYaml = await readFile(configOf(atelier), 'utf-8')
        expect(bakeryYaml).toMatch(/label: Phone/)
        expect(bakeryYaml).toMatch(/label: Mobile/)
        expect(bakeryYaml).not.toMatch(/label: Website/)
        expect(atelierYaml).toMatch(/label: Website/)
        expect(atelierYaml).not.toMatch(/label: Phone|label: Mobile/)

        // AND: The app nobody named keeps its bytes, and has no history
        expect(await sha256Of(configOf(garage))).toBe(garageBefore)
        expect(await exists(join(garage, '.sovrium'))).toBe(false)

        // AND: Each change is in its own app's history
        expect((await historyOf(bakery)).length).toBeGreaterThan(0)
        expect((await historyOf(atelier)).length).toBeGreaterThan(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Isolation: what is not named, or not listed, is out of reach
  // ============================================================================

  test(
    'CLI-MCP-APPS-006: should refuse an app that is not in the list, by its name, its folder or a relative path, suggesting listed apps only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two businesses in "Your apps", and a third app in a folder right
      //        beside them that the person never added
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await digests([atelier, bakery, garage])

        // WHEN: Calls name the unlisted app by its business name, by its config
        //       name, by its absolute folder, and by a path relative to a listed one
        const session = await appsSession(list, [
          addPhone(3, 'Garage Dupont'),
          addPhone(4, 'garage'),
          addPhone(5, garage),
          addPhone(6, '../Garage'),
          callTool(7, 'sovrium_apps'),
        ])

        // THEN: Each is refused as an unknown app, suggesting listed apps only
        for (const id of [3, 4, 5, 6]) {
          const { isError, payload, text } = toolResultOf(session.messages, id)
          expect(isError, `id=${String(id)}`).toBe(true)
          expect(payload.reason, `id=${String(id)}`).toBe('unknown-name')
          expect(text, `id=${String(id)} reveals the unlisted app`).not.toContain('Garage Dupont')
          for (const suggestion of payload.suggestions ?? []) {
            expect(['Atelier Lune', 'Boulangerie Martin', 'atl1', 'bkr2']).toContain(suggestion)
          }
        }

        // AND: No file moved: not the unlisted app's, not a listed app's
        expect(await digests([atelier, bakery, garage])).toEqual(before)

        // AND: POSITIVE CONTROL: the server answers, and lists exactly the two apps
        const apps = toolResultOf(session.messages, 7).payload.apps ?? []
        expect(apps.map((app) => app.name)).toEqual(['Atelier Lune', 'Boulangerie Martin'])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-007: should keep each app inside its own folder: a configuration reaching into another listed app is not read, not changed, and that app stays changeable by its own name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, whose folder holds a file of its own listing its
      //        clients' standing orders, and a studio whose clients table is a
      //        reference into that file: one listed app pointing into another
      const root = await makeRoot()
      try {
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const partial = join(bakery, 'clients.yaml')
        await writeFile(
          partial,
          `# The bakery's clients, kept apart from the main file.
id: 1
name: clients
label: Client
labelPlural: Clients
fields:
  - { id: 1, name: company, label: Company, type: single-line-text, required: true }
  - { id: 2, name: standing_order, label: Standing order, type: long-text }
`,
          'utf-8'
        )
        const atelier = join(root, 'Atelier Lune')
        await mkdir(atelier)
        await writeFile(
          configOf(atelier),
          `# ${ATELIER.comment}
name: ${ATELIER.name}
displayName: ${ATELIER.displayName}
version: 1.0.0
tables:
  - $ref: ../Boulangerie/clients.yaml
`,
          'utf-8'
        )
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await digests([atelier, bakery])
        const partialBefore = await sha256Of(partial)

        // WHEN: The AI asks the studio where the standing orders are, asks it
        //       for a phone number on its clients, then asks the bakery, by its
        //       own name, where its clients' companies are and for a delivery day
        const session = await appsSession(list, [
          callTool(3, 'sovrium_where_is', { app: 'Atelier Lune', query: 'standing order' }),
          addPhone(4, 'Atelier Lune'),
          callTool(5, 'sovrium_where_is', { app: 'Boulangerie Martin', query: 'company' }),
          callTool(6, 'sovrium_add_field', {
            app: 'Boulangerie Martin',
            entity: 'Clients',
            name: 'Delivery day',
            kind: 'text',
          }),
        ])

        // THEN: The studio's read is refused as an app that would not start,
        //       and nothing of the bakery's file reaches the AI through it
        const read = toolResultOf(session.messages, 3)
        expect(read.isError).toBe(true)
        expect(read.payload.status).toBe('refused')
        expect(read.payload.reason).toBe('would-break-app')
        expect(read.text).not.toContain('Standing order')

        // AND: The studio's change is refused, and no file moved through it
        const change = toolResultOf(session.messages, 4)
        expect(change.isError).toBe(true)
        expect(change.payload.status).toBe('refused')
        expect(await sha256Of(partial)).toBe(partialBefore)
        expect(await sha256Of(configOf(atelier))).toBe(before[atelier])

        // AND: POSITIVE CONTROL: the bakery, named for itself, is read and
        //      changed in its own folder
        const own = toolResultOf(session.messages, 5)
        expect(own.payload.status).toBe('found')
        expect(own.text).toContain('Company')
        expect(toolResultOf(session.messages, 6).payload.status).toBe('done')
        expect(await sha256Of(configOf(bakery))).not.toBe(before[bakery])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-008: should tell two apps with the same name apart: the name is refused with both ids, an id changes that app only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two bakeries called "Boulangerie Martin": the shop and its copy
      //        for next year's prices, in two folders
      const root = await makeRoot()
      try {
        const shop = await makeApp(root, 'Boulangerie', BAKERY)
        const nextYear = await makeApp(root, 'Boulangerie 2027', BAKERY)
        const list = await writeList(root, [
          { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
          { id: 'bkr7', folder: nextYear, name: 'Boulangerie Martin' },
        ])
        const shopBefore = await sha256Of(configOf(shop))
        const nextYearBefore = await sha256Of(configOf(nextYear))

        // WHEN: The AI names the shared name, then one of the two ids
        const session = await appsSession(list, [
          addPhone(3, 'Boulangerie Martin'),
          addPhone(4, 'bkr7'),
        ])

        // THEN: The shared name is refused, the two ids suggested, the two
        //       told apart in the summary by their folder's name
        const ambiguous = toolResultOf(session.messages, 3)
        expect(ambiguous.isError).toBe(true)
        expect(ambiguous.payload.reason).toBe('ambiguous-name')
        expect([...(ambiguous.payload.suggestions ?? [])].sort()).toEqual(['bkr2', 'bkr7'])
        expect(ambiguous.payload.summary).toContain('Boulangerie 2027')

        // AND: The id changed that copy, and the shop kept its bytes
        expect(toolResultOf(session.messages, 4).payload.status).toBe('done')
        expect(await sha256Of(configOf(nextYear))).not.toBe(nextYearBefore)
        expect(await sha256Of(configOf(shop))).toBe(shopBefore)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // The list moves; the server follows it, never the disk
  // ============================================================================

  test(
    'CLI-MCP-APPS-009: should reach an app that joins the list and refuse one that leaves it, with no restart and the same tool list',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A running session over "Your apps" holding the studio and the bakery
      const root = await makeRoot()
      const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
      const bakery = await makeApp(root, 'Boulangerie', BAKERY)
      const garage = await makeApp(root, 'Garage', GARAGE)
      const list = await writeList(root, [
        { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
        { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
      ])
      const session = await openLiveSession(list)
      try {
        await session.request(legacyInitializeRequest(1))
        const toolsBefore = await session.request({ ...LIST_TOOLS, id: 2 })
        await session.request(callTool(6, 'sovrium_apps'))

        // AND: The AI has already read the list once: the studio and the bakery
        expect(toolResultOf(session.received, 6).payload.apps?.map((app) => app['id'])).toEqual([
          'atl1',
          'bkr2',
        ])

        // WHEN: The person makes the garage's app and removes the studio's from
        //       "Your apps", and the AI is then asked for both
        await writeList(root, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const atelierBefore = await sha256Of(configOf(atelier))
        await session.request(addPhone(3, 'Garage Dupont'))
        await session.request(addPhone(4, 'Atelier Lune'))
        const toolsAfter = await session.request({ ...LIST_TOOLS, id: 5 })
        await session.request(callTool(7, 'sovrium_apps'))

        // THEN: The list the AI reads again is the new one, with no restart
        expect(toolResultOf(session.received, 7).payload.apps?.map((app) => app['id'])).toEqual([
          'bkr2',
          'grg3',
        ])

        // AND: The new app is changed, with no restart
        expect(toolResultOf(session.received, 3).payload.status).toBe('done')
        expect(await readFile(configOf(garage), 'utf-8')).toMatch(/label: Phone/)

        // AND: The app that left is out of reach, its file kept
        const gone = toolResultOf(session.received, 4)
        expect(gone.isError).toBe(true)
        expect(gone.payload.reason).toBe('unknown-name')
        expect(await sha256Of(configOf(atelier))).toBe(atelierBefore)

        // AND: The tool list did not change: nothing for the client to reload
        expect(toolsAfter['result']).toEqual(toolsBefore['result'])
      } finally {
        await session.close()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-010: should list a moved or deleted app as not reachable under its last name, refuse it, and create nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery and the garage in "Your apps", and the garage's folder
      //        then moved elsewhere by hand
      const root = await makeRoot()
      try {
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const movedTo = join(root, 'Archive', 'Garage')
        await mkdir(join(root, 'Archive'))
        await rename(garage, movedTo)
        const movedBefore = await sha256Of(configOf(movedTo))

        // WHEN: The AI lists the apps, then asks for a change in the garage's
        const session = await appsSession(list, [
          callTool(3, 'sovrium_apps'),
          addPhone(4, 'Garage Dupont'),
        ])

        // THEN: The garage is listed under its last name, as not reachable
        const apps = toolResultOf(session.messages, 3).payload.apps ?? []
        expect(apps).toContainEqual(
          expect.objectContaining({ id: 'grg3', name: 'Garage Dupont', reachable: false })
        )
        expect(apps).toContainEqual(
          expect.objectContaining({ id: 'bkr2', name: 'Boulangerie Martin', reachable: true })
        )

        // AND: The change is refused, saying it was moved or deleted
        const refused = toolResultOf(session.messages, 4)
        expect(refused.isError).toBe(true)
        expect(refused.payload.reason).toBe('missing-prerequisite')
        expect(refused.payload.summary).toMatch(/moved|deleted/i)

        // AND: Nothing was created at the old place, and the moved folder was not found by search
        expect(await exists(garage)).toBe(false)
        expect(await sha256Of(configOf(movedTo))).toBe(movedBefore)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-011: should serve no app from a list it cannot read, never falling back to the folder it was started in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A list path that holds no file, and a second that holds no JSON,
      //        each session started INSIDE the bakery's folder
      const root = await makeRoot()
      try {
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const missing = join(root, 'apps.json')
        const broken = join(root, 'broken-apps.json')
        await writeFile(broken, '{ "version": 1, "apps": [ { "id": ', 'utf-8')
        const before = await sha256Of(configOf(bakery))

        // WHEN: The AI asks for a change without naming an app, in each session
        const fromMissing = await appsSession(missing, [addPhone(3)], { cwd: bakery })
        const fromBroken = await appsSession(broken, [addPhone(3)], { cwd: bakery })

        // THEN: Each call is refused as a tool result
        for (const session of [fromMissing, fromBroken]) {
          const { isError, payload } = toolResultOf(session.messages, 3)
          expect(isError).toBe(true)
          expect(payload.status).toBe('refused')
        }

        // AND: The app in the working directory was never taken for the list
        expect(await sha256Of(configOf(bakery))).toBe(before)
        expect(await exists(join(bakery, '.sovrium'))).toBe(false)

        // AND: stderr says the list could not be read, naming it
        expect(fromMissing.stderr).toContain(basename(missing))
        expect(fromBroken.stderr).toContain(basename(broken))
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // The forms and the opt-in
  // ============================================================================

  test(
    'CLI-MCP-APPS-012: should refuse to start with both --apps and --project, naming the two flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A list of one app, and that same app's folder
      const root = await makeRoot()
      try {
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])

        // WHEN: `sovrium mcp` is started with both forms at once
        const result = await captureCliCommand('mcp', ['--apps', list, '--project', bakery], {
          env: { MCP_CONFIG_WRITE: '1' },
        })

        // THEN: It exits non-zero, naming the two flags, and answers nothing on stdout
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr).toContain('--apps')
        expect(result.stderr).toContain('--project')
        expect(result.stdout).not.toContain('"jsonrpc"')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-013: should list sovrium_apps alone without the write opt-in',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two businesses in "Your apps", and no MCP_CONFIG_WRITE
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])

        // WHEN: A client lists the tools
        const session = await appsSession(list, [LIST_TOOLS], { write: false })

        // THEN: Only the apps tool is there: no operation, no tool named after an app
        expect(toolsOf(session.messages, 2).map((tool) => String(tool.name))).toEqual([
          'sovrium_apps',
        ])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-014: should answer a list of a hundred apps in parts within 4,096 bytes that together name every app once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a franchise network with a hundred shop apps in "Your apps"
      const root = await makeRoot()
      try {
        const shops: ListedApp[] = Array.from({ length: 100 }, (_, index) => {
          const number = String(index + 1).padStart(3, '0')
          return {
            id: `shop${number}`,
            folder: join(root, `Boulangerie Martin ${number}`),
            name: `Boulangerie Martin, boutique ${number}`,
          }
        })
        const list = await writeList(root, shops)

        // WHEN: the model asks for the apps, following each part's next arguments
        const parts: Array<{ readonly payload: OpResult & { partial?: PartialNote } }> = []
        // The arguments of the next part, read from the last one.
        let args: Record<string, unknown> | undefined = {}
        // A bounded walk, never a wait: 25 parts is far more than a hundred apps need.
        for (let index = 0; args !== undefined && index < 25; index += 1) {
          const session = await appsSession(list, [callTool(3, 'sovrium_apps', args)])
          const { payload, text } = toolResultOf(session.messages, 3)
          expect(
            Buffer.byteLength(text, 'utf-8'),
            `sovrium_apps part ${String(index + 1)} is over ${String(APPS_ANSWER_CEILING_BYTES)} bytes`
          ).toBeLessThanOrEqual(APPS_ANSWER_CEILING_BYTES)
          const part = payload as OpResult & { partial?: PartialNote }
          parts.push({ payload: part })
          args = part.partial?.next
        }
        expect(args, 'sovrium_apps still offered a next part after 25').toBeUndefined()

        // THEN: more than one part, each saying how many apps in all and how to go on
        expect(parts.length, 'a hundred apps came back in one answer').toBeGreaterThan(1)
        for (const { payload } of parts) {
          expect(payload.partial?.total).toBe(shops.length)
          expect(String(payload.partial?.how ?? '').length).toBeGreaterThan(0)
        }

        // AND: together they name every app once, in the list's order
        const ids = parts.flatMap(({ payload }) =>
          (payload.apps ?? []).map((app) => String(app.id))
        )
        expect(ids).toEqual(shops.map((shop) => shop.id))
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-015: should answer a misspelt operation or one under an app name as a tool error unknown-name suggesting the operation meant',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two businesses in "Your apps", and the write opt-in
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await digests([atelier, bakery])
        const phone = { app: 'Atelier Lune', entity: 'Clients', name: 'Phone', kind: 'phone' }

        // WHEN: a small model misspells the operation, then puts the app's name
        //       in the tool's name, in ONE running session (kept open, so the
        //       files can be read between the wrong calls and the right one)
        const session = await openLiveSession(list)
        try {
          await session.request(legacyInitializeRequest(1))
          await session.request(LIST_TOOLS)
          await session.request(callTool(3, 'sovrium_add_feld', phone))
          await session.request(callTool(4, 'atelier_add_field', phone))
          const served = toolsOf(session.received, 2).map((tool) => String(tool.name))

          // THEN: each wrong name is a tool error in the operations' words,
          //       suggesting the operation meant first
          for (const [id, asked] of [
            [3, 'sovrium_add_feld'],
            [4, 'atelier_add_field'],
          ] as const) {
            const { isError, payload, text } = toolResultOf(session.received, id)
            expect(isError, `${asked} was not marked as an error`).toBe(true)
            expect(Buffer.byteLength(text, 'utf-8')).toBeLessThanOrEqual(APPS_ANSWER_CEILING_BYTES)
            expect(payload).toMatchObject({ status: 'refused', reason: 'unknown-name' })
            expect(payload.summary).toContain(asked)
            expect(payload.suggestions?.[0]).toBe('sovrium_add_field')
            for (const suggestion of payload.suggestions ?? []) {
              expect(served, `${suggestion} is suggested but not served`).toContain(suggestion)
            }
          }

          // AND: the two wrong calls wrote nothing, in either app
          expect(await digests([atelier, bakery])).toEqual(before)

          // WHEN: the model then calls the right operation, in the same session
          await session.request(addPhone(5, 'Atelier Lune'))

          // THEN: the session goes on: the change lands in the app named, and only there
          expect(toolResultOf(session.received, 5).payload.status).toBe('done')
          expect(await readFile(configOf(atelier), 'utf-8')).toMatch(/label: Phone/)
          expect(await sha256Of(configOf(bakery))).toBe(before[bakery])
        } finally {
          await session.close()
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // The choice of app, for the weakest model (DEC-1905)
  // ============================================================================

  test(
    'CLI-MCP-APPS-016: should read an app sent as nothing or blank text as no app named',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "Your apps" holding the bakery alone, and a second list of three businesses
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const oneRoot = await makeRoot()
        const one = await writeList(oneRoot, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const three = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const phoneWithApp = (id: number, app: unknown) =>
          callTool(id, 'sovrium_add_field', {
            app,
            entity: 'Clients',
            name: 'Phone',
            kind: 'phone',
          })

        // WHEN: A small model fills `app` with null, on the one-app list
        const alone = await appsSession(one, [phoneWithApp(3, null)])
        await rm(oneRoot, { recursive: true, force: true })

        // THEN: The change is made in the one app, as if no app were named
        const made = toolResultOf(alone.messages, 3)
        expect(made.isError ?? false).toBe(false)
        expect(made.payload.status).toBe('done')
        expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Phone/)

        // WHEN: On the three-app list, `app` is sent as null and as blank text
        const before = await digests([atelier, garage])
        const several = await appsSession(three, [phoneWithApp(4, null), phoneWithApp(5, '   ')])

        // THEN: Each asks which app, naming every app, never "arguments that do not fit",
        //       and no file changes
        for (const id of [4, 5]) {
          const { isError, payload } = toolResultOf(several.messages, id)
          expect(isError, `id=${String(id)}`).toBe(true)
          expect(payload.reason, `id=${String(id)}`).toBe('ambiguous-name')
          for (const name of ['Atelier Lune', 'Boulangerie Martin', 'Garage Dupont']) {
            expect(payload.summary).toContain(name)
          }
        }
        expect(await digests([atelier, garage])).toEqual(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-017: should refuse an unlisted app when one app is listed, naming that app and saying that leaving the app out changes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: "Your apps" holding the bakery alone; the atelier, removed from the list,
      //        is still in its folder beside it
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await digests([atelier, bakery])

        // WHEN: The AI names the removed app, then a placeholder it made up
        const session = await appsSession(list, [
          addPhone(3, 'Atelier Lune'),
          addPhone(4, 'your-app-name'),
        ])

        // THEN: Each is refused, never guessed: nothing written in either app
        for (const id of [3, 4]) {
          const { isError, payload, text } = toolResultOf(session.messages, id)
          expect(isError, `id=${String(id)}`).toBe(true)
          expect(payload.reason, `id=${String(id)}`).toBe('unknown-name')
          // AND: the summary names the one listed app and says leaving the app out changes it
          expect(payload.summary).toContain('Boulangerie Martin')
          expect(payload.summary).toMatch(/without (an )?app|leav\w* (the )?app out|omit/i)
          expect(Buffer.byteLength(text, 'utf-8')).toBeLessThanOrEqual(APPS_ANSWER_CEILING_BYTES)
        }
        expect(await digests([atelier, bakery])).toEqual(before)

        // WHEN: The AI calls again without an app, as the answer said
        const again = await appsSession(list, [addPhone(5)])

        // THEN: The change is made in the listed app only
        expect(toolResultOf(again.messages, 5).payload.status).toBe('done')
        expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Phone/)
        expect(await sha256Of(configOf(atelier))).toBe(before[atelier])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-MCP-APPS-018: should serve a window's app the operations with no app argument and no sovrium_apps, every change landing in that app",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three businesses in "Your apps", and the bakery's window open
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])
        const before = await digests([atelier, garage])

        // WHEN: `sovrium mcp` is started for the bakery's window; its client lists the
        //       tools, adds a phone naming no app, then a website naming the garage
        const window = await runMcpStdioSession({
          args: ['--apps', list, '--app', 'bkr2'],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            LIST_TOOLS,
            addPhone(3),
            callTool(4, 'sovrium_add_field', {
              app: 'Garage Dupont',
              entity: 'Clients',
              name: 'Website',
              kind: 'web-address',
            }),
          ],
        })
        const severalApps = await appsSession(list, [LIST_TOOLS])

        // THEN: The operations, under the `sovrium_` prefix, none taking `app`,
        //       and no tool listing apps
        const tools = toolsOf(window.messages, 2)
        expect(tools.map((tool) => String(tool.name)).toSorted()).toEqual(
          SERVED_OPERATIONS.map((operation) => `sovrium_${operation}`).toSorted()
        )
        for (const tool of tools) {
          const schema = tool.inputSchema as { readonly properties?: Record<string, unknown> }
          expect(schema.properties?.['app'], `${String(tool.name)} takes app`).toBeUndefined()
        }

        // AND: In fewer bytes than the list a tool connected to all the apps gets
        const bytesOf = (list: ReadonlyArray<Record<string, unknown>>): number =>
          Buffer.byteLength(JSON.stringify(list), 'utf-8')
        expect(bytesOf(tools)).toBeLessThan(bytesOf(toolsOf(severalApps.messages, 2)))

        // AND: Both changes land in the bakery, the one naming the garage included,
        //      and the two other apps keep their bytes
        expect(toolResultOf(window.messages, 3).payload.status).toBe('done')
        expect(toolResultOf(window.messages, 4).payload.status).toBe('done')
        const bakeryNow = await readFile(configOf(bakery), 'utf-8')
        expect(bakeryNow).toMatch(/label: Phone/)
        expect(bakeryNow).toMatch(/label: Website/)
        expect(await digests([atelier, garage])).toEqual(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-019: should refuse --app without --apps, and refuse every change for an id the list does not hold',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two businesses in "Your apps"
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])
        const before = await digests([atelier, bakery])

        // WHEN: `sovrium mcp` is started with `--app` alone
        const alone = await captureCliCommand('mcp', ['--app', 'bkr2'], {
          env: { MCP_CONFIG_WRITE: '1' },
        })

        // THEN: It exits non-zero naming both flags, and serves nothing
        expect(alone.exitCode).not.toBe(0)
        expect(alone.stderr).toContain('--app')
        expect(alone.stderr).toContain('--apps')
        expect(alone.stdout).not.toContain('"jsonrpc"')

        // WHEN: A window is opened on an id the list does not hold, and a change is asked
        const stray = await runMcpStdioSession({
          args: ['--apps', list, '--app', 'grg3'],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), addPhone(3)],
        })

        // THEN: It is refused as a missing prerequisite, and no app's file changes
        const { isError, payload } = toolResultOf(stray.messages, 3)
        expect(isError).toBe(true)
        expect(payload.status).toBe('refused')
        expect(payload.reason).toBe('missing-prerequisite')
        expect(await digests([atelier, bakery])).toEqual(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-APPS-020: should serve add_automation and add_summary in both forms, app only in the several-apps one, within the allowance',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three businesses in "Your apps" and the write opt-in
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
          { id: 'grg3', folder: garage, name: 'Garage Dupont' },
        ])

        // WHEN: A client lists the tools of the several-apps form, and of the bakery's window
        const severalApps = toolsOf((await appsSession(list, [LIST_TOOLS])).messages, 2)
        const window = toolsOf(
          (
            await runMcpStdioSession({
              args: ['--apps', list, '--app', 'bkr2'],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), LIST_TOOLS],
            })
          ).messages,
          2
        )

        // THEN: Both forms serve the two new operations under the `sovrium_` prefix
        for (const operation of ANSWER_OPERATIONS) {
          expect(severalApps.map((tool) => String(tool.name))).toContain(`sovrium_${operation}`)
          expect(window.map((tool) => String(tool.name))).toContain(`sovrium_${operation}`)
        }

        // AND: `app` is taken in the several-apps form only
        const appOf = (tools: ReadonlyArray<Record<string, unknown>>, name: string): unknown =>
          (
            tools.find((tool) => tool.name === name)?.inputSchema as
              { readonly properties?: Record<string, unknown> } | undefined
          )?.properties?.['app']
        for (const operation of ANSWER_OPERATIONS) {
          expect(appOf(severalApps, `sovrium_${operation}`), operation).toBeDefined()
          expect(appOf(window, `sovrium_${operation}`), operation).toBeUndefined()
        }

        // AND: The window's list holds at most 1,024 bytes per operation, and the
        //      several-apps list at most that plus 1,024 for `app` and `sovrium_apps`
        const bytesOf = (tools: ReadonlyArray<Record<string, unknown>>): number =>
          Buffer.byteLength(
            JSON.stringify(
              tools.map(({ name, description, inputSchema }) => ({
                name,
                description,
                inputSchema,
              }))
            ),
            'utf-8'
          )
        const served = SERVED_OPERATIONS.length
        expect(window).toHaveLength(served)
        expect(bytesOf(window)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * served)
        expect(bytesOf(severalApps)).toBeLessThanOrEqual(
          OPERATION_ALLOWANCE * served + OPERATION_ALLOWANCE
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // One step per @spec above, in the same order. No server boots: each step is
  // one or two stdio sessions over its own apps under the shared root.
  // ============================================================================

  test(
    'CLI-MCP-APPS-REGRESSION: one stdio server reaches every listed app, one at a time, and nothing else',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const root = await makeRoot()
      try {
        const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
        const bakery = await makeApp(root, 'Boulangerie', BAKERY)
        const garage = await makeApp(root, 'Garage', GARAGE)
        const list = await writeList(root, [
          { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
        ])

        await test.step('CLI-MCP-APPS-001: one sovrium_ tool list, named after no app', async () => {
          const oneRoot = join(root, 'one')
          await mkdir(oneRoot)
          const one = await writeList(oneRoot, [
            { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
          ])
          const session = await appsSession(list, [LIST_TOOLS])
          const tools = toolsOf(session.messages, 2)
          const names = tools.map((tool) => String(tool.name))
          expect(names).toContain('sovrium_apps')
          for (const operation of OPERATIONS) expect(names).toContain(`sovrium_${operation}`)
          expect(names.filter((name) => name.startsWith('atelier_'))).toEqual([])
          expect(names.filter((name) => name.endsWith('config_write_file'))).toEqual([])
          const listed = JSON.stringify(
            tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
          )
          const forOne = JSON.stringify(
            toolsOf((await appsSession(one, [LIST_TOOLS])).messages, 2).map(
              ({ name, description, inputSchema }) => ({ name, description, inputSchema })
            )
          )
          expect(forOne).toBe(listed)
          expect(Buffer.byteLength(listed, 'utf-8')).toBeLessThanOrEqual(TOOL_LIST_BUDGET)
        })

        await test.step('CLI-MCP-APPS-002: each app by id, business name and folder name, no path', async () => {
          const session = await appsSession(list, [callTool(3, 'sovrium_apps')])
          const { payload, text } = toolResultOf(session.messages, 3)
          expect(payload.apps).toEqual([
            { id: 'atl1', name: 'Atelier Lune', folder: 'Atelier Lune', reachable: true },
            { id: 'bkr2', name: 'Boulangerie Martin', folder: 'Boulangerie', reachable: true },
          ])
          expect(text).not.toContain(root)
        })

        await test.step('CLI-MCP-APPS-003: one app listed and none named: changed there', async () => {
          const soloRoot = join(root, 'solo')
          await mkdir(soloRoot)
          const solo = await makeApp(soloRoot, 'Garage', GARAGE)
          const soloList = await writeList(soloRoot, [
            { id: 'grg3', folder: solo, name: 'Garage Dupont' },
          ])
          const session = await appsSession(soloList, [addPhone(3)])
          expect(toolResultOf(session.messages, 3).payload.status).toBe('done')
          expect(await readFile(configOf(solo), 'utf-8')).toMatch(/label: Phone/)
        })

        await test.step('CLI-MCP-APPS-004: several apps and none named: asked which', async () => {
          const before = await digests([atelier, bakery])
          const session = await appsSession(list, [addPhone(3)])
          const { isError, payload } = toolResultOf(session.messages, 3)
          expect(isError).toBe(true)
          expect(payload.reason).toBe('ambiguous-name')
          expect(payload.summary).toContain('Atelier Lune')
          expect(payload.summary).toContain('Boulangerie Martin')
          expect(await digests([atelier, bakery])).toEqual(before)
        })

        await test.step('CLI-MCP-APPS-005: each change lands in the app named, and its history', async () => {
          const garageBefore = await sha256Of(configOf(garage))
          const session = await appsSession(list, [
            addPhone(3, 'boulangerie martin'),
            callTool(4, 'sovrium_add_field', {
              app: 'atl1',
              entity: 'Clients',
              name: 'Website',
              kind: 'web-address',
            }),
          ])
          expect(toolResultOf(session.messages, 3).payload.status).toBe('done')
          expect(toolResultOf(session.messages, 4).payload.status).toBe('done')
          expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Phone/)
          expect(await readFile(configOf(bakery), 'utf-8')).not.toMatch(/label: Website/)
          expect(await readFile(configOf(atelier), 'utf-8')).not.toMatch(/label: Phone/)
          expect(await sha256Of(configOf(garage))).toBe(garageBefore)
          expect((await historyOf(bakery)).length).toBeGreaterThan(0)
          expect((await historyOf(atelier)).length).toBeGreaterThan(0)
        })

        await test.step('CLI-MCP-APPS-006: an unlisted app is out of reach', async () => {
          const before = await digests([atelier, bakery, garage])
          const session = await appsSession(list, [
            addPhone(3, 'Garage Dupont'),
            addPhone(4, garage),
            addPhone(5, '../Garage'),
          ])
          for (const id of [3, 4, 5]) {
            const { payload, text } = toolResultOf(session.messages, id)
            expect(payload.reason).toBe('unknown-name')
            expect(text).not.toContain('Garage Dupont')
          }
          expect(await digests([atelier, bakery, garage])).toEqual(before)
        })

        await test.step('CLI-MCP-APPS-007: a config reaching into another app is not read nor changed', async () => {
          const refRoot = join(root, 'ref')
          await mkdir(refRoot)
          const shop = await makeApp(refRoot, 'Boulangerie', BAKERY)
          const partial = join(shop, 'clients.yaml')
          await writeFile(
            partial,
            `id: 1
name: clients
label: Client
labelPlural: Clients
fields:
  - { id: 1, name: company, label: Company, type: single-line-text, required: true }
  - { id: 2, name: standing_order, label: Standing order, type: long-text }
`,
            'utf-8'
          )
          const studio = join(refRoot, 'Atelier Lune')
          await mkdir(studio)
          await writeFile(
            configOf(studio),
            `name: atelier
displayName: Atelier Lune
version: 1.0.0
tables:
  - $ref: ../Boulangerie/clients.yaml
`,
            'utf-8'
          )
          const refList = await writeList(refRoot, [
            { id: 'atl1', folder: studio, name: 'Atelier Lune' },
            { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
          ])
          const partialBefore = await sha256Of(partial)
          const shopBefore = await sha256Of(configOf(shop))
          const session = await appsSession(refList, [
            callTool(3, 'sovrium_where_is', { app: 'Atelier Lune', query: 'standing order' }),
            addPhone(4, 'Atelier Lune'),
            callTool(5, 'sovrium_where_is', { app: 'Boulangerie Martin', query: 'company' }),
            addPhone(6, 'Boulangerie Martin'),
          ])
          const read = toolResultOf(session.messages, 3)
          expect(read.payload.reason).toBe('would-break-app')
          expect(read.text).not.toContain('Standing order')
          expect(toolResultOf(session.messages, 4).payload.status).toBe('refused')
          expect(await sha256Of(partial)).toBe(partialBefore)
          expect(toolResultOf(session.messages, 5).payload.status).toBe('found')
          expect(toolResultOf(session.messages, 6).payload.status).toBe('done')
          expect(await sha256Of(configOf(shop))).not.toBe(shopBefore)
        })

        await test.step('CLI-MCP-APPS-008: two apps of one name: refused with both ids, an id changes one', async () => {
          const twinRoot = join(root, 'twins')
          await mkdir(twinRoot)
          const shop = await makeApp(twinRoot, 'Boulangerie', BAKERY)
          const nextYear = await makeApp(twinRoot, 'Boulangerie 2027', BAKERY)
          const twinList = await writeList(twinRoot, [
            { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
            { id: 'bkr7', folder: nextYear, name: 'Boulangerie Martin' },
          ])
          const shopBefore = await sha256Of(configOf(shop))
          const session = await appsSession(twinList, [
            addPhone(3, 'Boulangerie Martin'),
            addPhone(4, 'bkr7'),
          ])
          const ambiguous = toolResultOf(session.messages, 3)
          expect(ambiguous.payload.reason).toBe('ambiguous-name')
          expect([...(ambiguous.payload.suggestions ?? [])].sort()).toEqual(['bkr2', 'bkr7'])
          expect(ambiguous.payload.summary).toContain('Boulangerie 2027')
          expect(toolResultOf(session.messages, 4).payload.status).toBe('done')
          expect(await sha256Of(configOf(shop))).toBe(shopBefore)
        })

        await test.step('CLI-MCP-APPS-009: the list moves under a running session', async () => {
          const liveRoot = join(root, 'live')
          await mkdir(liveRoot)
          const studio = await makeApp(liveRoot, 'Atelier Lune', ATELIER)
          const shop = await makeApp(liveRoot, 'Boulangerie', BAKERY)
          const workshop = await makeApp(liveRoot, 'Garage', GARAGE)
          const liveList = await writeList(liveRoot, [
            { id: 'atl1', folder: studio, name: 'Atelier Lune' },
            { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
          ])
          const session = await openLiveSession(liveList)
          try {
            await session.request(legacyInitializeRequest(1))
            const toolsBefore = await session.request({ ...LIST_TOOLS, id: 2 })
            await session.request(callTool(6, 'sovrium_apps'))
            expect(toolResultOf(session.received, 6).payload.apps?.map((app) => app['id'])).toEqual(
              ['atl1', 'bkr2']
            )
            await writeList(liveRoot, [
              { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
              { id: 'grg3', folder: workshop, name: 'Garage Dupont' },
            ])
            const studioBefore = await sha256Of(configOf(studio))
            await session.request(addPhone(3, 'Garage Dupont'))
            await session.request(addPhone(4, 'Atelier Lune'))
            const toolsAfter = await session.request({ ...LIST_TOOLS, id: 5 })
            await session.request(callTool(7, 'sovrium_apps'))
            expect(toolResultOf(session.received, 7).payload.apps?.map((app) => app['id'])).toEqual(
              ['bkr2', 'grg3']
            )
            expect(toolResultOf(session.received, 3).payload.status).toBe('done')
            expect(toolResultOf(session.received, 4).payload.reason).toBe('unknown-name')
            expect(await sha256Of(configOf(studio))).toBe(studioBefore)
            expect(toolsAfter['result']).toEqual(toolsBefore['result'])
          } finally {
            await session.close()
          }
        })

        await test.step('CLI-MCP-APPS-010: a moved app is listed as not reachable and refused', async () => {
          const movedRoot = join(root, 'moved')
          await mkdir(movedRoot)
          const shop = await makeApp(movedRoot, 'Boulangerie', BAKERY)
          const workshop = await makeApp(movedRoot, 'Garage', GARAGE)
          const movedList = await writeList(movedRoot, [
            { id: 'bkr2', folder: shop, name: 'Boulangerie Martin' },
            { id: 'grg3', folder: workshop, name: 'Garage Dupont' },
          ])
          await mkdir(join(movedRoot, 'Archive'))
          await rename(workshop, join(movedRoot, 'Archive', 'Garage'))
          const session = await appsSession(movedList, [
            callTool(3, 'sovrium_apps'),
            addPhone(4, 'Garage Dupont'),
          ])
          expect(toolResultOf(session.messages, 3).payload.apps).toContainEqual(
            expect.objectContaining({ id: 'grg3', name: 'Garage Dupont', reachable: false })
          )
          const gone = toolResultOf(session.messages, 4)
          expect(gone.payload.reason).toBe('missing-prerequisite')
          expect(gone.payload.summary).toMatch(/moved|deleted/i)
          expect(await exists(workshop)).toBe(false)
        })

        await test.step('CLI-MCP-APPS-011: an unreadable list serves no app, never the cwd', async () => {
          const before = await sha256Of(configOf(atelier))
          const missing = join(root, 'missing-apps.json')
          const session = await appsSession(missing, [addPhone(3)], { cwd: atelier })
          expect(toolResultOf(session.messages, 3).payload.status).toBe('refused')
          expect(await sha256Of(configOf(atelier))).toBe(before)
          expect(session.stderr).toContain(basename(missing))
        })

        await test.step('CLI-MCP-APPS-012: --apps with --project is a usage error', async () => {
          const result = await captureCliCommand('mcp', ['--apps', list, '--project', bakery], {
            env: { MCP_CONFIG_WRITE: '1' },
          })
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain('--apps')
          expect(result.stderr).toContain('--project')
          expect(result.stdout).not.toContain('"jsonrpc"')
        })

        await test.step('CLI-MCP-APPS-013: without the opt-in, sovrium_apps alone', async () => {
          const session = await appsSession(list, [LIST_TOOLS], { write: false })
          expect(toolsOf(session.messages, 2).map((tool) => String(tool.name))).toEqual([
            'sovrium_apps',
          ])
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      {
        await test.step('CLI-MCP-APPS-014: answer a list of a hundred apps in parts within 4,096 bytes that together name every app once', async () => {
          // GIVEN: a franchise network with a hundred shop apps in "Your apps"
          const root = await makeRoot()
          try {
            const shops: ListedApp[] = Array.from({ length: 100 }, (_, index) => {
              const number = String(index + 1).padStart(3, '0')
              return {
                id: `shop${number}`,
                folder: join(root, `Boulangerie Martin ${number}`),
                name: `Boulangerie Martin, boutique ${number}`,
              }
            })
            const list = await writeList(root, shops)

            // WHEN: the model asks for the apps, following each part's next arguments
            const parts: Array<{ readonly payload: OpResult & { partial?: PartialNote } }> = []
            // The arguments of the next part, read from the last one.
            let args: Record<string, unknown> | undefined = {}
            // A bounded walk, never a wait: 25 parts is far more than a hundred apps need.
            for (let index = 0; args !== undefined && index < 25; index += 1) {
              const session = await appsSession(list, [callTool(3, 'sovrium_apps', args)])
              const { payload, text } = toolResultOf(session.messages, 3)
              expect(
                Buffer.byteLength(text, 'utf-8'),
                `sovrium_apps part ${String(index + 1)} is over ${String(APPS_ANSWER_CEILING_BYTES)} bytes`
              ).toBeLessThanOrEqual(APPS_ANSWER_CEILING_BYTES)
              const part = payload as OpResult & { partial?: PartialNote }
              parts.push({ payload: part })
              args = part.partial?.next
            }
            expect(args, 'sovrium_apps still offered a next part after 25').toBeUndefined()

            // THEN: more than one part, each saying how many apps in all and how to go on
            expect(parts.length, 'a hundred apps came back in one answer').toBeGreaterThan(1)
            for (const { payload } of parts) {
              expect(payload.partial?.total).toBe(shops.length)
              expect(String(payload.partial?.how ?? '').length).toBeGreaterThan(0)
            }

            // AND: together they name every app once, in the list's order
            const ids = parts.flatMap(({ payload }) =>
              (payload.apps ?? []).map((app) => String(app.id))
            )
            expect(ids).toEqual(shops.map((shop) => shop.id))
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-APPS-015: a misspelt operation or one under an app name is a tool error unknown-name, nothing written, the session goes on', async () => {
          // GIVEN: two businesses in "Your apps", and the write opt-in
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const list = await writeList(root, [
              { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
            ])
            const before = await digests([atelier, bakery])
            const phone = { app: 'Atelier Lune', entity: 'Clients', name: 'Phone', kind: 'phone' }

            // WHEN: two wrong tool names, then the right one, in one running session
            const session = await openLiveSession(list)
            try {
              await session.request(legacyInitializeRequest(1))
              await session.request(LIST_TOOLS)
              await session.request(callTool(3, 'sovrium_add_feld', phone))
              await session.request(callTool(4, 'atelier_add_field', phone))
              const served = toolsOf(session.received, 2).map((tool) => String(tool.name))

              // THEN: each is a tool error unknown-name suggesting sovrium_add_field first
              for (const [id, asked] of [
                [3, 'sovrium_add_feld'],
                [4, 'atelier_add_field'],
              ] as const) {
                const { isError, payload, text } = toolResultOf(session.received, id)
                expect(isError).toBe(true)
                expect(Buffer.byteLength(text, 'utf-8')).toBeLessThanOrEqual(
                  APPS_ANSWER_CEILING_BYTES
                )
                expect(payload).toMatchObject({ status: 'refused', reason: 'unknown-name' })
                expect(payload.summary).toContain(asked)
                expect(payload.suggestions?.[0]).toBe('sovrium_add_field')
                for (const suggestion of payload.suggestions ?? []) {
                  expect(served).toContain(suggestion)
                }
              }
              expect(await digests([atelier, bakery])).toEqual(before)

              // AND: the right operation lands in the app named, and only there
              await session.request(addPhone(5, 'Atelier Lune'))
              expect(toolResultOf(session.received, 5).payload.status).toBe('done')
              expect(await readFile(configOf(atelier), 'utf-8')).toMatch(/label: Phone/)
              expect(await sha256Of(configOf(bakery))).toBe(before[bakery])
            } finally {
              await session.close()
            }
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-APPS-016: an app sent as nothing or blank text is no app named', async () => {
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const oneRoot = join(root, 'one')
            await mkdir(oneRoot)
            const one = await writeList(oneRoot, [
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
            ])
            const two = await writeList(root, [
              { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
            ])
            const phoneWithApp = (id: number, app: unknown) =>
              callTool(id, 'sovrium_add_field', {
                app,
                entity: 'Clients',
                name: 'Phone',
                kind: 'phone',
              })
            const alone = await appsSession(one, [phoneWithApp(3, null)])
            expect(toolResultOf(alone.messages, 3).payload.status).toBe('done')
            expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Phone/)
            const before = await sha256Of(configOf(atelier))
            const several = await appsSession(two, [phoneWithApp(4, null), phoneWithApp(5, '  ')])
            for (const id of [4, 5]) {
              const { payload } = toolResultOf(several.messages, id)
              expect(payload.reason).toBe('ambiguous-name')
              expect(payload.summary).toContain('Atelier Lune')
            }
            expect(await sha256Of(configOf(atelier))).toBe(before)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-APPS-017: one app listed, an unlisted app refused naming it, then done without app', async () => {
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const list = await writeList(root, [
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
            ])
            const before = await digests([atelier, bakery])
            const session = await appsSession(list, [
              addPhone(3, 'Atelier Lune'),
              addPhone(4, 'your-app-name'),
            ])
            for (const id of [3, 4]) {
              const { payload } = toolResultOf(session.messages, id)
              expect(payload.reason).toBe('unknown-name')
              expect(payload.summary).toContain('Boulangerie Martin')
              expect(payload.summary).toMatch(/without (an )?app|leav\w* (the )?app out|omit/i)
            }
            expect(await digests([atelier, bakery])).toEqual(before)
            const again = await appsSession(list, [addPhone(5)])
            expect(toolResultOf(again.messages, 5).payload.status).toBe('done')
            expect(await sha256Of(configOf(atelier))).toBe(before[atelier])
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step("CLI-MCP-APPS-018: a window's app is served the operations, no app, no sovrium_apps", async () => {
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const garage = await makeApp(root, 'Garage', GARAGE)
            const list = await writeList(root, [
              { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
              { id: 'grg3', folder: garage, name: 'Garage Dupont' },
            ])
            const before = await digests([atelier, garage])
            const window = await runMcpStdioSession({
              args: ['--apps', list, '--app', 'bkr2'],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                LIST_TOOLS,
                addPhone(3),
                callTool(4, 'sovrium_add_field', {
                  app: 'Garage Dupont',
                  entity: 'Clients',
                  name: 'Website',
                  kind: 'web-address',
                }),
              ],
            })
            const tools = toolsOf(window.messages, 2)
            expect(tools.map((tool) => String(tool.name)).toSorted()).toEqual(
              SERVED_OPERATIONS.map((operation) => `sovrium_${operation}`).toSorted()
            )
            for (const tool of tools) {
              const schema = tool.inputSchema as { readonly properties?: Record<string, unknown> }
              expect(schema.properties?.['app']).toBeUndefined()
            }
            const severalApps = await appsSession(list, [LIST_TOOLS])
            expect(Buffer.byteLength(JSON.stringify(tools), 'utf-8')).toBeLessThan(
              Buffer.byteLength(JSON.stringify(toolsOf(severalApps.messages, 2)), 'utf-8')
            )
            expect(toolResultOf(window.messages, 3).payload.status).toBe('done')
            expect(toolResultOf(window.messages, 4).payload.status).toBe('done')
            expect(await readFile(configOf(bakery), 'utf-8')).toMatch(/label: Website/)
            expect(await digests([atelier, garage])).toEqual(before)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-APPS-019: --app without --apps refused; an id the list does not hold changes nothing', async () => {
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const list = await writeList(root, [
              { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
            ])
            const before = await digests([atelier, bakery])
            const alone = await captureCliCommand('mcp', ['--app', 'bkr2'], {
              env: { MCP_CONFIG_WRITE: '1' },
            })
            expect(alone.exitCode).not.toBe(0)
            expect(alone.stderr).toContain('--apps')
            expect(alone.stdout).not.toContain('"jsonrpc"')
            const stray = await runMcpStdioSession({
              args: ['--apps', list, '--app', 'grg3'],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), addPhone(3)],
            })
            expect(toolResultOf(stray.messages, 3).payload.reason).toBe('missing-prerequisite')
            expect(await digests([atelier, bakery])).toEqual(before)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-APPS-020: the two new operations served in both forms, app in the several-apps one only, within the allowance', async () => {
          // GIVEN: Three businesses in "Your apps" and the write opt-in
          const root = await makeRoot()
          try {
            const atelier = await makeApp(root, 'Atelier Lune', ATELIER)
            const bakery = await makeApp(root, 'Boulangerie', BAKERY)
            const garage = await makeApp(root, 'Garage', GARAGE)
            const list = await writeList(root, [
              { id: 'atl1', folder: atelier, name: 'Atelier Lune' },
              { id: 'bkr2', folder: bakery, name: 'Boulangerie Martin' },
              { id: 'grg3', folder: garage, name: 'Garage Dupont' },
            ])

            // WHEN: A client lists the tools of the several-apps form, and of the bakery's window
            const severalApps = toolsOf((await appsSession(list, [LIST_TOOLS])).messages, 2)
            const window = toolsOf(
              (
                await runMcpStdioSession({
                  args: ['--apps', list, '--app', 'bkr2'],
                  env: { MCP_CONFIG_WRITE: '1' },
                  send: [legacyInitializeRequest(1), LIST_TOOLS],
                })
              ).messages,
              2
            )

            // THEN: Both forms serve the two new operations under the `sovrium_` prefix
            for (const operation of ANSWER_OPERATIONS) {
              expect(severalApps.map((tool) => String(tool.name))).toContain(`sovrium_${operation}`)
              expect(window.map((tool) => String(tool.name))).toContain(`sovrium_${operation}`)
            }

            // AND: `app` is taken in the several-apps form only
            const appOf = (tools: ReadonlyArray<Record<string, unknown>>, name: string): unknown =>
              (
                tools.find((tool) => tool.name === name)?.inputSchema as
                  { readonly properties?: Record<string, unknown> } | undefined
              )?.properties?.['app']
            for (const operation of ANSWER_OPERATIONS) {
              expect(appOf(severalApps, `sovrium_${operation}`), operation).toBeDefined()
              expect(appOf(window, `sovrium_${operation}`), operation).toBeUndefined()
            }

            // AND: The window's list holds at most 1,024 bytes per operation, and the
            //      several-apps list at most that plus 1,024 for `app` and `sovrium_apps`
            const bytesOf = (tools: ReadonlyArray<Record<string, unknown>>): number =>
              Buffer.byteLength(
                JSON.stringify(
                  tools.map(({ name, description, inputSchema }) => ({
                    name,
                    description,
                    inputSchema,
                  }))
                ),
                'utf-8'
              )
            const served = SERVED_OPERATIONS.length
            expect(window).toHaveLength(served)
            expect(bytesOf(window)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * served)
            expect(bytesOf(severalApps)).toBeLessThanOrEqual(
              OPERATION_ALLOWANCE * served + OPERATION_ALLOWANCE
            )
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
