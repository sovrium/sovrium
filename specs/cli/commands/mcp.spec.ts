/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { MCP_AUTH, asApiKey, buildMcpRequestBody } from '@/specs/fixtures/mcp'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for `sovrium mcp` — the read-only config MCP server over stdio
 *
 * Source: docs/user-stories/as-developer/cli/commands/mcp.md
 * US: US-CLI-COMMANDS-MCP
 *
 * The verb spawns no server, opens no database and binds no port: it reads a
 * config file, answers newline-delimited JSON-RPC on stdin, and exits on EOF.
 * Every spec here therefore drives a REAL pipe through `runMcpStdioSession`
 * rather than an HTTP client — `mcpClient.connect('stdio')` deliberately throws,
 * because a request-context helper cannot express a process lifecycle.
 *
 * The server is DUAL-ERA (DEC-154): a legacy `initialize` and a modern
 * `server/discover` are both answered, because Claude Code connects stdio
 * servers on the legacy runtime by default while the current spec revision has
 * removed `initialize` entirely. `-001` and `-002` are the two halves of that.
 */

const APP_NAME = 'fieldnotes'

/** Fully-qualified names of the four tools A8 surface 9 authorises. */
const CONFIG_TOOLS = [
  `${APP_NAME}_config_read`,
  `${APP_NAME}_config_validate`,
  `${APP_NAME}_config_schema`,
  `${APP_NAME}_config_status`,
] as const

/** Shaped like a hardcoded key and built when the test runs, so that no file holds one. */
const HARDCODED_KEY = ['sk', 'live', 'NotARealKeyFieldNotes'].join('_')

/**
 * A realistic two-file project: an `app.yaml` entry point that `$ref`s a table
 * partial, plus three `env[]` declarations chosen to exercise the redactor's
 * three branches in one read — a `$env` reference that MUST survive, a
 * hardcoded literal that MUST NOT, and an `secret: false` opt-out that must
 * come back verbatim.
 *
 * Verified to decode: `sovrium validate --json` reports
 * `{"valid":true,"findings":[],"notices":[]}` against exactly these bytes.
 */
const APP_YAML = `name: ${APP_NAME}
version: 1.2.0
description: Site-visit notes for a field-service team
env:
  - key: UPSTREAM_TOKEN
    description: Token forwarded to the dispatch API
    default: $env.DISPATCH_TOKEN
  - key: LEGACY_API_KEY
    description: Hardcoded during the 2024 migration, still read by one automation
    default: ${HARDCODED_KEY}
  - key: DISPATCH_PORT
    description: Port the dispatch API listens on
    default: '8443'
    secret: false
tables:
  - $ref: ./config/tables/visits.yaml
`

const VISITS_YAML = `name: visits
fields:
  - { id: 1, name: site, type: single-line-text, required: true }
  - { id: 2, name: visited_on, type: date }
  - { id: 3, name: notes, type: long-text }
`

/**
 * The same table with one typo. `sovrium validate --json` reports exactly one
 * finding against it:
 *   path      tables[0].fields[1]
 *   message   Unknown property 'defalt' on field type 'date'
 *   accepted  [… "default" …]
 *   sourceFile visits.yaml
 * Those four values are what `_config_validate` must reproduce, because A8's
 * whole point is that an AI reads ONE vocabulary whether it asked or was told.
 */
const VISITS_YAML_WITH_TYPO = `name: visits
fields:
  - { id: 1, name: site, type: single-line-text, required: true }
  - { id: 2, name: visited_on, type: date, defalt: today }
`

/**
 * The same table whose date field defaults to "next week". It decodes, and the
 * default is kept as written; `sovrium validate` accepts it and prints one
 * warning naming the table, the field and the value.
 */
const VISITS_YAML_WITH_UNDATED_DEFAULT = `name: visits
fields:
  - { id: 1, name: site, type: single-line-text, required: true }
  - { id: 2, name: visited_on, type: date, default: next week }
`

/** The start of the warning `sovrium validate` prints for that default. */
const UNDATED_DEFAULT_WARNING = `Table 'visits' field 'visited_on': default "next week" is no date, and is kept as written`

/**
 * The credential a mistyped `env:` block hands the decoder.
 *
 * `EXAMPLE` rather than a realistic key shape, so the string is greppable in a
 * failure message and never reads as a real secret loose in the tree.
 */
const LEAKED_SECRET = 'sk_live_EXAMPLE'

/**
 * An entry point whose `env:` is a MAPPING rather than a list of declarations.
 *
 * The decode fails, and `reportInput: true` renders the rejected value into the
 * message a person reads in the terminal — which for an `env:` block is a
 * credential by definition. The machine answer carries the shape alone.
 *
 * Deliberately a DIFFERENT failure from `VISITS_YAML_WITH_TYPO`: that one is an
 * excess property, whose finding names a KEY — structural, and CLI-COMMANDS-MCP-006
 * requires it to survive. This one is a rejected VALUE at a free-form position,
 * which is the shape that must not travel.
 */
const APP_YAML_ENV_AS_MAPPING = `name: ${APP_NAME}
version: 1.2.0
description: Site-visit notes for a field-service team
env:
  STRIPE_SECRET_KEY: ${LEAKED_SECRET}
tables:
  - $ref: ./config/tables/visits.yaml
`

/** Scaffold the two-file project and return its root. */
async function makeProject(table: string = VISITS_YAML, app: string = APP_YAML): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-stdio-'))
  await mkdir(join(root, 'config', 'tables'), { recursive: true })
  await writeFile(join(root, 'app.yaml'), app, 'utf-8')
  await writeFile(join(root, 'config', 'tables', 'visits.yaml'), table, 'utf-8')
  return root
}

/** The `result` object of the response carrying `id`, or `undefined`. */
function resultOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> | undefined {
  const response = findJsonRpcResponse(messages, id)
  const result = response?.result
  return typeof result === 'object' && result !== null
    ? (result as Record<string, unknown>)
    : undefined
}

/** A tool result's payload — every Sovrium tool answers `content[0].text` as JSON. */
function toolPayload(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> {
  const result = resultOf(messages, id)
  const content = result?.content as ReadonlyArray<{ readonly text?: string }> | undefined
  const text = content?.[0]?.text
  expect(text, `tools/call id=${String(id)} returned no text content`).toBeDefined()
  return JSON.parse(text as string) as Record<string, unknown>
}

/** A legacy-era `tools/call` body (no `_meta` envelope — the process is pinned legacy). */
function callTool(id: number, name: string, args: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }
}

/**
 * CLI-COMMANDS-MCP-013 — `_config_validate` reports the shape, never the value.
 *
 * GIVEN a project whose `app.yaml` writes `env:` as a mapping holding
 *       `sk_live_EXAMPLE`
 * WHEN an AI calls `{app}_config_validate` over stdio
 * THEN the tool still answers `valid: false` with findings naming the expected
 *      type and the offending key — and the credential appears nowhere in the
 *      JSON-RPC response.
 *
 * ## Why this channel differs from the other three
 *
 * The other three are read by a program that then decides what to do. This one is
 * read by a language model, whose reading of a tool result IS its transcript —
 * carried forward through the rest of the session, and in the desktop loop that
 * session belongs to whatever assistant the user brought. A credential echoed
 * here does not merely reach a log the operator could have opened; it reaches a
 * context the operator does not control and may not be able to inspect.
 *
 * It is also the channel most likely to see this exact mistake. `env:` as a
 * mapping is what an AI writes when it is pattern-matching on `docker-compose`
 * or a `.env` file, and `_config_validate` is the tool it calls immediately
 * afterwards to check its own work.
 *
 * ## Why the assertion is on the whole response
 *
 * `toolPayload` unwraps `content[0].text`, but a JSON-RPC error, a second content
 * block or a future `_meta` field would all carry the message too. The promise is
 * about what the process writes to stdout, so the assertion reads the raw
 * session output — which is also what an AI's transport actually consumes.
 *
 * ## Why MCP-006 must stay green beside it
 *
 * That criterion asserts the excess-property finding still reads
 * `Unknown property 'defalt' on field type 'date'` — a KEY, which is structural
 * and is the thing the AI has to delete. Stripping values must not touch it, and
 * the two criteria together draw the line: the name of what was written stays,
 * what was written at a free-form position goes.
 */
async function expectConfigValidateToOmitTheConfigValue(): Promise<void> {
  const root = await makeProject(VISITS_YAML, APP_YAML_ENV_AS_MAPPING)
  try {
    const session = await runMcpStdioSession({
      args: ['--project', root],
      send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
    })

    const payload = toolPayload(session.messages, 2)

    // Control: the tool really ran and really refused this config. An answer of
    // `valid: true`, or a transport error, would satisfy the absence below for a
    // reason that has nothing to do with stripping.
    expect(
      payload.valid,
      `_config_validate did not refuse a config whose \`env:\` is a mapping, so this run says ` +
        `nothing about what a refusal carries:\n${JSON.stringify(payload)}`
    ).toBe(false)

    const findings = (payload.findings ?? []) as ReadonlyArray<Record<string, unknown>>
    expect(
      findings.length,
      `the refusal carried no findings, so their emptiness rather than any stripping would ` +
        `explain the absence below:\n${JSON.stringify(payload)}`
    ).toBeGreaterThan(0)

    // AND: the diagnosis survives — what shape belongs, and where.
    const text = findings.map((finding) => String(finding.message ?? '')).join('\n')
    expect(text, `the findings no longer name the expected type:\n${text}`).toContain(
      'Expected array'
    )
    expect(
      text,
      `the findings no longer name the offending key, so the AI is told that something is wrong ` +
        `and not where to look:\n${text}`
    ).toContain('env')

    // THEN: the credential is nowhere on stdout — which is the whole of what the
    // AI's transport consumes and therefore of what enters its context.
    expect(
      session.stdout,
      `_config_validate handed the config's own credential back to the assistant that asked, ` +
        `where it enters a transcript the operator does not control:\n${session.stdout}`
    ).not.toContain(LEAKED_SECRET)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** The eleven agent skills the binary ships, served as prompts (DEC-166). */
const EXPECTED_SKILLS = [
  'sovrium-agents',
  'sovrium-app',
  'sovrium-automations',
  'sovrium-data-model',
  'sovrium-design',
  'sovrium-pages',
  'sovrium-performance',
  'sovrium-report-issue',
  'sovrium-security',
  'sovrium-seo-geo',
  'sovrium-translate',
] as const

/** A legacy-era request with no `_meta` envelope — the process is pinned legacy. */
function rpc(id: number, method: string, params: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method, params }
}

/**
 * The `SKILL.md` body `sovrium skills` writes for `name`, frontmatter removed —
 * the reference a prompt must equal, so the two projections of one embedded
 * source cannot drift.
 */
async function writtenSkillBody(name: string): Promise<string> {
  const out = await mkdtemp(join(tmpdir(), 'sovrium-mcp-skills-'))
  try {
    const { exitCode, stderr } = await captureCliCommand('skills', ['--output', out])
    expect(exitCode, stderr).toBe(0)
    const text = readFileSync(join(out, '.claude', 'skills', name, 'SKILL.md'), 'utf-8')
    return text.replace(/^---\n[\s\S]*?\n---\n?/, '')
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}

/** The single text of a `prompts/get` result, after asserting its one-message shape. */
function promptText(result: Record<string, unknown> | undefined): string {
  const messages = result?.messages as
    | ReadonlyArray<{ readonly role?: string; readonly content?: { type?: string; text?: string } }>
    | undefined
  expect(messages, 'prompts/get returned no messages').toHaveLength(1)
  expect(messages?.[0]?.role).toBe('user')
  expect(messages?.[0]?.content?.type).toBe('text')
  return messages?.[0]?.content?.text ?? ''
}

// ─── The project's own brief ────────────────────────────────────────────────

/** The prompt name the project's own `PROMPT.md` / `CLAUDE.md` are served under. */
const BRIEF_PROMPT = 'project-brief'

/** The per-file cap the brief reads up to: 256 KiB. */
const BRIEF_FILE_CAP_BYTES = 256 * 1024

/**
 * A starter app's `PROMPT.md` — written for the AI that will build the app. It
 * carries non-ASCII on purpose (an em dash, accented words), so a decoder that
 * read the bytes as Latin-1 instead of UTF-8 could not pass the byte-equality
 * assertions below.
 */
const PROMPT_MD = `# Fieldnotes — what to build

Fieldnotes is a visit log for a small field team: each visit records a site, a date,
the person who went and what they found.

Build the visits table first, then a page listing this week's visits grouped by site.
Keep the copy plain: the team reads it on a phone at the site gate — café, chantier,
entrepôt.
`

/** A starter app's `CLAUDE.md` — written for whoever edits the project next. */
const CLAUDE_MD = `# Working on Fieldnotes

This folder is a Sovrium app. The configuration is app.yaml plus the files under config/.
Run \`sovrium validate\` after every edit, and keep table and field names in English.
`

/** The `CLAUDE.md` a portable scaffold writes: one line importing `AGENTS.md`. */
const POINTER_CLAUDE_MD = '@AGENTS.md\n'

/** Write the brief files a starter app carries at its root. */
async function writeBrief(
  root: string,
  files: { readonly prompt?: string | Uint8Array; readonly claude?: string | Uint8Array }
): Promise<void> {
  if (files.prompt !== undefined) await writeFile(join(root, 'PROMPT.md'), files.prompt)
  if (files.claude !== undefined) await writeFile(join(root, 'CLAUDE.md'), files.claude)
}

/** The prompts a `prompts/list` response carries, or `[]`. */
function promptsOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): ReadonlyArray<Record<string, unknown>> {
  return (resultOf(messages, id)?.prompts ?? []) as ReadonlyArray<Record<string, unknown>>
}

/** The JSON-RPC error code of the response carrying `id`, or `undefined`. */
function errorCodeOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): number | undefined {
  return (findJsonRpcResponse(messages, id)?.error as { readonly code?: number } | undefined)?.code
}

