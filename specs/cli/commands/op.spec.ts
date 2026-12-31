/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import {
  TEST_ENCRYPTION_KEY,
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for the edit operations: `sovrium op` and the `{app}_<operation>` stdio tools
 *
 * Source: docs/user-stories/as-developer/cli/commands/op.md (US-CLI-COMMANDS-OP, the contract)
 * Each operation as the business owner meets it, proven by what the changed app
 * then does: specs/ai/edit-operations.spec.ts
 * Contracts: src/domain/models/api/config/
 *
 * Every AI changes a Sovrium app through these operations: business words in a
 * closed shape, one result with a short plain summary. The weakest supported
 * model is the design target, so each criterion is asserted from the outside
 * exactly as a model would meet it: one CLI call or one MCP tool call.
 *
 * Every fixture below decodes with `sovrium validate`: a refusal spec that passed because its
 * fixture was broken would prove nothing.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

/** The six core operations, in the order the contract lists them. */
const OPERATIONS = [
  'add_entities',
  'add_field',
  'set_access',
  'add_page',
  'rename_label',
  'where_is',
] as const

/** The bytes each listed operation may spend on average, name, description and schema (DEC-1918). */
const OPERATION_ALLOWANCE = 1024

/** The two operations served after the first six (DEC-1918). */
const ANSWER_OPERATIONS = ['add_automation', 'add_summary'] as const

/** The operation the glossary register adds after the eight (DEC-1929, DEC-1954). */
const MEMORY_OPERATIONS = ['remember'] as const

/** The two general operations that change what the app has (DEC-1966). */
const CORRECTION_OPERATIONS = ['change', 'remove'] as const

/** Every operation served: the six, the two after them, `remember`, then `change` and `remove`. */
const SERVED_OPERATIONS = [
  ...OPERATIONS,
  ...ANSWER_OPERATIONS,
  ...MEMORY_OPERATIONS,
  ...CORRECTION_OPERATIONS,
] as const

/** The four read tools the stdio server always lists: the positive control for an absence. */
const READ_TOOLS = [
  `${APP_NAME}_config_read`,
  `${APP_NAME}_config_validate`,
  `${APP_NAME}_config_schema`,
  `${APP_NAME}_config_status`,
] as const

/** Configuration words a person must never read in a summary. */
const CONFIG_WORDS =
  /\.ya?ml\b|\$ref|single-line-text|single-select|phone-number|currency|relationship|tables:|fields:|permissions/i

// ---------------------------------------------------------------------------
// Fixtures — each one decodes clean (`sovrium validate` → "Valid configuration: atelier")
// ---------------------------------------------------------------------------

/** Clients and invoices, with the person's comments, and a page listing the invoices. */
const BASE_YAML = `# Atelier Lune: the clients and invoices of a two-person design studio.
name: ${APP_NAME}
version: 1.0.0
description: Clients and invoices of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  # Keep the company first: it is what every list shows.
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
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }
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

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A one-file project holding `yaml` as its `app.yaml`. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-op-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

const readConfig = async (root: string): Promise<string> => readFile(configOf(root), 'utf-8')

const sha256Of = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly suggestions?: readonly string[]
  readonly changed?: ReadonlyArray<Record<string, unknown>>
  readonly places?: ReadonlyArray<Record<string, unknown>>
  readonly live?: boolean
  readonly waitsFor?: string
  readonly showMe?: string
}

interface OpRun {
  readonly exitCode: number | null
  readonly stdout: string
  readonly result: OpResult
}

/**
 * Run `sovrium op <name> --json '<arguments>' --project <root>` and read its one
 * result object. A stdout that is not exactly one JSON object fails here, with
 * the output, so a missing verb reads as what it is.
 */
async function runOp(
  root: string,
  name: string,
  args: Record<string, unknown>,
  env?: Record<string, string>
): Promise<OpRun> {
  const run = await captureCliCommand(
    'op',
    [name, '--json', JSON.stringify(args), '--project', root],
    env === undefined ? undefined : { env }
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(run.stdout.trim())
  } catch {
    throw new Error(
      `sovrium op ${name} did not print one JSON result.\nexit ${String(run.exitCode)}\n` +
        `stdout: ${run.stdout}\nstderr: ${run.stderr}`
    )
  }
  expect(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)).toBe(true)
  return { exitCode: run.exitCode, stdout: run.stdout, result: parsed as OpResult }
}

interface ListedOperation {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

/** `sovrium op --list`, parsed. */
async function listOperations(): Promise<readonly ListedOperation[]> {
  const run = await captureCliCommand('op', ['--list'])
  expect(run.exitCode, `sovrium op --list failed: ${run.stderr}`).toBe(0)
  return JSON.parse(run.stdout.trim()) as readonly ListedOperation[]
}

/** Every object node of a JSON Schema, depth first. */
function objectNodes(node: unknown): ReadonlyArray<Record<string, unknown>> {
  if (Array.isArray(node)) return node.flatMap(objectNodes)
  if (typeof node !== 'object' || node === null) return []
  const record = node as Record<string, unknown>
  const own = record.type === 'object' ? [record] : []
  return [...own, ...Object.values(record).flatMap(objectNodes)]
}

/** Assert `after` only ADDED lines to `before`: every line of `before` is still there, in order. */
function expectOnlyInsertions(before: string, after: string): void {
  const kept = before.split('\n')
  const now = after.split('\n')
  let cursor = 0
  for (const line of now) {
    if (cursor < kept.length && line === kept[cursor]) cursor += 1
  }
  expect(
    cursor,
    `line ${cursor + 1} of the original file was changed or lost: ${kept[cursor]}`
  ).toBe(kept.length)
  expect(now.length).toBeGreaterThan(kept.length)
}

/** A legacy-era `tools/call` body. */
function callTool(id: number, name: string, args: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }
}

const LIST_TOOLS = { jsonrpc: '2.0', id: 2, method: 'tools/list' } as const

/**
 * The tool serving `operation` names the same arguments, and requires the same
 * ones, as the operation `sovrium op --list` prints. A tool list may describe
 * each argument more briefly than the CLI list (the model reads it every turn);
 * the whole schema stays in `sovrium op --list`.
 */
function expectSameArguments(
  tool: Record<string, unknown> | undefined,
  operation: { readonly name: string; readonly inputSchema: Record<string, unknown> }
): void {
  const served = tool?.inputSchema as
    | { readonly properties?: Record<string, unknown>; readonly required?: readonly string[] }
    | undefined
  const listed = operation.inputSchema as {
    readonly properties?: Record<string, unknown>
    readonly required?: readonly string[]
  }
  expect(Object.keys(served?.properties ?? {}).sort(), operation.name).toEqual(
    Object.keys(listed.properties ?? {}).sort()
  )
  expect([...(served?.required ?? [])].sort(), operation.name).toEqual(
    [...(listed.required ?? [])].sort()
  )
}

/** Only `where_is` says it is read-only; every writer says it destroys nothing. */
function expectOperationHints(tool: Record<string, unknown> | undefined, name: string): void {
  const annotations = tool?.annotations as Record<string, unknown> | undefined
  expect(annotations?.readOnlyHint === true, name).toBe(name === 'where_is')
  if (name !== 'where_is') expect(annotations?.destructiveHint, name).toBe(false)
}

/** The tool descriptors of the `tools/list` response carrying `id`. */
function toolsOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): ReadonlyArray<Record<string, unknown>> {
  const result = findJsonRpcResponse(messages, id)?.result as
    { readonly tools?: ReadonlyArray<Record<string, unknown>> } | undefined
  return result?.tools ?? []
}

/** The `result` of a `tools/call` response, asserting it was not a protocol error. */
function toolResultOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): { readonly isError?: boolean; readonly payload: OpResult } {
  const response = findJsonRpcResponse(messages, id)
  expect(response, `no JSON-RPC response for id=${String(id)}`).toBeDefined()
  expect(response?.error, `id=${String(id)} answered a protocol error`).toBeUndefined()
  const result = response?.result as
    | { readonly isError?: boolean; readonly content?: ReadonlyArray<{ readonly text?: string }> }
    | undefined
  const text = result?.content?.[0]?.text
  expect(text, `tools/call id=${String(id)} returned no text content`).toBeDefined()
  return { isError: result?.isError, payload: JSON.parse(text as string) as OpResult }
}

/** Poll `<lockDir>/status.json` until `predicate` holds, or fail with the last document. */
async function waitForStatus(
  lockDir: string,
  predicate: (status: Readonly<Record<string, unknown>>) => boolean,
  timeoutMs = 45_000
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs
  let last = '(no status file was ever written)'
  while (Date.now() < deadline) {
    const raw = await readFile(join(lockDir, 'status.json'), 'utf-8').catch(() => undefined)
    if (raw !== undefined) {
      last = raw
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (predicate(parsed)) return parsed
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`the status file never satisfied the predicate; last status was ${last}`)
}

const readStatus = async (lockDir: string): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(join(lockDir, 'status.json'), 'utf-8')) as Record<string, unknown>

/** An app served with reload on save, its folders, and its database opened by the spec. */
interface WatchedApp {
  readonly root: string
  readonly lockDir: string
  readonly env: Record<string, string>
  readonly database: Database
  readonly dispose: () => Promise<void>
}

/** Serve `yaml` with `--watch`, and open its SQLite file beside it. */
async function serveWatched(yaml: string): Promise<WatchedApp> {
  const root = await makeProject(yaml)
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
  const env = { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
  const child = spawn(...sovriumArgv(['start', configOf(root), '--watch']), {
    env: { ...process.env, PORT: '0', ...env, SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY },
    stdio: 'pipe',
  })
  await waitForStatus(lockDir, (status) => status.state === 'serving')
  const database = new Database(join(dataDir, 'database.db'))
  database.run('PRAGMA busy_timeout = 5000')
  return {
    root,
    lockDir,
    env,
    database,
    dispose: async () => {
      database.close()
      child.kill('SIGTERM')
      await new Promise<void>((resolve) => child.on('exit', () => resolve()))
      for (const folder of [root, lockDir, dataDir]) {
        await rm(folder, { recursive: true, force: true })
      }
    },
  }
}

/** Resolve once the configuration no longer holds `saved`: the operation has written. */
async function waitForWrite(root: string, saved: string): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if ((await readConfig(root)) !== saved) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('the operation never wrote its change')
}

/**
 * Save `saved`, and send the operation while the app is still reloading for that
 * save. The spec holds the database's write lock meanwhile, so the reload cannot
 * finish before the operation has written: the two overlap on every run, not
 * only on a slow machine. `release` runs as the lock is given back.
 */
async function changeDuringReload(
  app: WatchedApp,
  saved: string,
  operation: readonly [name: string, args: Record<string, unknown>],
  release?: () => void
): Promise<OpRun> {
  app.database.run('BEGIN IMMEDIATE')
  await writeFile(configOf(app.root), saved, 'utf-8')
  // The reload starts 300 ms after a save: past it, the save is being taken.
  await new Promise((resolve) => setTimeout(resolve, 900))
  const running = runOp(app.root, operation[0], operation[1], app.env)
  await waitForWrite(app.root, saved)
  release?.()
  app.database.run('COMMIT')
  return running
}

/** The columns the app's database holds for its clients: what it really serves. */
const clientColumns = (app: WatchedApp): readonly string[] =>
  (app.database.query('PRAGMA table_info(clients)').all() as ReadonlyArray<{ name: string }>).map(
    (column) => column.name
  )

/**
 * The status an app of version 0.52.0 publishes: its reload record says how the
 * reload ended, and not which version of the files it read.
 */
const olderStatus = (
  root: string,
  seq: number,
  outcome?: 'success' | 'kept'
): Record<string, unknown> => ({
  seq,
  state: outcome === 'kept' ? 'rejected' : 'serving',
  pid: process.pid,
  port: 5391,
  configHash: '55435833ce83',
  configPath: configOf(root),
  reloadsOnSave: true,
  updatedAt: new Date().toISOString(),
  ...(outcome !== undefined && {
    lastReload: {
      at: new Date().toISOString(),
      kind: 'restart',
      durationMs: 141,
      outcome,
      ...(outcome === 'kept' && { phase: 'preflight' }),
      findings:
        outcome === 'kept'
          ? [{ path: '', message: 'Nothing has been changed.', severity: 'error' }]
          : [],
      ...(outcome === 'success' && { summary: 'Changed the kinds of things Clients.' }),
    },
  }),
})

/** A phone added while an app of version 0.52.0 runs, which then says a reload ended. */
async function expectAnswerBesideAnOlderApp(outcome: 'success' | 'kept'): Promise<void> {
  // GIVEN: Clients and invoices, served by an app of version 0.52.0
  const root = await makeProject(BASE_YAML)
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
  try {
    const publish = async (status: Record<string, unknown>): Promise<void> =>
      writeFile(join(lockDir, 'status.json'), JSON.stringify(status), 'utf-8')
    await publish(olderStatus(root, 1))
    await writeFile(
      join(lockDir, 'lock'),
      JSON.stringify({
        pid: process.pid,
        port: 5391,
        configHash: '55435833ce83',
        configPath: configOf(root),
      }),
      'utf-8'
    )
    const phone = { entity: 'Clients', name: 'Phone', kind: 'phone' }

    // WHEN: The phone is added, and that app then says a reload ended
    const running = runOp(root, 'add_field', phone, { SOVRIUM_LOCK_DIR: lockDir })
    await waitForWrite(root, BASE_YAML)
    await publish(olderStatus(root, 2, outcome))
    const { result } = await running

    // THEN: A refusal takes the change back, so the next start finds an app that starts
    if (outcome === 'kept') {
      expect(result.status).toBe('refused')
      expect(result.reason).toBe('would-break-app')
      expect(await readConfig(root)).toBe(BASE_YAML)
      return
    }

    // THEN: Applied, the change is written and stays, and is not said to be live
    const written = await readConfig(root)
    expect(result.status).toBe('done')
    expect(result.live).toBe(false)
    expect(result.waitsFor).toBe('reload')
    expect(written).toContain('name: phone')

    // AND: The answer leaves nothing to send again
    expect(result.summary).toMatch(/is written/i)
    expect(result.summary).toMatch(/no need to (make|send) it again/i)

    // AND: Sent again all the same, it answers done and writes nothing
    const again = await runOp(root, 'add_field', phone, { SOVRIUM_LOCK_DIR: lockDir })
    expect(again.result.status).toBe('done')
    expect(again.result.changed).toEqual([])
    expect(await readConfig(root)).toBe(written)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(lockDir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------

test.describe('US-CLI-COMMANDS-OP: every AI changes an app through one typed operation per change', () => {
  // ─── The list: one source for the CLI, the MCP tools and constrained decoding ─

  test(
    'CLI-OP-001: should list the operations, each with a description and a closed input schema',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The binary, and no project at all: the list describes the engine, not an app

      // WHEN: A client asks which operations exist
      const listed = await listOperations()

      // THEN: The operations, in the contract's order
      expect(listed.map((operation) => operation.name)).toEqual([...SERVED_OPERATIONS])

      // AND: Each says when to use it, and its input schema closes every object,
      //      so a constrained decoder cannot produce a key the operation refuses
      for (const operation of listed) {
        expect(operation.description.length, operation.name).toBeGreaterThan(20)
        expect(operation.inputSchema.type, operation.name).toBe('object')
        const nodes = objectNodes(operation.inputSchema)
        expect(nodes.length, operation.name).toBeGreaterThan(0)
        for (const node of nodes) {
          expect(node.additionalProperties, `${operation.name}: an open object`).toBe(false)
        }
      }

      // AND: The field kinds are business words, never configuration field types
      const addField = listed.find((operation) => operation.name === 'add_field')
      const kindEnum = (
        (addField?.inputSchema.properties as Record<string, { readonly enum?: readonly string[] }>)
          ?.kind ?? {}
      ).enum
      expect(kindEnum).toEqual(expect.arrayContaining(['money', 'yes-no', 'link', 'choice']))
      expect(kindEnum).not.toContain('single-line-text')
    }
  )

  test(
    'CLI-OP-002: should serve each operation as an MCP tool with the same description and arguments as the CLI list',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The write opt-in and a project named on argv
      const root = await makeProject(BASE_YAML)
      try {
        const listed = await listOperations()

        // WHEN: An MCP client lists the tools
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const tools = toolsOf(session.messages, 2)

        // THEN: Each operation is `{app}_<operation>`, with the description, the
        //       argument names and the required arguments `sovrium op --list`
        //       prints: one source, listed compactly because a model reads the
        //       tool list on every turn (the whole schema stays in `op --list`)
        for (const operation of listed) {
          const tool = tools.find((candidate) => candidate.name === `${APP_NAME}_${operation.name}`)
          expect(tool, `${APP_NAME}_${operation.name} missing from tools/list`).toBeDefined()
          expect(tool?.description).toBe(operation.description)
          expectSameArguments(tool, operation)
        }

        // AND: Only where_is is read-only; the writers do not claim to destroy
        //      anything, because none of the six can lose data
        for (const name of OPERATIONS) {
          expectOperationHints(
            tools.find((tool) => tool.name === `${APP_NAME}_${name}`),
            name
          )
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-003: should list no operation without the write opt-in, while the read tools are listed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A named project, and no MCP_CONFIG_WRITE: the default every install has
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: An MCP client lists the tools
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const names = toolsOf(session.messages, 2).map((tool) => String(tool.name))

        // THEN: Not one operation is there: they change the app, so they sit
        //       behind the same opt-in as the write tools
        for (const name of OPERATIONS) {
          expect(names, `${APP_NAME}_${name} listed without the opt-in`).not.toContain(
            `${APP_NAME}_${name}`
          )
        }

        // AND: POSITIVE CONTROL: the same list carries the read tools, so the
        //      absence is one in a populated list
        for (const readTool of READ_TOOLS) {
          expect(names, `${readTool} missing: the list itself is broken`).toContain(readTool)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-004: should keep the listings within 1,024 bytes per operation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The operations as a model receives them: name, description, input schema
      const listed = await listOperations()
      expect(listed).toHaveLength(SERVED_OPERATIONS.length)

      // WHEN: They are serialised compactly, the way a tool list reaches a model
      const serialised = JSON.stringify(
        listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
      )

      // THEN: Together they hold at most 1,024 bytes per operation: the context a
      //       small model spends on knowing what it can do stays bounded (DEC-1918)
      expect(utf8Bytes(serialised)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * listed.length)
    }
  )

  // ─── One call, one result ─────────────────────────────────────────────────

  test(
    'CLI-OP-005: should refuse arguments that do not fit the operation, naming the allowed kinds, and leave the file alone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: A model copies a configuration field type in place of a kind
        const typeAsKind = await runOp(root, 'add_field', {
          entity: 'Invoices',
          name: 'Due date',
          kind: 'datetime',
        })

        // THEN: Refused as invalid arguments, exit 1, the summary naming the
        //       kinds the person can choose from in plain words
        expect(typeAsKind.exitCode).toBe(1)
        expect(typeAsKind.result.status).toBe('refused')
        expect(typeAsKind.result.reason).toBe('invalid-arguments')
        expect(typeAsKind.result.summary).toContain('date-and-time')
        expect(typeAsKind.result.summary).toContain('money')

        // WHEN: A model adds a key the operation does not list
        const extraKey = await runOp(root, 'add_field', {
          entity: 'Invoices',
          name: 'Due date',
          kind: 'date',
          format: 'DD/MM/YYYY',
        })

        // THEN: Refused the same way
        expect(extraKey.exitCode).toBe(1)
        expect(extraKey.result.reason).toBe('invalid-arguments')

        // AND: The file is byte for byte what it was
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-006: should answer one result object with a plain summary of at most 500 bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: A change is made, and a change is refused
        const done = await runOp(root, 'add_field', {
          entity: 'Clients',
          name: 'Phone',
          kind: 'phone',
        })
        const refused = await runOp(root, 'add_field', {
          entity: 'Suppliers',
          name: 'Phone',
          kind: 'phone',
        })

        // THEN: Each prints exactly one JSON object and nothing else on stdout
        for (const run of [done, refused]) {
          expect(JSON.parse(run.stdout.trim())).toEqual(run.result)
        }
        expect(done.result.status).toBe('done')
        expect(done.exitCode).toBe(0)
        expect(refused.result.status).toBe('refused')

        // AND: Each summary is for the person: business words, at most 500
        //      bytes, no YAML, no file name, no option name
        for (const run of [done, refused]) {
          expect(utf8Bytes(run.result.summary)).toBeGreaterThan(0)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(run.result.summary).not.toMatch(CONFIG_WORDS)
        }
        expect(done.result.summary).toContain('Phone')
        expect(refused.result.summary).toContain('Suppliers')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-007: should answer over MCP with a tool result, a refusal marked as an error rather than a protocol error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The write opt-in and a named project
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: A client makes a change, then a change that cannot be made
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_add_field`, {
              entity: 'Clients',
              name: 'Phone',
              kind: 'phone',
            }),
            callTool(4, `${APP_NAME}_add_field`, {
              entity: 'Suppliers',
              name: 'Phone',
              kind: 'phone',
            }),
          ],
        })

        // THEN: The change answers the same result object the CLI prints
        const done = toolResultOf(session.messages, 3)
        expect(done.isError ?? false).toBe(false)
        expect(done.payload.status).toBe('done')

        // AND: The refusal is a tool result a model reads, marked as an error,
        //      carrying the reason and the summary
        const refused = toolResultOf(session.messages, 4)
        expect(refused.isError).toBe(true)
        expect(refused.payload.status).toBe('refused')
        expect(refused.payload.reason).toBe('unknown-name')
        expect(refused.payload.summary).toContain('Suppliers')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-009: should keep the person's comments and every line it did not need to change",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A file the person wrote, with three comments
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: An operation adds a detail to clients
        const run = await runOp(root, 'add_field', {
          entity: 'Clients',
          name: 'Phone',
          kind: 'phone',
        })
        expect(run.result.status).toBe('done')

        // THEN: Every line of the original file is still there, in order: the
        //       operation only inserted lines
        const after = await readConfig(root)
        expectOnlyInsertions(BASE_YAML, after)
        expect(after).toContain('# Keep the company first: it is what every list shows.')
        expect(after).toContain('# The page the studio opens every Monday to chase what is unpaid.')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Live: the answer says whether a running app took the change ─────────

  test(
    'CLI-OP-010: should answer live false when no app is running, saying the change shows at the next start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices, and no app running (a private, empty lock directory)
      const root = await makeProject(BASE_YAML)
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
      try {
        // WHEN: A change is made
        const run = await runOp(
          root,
          'add_field',
          { entity: 'Clients', name: 'Phone', kind: 'phone' },
          { SOVRIUM_LOCK_DIR: lockDir }
        )

        // THEN: Done, not live, and the person is told when they will see it
        expect(run.result.status).toBe('done')
        expect(run.result.live).toBe(false)
        expect(run.result.summary).toMatch(/start/i)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-011: should answer only once a running app has taken the change, with live true',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices, served by an app that reloads on save
      const root = await makeProject(BASE_YAML)
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
      const child = spawn(...sovriumArgv(['start', configOf(root), '--watch']), {
        env: {
          ...process.env,
          PORT: '0',
          SOVRIUM_LOCK_DIR: lockDir,
          SOVRIUM_DATA_DIR: dataDir,
          SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        },
        stdio: 'pipe',
      })
      try {
        const before = await waitForStatus(lockDir, (status) => status.state === 'serving')

        // WHEN: A change is made while it runs
        const run = await runOp(
          root,
          'add_field',
          { entity: 'Clients', name: 'Phone', kind: 'phone' },
          { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
        )

        // THEN: The answer says the app has it
        expect(run.result.status).toBe('done')
        expect(run.result.live).toBe(true)

        // AND: It was true when the operation answered: the app had ALREADY
        //      reloaded and was serving again, with nothing left to wait for
        const now = await readStatus(lockDir)
        expect(Number(now.seq)).toBeGreaterThan(Number(before.seq))
        expect(now.state).toBe('serving')
      } finally {
        child.kill('SIGTERM')
        await new Promise<void>((resolve) => child.on('exit', () => resolve()))
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-032: should say what a change that is not live waits for: a start, or a restart of an app that does not reload',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices, and no app running (a private, empty lock directory)
      const root = await makeProject(BASE_YAML)
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
      try {
        // WHEN: The owner adds a phone number to the clients
        const idle = await runOp(
          root,
          'add_field',
          { entity: 'Clients', name: 'Phone', kind: 'phone' },
          { SOVRIUM_LOCK_DIR: lockDir }
        )

        // THEN: Done, not live, waiting for the app to start, and the person is told so
        expect(idle.result.status).toBe('done')
        expect(idle.result.live).toBe(false)
        expect(idle.result.waitsFor).toBe('start')
        expect(idle.result.summary).toMatch(/start/i)

        // GIVEN: The same app now running WITHOUT reload on save
        const child = spawn(...sovriumArgv(['start', configOf(root)]), {
          env: {
            ...process.env,
            PORT: '0',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
          stdio: 'pipe',
        })
        try {
          await waitForStatus(lockDir, (status) => status.state === 'serving')

          // WHEN: The owner adds a website to the clients while it runs
          const startedAt = Date.now()
          const running = await runOp(
            root,
            'add_field',
            { entity: 'Clients', name: 'Website', kind: 'web-address' },
            { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
          )
          const tookMs = Date.now() - startedAt

          // THEN: Done, not live, waiting for a restart, which the summary asks for
          expect(running.result.status).toBe('done')
          expect(running.result.live).toBe(false)
          expect(running.result.waitsFor).toBe('restart')
          expect(running.result.summary).toMatch(/restart/i)

          // AND: It did not spend the 25 seconds a reload is given: none was coming
          expect(tookMs).toBeLessThan(20_000)
        } finally {
          child.kill('SIGTERM')
          await new Promise<void>((resolve) => child.on('exit', () => resolve()))
        }
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  // ─── Consent and concurrent edits ─────────────────────────────────────────

  test(
    'CLI-OP-030: should refuse a call that carries a plan digest or an agreement as arguments, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: A model adds a phone number and sends a plan digest with it, as if
        //       echoing one were consent
        const withDigest = await runOp(root, 'add_field', {
          entity: 'Clients',
          name: 'Phone',
          kind: 'phone',
          planHash: sha256Of('the plan of another change'),
        })

        // AND: Another model sends an "I agree" flag with the same change
        const withFlag = await runOp(root, 'add_field', {
          entity: 'Clients',
          name: 'Phone',
          kind: 'phone',
          consent: true,
        })

        // THEN: Both are refused as arguments the operation does not take
        for (const run of [withDigest, withFlag]) {
          expect(run.exitCode).toBe(1)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
        }

        // AND: The file keeps its bytes
        expect(sha256Of(await readConfig(root))).toBe(sha256Of(BASE_YAML))

        // AND: POSITIVE CONTROL: the same change without them is made
        const plain = await runOp(root, 'add_field', {
          entity: 'Clients',
          name: 'Phone',
          kind: 'phone',
        })
        expect(plain.result.status).toBe('done')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-031: should lose no change when five are sent at once: each is in the file or refused as file-changed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      const details = ['Phone', 'Website', 'Vat number', 'Postcode', 'City'] as const
      const kinds = ['phone', 'web-address', 'text', 'text', 'text'] as const
      try {
        // WHEN: Five details are asked for at the same moment, as an assistant
        //       running its calls in parallel would
        const runs = await Promise.all(
          details.map((name, index) =>
            runOp(root, 'add_field', { entity: 'Clients', name, kind: kinds[index] })
          )
        )

        // THEN: Each answer is either done or refused because the file changed
        const after = await readConfig(root)
        for (const [index, run] of runs.entries()) {
          const name = details[index] ?? ''
          const stored = name.toLowerCase().replace(/ /g, '_')
          expect(['done', 'refused'], `${name}: ${run.result.summary}`).toContain(run.result.status)
          if (run.result.status === 'done') {
            // AND: A change answered done is in the file: nothing overwrote it
            expect(after, `${name} answered done but is not in the file`).toContain(
              `name: ${stored}`
            )
          } else {
            // AND: A refused change says the file changed, and wrote nothing of itself
            expect(run.result.reason).toBe('file-changed')
            expect(after).not.toContain(`name: ${stored}`)
          }
        }

        // AND: POSITIVE CONTROL: at least one change was made
        expect(runs.some((run) => run.result.status === 'done')).toBe(true)

        // AND: The app still validates
        const validated = await captureCliCommand('validate', [configOf(root)])
        expect(validated.exitCode, validated.stderr).toBe(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── No HTTP ──────────────────────────────────────────────────────────────

  test(
    'CLI-OP-012: should list no operation on an app served over HTTP, even with the write variable set',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: Clients and invoices served over HTTP with the MCP server on and,
      //        wrongly, the write variable set too
      const app = Bun.YAML.parse(BASE_YAML) as AppEncoded
      await startServerWithSchema(
        { ...app, auth: MCP_AUTH },
        { mode: 'spawn', env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' } }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin client lists the tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: No operation is there: no app changes its own configuration over HTTP
      for (const name of OPERATIONS) {
        expect(mcpClient.findTool(tools, `${APP_NAME}_${name}`), name).toBeUndefined()
      }

      // AND: POSITIVE CONTROL: the admin does see the read-only config tools, so
      //      the list is the populated admin list
      expect(mcpClient.findTool(tools, `${APP_NAME}_config_read`)).toBeDefined()
    }
  )

  test(
    'CLI-OP-066: should list add_automation and add_summary after the six, closed and without length bounds on text, within 1,024 bytes per operation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The binary, and no project at all

      // WHEN: A client asks which operations exist
      const listed = await listOperations()

      // THEN: The six come first, then the two after them, in that order
      //       (`remember`, then `change` and `remove` follow them: DEC-1954, DEC-1966)
      expect(listed.map((operation) => operation.name)).toEqual([...SERVED_OPERATIONS])

      // AND: Each new one says when to use it and closes every object of its input schema
      for (const name of ANSWER_OPERATIONS) {
        const operation = listed.find((candidate) => candidate.name === name)
        expect(operation, name).toBeDefined()
        expect(operation!.description.length, name).toBeGreaterThan(20)
        for (const node of objectNodes(operation!.inputSchema)) {
          expect(node.additionalProperties, `${name}: an open object`).toBe(false)
        }
      }

      // AND: No text in any listing carries a length bound: the engine refuses an
      //      over-long name with its own sentence, and the bytes go to the words
      const serialised = JSON.stringify(
        listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
      )
      expect(serialised).not.toContain('"minLength"')
      expect(serialised).not.toContain('"maxLength"')

      // AND: The full listing holds at most 1,024 bytes per operation: it is read
      //      on request, never on every turn; the per-turn budgets are the MCP
      //      lists' (CLI-MCP-WRITE-037 to -039, DEC-1966 amendment A1)
      expect(utf8Bytes(serialised)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * listed.length)
    }
  )

  test(
    'CLI-OP-091: should answer live once the running app has taken a change made through a link to its folder, never that it shows the next time the app starts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices, served by an app that reloads on save, started
      //        from its folder's real path
      const root = await makeProject(BASE_YAML)
      const linkParent = await mkdtemp(join(tmpdir(), 'sovrium-op-link-'))
      const linked = join(linkParent, 'Atelier Lune')
      await symlink(await realpath(root), linked)
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
      const child = spawn(...sovriumArgv(['start', configOf(await realpath(root)), '--watch']), {
        env: {
          ...process.env,
          PORT: '0',
          SOVRIUM_LOCK_DIR: lockDir,
          SOVRIUM_DATA_DIR: dataDir,
          SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        },
        stdio: 'pipe',
      })
      try {
        const before = await waitForStatus(lockDir, (status) => status.state === 'serving')

        // WHEN: A change is made through the link, as a list that names the folder
        //       another way would make it
        const run = await runOp(
          linked,
          'add_field',
          { entity: 'Clients', name: 'Phone', kind: 'phone' },
          { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
        )

        // THEN: The answer says the running app has it
        expect(run.result.status).toBe('done')
        expect(run.result.live).toBe(true)
        expect(run.result.summary).not.toMatch(/next time the app starts/i)

        // AND: It was true: the app had reloaded and was serving again
        const now = await readStatus(lockDir)
        expect(Number(now.seq)).toBeGreaterThan(Number(before.seq))
        expect(now.state).toBe('serving')
      } finally {
        child.kill('SIGTERM')
        await new Promise<void>((resolve) => child.on('exit', () => resolve()))
        await rm(linkParent, { recursive: true, force: true })
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-240: should answer live only once the running app holds this change, never on a reload that began before it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Clients and invoices served with reload on save, and a save that
      //        adds the city, which the app is still taking
      const app = await serveWatched(BASE_YAML)
      try {
        const email = '      - { id: 2, name: email, label: Email, type: email }\n'
        const withCity = BASE_YAML.replace(
          email,
          `${email}      - { id: 3, name: city, label: City, type: single-line-text }\n`
        )

        // WHEN: The phone is added meanwhile
        const run = await changeDuringReload(app, withCity, [
          'add_field',
          { entity: 'Clients', name: 'Phone', kind: 'phone' },
        ])

        // THEN: The answer says it is live, and at that moment the app holds it,
        //       beside the city of the save before it
        const columns = clientColumns(app)
        expect(run.result.status).toBe('done')
        expect(run.result.live).toBe(true)
        expect(columns).toContain('city')
        expect(columns).toContain('phone')
      } finally {
        await app.dispose()
      }
    }
  )

  test(
    'CLI-OP-241: should keep a change the app takes when it is the save before it that was refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: One client, and a save that lets no two clients share a company,
      //        which the app is still taking
      const app = await serveWatched(BASE_YAML)
      try {
        const lefort = "INSERT INTO clients (company) VALUES ('Lefort')"
        app.database.run(lefort)
        const company = 'label: Company, type: single-line-text, required: true'
        const unique = BASE_YAML.replace(company, `${company}, unique: true`)

        // WHEN: A second Lefort is recorded, which makes the app refuse that save,
        //       and the rule is taken off meanwhile
        const run = await changeDuringReload(
          app,
          unique,
          ['change', { thing: 'Company', in: 'Clients', setting: 'unique', value: false }],
          () => app.database.run(lefort)
        )

        // THEN: The change stays, and the running app has it
        expect(run.result.status).toBe('done')
        expect(run.result.live).toBe(true)
        expect(await readConfig(app.root)).not.toContain('unique: true')
        const now = await readStatus(app.lockDir)
        expect(now.state).toBe('serving')
      } finally {
        await app.dispose()
      }
    }
  )

  test(
    'CLI-OP-242: should answer written and not live yet when an older app applies a reload, and take the change back when it refuses one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app of version 0.52.0, which does not say what its reload read
      // WHEN: A change is made, and that app applies a reload
      // THEN: The change is written, neither live nor to be sent again
      await expectAnswerBesideAnOlderApp('success')

      // WHEN: A change is made, and that app refuses a reload
      // THEN: The change is taken back and refused
      await expectAnswerBesideAnOlderApp('kept')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's ONE regression. It walks every criterion above: the listing the
  // two doors share, one call and one result, the person's comments,
  // live, and the two absences that keep the operations off every surface but
  // the opted-in stdio one.
  // ============================================================================

  test(
    'CLI-OP-REGRESSION: the edit operations stay off every surface but the opted-in stdio one',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      await test.step('CLI-OP-001: the operations listed, every object closed', async () => {
        const listed = await listOperations()
        expect(listed.map((operation) => operation.name)).toEqual([...SERVED_OPERATIONS])
        for (const operation of listed) {
          for (const node of objectNodes(operation.inputSchema)) {
            expect(node.additionalProperties, operation.name).toBe(false)
          }
        }
      })

      await test.step('CLI-OP-002: the MCP tools are the CLI list, only where_is read-only', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const listed = await listOperations()
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [legacyInitializeRequest(1), LIST_TOOLS],
          })
          const tools = toolsOf(session.messages, 2)
          for (const operation of listed) {
            const tool = tools.find(
              (candidate) => candidate.name === `${APP_NAME}_${operation.name}`
            )
            expect(tool?.description).toBe(operation.description)
            expectSameArguments(tool, operation)
            expectOperationHints(tool, operation.name)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-003: no operation listed without the write opt-in', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const session = await runMcpStdioSession({
            args: ['--project', root],
            send: [legacyInitializeRequest(1), LIST_TOOLS],
          })
          const names = toolsOf(session.messages, 2).map((tool) => String(tool.name))
          for (const name of OPERATIONS) {
            expect(names, `${APP_NAME}_${name} listed without the opt-in`).not.toContain(
              `${APP_NAME}_${name}`
            )
          }
          for (const readTool of READ_TOOLS) {
            expect(names, `${readTool} missing: the list itself is broken`).toContain(readTool)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-004: the listings within 1,024 bytes per operation', async () => {
        const listed = await listOperations()
        const serialised = JSON.stringify(
          listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
        )
        expect(utf8Bytes(serialised)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * listed.length)
      })

      await test.step('CLI-OP-005: arguments that do not fit are refused, file untouched', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const typeAsKind = await runOp(root, 'add_field', {
            entity: 'Invoices',
            name: 'Due date',
            kind: 'datetime',
          })
          expect(typeAsKind.exitCode).toBe(1)
          expect(typeAsKind.result.reason).toBe('invalid-arguments')
          expect(typeAsKind.result.summary).toContain('date-and-time')
          const extraKey = await runOp(root, 'add_field', {
            entity: 'Invoices',
            name: 'Due date',
            kind: 'date',
            format: 'DD/MM/YYYY',
          })
          expect(extraKey.result.reason).toBe('invalid-arguments')
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-006: one result object, a plain summary within 500 bytes', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const done = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Phone',
            kind: 'phone',
          })
          const refused = await runOp(root, 'add_field', {
            entity: 'Suppliers',
            name: 'Phone',
            kind: 'phone',
          })
          expect(done.exitCode).toBe(0)
          expect(refused.result.status).toBe('refused')
          for (const run of [done, refused]) {
            expect(JSON.parse(run.stdout.trim())).toEqual(run.result)
            expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
            expect(run.result.summary).not.toMatch(CONFIG_WORDS)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-007: over MCP a refusal is a tool result marked as an error', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              callTool(3, `${APP_NAME}_add_field`, {
                entity: 'Clients',
                name: 'Phone',
                kind: 'phone',
              }),
              callTool(4, `${APP_NAME}_add_field`, {
                entity: 'Suppliers',
                name: 'Phone',
                kind: 'phone',
              }),
            ],
          })
          expect(toolResultOf(session.messages, 3).payload.status).toBe('done')
          const refused = toolResultOf(session.messages, 4)
          expect(refused.isError).toBe(true)
          expect(refused.payload.reason).toBe('unknown-name')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-OP-009: the person's comments and lines keep their bytes", async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await runOp(root, 'add_field', { entity: 'Clients', name: 'Phone', kind: 'phone' })
          expectOnlyInsertions(BASE_YAML, await readConfig(root))
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-010: no running app answers live false', async () => {
        const root = await makeProject(BASE_YAML)
        const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
        try {
          const run = await runOp(
            root,
            'add_field',
            { entity: 'Clients', name: 'Phone', kind: 'phone' },
            { SOVRIUM_LOCK_DIR: lockDir }
          )
          expect(run.result.live).toBe(false)
          expect(run.result.summary).toMatch(/start/i)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(lockDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-011: a running app has taken the change before the answer', async () => {
        const root = await makeProject(BASE_YAML)
        const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
        const child = spawn(...sovriumArgv(['start', configOf(root), '--watch']), {
          env: {
            ...process.env,
            PORT: '0',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
          stdio: 'pipe',
        })
        try {
          const before = await waitForStatus(lockDir, (status) => status.state === 'serving')
          const run = await runOp(
            root,
            'add_field',
            { entity: 'Clients', name: 'Phone', kind: 'phone' },
            { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
          )
          expect(run.result.live).toBe(true)
          const now = await readStatus(lockDir)
          expect(Number(now.seq)).toBeGreaterThan(Number(before.seq))
          expect(now.state).toBe('serving')
        } finally {
          child.kill('SIGTERM')
          await new Promise<void>((resolve) => child.on('exit', () => resolve()))
          await rm(root, { recursive: true, force: true })
          await rm(lockDir, { recursive: true, force: true })
          await rm(dataDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-091: a change made through a link to the folder answers live', async () => {
        const root = await makeProject(BASE_YAML)
        const linkParent = await mkdtemp(join(tmpdir(), 'sovrium-op-link-'))
        const linked = join(linkParent, 'Atelier Lune')
        await symlink(await realpath(root), linked)
        const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
        const child = spawn(...sovriumArgv(['start', configOf(await realpath(root)), '--watch']), {
          env: {
            ...process.env,
            PORT: '0',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: dataDir,
            SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
          },
          stdio: 'pipe',
        })
        try {
          const before = await waitForStatus(lockDir, (status) => status.state === 'serving')
          const run = await runOp(
            linked,
            'add_field',
            { entity: 'Clients', name: 'Phone', kind: 'phone' },
            { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
          )
          expect(run.result.live).toBe(true)
          expect(run.result.summary).not.toMatch(/next time the app starts/i)
          const now = await readStatus(lockDir)
          expect(Number(now.seq)).toBeGreaterThan(Number(before.seq))
        } finally {
          child.kill('SIGTERM')
          await new Promise<void>((resolve) => child.on('exit', () => resolve()))
          await rm(linkParent, { recursive: true, force: true })
          await rm(root, { recursive: true, force: true })
          await rm(lockDir, { recursive: true, force: true })
          await rm(dataDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-240: a change made during a reload answers live once the app holds it', async () => {
        const app = await serveWatched(BASE_YAML)
        try {
          const email = '      - { id: 2, name: email, label: Email, type: email }\n'
          const withCity = BASE_YAML.replace(
            email,
            `${email}      - { id: 3, name: city, label: City, type: single-line-text }\n`
          )
          const run = await changeDuringReload(app, withCity, [
            'add_field',
            { entity: 'Clients', name: 'Phone', kind: 'phone' },
          ])
          const columns = clientColumns(app)
          expect(run.result.status).toBe('done')
          expect(run.result.live).toBe(true)
          expect(columns).toContain('city')
          expect(columns).toContain('phone')
        } finally {
          await app.dispose()
        }
      })

      await test.step('CLI-OP-241: a change the app takes stays when the save before it is refused', async () => {
        const app = await serveWatched(BASE_YAML)
        try {
          const lefort = "INSERT INTO clients (company) VALUES ('Lefort')"
          app.database.run(lefort)
          const company = 'label: Company, type: single-line-text, required: true'
          const unique = BASE_YAML.replace(company, `${company}, unique: true`)
          const run = await changeDuringReload(
            app,
            unique,
            ['change', { thing: 'Company', in: 'Clients', setting: 'unique', value: false }],
            () => app.database.run(lefort)
          )
          expect(run.result.status).toBe('done')
          expect(run.result.live).toBe(true)
          expect(await readConfig(app.root)).not.toContain('unique: true')
          expect((await readStatus(app.lockDir)).state).toBe('serving')
        } finally {
          await app.dispose()
        }
      })

      await test.step('CLI-OP-242: an older app that applies a reload leaves the change written, one that refuses takes it back', async () => {
        await expectAnswerBesideAnOlderApp('success')
        await expectAnswerBesideAnOlderApp('kept')
      })

      await test.step('CLI-OP-032: not live says it waits for a start, then a restart', async () => {
        const root = await makeProject(BASE_YAML)
        const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-op-lock-'))
        const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-op-data-'))
        try {
          const idle = await runOp(
            root,
            'add_field',
            { entity: 'Clients', name: 'Phone', kind: 'phone' },
            { SOVRIUM_LOCK_DIR: lockDir }
          )
          expect(idle.result.waitsFor).toBe('start')
          const child = spawn(...sovriumArgv(['start', configOf(root)]), {
            env: {
              ...process.env,
              PORT: '0',
              SOVRIUM_LOCK_DIR: lockDir,
              SOVRIUM_DATA_DIR: dataDir,
              SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
            },
            stdio: 'pipe',
          })
          try {
            await waitForStatus(lockDir, (status) => status.state === 'serving')
            const startedAt = Date.now()
            const running = await runOp(
              root,
              'add_field',
              { entity: 'Clients', name: 'Website', kind: 'web-address' },
              { SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir }
            )
            expect(running.result.live).toBe(false)
            expect(running.result.waitsFor).toBe('restart')
            expect(running.result.summary).toMatch(/restart/i)
            expect(Date.now() - startedAt).toBeLessThan(20_000)
          } finally {
            child.kill('SIGTERM')
            await new Promise<void>((resolve) => child.on('exit', () => resolve()))
          }
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(lockDir, { recursive: true, force: true })
          await rm(dataDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-030: a plan digest or an agreement is not an argument', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const run = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Phone',
            kind: 'phone',
            planHash: sha256Of('the plan of another change'),
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(sha256Of(await readConfig(root))).toBe(sha256Of(BASE_YAML))
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-031: five changes at once, none answered done is lost', async () => {
        const root = await makeProject(BASE_YAML)
        const details = ['Phone', 'Website', 'Vat number', 'Postcode', 'City'] as const
        const kinds = ['phone', 'web-address', 'text', 'text', 'text'] as const
        try {
          const runs = await Promise.all(
            details.map((name, index) =>
              runOp(root, 'add_field', { entity: 'Clients', name, kind: kinds[index] })
            )
          )
          const after = await readConfig(root)
          for (const [index, run] of runs.entries()) {
            const stored = (details[index] ?? '').toLowerCase().replace(/ /g, '_')
            if (run.result.status === 'done') {
              expect(after).toContain(`name: ${stored}`)
            } else {
              expect(run.result.reason).toBe('file-changed')
              expect(after).not.toContain(`name: ${stored}`)
            }
          }
          expect(runs.some((run) => run.result.status === 'done')).toBe(true)
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-012: no operation listed on an app served over HTTP', async () => {
        const app = Bun.YAML.parse(BASE_YAML) as AppEncoded
        await startServerWithSchema(
          { ...app, auth: MCP_AUTH },
          { mode: 'spawn', env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' } }
        )
        await createAuthenticatedAdmin()
        const adminKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        for (const name of OPERATIONS) {
          expect(mcpClient.findTool(tools, `${APP_NAME}_${name}`), name).toBeUndefined()
        }
        expect(mcpClient.findTool(tools, `${APP_NAME}_config_read`)).toBeDefined()
      })

      await test.step('CLI-OP-066: the two new operations listed after the six, closed, no text bounds, within 1,024 bytes per operation', async () => {
        // GIVEN: The binary, and no project at all

        // WHEN: A client asks which operations exist
        const listed = await listOperations()

        // THEN: The six come first, then the two after them, in that order
        //       (`remember`, then `change` and `remove` follow them: DEC-1954, DEC-1966)
        expect(listed.map((operation) => operation.name)).toEqual([...SERVED_OPERATIONS])

        // AND: Each new one says when to use it and closes every object of its input schema
        for (const name of ANSWER_OPERATIONS) {
          const operation = listed.find((candidate) => candidate.name === name)
          expect(operation, name).toBeDefined()
          expect(operation!.description.length, name).toBeGreaterThan(20)
          for (const node of objectNodes(operation!.inputSchema)) {
            expect(node.additionalProperties, `${name}: an open object`).toBe(false)
          }
        }

        // AND: No text in any listing carries a length bound: the engine refuses an
        //      over-long name with its own sentence, and the bytes go to the words
        const serialised = JSON.stringify(
          listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
        )
        expect(serialised).not.toContain('"minLength"')
        expect(serialised).not.toContain('"maxLength"')

        // AND: The full listing holds at most 1,024 bytes per operation (DEC-1966 amendment A1)
        expect(utf8Bytes(serialised)).toBeLessThanOrEqual(OPERATION_ALLOWANCE * listed.length)
      })
    }
  )
})