/**
 * A `sovrium mcp` session driven ONE request at a time.
 *
 * `runMcpStdioSession` writes every message before it reads any answer, so it
 * cannot change the disk BETWEEN two requests — and "an edit shows without a
 * restart" is exactly a claim about what happens between two requests. This
 * helper writes one request, reads stdout until the answer carrying its id has
 * arrived, and only then returns, so the caller can edit a file and ask again
 * on the same process.
 */
function openSteppedMcpSession(root: string) {
  const [command, args] = sovriumArgv(['mcp', '--project', root])
  const child = Bun.spawn([command, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: childBaseEnv(),
  })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  const received: Record<string, unknown>[] = []
  const pending = { text: '' }

  const readUntil = async (id: number): Promise<ReadonlyArray<Record<string, unknown>>> => {
    if (received.some((message) => message.id === id)) return received
    const { value, done } = await reader.read()
    if (done) throw new Error(`sovrium mcp closed stdout before answering id=${String(id)}`)
    pending.text += decoder.decode(value, { stream: true })
    const lines = pending.text.split('\n')
    pending.text = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim().length > 0) received.push(JSON.parse(line) as Record<string, unknown>)
    }
    return readUntil(id)
  }

  return {
    /** Send one request and resolve with every message received so far, its answer included. */
    async send(message: Record<string, unknown>): Promise<ReadonlyArray<Record<string, unknown>>> {
      const id = message.id as number
      child.stdin.write(`${JSON.stringify(message)}\n`)
      await child.stdin.flush()
      return readUntil(id)
    },
    /** Close stdin — the EOF the verb exits on — and wait for the exit. */
    async close(): Promise<number | null> {
      await child.stdin.end()
      await child.exited
      return child.exitCode
    },
    kill(): void {
      child.kill()
    },
  }
}

// ─── Answers that fit a small model (CLI-COMMANDS-MCP-030 to -036) ──────────

/**
 * The most bytes one answer of the stdio MCP may hold, counted in UTF-8 over
 * what reaches the model: the text of a tool result, or the JSON-RPC error.
 * One retrieval result in the context budget of the weakest supported model.
 */
const ANSWER_CEILING_BYTES = 4096

/** What a part of an answer that is not whole says about the rest. */
interface PartialNote {
  readonly total?: number
  readonly next?: Record<string, unknown>
  readonly how?: string
}

/** The text one `tools/call` answered, a tool result's text or the serialised error. */
function answerTextOf(messages: ReadonlyArray<Record<string, unknown>>, id: number): string {
  const response = findJsonRpcResponse(messages, id)
  expect(response, `no JSON-RPC response for id=${String(id)}`).toBeDefined()
  if (response?.error !== undefined) return JSON.stringify(response.error)
  const content = resultOf(messages, id)?.content as
    ReadonlyArray<{ readonly text?: string }> | undefined
  return content?.[0]?.text ?? ''
}

/** Assert the answer carrying `id` fits the ceiling, and return its text. */
function expectAnswerWithinCeiling(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number,
  what: string
): string {
  const text = answerTextOf(messages, id)
  expect(
    Buffer.byteLength(text, 'utf-8'),
    `${what} answered ${String(Buffer.byteLength(text, 'utf-8'))} bytes, over the ` +
      `${String(ANSWER_CEILING_BYTES)} one answer may hold:\n${text.slice(0, 400)}…`
  ).toBeLessThanOrEqual(ANSWER_CEILING_BYTES)
  return text
}

/** The `partial` note of a payload, asserting it says how to get the rest. */
function expectPartial(payload: Record<string, unknown>, what: string): PartialNote {
  const note = payload.partial as PartialNote | undefined
  expect(
    note,
    `${what} is not whole but does not say so (no \`partial\`):\n${JSON.stringify(payload).slice(0, 400)}`
  ).toBeDefined()
  expect(
    String(note?.how ?? '').length,
    `${what}'s \`partial\` says nothing about the rest`
  ).toBeGreaterThan(0)
  return note as PartialNote
}

/**
 * Call one tool, then follow each part's `partial.next` until there is none,
 * one stdio session per part as a client would. Every part is asserted within
 * the ceiling; the payloads come back in order.
 */
async function followParts(options: {
  readonly root: string
  readonly tool: string
  readonly args?: Record<string, unknown>
  readonly env?: Record<string, string>
}): Promise<ReadonlyArray<Record<string, unknown>>> {
  const parts: Array<Record<string, unknown>> = []
  // The arguments of the next part, read from the last one.
  let args: Record<string, unknown> | undefined = options.args ?? {}
  // A bounded walk, never a wait: 25 parts is far more than any fixture here needs.
  for (let index = 0; args !== undefined && index < 25; index += 1) {
    const session = await runMcpStdioSession({
      args: ['--project', options.root],
      ...(options.env === undefined ? {} : { env: options.env }),
      send: [legacyInitializeRequest(1), callTool(2, options.tool, args)],
    })
    const text = expectAnswerWithinCeiling(
      session.messages,
      2,
      `${options.tool} part ${String(index + 1)}`
    )
    const payload = JSON.parse(text) as Record<string, unknown>
    parts.push(payload)
    args = (payload.partial as PartialNote | undefined)?.next
  }
  expect(args, `${options.tool} still offered a next part after 25`).toBeUndefined()
  return parts
}

/** The JSON Schema document `sovrium schema` prints: the oracle for every schema answer. */
async function exportedSchema(): Promise<Record<string, unknown>> {
  const { exitCode, stdout, stderr } = await captureCliCommand('schema', [])
  expect(exitCode, stderr).toBe(0)
  return JSON.parse(stdout) as Record<string, unknown>
}

/** Follow `$ref: '#/$defs/X'` through the document `root`. */
function derefSchema(node: unknown, root: Record<string, unknown>): Record<string, unknown> {
  const record = (node ?? {}) as Record<string, unknown>
  const ref = record.$ref
  if (typeof ref !== 'string') return record
  const defs = root.$defs as Record<string, unknown>
  return derefSchema(defs[ref.slice('#/$defs/'.length)], root)
}

/** Every field type the exported schema accepts under `tables.fields`. */
function fieldTypesOf(root: Record<string, unknown>): readonly string[] {
  const properties = root.properties as Record<string, unknown>
  const unwrap = (node: unknown): Record<string, unknown> => {
    const here = derefSchema(node, root)
    const branches = (here.anyOf ?? here.oneOf) as ReadonlyArray<unknown> | undefined
    const real = branches
      ?.map((branch) => derefSchema(branch, root))
      .filter((b) => b.type !== 'null')
    return real?.length === 1 ? unwrap(real[0]) : here
  }
  const tables = unwrap(unwrap(properties.tables).items)
  const fields = unwrap((tables.properties as Record<string, unknown>).fields)
  const union = derefSchema(fields.items, root)
  const variants = (union.anyOf ?? union.oneOf) as ReadonlyArray<unknown>
  return variants.flatMap((variant) => {
    const type = (derefSchema(variant, root).properties as Record<string, unknown> | undefined)
      ?.type as { readonly const?: string; readonly enum?: readonly string[] } | undefined
    const value = type?.const ?? type?.enum?.[0]
    return value === undefined ? [] : [value]
  })
}

/** Business words for the many-tables fixture: forty crews of a field-service firm. */
const CREW_REGIONS = [
  'north',
  'south',
  'east',
  'west',
  'harbour',
  'airport',
  'valley',
  'hills',
] as const
const CREW_SHIFTS = ['early', 'day', 'late', 'night', 'weekend'] as const

/** One table of a field-service firm, six details each carrying a description. */
const crewTableYaml = (id: number, name: string): string => `  - id: ${String(id)}
    name: ${name}
    fields:
      - { id: 1, name: lead, type: single-line-text, description: The technician who leads this crew on site }
      - { id: 2, name: van, type: single-line-text, description: Registration of the van the crew drives }
      - { id: 3, name: starts_at, type: datetime, description: When the crew is expected at the depot }
      - { id: 4, name: jobs_planned, type: integer, description: How many visits are planned for the shift }
      - { id: 5, name: overtime_rate, type: currency, currency: EUR, description: Hourly rate paid past the shift }
      - { id: 6, name: notes, type: long-text, description: Anything dispatch must know before the crew leaves }
`

/** The forty crew table names, region by shift. */
const CREW_TABLES: readonly string[] = CREW_REGIONS.flatMap((region) =>
  CREW_SHIFTS.map((shift) => `crew_${region}_${shift}`)
)

test.describe('US-CLI-COMMANDS-MCP: `sovrium mcp` Serves the Config Read Tools over stdio', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-MCP-001: a legacy `initialize` is answered with the client protocolVersion, capabilities.tools and serverInfo',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project directory, and the opening message a default-configured
      //        Claude Code or Claude Desktop actually sends to a stdio server
      const root = await makeProject()
      try {
        // WHEN: The verb is opened with a legacy `initialize` naming 2025-11-25,
        //       followed by the `notifications/initialized` a real client sends
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1, '2025-11-25'),
            { jsonrpc: '2.0', method: 'notifications/initialized' },
          ],
        })

        // THEN: The handshake is answered — not refused. Erroring here is modern-era
        //       behaviour and leaves a legacy client with no fall-forward at all.
        const result = resultOf(session.messages, 1)
        expect(result, `no result for initialize. stderr:\n${session.stderr}`).toBeDefined()

        // AND: The client's own revision is echoed back, because the server supports it
        expect(result?.protocolVersion).toBe('2025-11-25')

        // AND: Tool capability is declared, and the server names itself `sovrium`
        expect(result?.capabilities).toMatchObject({ tools: {} })
        expect(result?.serverInfo).toMatchObject({ name: 'sovrium' })
        expect(typeof (result?.serverInfo as { version?: unknown })?.version).toBe('string')

        // AND: The notification drew no response — a JSON-RPC notification has no id
        //      and must never be answered
        expect(session.messages).toHaveLength(1)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-002: a modern `server/discover` is answered with supportedVersions and serverInfo in the result _meta',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project directory and a client that opens on the CURRENT spec
      //        revision — the other half of the dual-era contract
      const root = await makeProject()
      try {
        // WHEN: The session opens with `server/discover` carrying the modern
        //       `_meta` envelope (the same builder the HTTP specs use)
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [buildMcpRequestBody(1, 'server/discover')],
        })

        // THEN: The server advertises the modern era it speaks
        const result = resultOf(session.messages, 1)
        expect(result, `no result for server/discover. stderr:\n${session.stderr}`).toBeDefined()
        expect(result?.supportedVersions).toEqual(['2026-07-28'])

        // AND: Identity travels in the response `_meta`, not in a body field —
        //      `2026-07-28` has no `serverInfo` body key at all
        const meta = result?._meta as Record<string, unknown> | undefined
        expect(meta?.['io.modelcontextprotocol/serverInfo']).toMatchObject({ name: 'sovrium' })
        expect(result?.serverInfo).toBeUndefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-003: stdout carries JSON only — the auto-discovery notice goes to stderr',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose config was never named on the command line, so the
      //        CLI resolves `app.yaml` by discovery and has something to announce.
      //        This is the one condition under which the purity claim can fail.
      const root = await makeProject()
      try {
        // WHEN: A session runs against that directory
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), { jsonrpc: '2.0', id: 2, method: 'tools/list' }],
        })

        // THEN: Every single stdout line is a JSON message. The MCP stdio binding
        //       makes this a MUST NOT, and a stray line desynchronises any client
        //       that is not the lenient reference SDK.
        expect(
          session.unparsedStdoutLines,
          `these stdout lines are not MCP messages:\n${session.unparsedStdoutLines.join('\n')}`
        ).toEqual([])

        // AND: POSITIVE CONTROL — the notice was not merely absent from stdout, it
        //      was emitted, on stderr. Without this the assertion above would pass
        //      just as happily against a verb that printed nothing anywhere, which
        //      is exactly what an unimplemented verb does.
        expect(session.stderr).toContain('app.yaml')
        expect(session.stderr).toContain('auto-discovered')

        // AND: The session still worked — purity is not achieved by silence
        expect(resultOf(session.messages, 2)).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-004: `tools/list` returns exactly the four config tools and no table tool',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project declaring a `visits` table — which on the HTTP surface
      //        would compile to `fieldnotes_visits_list` and four siblings
      const root = await makeProject()
      try {
        // WHEN: The client lists tools
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), { jsonrpc: '2.0', id: 2, method: 'tools/list' }],
        })

        // THEN: The four config tools are present, namespaced by `app.name`
        const tools = resultOf(session.messages, 2)?.tools as
          ReadonlyArray<{ readonly name: string }> | undefined
        expect(tools, `no tools/list result. stderr:\n${session.stderr}`).toBeDefined()
        const names = (tools ?? []).map((tool) => tool.name).sort()
        expect(names).toEqual([...CONFIG_TOOLS].sort())

        // AND: NOTHING else. A table tool would need a database this process
        //      deliberately never opens, so listing one would advertise a call
        //      that cannot be served.
        expect(names.some((name) => name.includes('_visits_'))).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-005: `_config_read` returns the redacted config, its files and its configHash',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose `env[]` carries all three redaction cases
      const root = await makeProject()
      try {
        // WHEN: The AI asks what this instance is configured to do
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_read`)],
        })
        const payload = toolPayload(session.messages, 2)

        // THEN: The booted config comes back, identified and hashed
        const config = payload.config as Record<string, unknown>
        expect(config.name).toBe(APP_NAME)
        expect(config.version).toBe('1.2.0')
        expect(typeof payload.configHash).toBe('string')
        expect((payload.configHash as string).length).toBeGreaterThan(0)

        // AND: Both files of the `$ref` graph are named — a single-entry list would
        //      send an AI editing `visits.yaml` looking for a file it never saw
        const files = payload.files as readonly string[]
        expect(files.some((file) => file.endsWith('app.yaml'))).toBe(true)
        expect(files.some((file) => file.endsWith(join('tables', 'visits.yaml')))).toBe(true)

        // AND: Redaction ran, and ran on the RIGHT things. A `$env` reference is a
        //      variable NAME and survives; a hardcoded literal does not; an explicit
        //      `secret: false` opt-out comes back verbatim.
        const env = config.env as ReadonlyArray<Record<string, unknown>>
        const byKey = (key: string) => env.find((entry) => entry.key === key)
        expect(byKey('UPSTREAM_TOKEN')?.default).toBe('$env.DISPATCH_TOKEN')
        expect(byKey('LEGACY_API_KEY')?.default).not.toBe(HARDCODED_KEY)
        expect(byKey('DISPATCH_PORT')?.default).toBe('8443')

        // AND: the literal appears NOWHERE in the serialised payload, not merely at
        //      the path it was declared on
        expect(JSON.stringify(payload)).not.toContain(HARDCODED_KEY)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-006: `_config_validate` reports the on-disk findings in `validate --json` vocabulary',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose table partial carries one typo — `defalt` for
      //        `default` — the shape an AI produces and must be told about
      const root = await makeProject(VISITS_YAML_WITH_TYPO)
      try {
        // WHEN: The AI asks whether what it just wrote is valid
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
        })
        const payload = toolPayload(session.messages, 2)

        // THEN: An invalid config is a normal RESULT, not a tool error — the AI has
        //       to be able to read the verdict rather than catch it
        expect(payload.valid).toBe(false)
        expect(Array.isArray(payload.notices)).toBe(true)

        // AND: The finding is the exact one `sovrium validate --json` reports, field
        //       for field, because one vocabulary is the whole point of ConfigFinding
        const findings = payload.findings as ReadonlyArray<Record<string, unknown>>
        expect(findings).toHaveLength(1)
        expect(findings[0]).toMatchObject({
          path: 'tables[0].fields[1]',
          message: "Unknown property 'defalt' on field type 'date'",
          sourceFile: 'visits.yaml',
          severity: 'error',
        })

        // AND: `accepted` names what could be written instead — the one field that
        //      tells the AI what to DO rather than what went wrong
        expect(findings[0]?.accepted).toContain('default')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-007: `_config_schema` with no path answers the index of the top-level keys, never the document, and a sub-schema for a dotted path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and an AI that needs to know what a table may declare
      const root = await makeProject()
      try {
        // WHEN: The schema is requested with no path, then narrowed to one dotted path
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            callTool(2, `${APP_NAME}_config_schema`),
            callTool(3, `${APP_NAME}_config_schema`, { path: 'tables' }),
            callTool(4, `${APP_NAME}_config_schema`, { path: 'tables.nosuchkey' }),
          ],
        })

        // THEN: No path is the index of the top-level keys, marked partial, never
        //       the 3.5 MB document no model can hold; its `how` names the
        //       `sovrium schema` verb for a client that wants the whole document
        const whole = toolPayload(session.messages, 2)
        expect(whole.$id).toBeUndefined()
        expect(whole.$schema).toBeUndefined()
        const note = whole.partial as { readonly how?: string } | undefined
        expect(note?.how).toContain('sovrium schema')

        // AND: A dotted path answers that node, not the top-level index again — an
        //      answer identical to the index would satisfy "returns an object"
        //      while ignoring the argument entirely
        const narrowed = toolPayload(session.messages, 3)
        expect(narrowed).not.toEqual(whole)
        expect(JSON.stringify(narrowed)).toContain('fields')

        // AND: An unresolvable path is refused with the keys that DO resolve, rather
        //      than with an empty object an AI would read as "tables declares nothing"
        const refusal = findJsonRpcResponse(session.messages, 4)
        const refusalText = JSON.stringify(refusal)
        expect(refusalText).toContain('nosuchkey')
        expect(refusalText).toContain('fields')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-008: `_config_status` returns the status.json document, or not-running when none exists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with no instance running against it
      const root = await makeProject()
      const lockDir = join(root, 'run')
      try {
        // WHEN: Status is asked for with nothing having written a status file
        const absent = await runMcpStdioSession({
          args: ['--project', root],
          env: { SOVRIUM_LOCK_DIR: lockDir },
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_status`)],
        })

        // THEN: The absence is reported as a state, not as an error. An AI polling
        //       after an edit must be able to tell "nothing is running" from "the
        //       read failed", and only a deliberate value does that.
        expect(toolPayload(absent.messages, 2)).toMatchObject({ state: 'not-running' })

        // WHEN: A running instance has published a rejected save
        await mkdir(lockDir, { recursive: true })
        await writeFile(
          join(lockDir, 'status.json'),
          JSON.stringify({
            seq: 4,
            state: 'rejected',
            pid: 4242,
            port: 3000,
            configHash: '9f2c1ab77e04',
            configPath: join(root, 'app.yaml'),
            updatedAt: '2026-09-22T09:41:07.412Z',
            lastReload: {
              at: '2026-09-22T09:41:07.401Z',
              kind: 'restart',
              durationMs: 61,
              outcome: 'kept',
              phase: 'preflight',
              findings: [
                {
                  path: 'tables[0].fields[1]',
                  message: "Unknown property 'defalt' on field type 'date'",
                  severity: 'error',
                },
              ],
            },
          }),
          'utf-8'
        )
        const present = await runMcpStdioSession({
          args: ['--project', root],
          env: { SOVRIUM_LOCK_DIR: lockDir },
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_status`)],
        })

        // THEN: The document comes back whole — the refusal AND its findings. A
        //       reader that got only `state` could not tell the AI what to fix.
        const payload = present.messages.length > 0 ? toolPayload(present.messages, 2) : {}
        expect(payload).toMatchObject({ seq: 4, state: 'rejected', port: 3000 })
        const lastReload = payload.lastReload as Record<string, unknown>
        expect(lastReload.outcome).toBe('kept')
        expect(lastReload.phase).toBe('preflight')
        expect(lastReload.findings).toHaveLength(1)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-009: an unknown JSON-RPC method is answered -32601 rather than by closing the pipe',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a client that asks for a surface Sovrium does not serve
      const root = await makeProject()
      try {
        // WHEN: `resources/list` — a real MCP method Sovrium deliberately declines —
        //       arrives, followed by an ordinary request
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            { jsonrpc: '2.0', id: 2, method: 'resources/list' },
            { jsonrpc: '2.0', id: 3, method: 'tools/list' },
          ],
        })

        // THEN: The refusal is a JSON-RPC error naming the method, not a dropped
        //       connection. A client that loses the pipe reports "server crashed".
        const error = findJsonRpcResponse(session.messages, 2)?.error as
          { readonly code?: number; readonly message?: string } | undefined
        expect(
          error,
          `no error response for resources/list. stderr:\n${session.stderr}`
        ).toBeDefined()
        expect(error?.code).toBe(-32_601)

        // AND: The session SURVIVED it — the request after the refusal is answered,
        //      which is the half that proves the pipe was never closed
        expect(resultOf(session.messages, 3)).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-010: closing stdin exits 0 and leaves no lock file, status file or database behind',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project directory whose contents are known exactly
      const root = await makeProject()
      const dataDir = join(root, '.sovrium')
      try {
        // WHEN: A full session runs and stdin closes
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { SOVRIUM_DATA_DIR: dataDir },
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_read`)],
        })

        // THEN: EOF is a clean exit, not a signal death. A client that stops writing
        //       is a client that quit, and quitting is not an error.
        expect(session.exitCode, `stderr:\n${session.stderr}`).toBe(0)

        // AND: The process left nothing behind. Every artifact below belongs to a
        //      SERVER, and this verb is emphatically not one — a lock file in
        //      particular would make the next `sovrium start` refuse to boot.
        expect(existsSync(join(dataDir, 'lock'))).toBe(false)
        expect(existsSync(join(dataDir, 'status.json'))).toBe(false)
        const dataDirEntries = existsSync(dataDir) ? readdirSync(dataDir) : []
        expect(
          dataDirEntries.filter((entry) => entry.includes('.sqlite') || entry.includes('.db')),
          `the verb opened a database: ${dataDirEntries.join(', ')}`
        ).toEqual([])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-011: `--project` reads that directory, overriding SOVRIUM_PROJECT_DIR and the cwd',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three distinct projects, one per resolution rung, each identifiable
      //        by its own app name — so "which one was read" is decidable rather
      //        than inferred from whether anything was read at all
      const flagged = await makeProject()
      const environed = await mkdtemp(join(tmpdir(), 'sovrium-mcp-env-'))
      const current = await mkdtemp(join(tmpdir(), 'sovrium-mcp-cwd-'))
      try {
        await writeFile(join(environed, 'app.yaml'), 'name: fromenvvar\n', 'utf-8')
        await writeFile(join(current, 'app.yaml'), 'name: fromcwd\n', 'utf-8')

        // WHEN: All three are supplied at once and the flag is present
        const withFlag = await runMcpStdioSession({
          args: ['--project', flagged],
          cwd: current,
          env: { SOVRIUM_PROJECT_DIR: environed },
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_read`)],
        })

        // THEN: The flag wins over both
        expect((toolPayload(withFlag.messages, 2).config as Record<string, unknown>).name).toBe(
          APP_NAME
        )

        // WHEN: The flag is dropped, leaving the env var and the cwd
        const withEnv = await runMcpStdioSession({
          cwd: current,
          env: { SOVRIUM_PROJECT_DIR: environed },
          send: [legacyInitializeRequest(1), callTool(2, 'fromenvvar_config_read')],
        })

        // THEN: The env var wins over the cwd — and the tool NAME proves it, since a
        //       tool is namespaced by the app name of the config that was read
        expect((toolPayload(withEnv.messages, 2).config as Record<string, unknown>).name).toBe(
          'fromenvvar'
        )

        // WHEN: Neither is supplied
        const withCwd = await runMcpStdioSession({
          cwd: current,
          send: [legacyInitializeRequest(1), callTool(2, 'fromcwd_config_read')],
        })

        // THEN: The working directory is the last rung
        expect((toolPayload(withCwd.messages, 2).config as Record<string, unknown>).name).toBe(
          'fromcwd'
        )
      } finally {
        await rm(flagged, { recursive: true, force: true })
        await rm(environed, { recursive: true, force: true })
        await rm(current, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-012: a config with no auth block is served, even with MCP_ENABLED=true set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config declaring no `auth:` block — the shape `sovrium init`
      //        scaffolds — under the one env combination that makes `sovrium start`
      //        refuse to boot outright: `MCP_ENABLED=true` with no auth configured.
      const root = await makeProject()
      try {
        // WHEN: The stdio verb runs under exactly that combination
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_ENABLED: 'true' },
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_read`)],
        })

        // THEN: It serves. The HTTP mount's preconditions are the HTTP mount's: on a
        //       pipe the OS process boundary is the whole of the authentication, so
        //       there is no Better Auth instance to require and no key to mint.
        expect(session.exitCode, `stderr:\n${session.stderr}`).toBe(0)
        expect(session.stderr).not.toContain('MCP env validation failed')
        expect((toolPayload(session.messages, 2).config as Record<string, unknown>).name).toBe(
          APP_NAME
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-013: `_config_validate` names the offending key and expected type, never the value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: a project whose `app.yaml` writes `env:` as a mapping holding
      //        `sk_live_EXAMPLE` — what an AI produces when it pattern-matches
      //        on a docker-compose or a .env file.
      // WHEN: it calls `{app}_config_validate` over stdio to check its own work.
      // THEN: the tool still answers `valid: false` with findings naming
      //       `Expected array` and `env`, and the credential appears nowhere on
      //       stdout — which is the whole of what the assistant's transport
      //       consumes, and therefore of what enters its transcript.
      await expectConfigValidateToOmitTheConfigValue()
    }
  )

  test(
    'CLI-COMMANDS-MCP-027: `_config_validate` lists in `notices` every warning `sovrium validate` prints for the same config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: A project whose table partial gives a date field the default
      //        "next week": accepted, kept as written, and warned about
      const root = await makeProject(VISITS_YAML_WITH_UNDATED_DEFAULT)
      try {
        // AND (positive control): `sovrium validate` accepts it and prints the
        //      warning, so the line the tool must carry exists
        const cli = await captureCliCommand('validate', [join(root, 'app.yaml')])
        expect(cli.exitCode, cli.stderr).toBe(0)
        expect(cli.stderr).toContain(UNDATED_DEFAULT_WARNING)

        // WHEN: The AI asks whether the config on disk is valid
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
        })
        const payload = toolPayload(session.messages, 2)

        // THEN: The config is valid, with no finding
        expect(payload.valid).toBe(true)
        expect(payload.findings).toEqual([])
        // AND: `notices` carries the warning `sovrium validate` printed, once
        const notices = (payload.notices ?? []) as readonly string[]
        expect(notices.filter((notice) => notice.includes(UNDATED_DEFAULT_WARNING))).toHaveLength(1)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — the skills, as prompts ────────────────────────────────

  test(
    'CLI-COMMANDS-MCP-014: initialize declares the prompts capability with listChanged false beside the tools',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a default-configured client opening on the legacy era
      const root = await makeProject()
      try {
        // WHEN: the session opens
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1)],
        })

        // THEN: prompts are declared, fixed by the binary rather than live
        const capabilities = resultOf(session.messages, 1)?.capabilities as
          Record<string, unknown> | undefined
        expect(capabilities?.prompts, `no prompts capability. stderr:\n${session.stderr}`).toEqual({
          listChanged: false,
        })

        // AND: the tools capability is still there — prompts are added, not swapped
        expect(capabilities?.tools).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-015: prompts/list returns one prompt per embedded skill with its description and no arguments',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project
      const root = await makeProject()
      try {
        // WHEN: the client lists prompts
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), rpc(2, 'prompts/list')],
        })
        const prompts = (resultOf(session.messages, 2)?.prompts ?? []) as ReadonlyArray<
          Record<string, unknown>
        >

        // THEN: exactly the shipped skills, by name
        expect(prompts.map((prompt) => prompt.name).toSorted()).toEqual([...EXPECTED_SKILLS])

        // AND: each carries its description, so a client can show what it is for,
        //      and takes no argument — a skill is read, not parameterised
        for (const prompt of prompts) {
          expect(String(prompt.description ?? '').length, String(prompt.name)).toBeGreaterThan(0)
          expect((prompt.arguments as unknown[] | undefined) ?? []).toEqual([])
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-016: prompts/get returns one user message holding the SKILL.md body sovrium skills writes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and the body the verb writes for the core skill
      const root = await makeProject()
      const expected = await writtenSkillBody('sovrium-app')
      try {
        // WHEN: the client gets that prompt
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), rpc(2, 'prompts/get', { name: 'sovrium-app' })],
        })

        // THEN: one user message whose text is that body, byte for byte — the
        //       frontmatter a harness reads is gone, the guidance is not
        const text = promptText(resultOf(session.messages, 2))
        expect(text.startsWith('---')).toBe(false)
        expect(text.length).toBeGreaterThan(200)
        expect(text).toBe(expected)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-017: prompts/get with an unknown name is answered -32602',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project
      const root = await makeProject()
      try {
        // WHEN: a prompt the binary does not ship is asked for, then a real one
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/get', { name: 'sovrium-billing' }),
            rpc(3, 'prompts/get', { name: 'sovrium-data-model' }),
          ],
        })

        // THEN: invalid params, naming no file path or stack
        const error = findJsonRpcResponse(session.messages, 2)?.error as
          { readonly code?: number } | undefined
        expect(error?.code, `no -32602 for an unknown prompt. stderr:\n${session.stderr}`).toBe(
          -32_602
        )

        // AND: the session survived it
        expect(promptText(resultOf(session.messages, 3)).length).toBeGreaterThan(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-018: the prompts answer in a directory with no config and with writing switched off',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty directory — the first thing Claude Desktop is pointed at
      //        before a project exists — and no MCP_CONFIG_WRITE in the environment
      const empty = await mkdtemp(join(tmpdir(), 'sovrium-mcp-noconfig-'))
      try {
        // WHEN: the client lists and gets prompts
        const session = await runMcpStdioSession({
          args: ['--project', empty],
          env: { MCP_CONFIG_WRITE: '' },
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: 'sovrium-app' }),
          ],
        })

        // THEN: both answer — the prompts read no configuration and write nothing
        const prompts = (resultOf(session.messages, 2)?.prompts ?? []) as ReadonlyArray<unknown>
        expect(prompts).toHaveLength(EXPECTED_SKILLS.length)
        expect(promptText(resultOf(session.messages, 3)).length).toBeGreaterThan(0)

        // AND: the directory is still empty
        expect(readdirSync(empty)).toEqual([])
      } finally {
        await rm(empty, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-019: the HTTP mount declares no prompts, and resources/list stays refused over stdio',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A booted app with the HTTP MCP mount enabled
      await startServerWithSchema(
        { name: APP_NAME, auth: MCP_AUTH },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the HTTP mount advertises itself
      const discovered = await mcpClient.discover()

      // THEN: tools, but no prompts — the projection is stdio only (ADR-022 A8)
      expect(discovered.capabilities.tools).toBeDefined()
      expect((discovered.capabilities as Record<string, unknown>).prompts).toBeUndefined()

      // AND: over stdio, adding prompts did not open resources — the refused
      //      probe CLI-COMMANDS-MCP-009 relies on is still refused
      const root = await makeProject()
      try {
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), rpc(2, 'resources/list')],
        })
        const error = findJsonRpcResponse(session.messages, 2)?.error as
          { readonly code?: number } | undefined
        expect(error?.code).toBe(-32_601)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-020: prompts/list never names the sovrium-config-editor agent file, and prompts/get refuses it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a binary that embeds the config editor agent file
      //        beside its skills
      const root = await makeProject()
      try {
        // WHEN: the client lists prompts, then asks for the agent file by name
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: 'sovrium-config-editor' }),
          ],
        })
        const prompts = (resultOf(session.messages, 2)?.prompts ?? []) as ReadonlyArray<
          Record<string, unknown>
        >

        // THEN: the prompts are exactly the skills — the agent file is a Claude
        //       Code subagent written by `sovrium skills`, never a prompt
        expect(prompts.map((prompt) => prompt.name).toSorted()).toEqual([...EXPECTED_SKILLS])
        expect(prompts.map((prompt) => prompt.name)).not.toContain('sovrium-config-editor')

        // AND: asking for it by name is an unknown prompt, like any other
        const error = findJsonRpcResponse(session.messages, 3)?.error as
          { readonly code?: number } | undefined
        expect(error?.code).toBe(-32_602)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — the project's own brief, as a prompt ─────────────────

  test(
    'CLI-COMMANDS-MCP-021: a root PROMPT.md adds a project-brief prompt naming it, and prompts/get returns that file byte for byte',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A starter project whose root carries a PROMPT.md written for the
      //        AI that will build it — and no CLAUDE.md
      const root = await makeProject()
      await writeBrief(root, { prompt: PROMPT_MD })
      try {
        // WHEN: Claude Desktop lists the prompts, then loads the brief
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })
        const prompts = promptsOf(session.messages, 2)

        // THEN: the brief is listed beside the skills — added, the skills untouched
        expect(
          prompts.map((prompt) => prompt.name).toSorted(),
          `prompts/list did not add the project's brief. stderr:\n${session.stderr}`
        ).toEqual([...EXPECTED_SKILLS, BRIEF_PROMPT].toSorted())

        // AND: it says which file it carries, and takes no argument
        const brief = prompts.find((prompt) => prompt.name === BRIEF_PROMPT)
        expect(String(brief?.description ?? '')).toContain('PROMPT.md')
        expect(String(brief?.description ?? '')).not.toContain('CLAUDE.md')
        expect((brief?.arguments as unknown[] | undefined) ?? []).toEqual([])

        // AND: loading it hands back the file itself, byte for byte — no heading
        //      is added when there is only one file, and the accented words
        //      prove it was decoded as UTF-8
        expect(promptText(resultOf(session.messages, 3))).toBe(PROMPT_MD)

        // AND: stdout still carried JSON and nothing else
        expect(session.unparsedStdoutLines).toEqual([])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-022: with both files, project-brief holds PROMPT.md then CLAUDE.md, each under a heading naming it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A starter project carrying both a PROMPT.md and a CLAUDE.md
      const root = await makeProject()
      await writeBrief(root, { prompt: PROMPT_MD, claude: CLAUDE_MD })
      try {
        // WHEN: the client lists the prompts and loads the brief
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })

        // THEN: ONE brief prompt, whose description names both files
        const briefs = promptsOf(session.messages, 2).filter(
          (prompt) => prompt.name === BRIEF_PROMPT
        )
        expect(briefs, `expected one project-brief. stderr:\n${session.stderr}`).toHaveLength(1)
        expect(String(briefs[0]?.description ?? '')).toContain('PROMPT.md')
        expect(String(briefs[0]?.description ?? '')).toContain('CLAUDE.md')

        // AND: one message holding both files verbatim, each under a heading
        //      naming it, so the AI can tell which document says what
        const text = promptText(resultOf(session.messages, 3))
        const promptSection = `# PROMPT.md\n\n${PROMPT_MD}`
        const claudeSection = `# CLAUDE.md\n\n${CLAUDE_MD}`
        expect(text).toContain(promptSection)
        expect(text).toContain(claudeSection)

        // AND: what to build comes before how to work on it
        expect(text.indexOf(promptSection)).toBeLessThan(text.indexOf(claudeSection))
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-023: with neither file, project-brief is absent from prompts/list and prompts/get for it is answered -32602',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with a config and no PROMPT.md or CLAUDE.md — most
      //        projects that were not scaffolded from a starter
      const root = await makeProject()
      try {
        // WHEN: the client lists the prompts, asks for the brief anyway, then
        //       asks for a skill
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
            rpc(4, 'prompts/get', { name: 'sovrium-app' }),
          ],
        })

        // THEN: the list is exactly the skills — the brief is absent, not empty
        expect(
          promptsOf(session.messages, 2)
            .map((prompt) => prompt.name)
            .toSorted()
        ).toEqual([...EXPECTED_SKILLS])

        // AND: asking for it is an unknown prompt, like any other
        expect(errorCodeOf(session.messages, 3)).toBe(-32_602)

        // AND: a missing brief is not a fault — the session carried on, and
        //      nothing was logged about either file
        expect(promptText(resultOf(session.messages, 4)).length).toBeGreaterThan(0)
        expect(session.stderr).not.toContain('PROMPT.md')
        expect(session.stderr).not.toContain('CLAUDE.md')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-024: an edit, a new file or a deleted file shows on the next prompts/list and prompts/get, without a restart',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: A starter project carrying only its PROMPT.md, and ONE running
      //        session — the client is never restarted below
      const root = await makeProject()
      await writeBrief(root, { prompt: PROMPT_MD })
      const session = openSteppedMcpSession(root)
      try {
        await session.send(legacyInitializeRequest(1))
        const first = await session.send(rpc(2, 'prompts/get', { name: BRIEF_PROMPT }))
        // Control: the brief was served before anything changed, so the changes
        // below are measured against a real first answer, not a refusal.
        expect(promptText(resultOf(first, 2))).toBe(PROMPT_MD)

        // WHEN: the person edits PROMPT.md and adds a CLAUDE.md while the
        //       session stays open
        const edited = `${PROMPT_MD}\nOn Fridays, send each site lead a digest of the week's visits.\n`
        await writeBrief(root, { prompt: edited, claude: CLAUDE_MD })
        const afterEdit = await session.send(rpc(3, 'prompts/list'))
        const reread = await session.send(rpc(4, 'prompts/get', { name: BRIEF_PROMPT }))

        // THEN: the next list names the new file, and the next get carries the
        //       edit and the new file — read from disk, not from a cache
        const brief = promptsOf(afterEdit, 3).find((prompt) => prompt.name === BRIEF_PROMPT)
        expect(String(brief?.description ?? '')).toContain('CLAUDE.md')
        const text = promptText(resultOf(reread, 4))
        expect(text).toContain(`# PROMPT.md\n\n${edited}`)
        expect(text).toContain(`# CLAUDE.md\n\n${CLAUDE_MD}`)

        // WHEN: both files are deleted
        await unlink(join(root, 'PROMPT.md'))
        await unlink(join(root, 'CLAUDE.md'))
        const afterDelete = await session.send(rpc(5, 'prompts/list'))
        const gone = await session.send(rpc(6, 'prompts/get', { name: BRIEF_PROMPT }))

        // THEN: the brief leaves the list and asking for it is an unknown prompt
        expect(promptsOf(afterDelete, 5).map((prompt) => prompt.name)).not.toContain(BRIEF_PROMPT)
        expect(errorCodeOf(gone, 6)).toBe(-32_602)

        // AND: the one process served all of it and exits cleanly on EOF
        expect(await session.close()).toBe(0)
      } finally {
        session.kill()
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-025: a file over 256 KiB is left out of the brief and named on stderr, and the brief is absent when it was the only file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A PROMPT.md grown past the cap — a visit protocol pasted in whole,
      //        section after section — beside an ordinary CLAUDE.md
      const sections = Array.from(
        { length: 2000 },
        (_, index) =>
          `## Visit protocol, section ${String(index + 1)}\n\nPhotograph the site gate, the meter and ` +
          `any damage before touching anything. Note the time, the weather and who was on site.\n`
      )
      const oversized = `${PROMPT_MD}\n${sections.join('\n')}`
      // Control: the file really is over the cap, so the outcome below is the
      // cap at work and not a file that happened to fit.
      expect(Buffer.byteLength(oversized, 'utf-8')).toBeGreaterThan(BRIEF_FILE_CAP_BYTES)

      const root = await makeProject()
      await writeBrief(root, { prompt: oversized, claude: CLAUDE_MD })
      try {
        // WHEN: the client lists the prompts and loads the brief
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })

        // THEN: the brief carries CLAUDE.md alone — in the single-file form —
        //       and says so; half a PROMPT.md is never served as if it were whole
        const brief = promptsOf(session.messages, 2).find((prompt) => prompt.name === BRIEF_PROMPT)
        expect(String(brief?.description ?? '')).toContain('CLAUDE.md')
        expect(String(brief?.description ?? '')).not.toContain('PROMPT.md')
        expect(promptText(resultOf(session.messages, 3))).toBe(CLAUDE_MD)

        // AND: one stderr line names the file left out and the cap it broke —
        //      on stderr, so stdout still carries JSON only
        expect(session.stderr).toContain('PROMPT.md')
        expect(session.stderr).toContain('256 KiB')
        expect(session.unparsedStdoutLines).toEqual([])

        // WHEN: the oversized PROMPT.md is the only file left
        await unlink(join(root, 'CLAUDE.md'))
        const alone = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })

        // THEN: there is no brief to serve, so the prompt is absent
        expect(promptsOf(alone.messages, 2).map((prompt) => prompt.name)).not.toContain(
          BRIEF_PROMPT
        )
        expect(errorCodeOf(alone.messages, 3)).toBe(-32_602)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-026: a file that is not valid UTF-8 is left out of the brief and named on stderr',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A CLAUDE.md saved by an editor set to Windows-1252 — "Renée" is
      //        the single byte 0xE9, which is not valid UTF-8 — beside a valid
      //        PROMPT.md
      const latin1 = Buffer.concat([
        Buffer.from('# Working on Fieldnotes\n\nSite lead for the north depots: Ren', 'utf-8'),
        Buffer.from([0xe9]),
        Buffer.from('e Martin.\n', 'utf-8'),
      ])
      // Control: these bytes really do not decode, so the outcome below is the
      // UTF-8 check at work.
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(latin1)).toThrow()

      const root = await makeProject()
      await writeBrief(root, { prompt: PROMPT_MD, claude: latin1 })
      try {
        // WHEN: the client lists the prompts and loads the brief
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })

        // THEN: the brief carries PROMPT.md alone — replacement characters are
        //       never passed off as the person's text
        const brief = promptsOf(session.messages, 2).find((prompt) => prompt.name === BRIEF_PROMPT)
        expect(String(brief?.description ?? '')).toContain('PROMPT.md')
        expect(String(brief?.description ?? '')).not.toContain('CLAUDE.md')
        const text = promptText(resultOf(session.messages, 3))
        expect(text).toBe(PROMPT_MD)
        expect(text).not.toContain('�')

        // AND: stderr names the file left out and why
        expect(session.stderr).toContain('CLAUDE.md')
        expect(session.stderr).toContain('UTF-8')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-028: an app named like a scoped npm package serves its config tools under names Claude accepts, and each one answers',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the field-notes project published as the scoped package `@acme/field-notes`
      const root = await makeProject(
        VISITS_YAML,
        APP_YAML.replace(`name: ${APP_NAME}`, "name: '@acme/field-notes'")
      )
      try {
        // WHEN: the desktop client lists the tools, then reads the config by the listed name
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            { jsonrpc: '2.0', id: 2, method: 'tools/list' },
            callTool(3, 'acme_field-notes_config_read'),
          ],
        })

        // THEN: every name is 1 to 64 letters, digits, `_` or `-`, the app prefix
        //       written as HTTP serves it (`@` dropped, `/` as `_`)
        const tools = resultOf(session.messages, 2)?.tools as
          ReadonlyArray<{ readonly name: string }> | undefined
        expect(tools, `no tools/list result. stderr:\n${session.stderr}`).toBeDefined()
        const names = (tools ?? []).map((tool) => tool.name).sort()
        for (const name of names) {
          expect.soft(name, `${name} fits Claude's tool-name rule`).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
        }
        expect(names).toEqual(
          [
            'acme_field-notes_config_read',
            'acme_field-notes_config_schema',
            'acme_field-notes_config_status',
            'acme_field-notes_config_validate',
          ].sort()
        )

        // AND: the listed name answers, with the app's own name inside the config
        const payload = toolPayload(session.messages, 3)
        expect(JSON.stringify(payload)).toContain('@acme/field-notes')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-029: with PROMPT.md, AGENTS.md and a CLAUDE.md that only imports it, project-brief holds PROMPT.md then AGENTS.md, never the import line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project scaffolded the portable way: its brief in AGENTS.md,
      //        a CLAUDE.md that only imports it, and the starter's PROMPT.md
      const root = await makeProject()
      await writeBrief(root, { prompt: PROMPT_MD, claude: POINTER_CLAUDE_MD })
      await writeFile(join(root, 'AGENTS.md'), CLAUDE_MD)
      try {
        // WHEN: Claude Desktop, which reads no project file, lists the prompts
        //       and loads the brief
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'prompts/list'),
            rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
          ],
        })

        // THEN: one brief prompt, whose description names AGENTS.md
        const briefs = promptsOf(session.messages, 2).filter(
          (prompt) => prompt.name === BRIEF_PROMPT
        )
        expect(briefs, `expected one project-brief. stderr:\n${session.stderr}`).toHaveLength(1)
        expect(String(briefs[0]?.description ?? '')).toContain('AGENTS.md')

        // AND: the message holds PROMPT.md, then AGENTS.md verbatim, each under
        //      a heading naming it
        const text = promptText(resultOf(session.messages, 3))
        const promptSection = `# PROMPT.md\n\n${PROMPT_MD}`
        const agentsSection = `# AGENTS.md\n\n${CLAUDE_MD}`
        expect(text).toContain(promptSection)
        expect(text).toContain(agentsSection)
        expect(text.indexOf(promptSection)).toBeLessThan(text.indexOf(agentsSection))

        // AND: the pointer is never served as if it were a brief
        expect(text).not.toContain('# CLAUDE.md')
        expect(text).not.toContain(POINTER_CLAUDE_MD.trim())
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Answers that fit a small model ─────────────────────────────────────

  test(
    'CLI-COMMANDS-MCP-030: should answer the schema with no path as an index of the top-level keys within 4,096 bytes, never the whole document',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an ordinary project, and the schema the binary exports
      const root = await makeProject()
      const schema = await exportedSchema()
      const topLevelKeys = Object.keys(schema.properties as Record<string, unknown>)
      try {
        // WHEN: a small model asks for the config schema without a path
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_schema`)],
        })

        // THEN: the answer fits one retrieval result
        const text = expectAnswerWithinCeiling(session.messages, 2, '_config_schema with no path')
        const payload = JSON.parse(text) as Record<string, unknown>

        // AND: it names every top-level key of the config, so nothing is hidden
        for (const key of topLevelKeys) {
          expect(text, `the index does not name the top-level key \`${key}\``).toContain(`"${key}"`)
        }

        // AND: it says it is an index, how many keys in all, how to ask for one,
        //      and where the whole document is for a client with a shell
        const note = expectPartial(payload, '_config_schema with no path')
        expect(note.total).toBe(topLevelKeys.length)
        expect(note.how).toMatch(/path/)
        expect(note.how).toContain('sovrium schema')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-031: should name every field type under tables.fields, answer one type by its name, and never hand back a $ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an ordinary project, and the field types the exported schema accepts
      const root = await makeProject()
      const fieldTypes = fieldTypesOf(await exportedSchema())
      expect(fieldTypes, 'the oracle found no field type in the exported schema').toContain(
        'currency'
      )
      try {
        // WHEN: the model asks what a field can be, then what a currency field
        //       takes, then what a page is made of
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            callTool(2, `${APP_NAME}_config_schema`, { path: 'tables.fields' }),
            callTool(3, `${APP_NAME}_config_schema`, { path: 'tables.fields.currency' }),
            callTool(4, `${APP_NAME}_config_schema`, { path: 'pages' }),
          ],
        })

        // THEN: `tables.fields` fits and names every field type, each one a
        //       segment the model can ask for next
        const fields = expectAnswerWithinCeiling(
          session.messages,
          2,
          '_config_schema tables.fields'
        )
        for (const type of fieldTypes) {
          expect(fields, `the index of tables.fields does not name \`${type}\``).toContain(
            `"${type}"`
          )
        }
        expectPartial(JSON.parse(fields) as Record<string, unknown>, '_config_schema tables.fields')

        // AND: `tables.fields.currency` answers the currency field's own options,
        //      which no other field type has
        expect(findJsonRpcResponse(session.messages, 3)?.error).toBeUndefined()
        const currency = expectAnswerWithinCeiling(
          session.messages,
          3,
          '_config_schema tables.fields.currency'
        )
        expect(currency).toContain('"precision"')
        expect(currency).toContain('"symbolPosition"')

        // AND: no answer hands back a reference the caller cannot follow by path
        const pages = expectAnswerWithinCeiling(session.messages, 4, '_config_schema pages')
        for (const text of [fields, currency, pages]) {
          expect(text, `a schema answer carries a $ref:\n${text.slice(0, 400)}`).not.toContain(
            '$ref'
          )
        }
        expect(pages, 'pages no longer names what a page holds').toContain('"components"')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-032: should answer a schema search with the config paths holding the word, within 4,096 bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an ordinary project
      const root = await makeProject()
      try {
        // WHEN: the person asked for prices in euros, and the model searches the
        //       schema for the word rather than reading all of it
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            callTool(2, `${APP_NAME}_config_schema`, { search: 'currency' }),
          ],
        })

        // THEN: the answer fits, and leads to the currency field by its path
        expect(findJsonRpcResponse(session.messages, 2)?.error).toBeUndefined()
        const text = expectAnswerWithinCeiling(session.messages, 2, '_config_schema search')
        expect(text).toContain('tables.fields.currency')

        // AND: it says how many paths matched in all, whether or not all are shown
        const payload = JSON.parse(text) as Record<string, unknown>
        const total = (payload.partial as PartialNote | undefined)?.total ?? payload.total
        expect(typeof total, `the search does not say how many paths matched:\n${text}`).toBe(
          'number'
        )
        expect(total as number).toBeGreaterThan(0)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-033: should answer a config too large for one answer as an index, and one table whole by its name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a field-service firm's config of forty crew tables, far over one answer
      const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-stdio-'))
      const appYaml =
        `name: ${APP_NAME}\nversion: 1.2.0\ndescription: Crews of a field-service firm\ntables:\n` +
        CREW_TABLES.map((name, index) => crewTableYaml(index + 1, name)).join('')
      await writeFile(join(root, 'app.yaml'), appYaml, 'utf-8')
      expect(Buffer.byteLength(appYaml, 'utf-8')).toBeGreaterThan(3 * ANSWER_CEILING_BYTES)
      const target = 'crew_harbour_night'
      try {
        // WHEN: the model reads the config, then its tables, then one table
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            callTool(2, `${APP_NAME}_config_read`),
            callTool(3, `${APP_NAME}_config_read`, { path: 'tables' }),
            callTool(4, `${APP_NAME}_config_read`, { path: `tables.${target}` }),
          ],
        })

        // THEN: the whole config is an index of its keys that says so
        const index = expectAnswerWithinCeiling(session.messages, 2, '_config_read')
        expect(index).toContain('"tables"')
        expectPartial(JSON.parse(index) as Record<string, unknown>, '_config_read')

        // AND: `tables` names every one of the forty tables
        const tables = expectAnswerWithinCeiling(session.messages, 3, '_config_read tables')
        for (const name of CREW_TABLES) {
          expect(tables, `_config_read tables does not name \`${name}\``).toContain(name)
        }

        // AND: one table by its name comes back whole, every detail of it
        const table = JSON.parse(
          expectAnswerWithinCeiling(session.messages, 4, `_config_read tables.${target}`)
        ) as Record<string, unknown>
        expect(table.partial, 'one small table was answered as a part').toBeUndefined()
        const text = JSON.stringify(table)
        expect(text).toContain(target)
        for (const field of [
          'lead',
          'van',
          'starts_at',
          'jobs_planned',
          'overtime_rate',
          'notes',
        ]) {
          expect(text, `tables.${target} lost its detail \`${field}\``).toContain(`"${field}"`)
        }
        expect(text, 'tables.<name> answered another table').not.toContain('crew_north_early')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-034: should answer many findings in parts within 4,096 bytes that together hold every finding sovrium validate reports',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config whose author typed `defalt` on one detail of each of
      //        thirty crew tables, and what `sovrium validate --json` reports for it
      const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-stdio-'))
      const crews = CREW_TABLES.slice(0, 30)
      const appYaml =
        `name: ${APP_NAME}\nversion: 1.2.0\ndescription: Crews of a field-service firm\ntables:\n` +
        crews
          .map(
            (name, index) => `  - id: ${String(index + 1)}
    name: ${name}
    fields:
      - { id: 1, name: lead, type: single-line-text }
      - { id: 2, name: starts_at, type: date, defalt: today }
`
          )
          .join('')
      await writeFile(join(root, 'app.yaml'), appYaml, 'utf-8')
      const cli = await captureCliCommand('validate', [join(root, 'app.yaml'), '--json'])
      const expected = (
        JSON.parse(cli.stdout) as { findings: ReadonlyArray<Record<string, unknown>> }
      ).findings
      expect(expected.length, cli.stderr).toBeGreaterThanOrEqual(crews.length)
      try {
        // WHEN: the model validates, then follows each part's next arguments
        const parts = await followParts({ root, tool: `${APP_NAME}_config_validate` })

        // THEN: more than one part, each saying it is one and how many in all
        expect(parts.length, 'thirty findings came back in one answer').toBeGreaterThan(1)
        for (const part of parts) {
          expect(part.valid).toBe(false)
          expect(expectPartial(part, '_config_validate part').total).toBe(expected.length)
        }

        // AND: together they hold every finding the CLI reports, once each, in order
        const collected = parts.flatMap(
          (part) => (part.findings ?? []) as ReadonlyArray<Record<string, unknown>>
        )
        expect(collected.map((finding) => finding.path)).toEqual(
          expected.map((finding) => finding.path)
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      // AND: a config with one finding still answers whole, with no `partial`
      const small = await makeProject(VISITS_YAML_WITH_TYPO)
      try {
        const session = await runMcpStdioSession({
          args: ['--project', small],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
        })
        const payload = toolPayload(session.messages, 2)
        expect(payload.findings).toHaveLength(1)
        expect(payload.partial).toBeUndefined()
      } finally {
        await rm(small, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-035: should answer a status whose last reload carries many findings within 4,096 bytes, in parts that hold every finding',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a running instance that refused a save with sixty findings
      const root = await makeProject()
      const lockDir = join(root, 'run')
      const findings = CREW_TABLES.slice(0, 30).flatMap((name, index) => [
        {
          path: `tables[${String(index)}].fields[1]`,
          message: `Unknown property 'defalt' on field type 'date' in table '${name}'`,
          severity: 'error',
        },
        {
          path: `tables[${String(index)}].fields[4]`,
          message: `Unknown property 'curency' on field type 'currency' in table '${name}'`,
          severity: 'error',
        },
      ])
      await mkdir(lockDir, { recursive: true })
      await writeFile(
        join(lockDir, 'status.json'),
        JSON.stringify({
          seq: 9,
          state: 'rejected',
          pid: 4242,
          port: 3000,
          configHash: '9f2c1ab77e04',
          configPath: join(root, 'app.yaml'),
          updatedAt: '2026-12-18T09:41:07.412Z',
          lastReload: {
            at: '2026-12-18T09:41:07.401Z',
            kind: 'restart',
            durationMs: 61,
            outcome: 'kept',
            phase: 'preflight',
            findings,
          },
        }),
        'utf-8'
      )
      try {
        // WHEN: the model asks what the app is doing, following each next part
        const parts = await followParts({
          root,
          tool: `${APP_NAME}_config_status`,
          env: { SOVRIUM_LOCK_DIR: lockDir },
        })

        // THEN: every part keeps the state, and says how many findings in all
        expect(parts.length, 'sixty findings came back in one answer').toBeGreaterThan(1)
        for (const part of parts) {
          expect(part.state).toBe('rejected')
          expect(expectPartial(part, '_config_status part').total).toBe(findings.length)
        }

        // AND: together the parts hold every finding once, in order
        const collected = parts.flatMap(
          (part) =>
            ((part.lastReload as Record<string, unknown> | undefined)?.findings ??
              []) as ReadonlyArray<Record<string, unknown>>
        )
        expect(collected.map((finding) => finding.path)).toEqual(
          findings.map((finding) => finding.path)
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-MCP-036: should answer a call to a tool it does not serve as a tool error naming the nearest served tools, and go on',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an ordinary project, served read-only
      const root = await makeProject()
      try {
        // WHEN: a small model misspells a tool, then uses another app's prefix, then
        //       calls the right tool
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            rpc(2, 'tools/list'),
            callTool(3, `${APP_NAME}_config_raed`),
            callTool(4, 'studio_config_read'),
            callTool(5, `${APP_NAME}_config_read`),
          ],
        })
        const served = (
          (resultOf(session.messages, 2)?.tools ?? []) as ReadonlyArray<{ readonly name?: string }>
        ).map((tool) => String(tool.name))
        expect(served).toContain(`${APP_NAME}_config_read`)

        // THEN: each wrong name is a tool result the model reads, never a
        //       protocol error a client may hide from it
        for (const [id, asked] of [
          [3, `${APP_NAME}_config_raed`],
          [4, 'studio_config_read'],
        ] as const) {
          const response = findJsonRpcResponse(session.messages, id)
          expect(response?.error, `${asked} was answered as a protocol error`).toBeUndefined()
          expect(resultOf(session.messages, id)?.isError).toBe(true)
          const text = expectAnswerWithinCeiling(session.messages, id, `the call to ${asked}`)
          const refusal = JSON.parse(text) as {
            status?: string
            reason?: string
            summary?: string
            suggestions?: readonly string[]
          }

          // AND: in the operations' own words, naming the tool meant first
          expect(refusal).toMatchObject({ status: 'refused', reason: 'unknown-name' })
          expect(refusal.summary).toContain(asked)
          expect(refusal.suggestions?.[0]).toBe(`${APP_NAME}_config_read`)
          expect(refusal.suggestions?.length ?? 0).toBeLessThanOrEqual(5)
          for (const suggestion of refusal.suggestions ?? []) {
            expect(served, `${suggestion} is suggested but not served`).toContain(suggestion)
          }
        }

        // AND: the session goes on: the right tool answers
        expect(toolPayload(session.messages, 5).configHash).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized session covering every @spec behaviour above as a test.step.
  // ==========================================================================

  test(
    'CLI-COMMANDS-MCP-REGRESSION: a full stdio session — handshake, list, all four tools, an unknown method, EOF',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: One project carrying the typo, so the validate step has something to
      //        report, plus a published status file for the status step
      const root = await makeProject(VISITS_YAML_WITH_TYPO)
      const lockDir = join(root, 'run')
      try {
        await mkdir(lockDir, { recursive: true })
        await writeFile(
          join(lockDir, 'status.json'),
          JSON.stringify({
            seq: 4,
            state: 'rejected',
            pid: 4242,
            port: 3000,
            configHash: '9f2c1ab77e04',
            configPath: join(root, 'app.yaml'),
            updatedAt: '2026-09-22T09:41:07.412Z',
            lastReload: {
              at: '2026-09-22T09:41:07.401Z',
              kind: 'restart',
              durationMs: 61,
              outcome: 'kept',
              phase: 'preflight',
              findings: [{ path: 'tables[0].fields[1]', message: 'x', severity: 'error' }],
            },
          }),
          'utf-8'
        )

        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { SOVRIUM_LOCK_DIR: lockDir, MCP_ENABLED: 'true' },
          send: [
            legacyInitializeRequest(1, '2025-11-25'),
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', id: 2, method: 'tools/list' },
            callTool(3, `${APP_NAME}_config_read`),
            callTool(4, `${APP_NAME}_config_validate`),
            callTool(5, `${APP_NAME}_config_schema`, { path: 'tables' }),
            callTool(6, `${APP_NAME}_config_status`),
            { jsonrpc: '2.0', id: 7, method: 'resources/list' },
            { jsonrpc: '2.0', id: 8, method: 'ping' },
          ],
        })

        await test.step('CLI-COMMANDS-MCP-001: legacy initialize is answered', async () => {
          const result = resultOf(session.messages, 1)
          expect(result?.protocolVersion).toBe('2025-11-25')
          expect(result?.capabilities).toMatchObject({ tools: {} })
          expect(result?.serverInfo).toMatchObject({ name: 'sovrium' })
        })

        await test.step('CLI-COMMANDS-MCP-003: stdout carried JSON only', async () => {
          expect(session.unparsedStdoutLines).toEqual([])
          expect(session.stderr).toContain('auto-discovered')
        })

        await test.step('CLI-COMMANDS-MCP-004: tools/list is exactly the four config tools', async () => {
          const tools = resultOf(session.messages, 2)?.tools as ReadonlyArray<{ name: string }>
          expect(tools.map((tool) => tool.name).sort()).toEqual([...CONFIG_TOOLS].sort())
        })

        await test.step('CLI-COMMANDS-MCP-005: _config_read redacts and names its files', async () => {
          const payload = toolPayload(session.messages, 3)
          const env = (payload.config as Record<string, unknown>).env as ReadonlyArray<
            Record<string, unknown>
          >
          expect(env.find((entry) => entry.key === 'UPSTREAM_TOKEN')?.default).toBe(
            '$env.DISPATCH_TOKEN'
          )
          expect(JSON.stringify(payload)).not.toContain(HARDCODED_KEY)
          expect(payload.files as readonly string[]).toHaveLength(2)
        })

        await test.step('CLI-COMMANDS-MCP-006: _config_validate reports the on-disk typo', async () => {
          const payload = toolPayload(session.messages, 4)
          expect(payload.valid).toBe(false)
          const findings = payload.findings as ReadonlyArray<Record<string, unknown>>
          expect(findings[0]).toMatchObject({
            path: 'tables[0].fields[1]',
            sourceFile: 'visits.yaml',
          })
          expect(findings[0]?.accepted).toContain('default')
        })

        await test.step('CLI-COMMANDS-MCP-007: _config_schema narrows on a dotted path', async () => {
          const narrowed = toolPayload(session.messages, 5)
          expect(JSON.stringify(narrowed)).not.toContain('https://sovrium.com/schema/app.json')
          expect(narrowed).toBeDefined()
        })

        await test.step('CLI-COMMANDS-MCP-008: _config_status returns the published document', async () => {
          expect(toolPayload(session.messages, 6)).toMatchObject({ seq: 4, state: 'rejected' })
        })

        await test.step('CLI-COMMANDS-MCP-009: an unknown method is -32601 and the pipe survives', async () => {
          const error = findJsonRpcResponse(session.messages, 7)?.error as { code?: number }
          expect(error?.code).toBe(-32_601)
          expect(resultOf(session.messages, 8)).toBeDefined()
        })

        await test.step('CLI-COMMANDS-MCP-012: no auth block was needed under MCP_ENABLED', async () => {
          expect(session.stderr).not.toContain('MCP env validation failed')
        })

        await test.step('CLI-COMMANDS-MCP-010: EOF exited 0 and left no server artifacts', async () => {
          expect(session.exitCode).toBe(0)
          expect(existsSync(join(root, '.sovrium', 'lock'))).toBe(false)
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      {
        await test.step('CLI-COMMANDS-MCP-REGRESSION-2: `_config_validate` hands back the shape and the position, never the value — CLI-COMMANDS-MCP-013: a mistyped env block does not reach the assistant that asked', async () => {
          await expectConfigValidateToOmitTheConfigValue()
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-027: `_config_validate` lists in `notices` every warning `sovrium validate` prints, once', async () => {
          const warned = await makeProject(VISITS_YAML_WITH_UNDATED_DEFAULT)
          try {
            const cli = await captureCliCommand('validate', [join(warned, 'app.yaml')])
            expect(cli.exitCode, cli.stderr).toBe(0)
            expect(cli.stderr).toContain(UNDATED_DEFAULT_WARNING)
            const session = await runMcpStdioSession({
              args: ['--project', warned],
              send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
            })
            const payload = toolPayload(session.messages, 2)
            expect(payload.valid).toBe(true)
            expect(payload.findings).toEqual([])
            const notices = (payload.notices ?? []) as readonly string[]
            expect(
              notices.filter((notice) => notice.includes(UNDATED_DEFAULT_WARNING))
            ).toHaveLength(1)
          } finally {
            await rm(warned, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-030: answer the schema with no path as an index of the top-level keys within 4,096 bytes, naming sovrium schema for the whole document', async () => {
          const root = await makeProject()
          const schema = await exportedSchema()
          const topLevelKeys = Object.keys(schema.properties as Record<string, unknown>)
          try {
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_schema`)],
            })
            const text = expectAnswerWithinCeiling(
              session.messages,
              2,
              '_config_schema with no path'
            )
            for (const key of topLevelKeys) {
              expect(text, `the index does not name the top-level key \`${key}\``).toContain(
                `"${key}"`
              )
            }
            const note = expectPartial(
              JSON.parse(text) as Record<string, unknown>,
              '_config_schema with no path'
            )
            expect(note.total).toBe(topLevelKeys.length)
            expect(note.how).toMatch(/path/)
            expect(note.how).toContain('sovrium schema')
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-031: name every field type under tables.fields, answer one type by its name, and never hand back a $ref', async () => {
          // GIVEN: an ordinary project, and the field types the exported schema accepts
          const root = await makeProject()
          const fieldTypes = fieldTypesOf(await exportedSchema())
          expect(fieldTypes, 'the oracle found no field type in the exported schema').toContain(
            'currency'
          )
          try {
            // WHEN: the model asks what a field can be, then what a currency field
            //       takes, then what a page is made of
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [
                legacyInitializeRequest(1),
                callTool(2, `${APP_NAME}_config_schema`, { path: 'tables.fields' }),
                callTool(3, `${APP_NAME}_config_schema`, { path: 'tables.fields.currency' }),
                callTool(4, `${APP_NAME}_config_schema`, { path: 'pages' }),
              ],
            })

            // THEN: `tables.fields` fits and names every field type, each one a
            //       segment the model can ask for next
            const fields = expectAnswerWithinCeiling(
              session.messages,
              2,
              '_config_schema tables.fields'
            )
            for (const type of fieldTypes) {
              expect(fields, `the index of tables.fields does not name \`${type}\``).toContain(
                `"${type}"`
              )
            }
            expectPartial(
              JSON.parse(fields) as Record<string, unknown>,
              '_config_schema tables.fields'
            )

            // AND: `tables.fields.currency` answers the currency field's own options,
            //      which no other field type has
            expect(findJsonRpcResponse(session.messages, 3)?.error).toBeUndefined()
            const currency = expectAnswerWithinCeiling(
              session.messages,
              3,
              '_config_schema tables.fields.currency'
            )
            expect(currency).toContain('"precision"')
            expect(currency).toContain('"symbolPosition"')

            // AND: no answer hands back a reference the caller cannot follow by path
            const pages = expectAnswerWithinCeiling(session.messages, 4, '_config_schema pages')
            for (const text of [fields, currency, pages]) {
              expect(text, `a schema answer carries a $ref:\n${text.slice(0, 400)}`).not.toContain(
                '$ref'
              )
            }
            expect(pages, 'pages no longer names what a page holds').toContain('"components"')
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-032: answer a schema search with the config paths holding the word, within 4,096 bytes', async () => {
          // GIVEN: an ordinary project
          const root = await makeProject()
          try {
            // WHEN: the person asked for prices in euros, and the model searches the
            //       schema for the word rather than reading all of it
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [
                legacyInitializeRequest(1),
                callTool(2, `${APP_NAME}_config_schema`, { search: 'currency' }),
              ],
            })

            // THEN: the answer fits, and leads to the currency field by its path
            expect(findJsonRpcResponse(session.messages, 2)?.error).toBeUndefined()
            const text = expectAnswerWithinCeiling(session.messages, 2, '_config_schema search')
            expect(text).toContain('tables.fields.currency')

            // AND: it says how many paths matched in all, whether or not all are shown
            const payload = JSON.parse(text) as Record<string, unknown>
            const total = (payload.partial as PartialNote | undefined)?.total ?? payload.total
            expect(typeof total, `the search does not say how many paths matched:\n${text}`).toBe(
              'number'
            )
            expect(total as number).toBeGreaterThan(0)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-033: answer a config too large for one answer as an index, and one table whole by its name', async () => {
          // GIVEN: a field-service firm's config of forty crew tables, far over one answer
          const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-stdio-'))
          const appYaml =
            `name: ${APP_NAME}\nversion: 1.2.0\ndescription: Crews of a field-service firm\ntables:\n` +
            CREW_TABLES.map((name, index) => crewTableYaml(index + 1, name)).join('')
          await writeFile(join(root, 'app.yaml'), appYaml, 'utf-8')
          expect(Buffer.byteLength(appYaml, 'utf-8')).toBeGreaterThan(3 * ANSWER_CEILING_BYTES)
          const target = 'crew_harbour_night'
          try {
            // WHEN: the model reads the config, then its tables, then one table
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [
                legacyInitializeRequest(1),
                callTool(2, `${APP_NAME}_config_read`),
                callTool(3, `${APP_NAME}_config_read`, { path: 'tables' }),
                callTool(4, `${APP_NAME}_config_read`, { path: `tables.${target}` }),
              ],
            })

            // THEN: the whole config is an index of its keys that says so
            const index = expectAnswerWithinCeiling(session.messages, 2, '_config_read')
            expect(index).toContain('"tables"')
            expectPartial(JSON.parse(index) as Record<string, unknown>, '_config_read')

            // AND: `tables` names every one of the forty tables
            const tables = expectAnswerWithinCeiling(session.messages, 3, '_config_read tables')
            for (const name of CREW_TABLES) {
              expect(tables, `_config_read tables does not name \`${name}\``).toContain(name)
            }

            // AND: one table by its name comes back whole, every detail of it
            const table = JSON.parse(
              expectAnswerWithinCeiling(session.messages, 4, `_config_read tables.${target}`)
            ) as Record<string, unknown>
            expect(table.partial, 'one small table was answered as a part').toBeUndefined()
            const text = JSON.stringify(table)
            expect(text).toContain(target)
            for (const field of [
              'lead',
              'van',
              'starts_at',
              'jobs_planned',
              'overtime_rate',
              'notes',
            ]) {
              expect(text, `tables.${target} lost its detail \`${field}\``).toContain(`"${field}"`)
            }
            expect(text, 'tables.<name> answered another table').not.toContain('crew_north_early')
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-034: answer many findings in parts within 4,096 bytes that together hold every finding sovrium validate reports', async () => {
          // GIVEN: a config whose author typed `defalt` on one detail of each of
          //        thirty crew tables, and what `sovrium validate --json` reports for it
          const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-stdio-'))
          const crews = CREW_TABLES.slice(0, 30)
          const appYaml =
            `name: ${APP_NAME}\nversion: 1.2.0\ndescription: Crews of a field-service firm\ntables:\n` +
            crews
              .map(
                (name, index) => `  - id: ${String(index + 1)}
    name: ${name}
    fields:
      - { id: 1, name: lead, type: single-line-text }
      - { id: 2, name: starts_at, type: date, defalt: today }
`
              )
              .join('')
          await writeFile(join(root, 'app.yaml'), appYaml, 'utf-8')
          const cli = await captureCliCommand('validate', [join(root, 'app.yaml'), '--json'])
          const expected = (
            JSON.parse(cli.stdout) as { findings: ReadonlyArray<Record<string, unknown>> }
          ).findings
          expect(expected.length, cli.stderr).toBeGreaterThanOrEqual(crews.length)
          try {
            // WHEN: the model validates, then follows each part's next arguments
            const parts = await followParts({ root, tool: `${APP_NAME}_config_validate` })

            // THEN: more than one part, each saying it is one and how many in all
            expect(parts.length, 'thirty findings came back in one answer').toBeGreaterThan(1)
            for (const part of parts) {
              expect(part.valid).toBe(false)
              expect(expectPartial(part, '_config_validate part').total).toBe(expected.length)
            }

            // AND: together they hold every finding the CLI reports, once each, in order
            const collected = parts.flatMap(
              (part) => (part.findings ?? []) as ReadonlyArray<Record<string, unknown>>
            )
            expect(collected.map((finding) => finding.path)).toEqual(
              expected.map((finding) => finding.path)
            )
          } finally {
            await rm(root, { recursive: true, force: true })
          }

          // AND: a config with one finding still answers whole, with no `partial`
          const small = await makeProject(VISITS_YAML_WITH_TYPO)
          try {
            const session = await runMcpStdioSession({
              args: ['--project', small],
              send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
            })
            const payload = toolPayload(session.messages, 2)
            expect(payload.findings).toHaveLength(1)
            expect(payload.partial).toBeUndefined()
          } finally {
            await rm(small, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-035: answer a status whose last reload carries many findings within 4,096 bytes, in parts that hold every finding', async () => {
          // GIVEN: a running instance that refused a save with sixty findings
          const root = await makeProject()
          const lockDir = join(root, 'run')
          const findings = CREW_TABLES.slice(0, 30).flatMap((name, index) => [
            {
              path: `tables[${String(index)}].fields[1]`,
              message: `Unknown property 'defalt' on field type 'date' in table '${name}'`,
              severity: 'error',
            },
            {
              path: `tables[${String(index)}].fields[4]`,
              message: `Unknown property 'curency' on field type 'currency' in table '${name}'`,
              severity: 'error',
            },
          ])
          await mkdir(lockDir, { recursive: true })
          await writeFile(
            join(lockDir, 'status.json'),
            JSON.stringify({
              seq: 9,
              state: 'rejected',
              pid: 4242,
              port: 3000,
              configHash: '9f2c1ab77e04',
              configPath: join(root, 'app.yaml'),
              updatedAt: '2026-12-18T09:41:07.412Z',
              lastReload: {
                at: '2026-12-18T09:41:07.401Z',
                kind: 'restart',
                durationMs: 61,
                outcome: 'kept',
                phase: 'preflight',
                findings,
              },
            }),
            'utf-8'
          )
          try {
            // WHEN: the model asks what the app is doing, following each next part
            const parts = await followParts({
              root,
              tool: `${APP_NAME}_config_status`,
              env: { SOVRIUM_LOCK_DIR: lockDir },
            })

            // THEN: every part keeps the state, and says how many findings in all
            expect(parts.length, 'sixty findings came back in one answer').toBeGreaterThan(1)
            for (const part of parts) {
              expect(part.state).toBe('rejected')
              expect(expectPartial(part, '_config_status part').total).toBe(findings.length)
            }

            // AND: together the parts hold every finding once, in order
            const collected = parts.flatMap(
              (part) =>
                ((part.lastReload as Record<string, unknown> | undefined)?.findings ??
                  []) as ReadonlyArray<Record<string, unknown>>
            )
            expect(collected.map((finding) => finding.path)).toEqual(
              findings.map((finding) => finding.path)
            )
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-COMMANDS-MCP-036: answer a call to a tool it does not serve as a tool error naming the nearest served tools, and go on', async () => {
          // GIVEN: an ordinary project, served read-only
          const root = await makeProject()
          try {
            // WHEN: a small model misspells a tool, then uses another app's prefix, then
            //       calls the right tool
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [
                legacyInitializeRequest(1),
                rpc(2, 'tools/list'),
                callTool(3, `${APP_NAME}_config_raed`),
                callTool(4, 'studio_config_read'),
                callTool(5, `${APP_NAME}_config_read`),
              ],
            })
            const served = (
              (resultOf(session.messages, 2)?.tools ?? []) as ReadonlyArray<{
                readonly name?: string
              }>
            ).map((tool) => String(tool.name))
            expect(served).toContain(`${APP_NAME}_config_read`)

            // THEN: each wrong name is a tool result the model reads, never a
            //       protocol error a client may hide from it
            for (const [id, asked] of [
              [3, `${APP_NAME}_config_raed`],
              [4, 'studio_config_read'],
            ] as const) {
              const response = findJsonRpcResponse(session.messages, id)
              expect(response?.error, `${asked} was answered as a protocol error`).toBeUndefined()
              expect(resultOf(session.messages, id)?.isError).toBe(true)
              const text = expectAnswerWithinCeiling(session.messages, id, `the call to ${asked}`)
              const refusal = JSON.parse(text) as {
                status?: string
                reason?: string
                summary?: string
                suggestions?: readonly string[]
              }

              // AND: in the operations' own words, naming the tool meant first
              expect(refusal).toMatchObject({ status: 'refused', reason: 'unknown-name' })
              expect(refusal.summary).toContain(asked)
              expect(refusal.suggestions?.[0]).toBe(`${APP_NAME}_config_read`)
              expect(refusal.suggestions?.length ?? 0).toBeLessThanOrEqual(5)
              for (const suggestion of refusal.suggestions ?? []) {
                expect(served, `${suggestion} is suggested but not served`).toContain(suggestion)
              }
            }

            // AND: the session goes on: the right tool answers
            expect(toolPayload(session.messages, 5).configHash).toBeDefined()
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        const { flagged, environed, current } =
          await test.step('CLI-COMMANDS-MCP-REGRESSION-3: the modern handshake answers, and --project outranks the env var and the cwd', async () => {
            const flagged = await makeProject()
            const environed = await mkdtemp(join(tmpdir(), 'sovrium-mcp-env-'))
            const current = await mkdtemp(join(tmpdir(), 'sovrium-mcp-cwd-'))
            return { flagged, environed, current }
          })

        try {
          await writeFile(join(environed, 'app.yaml'), 'name: fromenvvar\n', 'utf-8')
          await writeFile(join(current, 'app.yaml'), 'name: fromcwd\n', 'utf-8')

          await test.step('CLI-COMMANDS-MCP-002: server/discover answers with supportedVersions and _meta identity', async () => {
            const session = await runMcpStdioSession({
              args: ['--project', flagged],
              send: [buildMcpRequestBody(1, 'server/discover')],
            })

            const result = resultOf(session.messages, 1)
            expect(
              result,
              `no result for server/discover. stderr:\n${session.stderr}`
            ).toBeDefined()
            expect(result?.supportedVersions).toEqual(['2026-07-28'])

            // Identity travels in the response `_meta` on this era, not in a body
            // field — `2026-07-28` has no `serverInfo` body key at all.
            const meta = result?._meta as Record<string, unknown> | undefined
            expect(meta?.['io.modelcontextprotocol/serverInfo']).toMatchObject({ name: 'sovrium' })
            expect(result?.serverInfo).toBeUndefined()
          })

          await test.step('CLI-COMMANDS-MCP-011: --project outranks SOVRIUM_PROJECT_DIR, which outranks the cwd', async () => {
            // Each rung answers under a DIFFERENT app name, and a config tool is
            // namespaced by the name of the config that was read — so the tool
            // that answers names the directory that won, rather than merely
            // proving that something was read.
            const withFlag = await runMcpStdioSession({
              args: ['--project', flagged],
              cwd: current,
              env: { SOVRIUM_PROJECT_DIR: environed },
              send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_read`)],
            })
            expect((toolPayload(withFlag.messages, 2).config as Record<string, unknown>).name).toBe(
              APP_NAME
            )

            const withEnv = await runMcpStdioSession({
              cwd: current,
              env: { SOVRIUM_PROJECT_DIR: environed },
              send: [legacyInitializeRequest(1), callTool(2, 'fromenvvar_config_read')],
            })
            expect((toolPayload(withEnv.messages, 2).config as Record<string, unknown>).name).toBe(
              'fromenvvar'
            )

            const withCwd = await runMcpStdioSession({
              cwd: current,
              send: [legacyInitializeRequest(1), callTool(2, 'fromcwd_config_read')],
            })
            expect((toolPayload(withCwd.messages, 2).config as Record<string, unknown>).name).toBe(
              'fromcwd'
            )
          })

          await test.step('CLI-COMMANDS-MCP-028: a scoped npm app name serves its config tools under names Claude accepts, and each one answers', async () => {
            const scoped = await makeProject(
              VISITS_YAML,
              APP_YAML.replace(`name: ${APP_NAME}`, "name: '@acme/field-notes'")
            )
            try {
              const session = await runMcpStdioSession({
                args: ['--project', scoped],
                send: [
                  legacyInitializeRequest(1),
                  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
                  callTool(3, 'acme_field-notes_config_read'),
                ],
              })
              const tools = resultOf(session.messages, 2)?.tools as
                ReadonlyArray<{ readonly name: string }> | undefined
              expect(tools, `no tools/list result. stderr:\n${session.stderr}`).toBeDefined()
              expect((tools ?? []).map((tool) => tool.name).sort()).toEqual(
                [
                  'acme_field-notes_config_read',
                  'acme_field-notes_config_schema',
                  'acme_field-notes_config_status',
                  'acme_field-notes_config_validate',
                ].sort()
              )
              expect(JSON.stringify(toolPayload(session.messages, 3))).toContain(
                '@acme/field-notes'
              )
            } finally {
              await rm(scoped, { recursive: true, force: true })
            }
          })
        } finally {
          await rm(flagged, { recursive: true, force: true })
          await rm(environed, { recursive: true, force: true })
          await rm(current, { recursive: true, force: true })
        }
      }

      {
        const { root, empty, briefRoot } =
          await test.step('CLI-COMMANDS-MCP-REGRESSION-4: the binary agent skills are listed and read as prompts over stdio, never over HTTP', async () => {
            const root = await makeProject()
            const empty = await mkdtemp(join(tmpdir(), 'sovrium-mcp-noconfig-'))
            const briefRoot = await makeProject()
            return { root, empty, briefRoot }
          })

        // One process for 021–024: the brief changes on disk between requests.
        const stepped = openSteppedMcpSession(briefRoot)
        try {
          await stepped.send(legacyInitializeRequest(1))
          const expected = await writtenSkillBody('sovrium-app')
          const session = await runMcpStdioSession({
            args: ['--project', root],
            send: [
              legacyInitializeRequest(1),
              rpc(2, 'prompts/list'),
              rpc(3, 'prompts/get', { name: 'sovrium-app' }),
              rpc(4, 'prompts/get', { name: 'sovrium-billing' }),
              rpc(5, 'resources/list'),
              rpc(6, 'prompts/get', { name: 'sovrium-config-editor' }),
            ],
          })

          await test.step('CLI-COMMANDS-MCP-014: prompts declared with listChanged false', async () => {
            const capabilities = resultOf(session.messages, 1)?.capabilities as
              Record<string, unknown> | undefined
            expect(capabilities?.prompts).toEqual({ listChanged: false })
            expect(capabilities?.tools).toBeDefined()
          })

          await test.step('CLI-COMMANDS-MCP-015: one prompt per skill', async () => {
            const prompts = (resultOf(session.messages, 2)?.prompts ?? []) as ReadonlyArray<
              Record<string, unknown>
            >
            expect(prompts.map((prompt) => prompt.name).toSorted()).toEqual([...EXPECTED_SKILLS])
          })

          await test.step('CLI-COMMANDS-MCP-020: the agent file is never a prompt', async () => {
            const prompts = (resultOf(session.messages, 2)?.prompts ?? []) as ReadonlyArray<
              Record<string, unknown>
            >
            expect(prompts.map((prompt) => prompt.name)).not.toContain('sovrium-config-editor')
            const error = findJsonRpcResponse(session.messages, 6)?.error as
              { readonly code?: number } | undefined
            expect(error?.code).toBe(-32_602)
          })

          await test.step('CLI-COMMANDS-MCP-016: the body sovrium skills writes', async () => {
            expect(promptText(resultOf(session.messages, 3))).toBe(expected)
          })

          await test.step('CLI-COMMANDS-MCP-017: an unknown prompt is -32602', async () => {
            const error = findJsonRpcResponse(session.messages, 4)?.error as
              { readonly code?: number } | undefined
            expect(error?.code).toBe(-32_602)
          })

          await test.step('CLI-COMMANDS-MCP-018: no config, no write mode, still answered', async () => {
            const bare = await runMcpStdioSession({
              args: ['--project', empty],
              env: { MCP_CONFIG_WRITE: '' },
              send: [legacyInitializeRequest(1), rpc(2, 'prompts/list')],
            })
            const prompts = (resultOf(bare.messages, 2)?.prompts ?? []) as ReadonlyArray<unknown>
            expect(prompts).toHaveLength(EXPECTED_SKILLS.length)
            expect(readdirSync(empty)).toEqual([])
          })

          await test.step('CLI-COMMANDS-MCP-021: a root PROMPT.md is served byte for byte as project-brief', async () => {
            await writeBrief(briefRoot, { prompt: PROMPT_MD })
            const got = await stepped.send(rpc(2, 'prompts/get', { name: BRIEF_PROMPT }))
            expect(promptText(resultOf(got, 2))).toBe(PROMPT_MD)
            const listed = await stepped.send(rpc(3, 'prompts/list'))
            const brief = promptsOf(listed, 3).find((prompt) => prompt.name === BRIEF_PROMPT)
            expect(String(brief?.description ?? '')).toContain('PROMPT.md')
            expect(String(brief?.description ?? '')).not.toContain('CLAUDE.md')
            expect((brief?.arguments as unknown[] | undefined) ?? []).toEqual([])
          })

          await test.step('CLI-COMMANDS-MCP-022: both files, PROMPT.md then CLAUDE.md under headings — CLI-COMMANDS-MCP-024: the edit shows without a restart', async () => {
            await writeBrief(briefRoot, { claude: CLAUDE_MD })
            const listed = await stepped.send(rpc(4, 'prompts/list'))
            const brief = promptsOf(listed, 4).find((prompt) => prompt.name === BRIEF_PROMPT)
            expect(String(brief?.description ?? '')).toContain('CLAUDE.md')
            const text = promptText(
              resultOf(await stepped.send(rpc(5, 'prompts/get', { name: BRIEF_PROMPT })), 5)
            )
            const promptSection = `# PROMPT.md\n\n${PROMPT_MD}`
            const claudeSection = `# CLAUDE.md\n\n${CLAUDE_MD}`
            expect(text.indexOf(promptSection)).toBeGreaterThanOrEqual(0)
            expect(text.indexOf(promptSection)).toBeLessThan(text.indexOf(claudeSection))
          })

          await test.step('CLI-COMMANDS-MCP-023: with neither file the brief is absent and -32602', async () => {
            await unlink(join(briefRoot, 'PROMPT.md'))
            await unlink(join(briefRoot, 'CLAUDE.md'))
            const listed = await stepped.send(rpc(6, 'prompts/list'))
            expect(promptsOf(listed, 6).map((prompt) => prompt.name)).not.toContain(BRIEF_PROMPT)
            expect(
              errorCodeOf(await stepped.send(rpc(7, 'prompts/get', { name: BRIEF_PROMPT })), 7)
            ).toBe(-32_602)
            expect(await stepped.close()).toBe(0)
          })

          await test.step('CLI-COMMANDS-MCP-025: a file over 256 KiB is left out and named on stderr', async () => {
            const oversized = `${PROMPT_MD}\n${'x'.repeat(BRIEF_FILE_CAP_BYTES)}`
            await writeBrief(briefRoot, { prompt: oversized, claude: CLAUDE_MD })
            const capped = await runMcpStdioSession({
              args: ['--project', briefRoot],
              send: [legacyInitializeRequest(1), rpc(2, 'prompts/get', { name: BRIEF_PROMPT })],
            })
            expect(promptText(resultOf(capped.messages, 2))).toBe(CLAUDE_MD)
            expect(capped.stderr).toContain('PROMPT.md')
            expect(capped.stderr).toContain('256 KiB')
            expect(capped.unparsedStdoutLines).toEqual([])
          })

          await test.step('CLI-COMMANDS-MCP-026: a file that is not valid UTF-8 is left out and named on stderr', async () => {
            const latin1 = Buffer.concat([
              Buffer.from('# Lead: Ren', 'utf-8'),
              Buffer.from([0xe9, 0x65, 0x0a]),
            ])
            await writeBrief(briefRoot, { prompt: PROMPT_MD, claude: latin1 })
            const decoded = await runMcpStdioSession({
              args: ['--project', briefRoot],
              send: [legacyInitializeRequest(1), rpc(2, 'prompts/get', { name: BRIEF_PROMPT })],
            })
            expect(promptText(resultOf(decoded.messages, 2))).toBe(PROMPT_MD)
            expect(decoded.stderr).toContain('CLAUDE.md')
            expect(decoded.stderr).toContain('UTF-8')
          })

          await test.step('CLI-COMMANDS-MCP-029: with PROMPT.md, AGENTS.md and a CLAUDE.md that only imports it, project-brief holds PROMPT.md then AGENTS.md, never the import line', async () => {
            // GIVEN: a project scaffolded the portable way: its brief in AGENTS.md,
            //        a CLAUDE.md that only imports it, and the starter's PROMPT.md
            const root = await makeProject()
            await writeBrief(root, { prompt: PROMPT_MD, claude: POINTER_CLAUDE_MD })
            await writeFile(join(root, 'AGENTS.md'), CLAUDE_MD)
            try {
              // WHEN: Claude Desktop, which reads no project file, lists the prompts
              //       and loads the brief
              const session = await runMcpStdioSession({
                args: ['--project', root],
                send: [
                  legacyInitializeRequest(1),
                  rpc(2, 'prompts/list'),
                  rpc(3, 'prompts/get', { name: BRIEF_PROMPT }),
                ],
              })

              // THEN: one brief prompt, whose description names AGENTS.md
              const briefs = promptsOf(session.messages, 2).filter(
                (prompt) => prompt.name === BRIEF_PROMPT
              )
              expect(briefs, `expected one project-brief. stderr:\n${session.stderr}`).toHaveLength(
                1
              )
              expect(String(briefs[0]?.description ?? '')).toContain('AGENTS.md')

              // AND: the message holds PROMPT.md, then AGENTS.md verbatim, each under
              //      a heading naming it
              const text = promptText(resultOf(session.messages, 3))
              const promptSection = `# PROMPT.md\n\n${PROMPT_MD}`
              const agentsSection = `# AGENTS.md\n\n${CLAUDE_MD}`
              expect(text).toContain(promptSection)
              expect(text).toContain(agentsSection)
              expect(text.indexOf(promptSection)).toBeLessThan(text.indexOf(agentsSection))

              // AND: the pointer is never served as if it were a brief
              expect(text).not.toContain('# CLAUDE.md')
              expect(text).not.toContain(POINTER_CLAUDE_MD.trim())
            } finally {
              await rm(root, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-MCP-019: HTTP declares no prompts, resources stay refused', async () => {
            const error = findJsonRpcResponse(session.messages, 5)?.error as
              { readonly code?: number } | undefined
            expect(error?.code).toBe(-32_601)
            await startServerWithSchema(
              { name: APP_NAME, auth: MCP_AUTH },
              { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
            )
            await createAuthenticatedAdmin()
            const key = await createApiKey({ name: 'mcp-admin' })
            await mcpClient.connect('http', asApiKey(key.key))
            const discovered = await mcpClient.discover()
            expect(discovered.capabilities.tools).toBeDefined()
            expect((discovered.capabilities as Record<string, unknown>).prompts).toBeUndefined()
          })
        } finally {
          stepped.kill()
          await rm(root, { recursive: true, force: true })
          await rm(empty, { recursive: true, force: true })
          await rm(briefRoot, { recursive: true, force: true })
        }
      }
    }
  )
})
