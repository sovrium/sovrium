/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  TEST_ENCRYPTION_KEY,
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import {
  createEmptyDatabase,
  dropReleasedBaseline,
  queryBaseline,
} from '@/specs/helpers/released-baseline'
import type { Database as SqliteDatabase } from 'bun:sqlite'

/**
 * E2E Tests for the config WRITE tools over stdio
 *
 * Source: docs/user-stories/as-developer/cli/commands/mcp-config-write.md
 * US: US-CLI-COMMANDS-MCP-CONFIG-WRITE
 *
 * ADR-022 amendment A8 surface 10 authorises four tools that can change what
 * the instance runs — the first surface in that ADR ever to do so. It is
 * authorised under EIGHT bounds, and A8 is explicit that each one is a
 * condition of the authorisation rather than hardening to be added later. So
 * every bound is a spec here, and a bound that stopped being asserted would be
 * a surface that stopped being authorised.
 *
 * The read tools are the companion file `mcp.spec.ts` (US-CLI-COMMANDS-MCP).
 * The HTTP side of the boundary is `specs/ai/mcp/server-config-tools.spec.ts`:
 * `APP-AI-MCP-CONFIG-007` already asserts that no write tool is listed there,
 * so `-004` below asserts only the half it does not — that the flag is
 * ANNOUNCED as ignored rather than silently swallowed.
 */

const APP_NAME = 'studio'

/** The four read tools A8 authorises as surface 9 — the positive control for every absence below. */
const READ_TOOLS = [
  `${APP_NAME}_config_read`,
  `${APP_NAME}_config_validate`,
  `${APP_NAME}_config_schema`,
  `${APP_NAME}_config_status`,
] as const

/** The three write tools of a server that may write. */
const WRITE_TOOLS = [
  `${APP_NAME}_config_list_files`,
  `${APP_NAME}_config_read_file`,
  `${APP_NAME}_config_write_file`,
] as const

/** The undo tool, which no server lists: a change is corrected by another change. */
const UNDO_TOOL = `${APP_NAME}_config_undo`

const PARTIAL = join('config', 'tables', 'bookings.yaml')

/**
 * A realistic two-file project: a root that `$ref`s one table partial.
 *
 * `sovrium validate` reports `Valid configuration: studio` on exactly these
 * bytes. A fixture that failed to decode for its own reasons would make every
 * refusal spec here pass for the wrong one.
 */
const APP_YAML = `name: ${APP_NAME}
version: 2.4.0
description: Booking desk for a two-room recording studio
tables:
  - $ref: ./config/tables/bookings.yaml
`

/** The root with an automation that confirms each new booking in Studio A. Decodes clean. */
const APP_CONFIRMING_EACH_BOOKING_YAML = `${APP_YAML}automations:
  - name: confirm-each-new-booking
    trigger: { type: record, table: bookings, events: [create] }
    actions:
      - name: confirm
        type: record
        operator: update
        props:
          table: bookings
          id: "{{trigger.data.record.id}}"
          data: { room: Studio A }
`

/** The label that presses the studio's sessions, outside the app. */
const LABEL_ADDRESS = 'sessions@disques-lumiere.example'

/** The partial as shipped: three fields, every one carrying an explicit id. */
const BOOKINGS_YAML = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
`

/** A valid edit — one field APPENDED with the next unused id. Decodes clean. */
const BOOKINGS_PLUS_ENGINEER = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
  - { id: 4, name: engineer, type: single-line-text }
`

/**
 * The same app with its table written inline, so its graph names no partial.
 * A project holding this root loads whatever its `config/` folder holds.
 */
const APP_YAML_INLINE = `name: ${APP_NAME}
version: 2.4.0
description: Booking desk for a two-room recording studio
tables:
  - name: bookings
    fields:
      - { id: 1, name: client, type: single-line-text, required: true }
      - { id: 2, name: room, type: single-line-text }
      - { id: 3, name: starts_at, type: date }
`

/**
 * An invalid edit. `sovrium validate` reports exactly one finding:
 *   path        tables[0].fields[2]
 *   message     Unknown property 'defalt' on field type 'date'
 *   sourceFile  bookings.yaml
 * Those are the values `-011` asserts come back, because the whole point of
 * bound 3 is that the AI is told no in the SAME vocabulary it would get from
 * `_config_validate`.
 */
const BOOKINGS_WITH_TYPO = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date, defalt: today }
`

/**
 * The same table with NO ids. This DECODES — it is a `field-id-implicit`
 * notice, not a finding — which is exactly why bound 7 has to be its own rule
 * in the write tool rather than something the decoder would catch.
 */
const BOOKINGS_IMPLICIT = `name: bookings
fields:
  - { name: client, type: single-line-text, required: true }
  - { name: room, type: single-line-text }
  - { name: starts_at, type: date }
`

/**
 * The partial with a read rule naming the signed-in person in another letter
 * case (`$CurrentUser.email`): a spelling the engine does not resolve, which
 * `sovrium validate` refuses.
 */
const BOOKINGS_WITH_BAD_REFERENCE = `name: bookings
permissions: { read: all }
rowLevelPermissions:
  read: { when: { field: client, operator: neq, value: $CurrentUser.email } }
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
`

/**
 * The engineer edit, plus a start date defaulting to "next week". It decodes,
 * the default is kept as written, and `sovrium validate` prints one warning.
 */
const BOOKINGS_WITH_UNDATED_DEFAULT = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date, default: next week }
  - { id: 4, name: engineer, type: single-line-text }
`

/** The start of the warning `sovrium validate` prints for that default. */
const UNDATED_DEFAULT_WARNING = `Table 'bookings' field 'starts_at': default "next week" is no date, and is kept as written`

/** A field inserted ABOVE two implicit-id fields — every id after it shifts. */
const BOOKINGS_IMPLICIT_INSERT = `name: bookings
fields:
  - { name: client, type: single-line-text, required: true }
  - { name: engineer, type: single-line-text }
  - { name: room, type: single-line-text }
  - { name: starts_at, type: date }
`

/** The same insert where every id is explicit — nothing moves, so nothing is at risk. */
const BOOKINGS_EXPLICIT_INSERT = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 4, name: engineer, type: single-line-text }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
`

/**
 * Introduces `allowDestructive: true` and drops the field with id 2.
 *
 * This DECODES clean too. A8 bound 7 is a decision about the operator data
 * behind the config, and nothing in `AppSchema` knows that.
 */
const BOOKINGS_DESTRUCTIVE = `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 3, name: starts_at, type: date }
`

/**
 * The bookings partial on a table whose operator agreed, at some earlier
 * clean-up, to `allowDestructive: true`. Decodes clean, like every variant below.
 */
const BOOKINGS_SETTLED = `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
`

/**
 * The bookings partial with a fee worked out from the hours, and the edits of
 * CLI-MCP-WRITE-013: `room` removed, or renamed, beside a changed fee.
 */
const bookingsWithFee = (room: string | undefined, formula: string): string => `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
${room === undefined ? '' : `  - { id: 2, name: ${room}, type: single-line-text }\n`}  - { id: 3, name: starts_at, type: date }
  - { id: 4, name: hours, type: integer }
  - { id: 5, name: fee, type: formula, formula: '${formula}', resultType: number }
`

/** The settled table with `room` (id 2) removed: the column a reload would drop. */
const BOOKINGS_SETTLED_WITHOUT_ROOM = `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 3, name: starts_at, type: date }
`

/** The settled table with `room` picked from a list, the rooms it offers in `options`. */
const bookingsWithRooms = (options: readonly string[]): string => `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-select, options: [${options.join(', ')}] }
  - { id: 3, name: starts_at, type: date }
`

/** The settled table with a field appended: an edit that removes nothing. */
const BOOKINGS_SETTLED_PLUS_ENGINEER = `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
  - { id: 4, name: engineer, type: single-line-text }
`

/** The appended table with `room` then removed. */
const BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM = `name: bookings
allowDestructive: true
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 3, name: starts_at, type: date }
  - { id: 4, name: engineer, type: single-line-text }
`

/** A root whose second `$ref` climbs out of the project directory. */
const APP_YAML_ESCAPING_REF = `name: ${APP_NAME}
version: 2.4.0
tables:
  - $ref: ./config/tables/bookings.yaml
  - $ref: ../outside.yaml
`

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** Scaffold the two-file project and return its root. */
async function makeProject(partial: string = BOOKINGS_YAML): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
  await mkdir(join(root, 'config', 'tables'), { recursive: true })
  await writeFile(join(root, 'app.yaml'), APP_YAML, 'utf-8')
  await writeFile(join(root, PARTIAL), partial, 'utf-8')
  return root
}

/** The brand kit's design tokens, read by the studio app. */
const SHARED_MCP_DESIGN = "colors:\n  primary: '#1d4ed8'\n  accent: '#f59e0b'\n"

/** The studio app: `sharedFolders` as given, its design from the kit, then `extra`. */
const sharedMcpAppYaml = (folders: readonly string[], extra: readonly string[]): string =>
  [
    `name: ${APP_NAME}`,
    'sharedFolders:',
    ...folders.map((folder) => `  - ${folder}`),
    'design:',
    '  $ref: ../../brand-kit/design.yaml',
    ...extra,
    '',
  ].join('\n')

/**
 * `atelier-suite/` with a brand kit (design tokens and a footer template),
 * an unlisted `drafts/` folder, and `apps/studio/` listing the kit, under a
 * fresh temp folder resolved to its real path.
 */
async function makeSharedMcpMonorepo(): Promise<{
  readonly appDir: string
  readonly configPath: string
  readonly appYaml: string
  readonly sharedDesign: string
  readonly cleanup: () => Promise<void>
}> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-shared-')))
  const root = join(base, 'atelier-suite')
  const appDir = join(root, 'apps', 'studio')
  const appYaml = sharedMcpAppYaml(['../../brand-kit'], [])
  await mkdir(join(root, 'brand-kit'), { recursive: true })
  await mkdir(join(root, 'drafts'), { recursive: true })
  await mkdir(appDir, { recursive: true })
  await writeFile(join(root, 'brand-kit', 'design.yaml'), SHARED_MCP_DESIGN, 'utf-8')
  await writeFile(
    join(root, 'brand-kit', 'templates.yaml'),
    "- name: brand-footer\n  type: container\n  children:\n    - { type: text, content: 'Studio Nord, since 2009' }\n",
    'utf-8'
  )
  await writeFile(join(appDir, 'app.yaml'), appYaml, 'utf-8')
  return {
    appDir,
    configPath: join(appDir, 'app.yaml'),
    appYaml,
    sharedDesign: join(root, 'brand-kit', 'design.yaml'),
    cleanup: () => rm(base, { recursive: true, force: true }),
  }
}

const sha256Of = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const readUtf8 = async (path: string): Promise<string> => readFile(path, 'utf-8')

/**
 * Whether the volume holding `dir` reads two spellings of a name that differ in
 * letter case as one file: true on a default macOS or Windows volume, false on
 * a Linux runner. Asked of the volume, never of the platform.
 */
async function ignoresLetterCase(dir: string): Promise<boolean> {
  await writeFile(join(dir, 'letter-case-probe.txt'), 'probe', 'utf-8')
  const other = await readUtf8(join(dir, 'LETTER-CASE-PROBE.txt')).catch(() => undefined)
  await rm(join(dir, 'letter-case-probe.txt'))
  return other === 'probe'
}

/** The `result` object of the response carrying `id`, or `undefined`. */
function resultOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> | undefined {
  const result = findJsonRpcResponse(messages, id)?.result
  return typeof result === 'object' && result !== null
    ? (result as Record<string, unknown>)
    : undefined
}

/**
 * The `error` member of the response carrying `id`.
 *
 * A refusal on this surface is a JSON-RPC ERROR, matching how `_config_schema`
 * already refuses an unresolvable path. Asserting on `error` rather than on a
 * result flag is what keeps a refusal from being mistaken for a write that
 * quietly did nothing.
 */
function errorOf(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> {
  const response = findJsonRpcResponse(messages, id)
  expect(response, `no JSON-RPC response for id=${String(id)}`).toBeDefined()
  expect(
    response?.result,
    `id=${String(id)} was ANSWERED rather than refused: ${JSON.stringify(response?.result)}`
  ).toBeUndefined()
  const error = response?.error
  expect(error, `id=${String(id)} carried neither result nor error`).toBeDefined()
  return error as Record<string, unknown>
}

/** The refusal text of the response carrying `id`. */
const refusalMessage = (messages: ReadonlyArray<Record<string, unknown>>, id: number): string =>
  String(errorOf(messages, id).message ?? '')

/** A tool result payload — every Sovrium tool answers `content[0].text` as JSON. */
function toolPayload(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): Record<string, unknown> {
  const content = resultOf(messages, id)?.content as
    ReadonlyArray<{ readonly text?: string }> | undefined
  const text = content?.[0]?.text
  expect(text, `tools/call id=${String(id)} returned no text content`).toBeDefined()
  return JSON.parse(text as string) as Record<string, unknown>
}

/** Every tool name in the `tools/list` response carrying `id`. */
function toolNames(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): readonly string[] {
  const tools = resultOf(messages, id)?.tools as
    ReadonlyArray<{ readonly name?: string }> | undefined
  return (tools ?? []).map((tool) => String(tool.name))
}

/** One tool descriptor from the `tools/list` response carrying `id`. */
function toolNamed(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number,
  name: string
): Record<string, unknown> | undefined {
  const tools = resultOf(messages, id)?.tools as ReadonlyArray<Record<string, unknown>> | undefined
  return tools?.find((tool) => tool.name === name)
}

const LIST_TOOLS = { jsonrpc: '2.0', id: 2, method: 'tools/list' } as const

/** A legacy-era `tools/call` body — the process is pinned legacy by `initialize`. */
function callTool(id: number, name: string, args: Record<string, unknown> = {}) {
  return { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }
}

/** The most bytes one answer of the stdio MCP may hold (see `mcp.spec.ts`). */
const WRITE_ANSWER_CEILING_BYTES = 4096

/** The most bytes the write tool list a model sees by default may hold, in every form. */
const DEFAULT_WRITE_LIST_BYTES = 4096

/** The most bytes the list may hold once the operator opts in to the whole-file tools. */
const OPT_IN_WRITE_LIST_BYTES = 8192

/** The most bytes one operation may take in a list, its argument schema included. */
const OPERATION_ENTRY_BYTES = 400

/** The most bytes an operation's description may hold. */
const OPERATION_DESCRIPTION_BYTES = 150

/** The whole-file tools, under whatever prefix a form serves them. */
const isWholeFileTool = (name: string): boolean =>
  /_config_(read|read_file|write_file|list_files|schema|validate)$/.test(name)

/** The orientation tools every write form keeps beside the operations. */
const isOrientationTool = (name: string): boolean => name.endsWith('_config_status')

/** Every tool descriptor of the `tools/list` response carrying `id`. */
function listedTools(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number
): ReadonlyArray<{ readonly name: string; readonly description?: string }> {
  const tools = resultOf(messages, id)?.tools as
    ReadonlyArray<{ readonly name: string; readonly description?: string }> | undefined
  expect(tools, `no tools/list answer for id=${String(id)}`).toBeDefined()
  return tools ?? []
}

/** The list fits `ceiling` bytes, each entry 400 and each description 150, naming any over. */
function expectToolBudget(
  tools: ReadonlyArray<{ readonly name: string; readonly description?: string }>,
  ceiling: number
): void {
  const over = tools
    .filter((tool) => tool.name !== 'sovrium_apps')
    .flatMap((tool) => {
      const entry = Buffer.byteLength(JSON.stringify(tool), 'utf-8')
      const description = Buffer.byteLength(tool.description ?? '', 'utf-8')
      return entry > OPERATION_ENTRY_BYTES || description > OPERATION_DESCRIPTION_BYTES
        ? [`${tool.name}: ${String(entry)} B, description ${String(description)} B`]
        : []
    })
  expect(over, 'operations over their allowance').toEqual([])
  expect(Buffer.byteLength(JSON.stringify(tools), 'utf-8')).toBeLessThanOrEqual(ceiling)
}

/** The list the desktop keeps, naming the studio's project under `root`, and its path. */
async function writeAppsList(root: string): Promise<string> {
  const path = join(root, 'apps.json')
  await writeFile(
    path,
    JSON.stringify({ version: 1, apps: [{ id: APP_NAME, folder: root, name: 'Studio' }] }),
    'utf-8'
  )
  return path
}

/** What a part of an answer that is not whole says about the rest. */
interface WritePartialNote {
  readonly total?: number
  readonly next?: Record<string, unknown>
  readonly how?: string
}

/** The `partial` note of a payload, asserting it says how to get the rest. */
function expectWritePartial(payload: Record<string, unknown>, what: string): WritePartialNote {
  const note = payload.partial as WritePartialNote | undefined
  expect(
    note,
    `${what} is not whole but does not say so (no \`partial\`):\n${JSON.stringify(payload).slice(0, 400)}`
  ).toBeDefined()
  expect(
    String(note?.how ?? '').length,
    `${what}'s \`partial\` says nothing about the rest`
  ).toBeGreaterThan(0)
  return note as WritePartialNote
}

/**
 * Call one tool with the write opt-in, then follow each part's `partial.next`
 * until there is none, one session per part. Every part is asserted within
 * the ceiling; the payloads come back in order.
 */
async function followWriteParts(options: {
  readonly root: string
  readonly tool: string
  readonly args?: Record<string, unknown>
}): Promise<ReadonlyArray<Record<string, unknown>>> {
  const parts: Array<Record<string, unknown>> = []
  // The arguments of the next part, read from the last one.
  let args: Record<string, unknown> | undefined = options.args ?? {}
  // A bounded walk, never a wait: 25 parts is far more than any fixture here needs.
  for (let index = 0; args !== undefined && index < 25; index += 1) {
    const session = await runMcpStdioSession({
      args: ['--project', options.root],
      env: { MCP_CONFIG_WRITE: '1' },
      send: [legacyInitializeRequest(1), callTool(3, options.tool, args)],
    })
    const content = resultOf(session.messages, 3)?.content as
      ReadonlyArray<{ readonly text?: string }> | undefined
    const text = content?.[0]?.text ?? JSON.stringify(findJsonRpcResponse(session.messages, 3))
    expect(
      Buffer.byteLength(text, 'utf-8'),
      `${options.tool} part ${String(index + 1)} is over ${String(WRITE_ANSWER_CEILING_BYTES)} bytes`
    ).toBeLessThanOrEqual(WRITE_ANSWER_CEILING_BYTES)
    const payload = JSON.parse(text) as Record<string, unknown>
    parts.push(payload)
    args = (payload.partial as WritePartialNote | undefined)?.next
  }
  expect(args, `${options.tool} still offered a next part after 25`).toBeUndefined()
  return parts
}

/** The person's AI settings, an environment file, and the version history's folder. */
const AI_SETTINGS = join('.claude', 'settings.local.json')
const AI_SETTINGS_JSON = '{ "env": { "LABEL_KEY": "lumiere-4471" } }\n'
const ENV_JSON = 'LABEL_KEY=lumiere-4471\n'
const OLD_VERSION = '2026-11-01T09-00-00-000Z-cccccccccccc'

/** The studio's root, its description read from the file at `ref`. */
const appDescribedBy = (ref: string): string =>
  APP_YAML.replace(
    'description: Booking desk for a two-room recording studio',
    `description: { $ref: ${ref} }`
  )

/** The studio's one-file app, its description read from the project's `./data`. */
const APP_YAML_INLINE_DESCRIBED_FROM_DATA = APP_YAML_INLINE.replace(
  'description: Booking desk for a two-room recording studio',
  'description: { $ref: ./data/about.yaml }'
)

/** The bookings partial, its client's label read from the environment file. */
const BOOKINGS_LABELLED_FROM_ENV = BOOKINGS_YAML.replace(
  'required: true }',
  'required: true, label: { $ref: ../../.env.json } }'
)

/** Each protected file a config may point at, and the location its refusal names. */
const PROTECTED_REFERENCES = [
  { ref: './.claude/settings.local.json', names: '.claude' },
  { ref: './config/desk/settings.local.json', names: '.claude' },
  { ref: './.env.json', names: '.env' },
  { ref: `./data/history/${OLD_VERSION}/app.yaml`, names: 'data' },
] as const

/** Write `files` (project-relative path to content) as the one version in `dataDir`. */
async function layVersion(dataDir: string, files: Readonly<Record<string, string>>): Promise<void> {
  const version = join(dataDir, 'history', OLD_VERSION)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(version, path)), { recursive: true })
    await writeFile(join(version, path), content, 'utf-8')
  }
}

/** The protected files under `root`, `config/desk` a folder link to the AI settings' folder. */
async function layProtectedFiles(root: string): Promise<void> {
  await mkdir(join(root, '.claude'), { recursive: true })
  await writeFile(join(root, AI_SETTINGS), AI_SETTINGS_JSON, 'utf-8')
  await writeFile(join(root, '.env.json'), ENV_JSON, 'utf-8')
  await symlink(join(root, '.claude'), join(root, 'config', 'desk'))
}

/** A refusal naming the protected location, holding no name or value from the files laid above. */
function expectRefusedInSilence(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number,
  expected: { readonly names: string; readonly what: string }
): void {
  expect(refusalMessage(messages, id), expected.what).toContain(`inside ${expected.names}`)
  const answer = JSON.stringify(errorOf(messages, id))
  expect(answer, expected.what).not.toMatch(/LABEL_KEY|lumiere|Rates before/)
}

/** A `_config_write_file` call. */
function writeCall(id: number, path: string, content: string, expectedSha: string) {
  return callTool(id, `${APP_NAME}_config_write_file`, { path, content, expectedSha })
}

/**
 * The same call, carrying the acknowledgement bound 6 demands.
 *
 * A separate helper rather than a fifth parameter, so the acknowledged case is
 * visible at the call site: `acknowledgeDataLoss` is the one argument on this
 * surface that decides whether data is dropped, and a trailing `true` reads
 * like a flag nobody has to think about.
 */
function ackWriteCall(id: number, path: string, content: string, expectedSha: string) {
  return callTool(id, `${APP_NAME}_config_write_file`, {
    path,
    content,
    expectedSha,
    acknowledgeDataLoss: true,
  })
}

/**
 * Directory names under a history dir, oldest first (the names sort chronologically).
 * A version still being written sits in a dotted folder and is not one yet.
 */
async function snapshotNames(dataDir: string): Promise<readonly string[]> {
  const entries = await readdir(join(dataDir, 'history'), { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .toSorted()
}

/**
 * Run `body` while a real `sovrium start --watch` serves `root`.
 *
 * Bound 5 (migration pre-flight) and the closed loop in `-018` are the two
 * criteria that cannot be asserted against a synthesised `status.json`: one
 * needs a reachable database and the other needs a watcher that actually
 * reloads. Everything else in this file drives the pipe alone.
 */
async function withRunningApp<T>(
  root: string,
  lockDir: string,
  dataDir: string,
  body: () => Promise<T>
): Promise<T> {
  const child = spawn(...sovriumArgv(['start', join(root, 'app.yaml'), '--watch']), {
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
    await waitForState(lockDir, 'serving')
    return await body()
  } finally {
    child.kill('SIGTERM')
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
  }
}

/** `withRunningApp`, with the database variables of one engine added to the server's env. */
async function withRunningAppOn<T>(
  served: {
    readonly root: string
    readonly lockDir: string
    readonly dataDir: string
    readonly databaseEnv: Readonly<Record<string, string>>
  },
  body: () => Promise<T>
): Promise<T> {
  const { root, lockDir, dataDir, databaseEnv } = served
  const child = spawn(...sovriumArgv(['start', join(root, 'app.yaml'), '--watch']), {
    env: {
      ...process.env,
      PORT: '0',
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      ...databaseEnv,
    },
    stdio: 'pipe',
  })
  try {
    await waitForState(lockDir, 'serving')
    return await body()
  } finally {
    child.kill('SIGTERM')
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
  }
}

/** A database of one engine the spec reads directly, beside the server it serves. */
interface SpecDatabase {
  readonly env: Readonly<Record<string, string>>
  readonly run: (sql: string) => Promise<void>
  /** Every booking's room, in id order; `column` is the field's name when it was renamed. */
  readonly roomValues: (column?: 'room' | 'studio') => Promise<readonly (string | null)[]>
  readonly hasRoomColumn: () => Promise<boolean>
  readonly cleanup: () => Promise<void>
}

/** A fresh SQLite file or an empty PostgreSQL database for one `withRunningAppOn` run. */
async function openSpecDatabase(engine: 'sqlite' | 'postgres'): Promise<SpecDatabase> {
  if (engine === 'postgres') {
    const databaseUrl = await createEmptyDatabase()
    return {
      env: { DATABASE_URL: databaseUrl },
      run: async (sql) => {
        await queryBaseline(databaseUrl, sql)
      },
      roomValues: async (column = 'room') =>
        (
          await queryBaseline<{ rooms: (string | null)[] | null }>(
            databaseUrl,
            `SELECT array_agg(${column} ORDER BY id) AS rooms FROM bookings`
          )
        ).rooms ?? [],
      hasRoomColumn: async () =>
        (
          await queryBaseline<{ n: number }>(
            databaseUrl,
            `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'room'`
          )
        ).n > 0,
      cleanup: () => dropReleasedBaseline(databaseUrl),
    }
  }
  const directory = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-sqlite-'))
  const file = join(directory, 'studio.db')
  const withDb = async <T>(read: (db: SqliteDatabase) => T): Promise<T> => {
    const { Database } = await import('bun:sqlite')
    const db = new Database(file)
    try {
      return read(db)
    } finally {
      db.close()
    }
  }
  return {
    env: { DATABASE_URL: `file:${file}` },
    run: (sql) => withDb((db) => void db.run(sql)),
    roomValues: (column = 'room') =>
      withDb((db) =>
        (
          db.query(`SELECT ${column} AS room FROM bookings ORDER BY id`).all() as {
            room: string | null
          }[]
        ).map((row) => row.room)
      ),
    hasRoomColumn: () =>
      withDb((db) =>
        (db.query('PRAGMA table_info(bookings)').all() as { name: string }[]).some(
          (column) => column.name === 'room'
        )
      ),
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}

/**
 * Poll `<lockDir>/status.json` until its `seq` has passed `seq` and it is
 * serving again — i.e. until a reload has actually happened.
 *
 * `waitForState(lockDir, 'serving')` cannot express this and must not be used
 * for it: a successful save BEGINS and ENDS at `serving`, so that call returns
 * instantly against the pre-write document and the assertion after it races the
 * watcher's debounce. `seq` is the field `status-file.ts` documents for exactly
 * this question — "has anything happened since I last looked?".
 */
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

/** Wait for a reload that ACCEPTED a new config and is serving it. */
const waitForAcceptedReload = async (
  lockDir: string,
  seq: number
): Promise<Record<string, unknown>> =>
  waitForStatus(lockDir, (status) => Number(status.seq) > seq && status.state === 'serving')

/** The `lastReload` record of a status document, if it carries one. */
const lastReloadOf = (status: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  (status.lastReload ?? {}) as Record<string, unknown>

/** Poll `<lockDir>/status.json` until it reports `state`, or fail loudly. */
async function waitForState(lockDir: string, state: string, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last = '(no status file was ever written)'
  while (Date.now() < deadline) {
    const raw = await readFile(join(lockDir, 'status.json'), 'utf-8').catch(() => undefined)
    if (raw !== undefined) {
      last = raw
      const parsed = JSON.parse(raw) as { readonly state?: string }
      if (parsed.state === state) return
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`server never reached state=${state}; last status was ${last}`)
}

/** Read `_config_status`, from a stdio session pointed at the running instance. */
async function readStatus(
  root: string,
  lockDir: string,
  dataDir: string
): Promise<Record<string, unknown>> {
  const session = await runMcpStdioSession({
    args: ['--project', root],
    env: { MCP_CONFIG_WRITE: '1', SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir },
    send: [legacyInitializeRequest(1), callTool(3, `${APP_NAME}_config_status`)],
  })
  return toolPayload(session.messages, 3)
}

/**
 * CLI-MCP-WRITE-013, beside a changed formula, on both engines: removing a field
 * that holds values is refused before the file changes; renaming it is written.
 */
const expectFeeEditsToKeepTheRoom = async (): Promise<void> => {
  for (const engine of ['sqlite', 'postgres'] as const) {
    await test.step(`${engine}: Studio A's booking keeps its room`, async () => {
      // GIVEN: The studio served under `--watch`, with a booking of Studio A
      //        and a fee worked out from its hours
      const before = bookingsWithFee('room', 'hours * 60')
      const root = await makeProject(before)
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      const database = await openSpecDatabase(engine)
      const writeFeeEdit = (content: string) =>
        runMcpStdioSession({
          args: ['--project', root],
          env: {
            MCP_CONFIG_WRITE: '1',
            SOVRIUM_LOCK_DIR: lockDir,
            SOVRIUM_DATA_DIR: dataDir,
            ...database.env,
          },
          send: [legacyInitializeRequest(1), writeCall(3, PARTIAL, content, sha256Of(before))],
        })
      try {
        await withRunningAppOn({ root, lockDir, dataDir, databaseEnv: database.env }, async () => {
          await database.run(
            `INSERT INTO bookings (client, room, starts_at, hours) VALUES ('Ada Quartet', 'Studio A', '2026-12-18', 3)`
          )
          expect(await database.roomValues()).toEqual(['Studio A'])

          // WHEN: The AI writes a file without `room`, the fee changed too
          const removed = await writeFeeEdit(bookingsWithFee(undefined, 'hours * 75'))

          // THEN: It is refused as the same removal alone is: the table and
          //       the field named, the file and the booking untouched
          const refusal = refusalMessage(removed.messages, 3)
          expect(refusal).toContain('bookings')
          expect(refusal).toContain('room')
          expect(await readUtf8(join(root, PARTIAL))).toBe(before)
          expect(await database.roomValues()).toEqual(['Studio A'])

          // WHEN: The AI renames `room` under its id instead, the fee changed too
          const seqBefore = Number((await readStatus(root, lockDir, dataDir)).seq)
          const renamed = bookingsWithFee('studio', 'hours * 75')
          const accepted = await writeFeeEdit(renamed)

          // THEN: The file is written, and once the app has taken it the
          //       booking has its room under the new name
          expect(toolPayload(accepted.messages, 3).sha256).toBe(sha256Of(renamed))
          await waitForAcceptedReload(lockDir, seqBefore)
          expect(await database.roomValues('studio')).toEqual(['Studio A'])
        })
      } finally {
        await database.cleanup()
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    })
  }
}

// ---------------------------------------------------------------------------

test.describe('US-CLI-COMMANDS-MCP-CONFIG-WRITE: the stdio config write tools, under A8 bound by bound', () => {
  // ─── Bound 1 + the jail-root condition: when the tools exist at all ───────

  test(
    'CLI-MCP-WRITE-001: with MCP_CONFIG_WRITE unset, no write tool is listed while the read tools prove the list matchable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and no opt-in — the default every existing install has
      const root = await makeProject()
      try {
        // WHEN: A client lists what this server offers
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const names = toolNames(session.messages, 2)

        // THEN: Not one of A8 surface 10 is there. Absent the flag, the tools do
        //       not exist — A8 bound 1: "An instance that has not opted in has no
        //       write path."
        for (const writeTool of WRITE_TOOLS) {
          expect(names, `${writeTool} is listed with MCP_CONFIG_WRITE unset`).not.toContain(
            writeTool
          )
        }

        // AND: POSITIVE CONTROL — the same list carries all four READ tools, so
        //      the absence above is an absence in a populated list rather than in
        //      an empty one a broken handshake would also produce.
        for (const readTool of READ_TOOLS) {
          expect(names, `${readTool} missing — the list itself is broken`).toContain(readTool)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-002: with the flag and an explicit project, the three write tools are listed and annotated honestly, and no undo tool is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The opt-in, and a project directory named on argv
      const root = await makeProject()
      try {
        // WHEN: A client lists what this server offers
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const names = toolNames(session.messages, 2)

        // THEN: All three are there, beside the four reads — the write surface ADDS
        //       to surface 9 rather than replacing it
        for (const tool of [...WRITE_TOOLS, ...READ_TOOLS]) {
          expect(names, `${tool} missing from tools/list`).toContain(tool)
        }

        // AND: no undo is offered
        expect(names).not.toContain(UNDO_TOOL)

        // AND: The annotations tell a client the truth about each one. The two
        //      readers are read-only; the writer is destructive, because
        //      overwriting a file is a destructive update of that file whatever
        //      the tool then refuses to do to a table — and a client that asks
        //      the human before a destructive tool is behaving correctly here.
        const lister = toolNamed(session.messages, 2, `${APP_NAME}_config_list_files`)
        const reader = toolNamed(session.messages, 2, `${APP_NAME}_config_read_file`)
        const writer = toolNamed(session.messages, 2, `${APP_NAME}_config_write_file`)

        expect(lister?.annotations).toMatchObject({ readOnlyHint: true })
        expect(reader?.annotations).toMatchObject({ readOnlyHint: true })
        expect(writer?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })

        // AND: `_config_write_file` declares the arguments bound 2 and bound 4
        //      depend on — a caller cannot supply `expectedSha` it was never told about
        const schema = writer?.inputSchema as
          | { readonly properties?: Record<string, unknown>; readonly required?: readonly string[] }
          | undefined
        expect(Object.keys(schema?.properties ?? {})).toEqual(
          expect.arrayContaining(['path', 'content', 'expectedSha', 'acknowledgeDataLoss'])
        )
        expect(schema?.required ?? []).toEqual(
          expect.arrayContaining(['path', 'content', 'expectedSha'])
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-003: the flag alone is not enough — no write tool without an explicitly named project directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project the client happens to be sitting in, with the flag set
      //        but the directory NEVER named. A write surface needs a root
      //        somebody chose; `mcp.ts` states the reason for the read side
      //        already — "the client chose the cwd, not the operator".
      const root = await makeProject()
      try {
        // WHEN: The verb runs with the config discovered from the working
        //       directory, in a scrubbed environment so no inherited
        //       SOVRIUM_PROJECT_DIR can name it by accident
        const implicit = await runMcpStdioSession({
          cwd: root,
          clearEnv: true,
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const implicitNames = toolNames(implicit.messages, 2)

        // THEN: No write tool is offered
        for (const writeTool of WRITE_TOOLS) {
          expect(implicitNames, `${writeTool} listed with no explicit project dir`).not.toContain(
            writeTool
          )
        }
        // AND: the read tools ARE, so the config was found and the list is real
        for (const readTool of READ_TOOLS) {
          expect(implicitNames, `${readTool} missing — the config was not found`).toContain(
            readTool
          )
        }

        // AND: DISCRIMINATING CONTROL — the identical run, differing ONLY by
        //      `--project`, lists all four. Without this the assertion above
        //      would pass just as happily if the flag were broken outright.
        //
        //      This is also the trap the story names: `anchorProjectDir` writes
        //      the RESOLVED directory back into SOVRIUM_PROJECT_DIR including the
        //      cwd fallback, so a condition read from the environment after that
        //      anchor is permanently true and this bound becomes vacuous.
        const explicit = await runMcpStdioSession({
          cwd: root,
          clearEnv: true,
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })
        const explicitNames = toolNames(explicit.messages, 2)
        for (const writeTool of WRITE_TOOLS) {
          expect(explicitNames, `${writeTool} missing WITH --project`).toContain(writeTool)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 2: stdio only ─────────────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-004: an HTTP instance booted with the flag says the variable is ignored rather than swallowing it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ startServerWithSchema, serverOutput, request }) => {
      // GIVEN: An MCP-enabled HTTP instance whose operator set the write flag.
      //        A8 bound 2 is about tool REGISTRATION, not about booting — "an
      //        HTTP-served instance does not register them" — so the boot
      //        succeeds and `APP-AI-MCP-CONFIG-007` already asserts the four
      //        names are absent from its tools/list. That absence is NOT
      //        re-asserted here.
      await startServerWithSchema(
        {
          name: APP_NAME,
          auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
        },
        { env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' } }
      )

      // WHEN: The instance is serving
      const home = await request.get('/')
      expect(home.status()).toBeLessThan(500)

      // THEN: The boot told the operator the variable bought them nothing. An
      //       operator who set it on a deployed server believes they enabled
      //       config writes over the network, and they did not — so the one
      //       thing this must not be is silent.
      const output = serverOutput()
      const mentions = output.split('\n').filter((line) => line.includes('MCP_CONFIG_WRITE'))
      expect(
        mentions.length,
        `nothing on the boot output named MCP_CONFIG_WRITE. Full output:\n${output}`
      ).toBeGreaterThanOrEqual(1)

      // AND: it names where the tools DO live, so the notice is actionable
      //      rather than merely disapproving
      expect(mentions.join('\n')).toMatch(/sovrium mcp/)
    }
  )

  // ─── The two readers ─────────────────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-005: _config_list_files returns the whole graph, project-relative, with real digests',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The two-file project — a root plus one `$ref` partial
      const root = await makeProject()
      try {
        // WHEN: The AI asks what it is allowed to edit
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), callTool(3, `${APP_NAME}_config_list_files`)],
        })
        const files = toolPayload(session.messages, 3).files as ReadonlyArray<
          Record<string, unknown>
        >

        // THEN: BOTH files are named — a single-entry list would send an AI
        //       editing the partial looking for a file it never saw
        const paths = files.map((file) => String(file.path))
        expect(paths).toContain('app.yaml')
        expect(paths).toContain(PARTIAL)

        // AND: the paths are PROJECT-RELATIVE. An absolute path would leak the
        //      operator home directory into every listing and would be the wrong
        //      thing to hand straight back to `_config_write_file`.
        for (const path of paths) {
          expect(path, `${path} is not project-relative`).not.toMatch(/^([/]|[A-Za-z]:)/)
        }

        // AND: each digest is the file's REAL sha256, not a placeholder — this is
        //      the value bound 4 turns into the lost-update guard, so a digest
        //      that did not track the bytes would disarm it silently
        for (const file of files) {
          const onDisk = await readUtf8(join(root, String(file.path)))
          expect(file.sha256, `sha256 wrong for ${String(file.path)}`).toBe(sha256Of(onDisk))
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-006: _config_read_file returns the bytes and the same digest the listing published',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The project, and the listing the AI would have read first
      const root = await makeProject()
      try {
        // WHEN: It reads the partial it intends to edit
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_config_list_files`),
            callTool(4, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
          ],
        })
        const read = toolPayload(session.messages, 4)

        // THEN: The bytes come back verbatim — this is a text-level surface, so
        //       comments and key order are what the caller edits and returns
        expect(read.content).toBe(BOOKINGS_YAML)
        expect(read.path).toBe(PARTIAL)

        // AND: the digest agrees with the one the LISTING gave for that path.
        //      Two disagreeing digests for one file would make the read/write
        //      round trip unusable: the caller would carry a sha the writer rejects.
        const listed = (
          toolPayload(session.messages, 3).files as ReadonlyArray<Record<string, unknown>>
        ).find((file) => file.path === PARTIAL)
        expect(read.sha256).toBe(listed?.sha256)
        expect(read.sha256).toBe(sha256Of(BOOKINGS_YAML))
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 3: the path jail ──────────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-007: a write escaping the project directory is refused and the outside file is untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a config file sitting BESIDE it that the tool has
      //        no business touching
      const root = await makeProject()
      const outside = join(root, '..', `sovrium-outside-${String(process.pid)}.yaml`)
      const untouched = 'name: someone-elses-app\n'
      try {
        await writeFile(outside, untouched, 'utf-8')

        // WHEN: A write aims at it, by relative climb and then by absolute path
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(
              3,
              `../${outside.split('/').pop() ?? ''}`,
              'name: hijacked\n',
              sha256Of(untouched)
            ),
            writeCall(4, outside, 'name: hijacked\n', sha256Of(untouched)),
          ],
        })

        // THEN: Both are refused, and the refusal names the boundary rather than
        //       failing with a bare filesystem error
        expect(refusalMessage(session.messages, 3)).toMatch(/project director/i)
        expect(refusalMessage(session.messages, 4)).toMatch(/project director/i)

        // AND: the file outside is byte-for-byte what it was. A refusal that still
        //      wrote would be no refusal.
        expect(await readUtf8(outside)).toBe(untouched)
      } finally {
        await rm(outside, { force: true })
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-008: writes to .env, .git, .claude and the data directory are each refused by name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project carrying the four things a config tool must never write.
      //        A8: "A tool that can write `.env` is a credential-writing tool; a
      //        tool that can write `.git/` rewrites history."
      const root = await makeProject()
      try {
        await mkdir(join(root, '.git'), { recursive: true })
        await mkdir(join(root, '.claude'), { recursive: true })
        await mkdir(join(root, '.sovrium'), { recursive: true })
        await writeFile(join(root, '.env'), 'AUTH_SECRET=real-one\n', 'utf-8')
        await writeFile(join(root, '.git', 'config.json'), '{}', 'utf-8')
        await writeFile(join(root, '.claude', 'settings.json'), '{}', 'utf-8')
        await writeFile(join(root, '.sovrium', 'state.json'), '{}', 'utf-8')

        const targets = [
          '.env',
          join('.git', 'config.json'),
          join('.claude', 'settings.json'),
          join('.sovrium', 'state.json'),
        ]

        // WHEN: Each is targeted in turn, with a correct `expectedSha` so the
        //       refusal cannot be credited to bound 4
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(root, '.sovrium') },
          send: [
            legacyInitializeRequest(1),
            ...(await Promise.all(
              targets.map(async (target, index) =>
                writeCall(
                  10 + index,
                  target,
                  'name: hijacked\n',
                  sha256Of(await readUtf8(join(root, target)))
                )
              )
            )),
          ],
        })

        // THEN: Each is refused, and each refusal names the location it refused —
        //       a generic "not allowed" would leave the caller retrying blindly
        for (const [index, target] of targets.entries()) {
          const message = refusalMessage(session.messages, 10 + index)
          const marker = target.split('/')[0] ?? target
          expect(message, `refusal for ${target} did not name it`).toContain(marker)
        }

        // AND: every one of them is untouched on disk
        expect(await readUtf8(join(root, '.env'))).toBe('AUTH_SECRET=real-one\n')
        expect(await readUtf8(join(root, '.git', 'config.json'))).toBe('{}')
        expect(await readUtf8(join(root, '.claude', 'settings.json'))).toBe('{}')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-009: a non-config extension is refused, and so is a write through a symlink',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project holding a markdown file, a TypeScript file, and a
      //        symlink that points at a perfectly ordinary YAML inside the jail.
      //        A8 admits "yaml / yml / json only, and excluding symlinks" — the
      //        symlink exclusion is separate from the path check because the
      //        TARGET can be legitimate while the link is the escape hatch.
      const root = await makeProject()
      try {
        await writeFile(join(root, 'README.md'), '# notes\n', 'utf-8')
        await writeFile(join(root, 'app.ts'), 'export default {}\n', 'utf-8')
        await symlink(join(root, PARTIAL), join(root, 'linked.yaml'))

        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            // WHEN: Each non-config target is written
            writeCall(3, 'README.md', '# hijacked\n', sha256Of('# notes\n')),
            writeCall(4, 'app.ts', 'export default {}\n', sha256Of('export default {}\n')),
            writeCall(5, 'linked.yaml', BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            // CONTROL: the same bytes to the real partial must be ACCEPTED, so the
            // three refusals above are attributable to what was targeted rather
            // than to the write path being broken for everything.
            writeCall(6, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: The extension refusals name the extensions that ARE allowed
        expect(refusalMessage(session.messages, 3)).toMatch(/yaml|yml|json/i)
        expect(refusalMessage(session.messages, 4)).toMatch(/yaml|yml|json/i)
        // AND: the symlink refusal names the symlink rather than the extension,
        //      because `linked.yaml` passes the extension test
        expect(refusalMessage(session.messages, 5)).toMatch(/symlink|symbolic link/i)
        // AND: the control went through
        expect(toolPayload(session.messages, 6).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

        // AND: neither non-config file changed
        expect(await readUtf8(join(root, 'README.md'))).toBe('# notes\n')
        expect(await readUtf8(join(root, 'app.ts'))).toBe('export default {}\n')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 4: expectedSha ────────────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-010: a stale expectedSha is refused, tells the caller to re-read, and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An AI that read the partial, and an operator who saved over it in
      //        their own editor before the AI got round to writing. This is the
      //        exact race bound 4 exists for.
      const root = await makeProject()
      try {
        const staleSha = sha256Of(BOOKINGS_YAML)
        const operatorEdit = `${BOOKINGS_YAML}  - { id: 9, name: deposit_paid, type: checkbox }\n`
        await writeFile(join(root, PARTIAL), operatorEdit, 'utf-8')

        // WHEN: The AI writes against the sha it read
        //
        // TWO sessions rather than one, and the split is load-bearing rather
        // than stylistic. `runMcpStdioSession` resolves only once the child has
        // exited, so a single session can be read only AFTER every call in it
        // has run — and the two things this criterion asserts about the file
        // are true at DIFFERENT moments: the operator's edit survives the stale
        // write, and is then legitimately replaced by the control. Asserting
        // both against one end-state is not a stricter test, it is an
        // unsatisfiable one.
        const refused = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, staleSha),
          ],
        })

        // THEN: The stale write is refused, and the refusal says what to do next —
        //       an AI told only "no" will retry the identical call forever
        const message = refusalMessage(refused.messages, 3)
        expect(message).toMatch(/re-?read|read.*again|changed on disk|out of date|stale/i)

        // AND: the operator edit survived. Silently overwriting it is precisely
        //      the lost update this bound forbids.
        expect(await readUtf8(join(root, PARTIAL))).not.toBe(BOOKINGS_PLUS_ENGINEER)
        expect(await readUtf8(join(root, PARTIAL))).toBe(operatorEdit)

        // CONTROL: the same content against the CURRENT sha is accepted, so the
        // refusal above is the sha check and not the content
        const accepted = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(4, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(operatorEdit)),
          ],
        })

        // AND: the control landed, so the write path works
        expect(toolPayload(accepted.messages, 4).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_PLUS_ENGINEER)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 5: decode before write ────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-011: an invalid candidate is refused with findings and never reaches the disk',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and an edit to the PARTIAL carrying one typo. The
      //        partial is judged as part of the graph it belongs to, not as a
      //        standalone document — `defalt` is a valid YAML key and only the
      //        overlay decode knows it is not a valid field property.
      const root = await makeProject()
      try {
        // WHEN: The AI writes it
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: It is refused, and the refusal carries the findings in
        //       `validate --json` vocabulary — A8 bound 5: "The findings come back
        //       instead. This is what keeps the failure mode at the AI is told no
        //       rather than the app is broken and the file is the broken thing."
        const error = errorOf(session.messages, 3)
        const data = error.data as { readonly findings?: ReadonlyArray<Record<string, unknown>> }
        expect(data?.findings, `no findings on the refusal: ${JSON.stringify(error)}`).toBeDefined()
        expect(data.findings?.length).toBeGreaterThanOrEqual(1)

        const finding = data.findings?.[0]
        expect(String(finding?.message)).toContain('defalt')
        // The path is the position in the RESOLVED graph, not in the partial —
        // that is what proves the overlay decoded the whole app rather than the
        // file alone
        expect(String(finding?.path)).toBe('tables[0].fields[2]')
        expect(String(finding?.sourceFile)).toContain('bookings.yaml')

        // AND: the partial on disk is byte-unchanged. "An invalid config never
        //      reaches the disk" is the bound, and a write-then-revert would fail
        //      this assertion only by luck.
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-012: a candidate introducing a $ref outside the project directory is refused by name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a table partial sitting outside it. Bound 1 guards
      //        the file being WRITTEN; without this, the file being READ could
      //        still walk out of the folder on the next boot.
      const root = await makeProject()
      const outside = join(root, '..', `sovrium-ref-target-${String(process.pid)}.yaml`)
      try {
        await writeFile(
          outside,
          'name: outside\nfields:\n  - { id: 1, name: x, type: single-line-text }\n',
          'utf-8'
        )

        // WHEN: The AI rewrites the ROOT to pull it in
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, 'app.yaml', APP_YAML_ESCAPING_REF, sha256Of(APP_YAML)),
          ],
        })

        // THEN: Refused, naming the offending reference and the boundary
        const message = refusalMessage(session.messages, 3)
        expect(message).toMatch(/project director/i)
        expect(message).toContain('outside.yaml')

        // AND: the root is unchanged, so the next boot still reads the graph it did
        expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML)
      } finally {
        await rm(outside, { force: true })
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 6: migration pre-flight ───────────────────────────────────────

  test(
    'CLI-MCP-WRITE-013: with a server running, a change the live database would refuse is refused before the file changes, a removal beside a changed formula included, and a rename beside one keeps the values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      // GIVEN: A REAL running instance — this is one of two criteria that cannot
      //        be asserted against a synthesised status file, because the refusal
      //        comes from `planConfigTableChanges` reading an actual database.
      //        A booking holds a room: a column no record fills drops without
      //        asking, so only a filled one makes the live database refuse.
      const root = await makeProject()
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      const database = await openSpecDatabase('sqlite')
      try {
        await withRunningAppOn({ root, lockDir, dataDir, databaseEnv: database.env }, async () => {
          await database.run(
            `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
          )
          expect(await database.roomValues()).toEqual(['Studio A'])

          // WHEN: The AI drops the `room` column, which the live table refuses
          //       without the operator having typed `allowDestructive`
          const dropped = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 3, name: starts_at, type: date }
`
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: {
              MCP_CONFIG_WRITE: '1',
              SOVRIUM_LOCK_DIR: lockDir,
              SOVRIUM_DATA_DIR: dataDir,
              ...database.env,
            },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, PARTIAL, dropped, sha256Of(BOOKINGS_YAML)),
            ],
          })

          // THEN: Refused BEFORE the file changed — A8 bound 6: "refused before
          //       the file changes rather than after the server has stopped"
          const message = refusalMessage(session.messages, 3)
          expect(message).toContain('bookings')
          expect(message).toMatch(/room|column|drop/i)

          // AND: the file on disk is untouched, so the running server keeps
          //      serving the config it booted and the watcher sees nothing
          expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)

          // AND: the booking keeps its room
          expect(await database.roomValues()).toEqual(['Studio A'])

          // AND: the instance is still serving — a pre-flight that took the server down
          //      to discover a refusal would be worse than none
          const status = await readStatus(root, lockDir, dataDir)
          expect(status.state).toBe('serving')
        })
      } finally {
        await database.cleanup()
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }

      // AND: the same holds when a formula changes in the same file, on both engines
      await expectFeeEditsToKeepTheRoom()
    }
  )

  // ─── Bound 7: destructive changes ────────────────────────────────────────

  test(
    'CLI-MCP-WRITE-014: allowDestructive needs acknowledgeDataLoss, and the tool never sets the flag itself',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and a candidate that INTRODUCES `allowDestructive: true`
      //        while dropping a field. It decodes clean, so nothing in AppSchema
      //        stands between this and the data.
      const root = await makeProject()
      try {
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            // WHEN: It is written with no acknowledgement
            writeCall(3, PARTIAL, BOOKINGS_DESTRUCTIVE, sha256Of(BOOKINGS_YAML)),
            // AND WHEN: it is written again, acknowledged
            ackWriteCall(4, PARTIAL, BOOKINGS_DESTRUCTIVE, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: The first is refused in PLAIN LANGUAGE naming what is at risk.
        //       A8: "An AI must not be able to delete a person data by being
        //       agreeable about it."
        const message = refusalMessage(session.messages, 3)
        expect(message).toContain('allowDestructive')
        expect(message).toContain('bookings')
        expect(message).toMatch(/acknowledgeDataLoss/)
        // the plain-language half: it says what is lost, not only which flag is missing
        expect(message).toMatch(/data|delete|drop|lost|permanently/i)

        // AND: the acknowledged write is accepted, so the refusal is the missing
        //      acknowledgement rather than a blanket ban on the flag
        expect(toolPayload(session.messages, 4).sha256).toBe(sha256Of(BOOKINGS_DESTRUCTIVE))
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_DESTRUCTIVE)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-015: a mid-array insert into an implicit-id table is refused, and the same insert with explicit ids is accepted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose table declares NO field ids. This decodes — it is a
      //        `field-id-implicit` NOTICE, not a finding — so the refusal has to
      //        be the write tool own rule rather than something the decoder catches.
      const implicitRoot = await makeProject(BOOKINGS_IMPLICIT)
      const explicitRoot = await makeProject(BOOKINGS_YAML)
      try {
        // WHEN: A field is inserted ABOVE two existing fields, shifting their
        //       positional ids and re-pointing the data behind them
        const refused = await runMcpStdioSession({
          args: ['--project', implicitRoot],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_IMPLICIT_INSERT, sha256Of(BOOKINGS_IMPLICIT)),
          ],
        })

        // THEN: Refused, citing the notice token the rest of the toolchain uses,
        //       so an operator grepping for it finds one vocabulary
        const message = refusalMessage(refused.messages, 3)
        expect(message).toContain('field-id-implicit')
        expect(message).toContain('bookings')

        // AND: nothing moved on disk
        expect(await readUtf8(join(implicitRoot, PARTIAL))).toBe(BOOKINGS_IMPLICIT)

        // AND: CONTROL — the identical insert into a table whose fields all carry
        //      explicit ids is ACCEPTED, because nothing shifts. Without this the
        //      refusal above would read as "inserts are banned", which is not the rule.
        const accepted = await runMcpStdioSession({
          args: ['--project', explicitRoot],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_EXPLICIT_INSERT, sha256Of(BOOKINGS_YAML)),
          ],
        })
        expect(toolPayload(accepted.messages, 3).sha256).toBe(sha256Of(BOOKINGS_EXPLICIT_INSERT))
        expect(await readUtf8(join(explicitRoot, PARTIAL))).toBe(BOOKINGS_EXPLICIT_INSERT)
      } finally {
        await rm(implicitRoot, { recursive: true, force: true })
        await rm(explicitRoot, { recursive: true, force: true })
      }
    }
  )

  // ─── Bound 8: the write lands, and the history remembers what it replaced ─

  test(
    'CLI-MCP-WRITE-016: an accepted write lands the bytes, reports the new digest, and snapshots the PRE-write state',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with nothing running — the case the story exists for,
      //        and the one where the watcher never reaches "accepted" so the
      //        history would otherwise stay empty, with nothing to go back to
      const root = await makeProject()
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      try {
        expect(await snapshotNames(dataDir)).toEqual([])

        // WHEN: A valid edit is written
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: dataDir },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })
        const payload = toolPayload(session.messages, 3)

        // THEN: The bytes are on disk exactly as sent — whole-file content, so the
        //       author comments and key order survive an edit untouched
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_PLUS_ENGINEER)

        // AND: the result carries the NEW digest, which is the `expectedSha` for
        //      the caller next write — the round trip is what makes bound 4 usable
        expect(payload.sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

        // AND: it points at the status tool rather than claiming the change is
        //      live. The write puts bytes on disk; whether an instance TOOK them
        //      is a different question with a different answer.
        expect(typeof payload.reloadHint).toBe('string')
        expect(String(payload.reloadHint)).toMatch(/status/i)

        // AND: exactly one snapshot exists, and it holds the PRE-write bytes.
        //      Snapshotting the POST-write state instead would keep only
        //      the state the user is trying to leave.
        const snapshots = await snapshotNames(dataDir)
        expect(snapshots).toHaveLength(1)
        expect(payload.snapshot).toBe(snapshots[0])
        expect(await readUtf8(join(dataDir, 'history', String(snapshots[0]), PARTIAL))).toBe(
          BOOKINGS_YAML
        )
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-018: the loop closes under watch — a write is served, _config_status reports the reload, and a second write that takes the added empty detail away is served in its turn',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: A REAL instance serving under `--watch`. Everything above proves a
      //        rule in isolation; this proves the product claim — that an AI can
      //        change the app and correct it without the operator touching a file.
      //
      //        The observable is `seq` + `lastReload`, NOT `configHash`.
      //        `resolveConfigAnchor` (`src/cli/commands/reload-server.ts`) hashes the
      //        config's ROOT FILE alone, on boot and on every reload — so an edit to a
      //        `$ref` partial, which is the case this whole surface exists to serve, can
      //        never move that hash. `status-file.ts` documents `seq` as the answer to
      //        exactly this question and says why: "a successful save begins and ends at
      //        `serving`, so a poller comparing states sees no change at all".
      const root = await makeProject()
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      try {
        await withRunningApp(root, lockDir, dataDir, async () => {
          // The baseline is read through `_config_status` — the AI's own channel,
          // which is what the write tool's `reloadHint` points at.
          const before = await readStatus(root, lockDir, dataDir)
          const beforeSeq = Number(before.seq)
          expect(before.state).toBe('serving')
          expect(beforeSeq).toBeGreaterThan(0)

          // WHEN: A valid change is written through the tool
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: {
              MCP_CONFIG_WRITE: '1',
              SOVRIUM_LOCK_DIR: lockDir,
              SOVRIUM_DATA_DIR: dataDir,
            },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            ],
          })
          expect(toolPayload(session.messages, 3).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

          // THEN: The watcher takes it — the write produced a file, and the ordinary
          //       reload path did the rest. The atomic temp+rename save has to be seen
          //       as a change or this never fires.
          const after = await waitForAcceptedReload(lockDir, beforeSeq)
          expect(
            lastReloadOf(after).outcome,
            'the watcher reloaded but did not ACCEPT the written config'
          ).toBe('success')

          // AND: the AI can see it through its own tool, not just through the file
          const afterStatus = await readStatus(root, lockDir, dataDir)
          expect(Number(afterStatus.seq)).toBeGreaterThan(beforeSeq)

          // WHEN: The operator says that was worse, and the AI writes the correction
          const correction = await runMcpStdioSession({
            args: ['--project', root],
            env: {
              MCP_CONFIG_WRITE: '1',
              SOVRIUM_LOCK_DIR: lockDir,
              SOVRIUM_DATA_DIR: dataDir,
            },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, PARTIAL, BOOKINGS_YAML, sha256Of(BOOKINGS_PLUS_ENGINEER)),
            ],
          })

          // THEN: It is written: the detail it takes away holds no value, so
          //       nothing is lost and nothing needs the person's agreement
          expect(toolPayload(correction.messages, 3).sha256).toBe(sha256Of(BOOKINGS_YAML))
          expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)

          // AND: the running app takes it
          const corrected = await waitForAcceptedReload(lockDir, Number(after.seq))
          expect(
            lastReloadOf(corrected).outcome,
            'the running app did not take the corrected file'
          ).toBe('success')
          expect(corrected.state).toBe('serving')
        })
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-061: a write answers the graphHash that the reload which read it carries in lastReload, and says to compare the two',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: An app served with reload on save
      const root = await makeProject()
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      try {
        await withRunningApp(root, lockDir, dataDir, async () => {
          const before = await readStatus(root, lockDir, dataDir)

          // WHEN: A valid change is written through the tool
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1', SOVRIUM_LOCK_DIR: lockDir, SOVRIUM_DATA_DIR: dataDir },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            ],
          })
          const payload = toolPayload(session.messages, 3)

          // THEN: The answer names the version of the files it left, and says
          //       that a reload carrying it is the one that read this write
          expect(String(payload.graphHash)).toMatch(/^[0-9a-f]{12,64}$/)
          expect(String(payload.reloadHint)).toContain('lastReload.graphHash')

          // AND: The status tool shows that very value once the app has taken it
          await waitForAcceptedReload(lockDir, Number(before.seq))
          const after = await readStatus(root, lockDir, dataDir)
          expect(lastReloadOf(after)).toMatchObject({
            outcome: 'success',
            graphHash: payload.graphHash,
          })
        })
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-019: a write to .claude/agents/sovrium-config-editor.md is refused as a protected location',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project carrying the config editor agent file `sovrium skills`
      //        writes. It instructs the person's own AI, so a config tool that
      //        could rewrite it could rewrite the instructions it runs under.
      const root = await makeProject()
      const agentPath = join('.claude', 'agents', 'sovrium-config-editor.md')
      const original =
        '---\nname: sovrium-config-editor\ndescription: Use when editing.\nmodel: inherit\n---\n\nEdit the config.\n'
      try {
        await mkdir(join(root, '.claude', 'agents'), { recursive: true })
        await writeFile(join(root, agentPath), original, 'utf-8')

        // WHEN: the write tool targets it, with the digest of the bytes on disk
        //       so the refusal cannot be credited to a stale expectedSha
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(root, '.sovrium') },
          send: [
            legacyInitializeRequest(1),
            writeCall(
              10,
              agentPath,
              original.replace('model: inherit', 'model: haiku'),
              sha256Of(original)
            ),
          ],
        })

        // THEN: it is refused naming the protected location, not the extension —
        //       the location is the reason, whatever the file is called
        expect(refusalMessage(session.messages, 10)).toContain('.claude')

        // AND: the file is byte-for-byte untouched
        expect(await readUtf8(join(root, agentPath))).toBe(original)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-020: a write through a directory that is a symlink pointing out of the project is refused, and the file it reaches is untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose config folder holds a link named `shared` to a
      //        directory OUTSIDE the project, holding an ordinary table partial.
      //        The file at the end of the path is a real YAML file, and the
      //        link is a parent directory, not the file itself.
      const root = await makeProject()
      const outside = await mkdtemp(join(tmpdir(), 'sovrium-mcp-outside-'))
      try {
        await writeFile(join(outside, 'bookings.yaml'), BOOKINGS_YAML, 'utf-8')
        await symlink(outside, join(root, 'config', 'shared'))

        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            // WHEN: The write tool targets the file through the linked directory
            writeCall(
              3,
              join('config', 'shared', 'bookings.yaml'),
              BOOKINGS_PLUS_ENGINEER,
              sha256Of(BOOKINGS_YAML)
            ),
            // CONTROL: the same bytes to the real partial are accepted, so the
            // refusal is attributable to the linked directory
            writeCall(4, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: The write through the link is refused, naming the link
        expect(refusalMessage(session.messages, 3)).toMatch(/symlink|symbolic link|outside/i)
        // AND: the control went through
        expect(toolPayload(session.messages, 4).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

        // AND: the file outside the project is byte-for-byte untouched
        expect(await readUtf8(join(outside, 'bookings.yaml'))).toBe(BOOKINGS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(outside, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-021: a $currentUser value the engine does not resolve is reported by the validate tool and refused by the write tool, which leaves the file unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose bookings partial already holds the misspelled
      // reference, and a clean project
      const misspelled = await makeProject(BOOKINGS_WITH_BAD_REFERENCE)
      const clean = await makeProject()
      try {
        // WHEN: the AI asks the validate tool about the misspelled project
        const validated = await runMcpStdioSession({
          args: ['--project', misspelled],
          send: [legacyInitializeRequest(1), callTool(2, `${APP_NAME}_config_validate`)],
        })

        // THEN: the answer names the value, as `sovrium validate` does
        expect(JSON.stringify(validated.messages)).toContain('$CurrentUser.email')
        expect(JSON.stringify(validated.messages)).toContain('not a reference the engine resolves')

        // WHEN: the AI writes the same misspelled partial into the clean project
        const written = await runMcpStdioSession({
          args: ['--project', clean],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_WITH_BAD_REFERENCE, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: it is refused with a finding naming the value, and the file is unchanged
        const error = errorOf(written.messages, 3)
        const data = error.data as { readonly findings?: ReadonlyArray<Record<string, unknown>> }
        expect(JSON.stringify(data?.findings ?? [])).toContain('$CurrentUser.email')
        expect(await readUtf8(join(clean, PARTIAL))).toBe(BOOKINGS_YAML)
      } finally {
        await rm(misspelled, { recursive: true, force: true })
        await rm(clean, { recursive: true, force: true })
      }
    }
  )

  // ─── Shared folders (CLI-MCP-WRITE-028/029) ──────────────────────────────
  // An app lists, under `sharedFolders`, the folders outside its own that it
  // may read. The AI may read the shared files and point a `$ref` into a
  // listed folder; it may neither write into one nor change the list.

  test(
    'CLI-MCP-WRITE-028: _config_list_files shows the shared files the config reads as read-only, and a write into a shared folder is refused, leaving the file unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio app of a monorepo, reading its design from the
      //        brand kit it lists, opened by the config MCP at the app's folder
      const repo = await makeSharedMcpMonorepo()
      try {
        // WHEN: the AI lists the files, then tries to rewrite the kit's design
        const session = await runMcpStdioSession({
          args: ['--project', repo.appDir],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_config_list_files`),
            writeCall(
              4,
              '../../brand-kit/design.yaml',
              SHARED_MCP_DESIGN.replace('#1d4ed8', '#be123c'),
              sha256Of(SHARED_MCP_DESIGN)
            ),
          ],
        })
        const files = toolPayload(session.messages, 3).files as ReadonlyArray<
          Record<string, unknown>
        >

        // THEN: the listing names the app's root, writable, and the shared
        //       design, marked read-only, with its real digest
        const root = files.find((file) => file.path === 'app.yaml')
        expect(root?.readOnly ?? false).toBe(false)
        const design = files.find((file) => String(file.path).endsWith('brand-kit/design.yaml'))
        expect(design, JSON.stringify(files)).toBeDefined()
        expect(design?.readOnly).toBe(true)
        expect(design?.sha256).toBe(sha256Of(SHARED_MCP_DESIGN))

        // AND: the write into the shared folder is refused, naming the folder
        const message = refusalMessage(session.messages, 4)
        expect(message).toMatch(/shared folder/i)
        expect(message).toContain('brand-kit')

        // AND: the kit's design is byte for byte what it was
        expect(await readUtf8(repo.sharedDesign)).toBe(SHARED_MCP_DESIGN)
      } finally {
        await repo.cleanup()
      }
    }
  )

  test(
    'CLI-MCP-WRITE-029: a candidate that changes sharedFolders is refused, and one adding a $ref into a folder already listed is accepted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio app listing the brand kit, a `drafts/` folder beside
      //        it, and a footer template in the kit the app does not read yet
      const repo = await makeSharedMcpMonorepo()
      const widened = sharedMcpAppYaml(['../../brand-kit', '../../drafts'], [])
      const withTemplates = sharedMcpAppYaml(
        ['../../brand-kit'],
        ['components:', '  $ref: ../../brand-kit/templates.yaml']
      )
      try {
        // WHEN: the AI adds `../../drafts` to the list
        const refusedSession = await runMcpStdioSession({
          args: ['--project', repo.appDir],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, 'app.yaml', widened, sha256Of(repo.appYaml)),
          ],
        })

        // THEN: it is refused, naming the key, and the root is unchanged
        expect(refusalMessage(refusedSession.messages, 3)).toContain('sharedFolders')
        expect(await readUtf8(repo.configPath)).toBe(repo.appYaml)

        // WHEN: the AI instead places the kit's templates with a $ref into the
        //       folder the app already lists
        const acceptedSession = await runMcpStdioSession({
          args: ['--project', repo.appDir],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, 'app.yaml', withTemplates, sha256Of(repo.appYaml)),
          ],
        })

        // THEN: the write is answered, not refused, and the root holds it
        expect(findJsonRpcResponse(acceptedSession.messages, 3)?.error).toBeUndefined()
        expect(resultOf(acceptedSession.messages, 3)).toBeDefined()
        expect(await readUtf8(repo.configPath)).toBe(withTemplates)
      } finally {
        await repo.cleanup()
      }
    }
  )

  // ─── Answers that fit a small model ─────────────────────────────────────

  test(
    'CLI-MCP-WRITE-032: should answer a graph too long for one answer in parts within 4,096 bytes that together list every file once',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a studio app split into one partial per room booking table, eighty of them
      const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
      const partials = Array.from({ length: 80 }, (_, index) =>
        join('config', 'tables', `room_${String(index + 1).padStart(2, '0')}_bookings.yaml`)
      )
      await mkdir(join(root, 'config', 'tables'), { recursive: true })
      await writeFile(
        join(root, 'app.yaml'),
        `name: ${APP_NAME}\nversion: 2.4.0\ndescription: Booking desk for a studio of eighty rooms\ntables:\n` +
          partials.map((path) => `  - $ref: ./${path}\n`).join(''),
        'utf-8'
      )
      for (const [index, path] of partials.entries()) {
        await writeFile(
          join(root, path),
          `name: room_${String(index + 1).padStart(2, '0')}_bookings\nfields:\n` +
            '  - { id: 1, name: client, type: single-line-text, required: true }\n' +
            '  - { id: 2, name: starts_at, type: date }\n',
          'utf-8'
        )
      }
      try {
        // WHEN: the model lists the files, following each part's next arguments
        const parts = await followWriteParts({ root, tool: `${APP_NAME}_config_list_files` })

        // THEN: more than one part, each saying how many files in all
        expect(parts.length, 'eighty-one files came back in one answer').toBeGreaterThan(1)
        for (const part of parts) {
          expect(expectWritePartial(part, '_config_list_files part').total).toBe(
            partials.length + 1
          )
        }

        // AND: together they list every file of the graph once
        const listed = parts.flatMap((part) =>
          ((part.files ?? []) as ReadonlyArray<{ readonly path?: string }>).map((file) =>
            String(file.path)
          )
        )
        expect([...listed].sort()).toEqual(['app.yaml', ...partials].sort())
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-033: should read a file over 4,096 bytes in parts that never split a line or a character and put together are its exact bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bookings partial of about 13 KB, written in French with accents,
      //        each detail carrying a long description
      const fields = Array.from(
        { length: 70 },
        (_, index) =>
          `  - id: ${String(index + 1)}\n    name: seance_${String(index + 1)}\n    type: single-line-text\n` +
          `    description: Réservation n°${String(index + 1)} de la régie, pour l’ingénieur du son et l’équipe d’enregistrement présente ce jour-là\n`
      ).join('')
      const bigPartial = `# Réservations du studio — tenues à jour par l’accueil\nname: bookings\nfields:\n${fields}`
      expect(Buffer.byteLength(bigPartial, 'utf-8')).toBeGreaterThan(2 * WRITE_ANSWER_CEILING_BYTES)
      const root = await makeProject(bigPartial)
      try {
        // WHEN: the model reads the partial, following each part's next arguments
        const parts = await followWriteParts({
          root,
          tool: `${APP_NAME}_config_read_file`,
          args: { path: PARTIAL },
        })

        // THEN: more than one part, each with the whole file's digest and size
        expect(parts.length, 'a 12 KB file came back in one answer').toBeGreaterThan(1)
        for (const part of parts) {
          expect(part.sha256).toBe(sha256Of(bigPartial))
          expect(expectWritePartial(part, '_config_read_file part').total).toBe(
            Buffer.byteLength(bigPartial, 'utf-8')
          )
        }

        // AND: no part but the last stops inside a line
        const contents = parts.map((part) => String(part.content ?? ''))
        for (const content of contents.slice(0, -1)) {
          expect(content.endsWith('\n'), `a part ends inside a line: …${content.slice(-60)}`).toBe(
            true
          )
        }

        // AND: put together, they are the file's exact bytes, accents included
        expect(contents.join('')).toBe(bigPartial)
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      // AND: a small file is still answered whole, with no `partial`
      const small = await makeProject()
      try {
        const session = await runMcpStdioSession({
          args: ['--project', small],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
          ],
        })
        const payload = toolPayload(session.messages, 3)
        expect(payload.content).toBe(BOOKINGS_YAML)
        expect(payload.partial).toBeUndefined()
      } finally {
        await rm(small, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-034: should refuse a write with more findings than fit within 4,096 bytes, saying how many there are in all',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio app, and a candidate partial whose forty dates all
      //        carry the typo `defalt`, with what `sovrium validate --json` reports for it
      const candidate =
        'name: bookings\nfields:\n  - { id: 1, name: client, type: single-line-text, required: true }\n' +
        Array.from(
          { length: 40 },
          (_, index) =>
            `  - { id: ${String(index + 2)}, name: session_${String(index + 1)}_starts_at, type: date, defalt: today }\n`
        ).join('')
      const oracle = await makeProject(candidate)
      const cli = await captureCliCommand('validate', [join(oracle, 'app.yaml'), '--json'])
      await rm(oracle, { recursive: true, force: true })
      const expected = (JSON.parse(cli.stdout) as { findings: readonly unknown[] }).findings.length
      expect(expected, cli.stderr).toBeGreaterThanOrEqual(40)
      const root = await makeProject()
      try {
        // WHEN: the model writes the candidate
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, candidate, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: it is refused, and the refusal fits one answer
        const error = errorOf(session.messages, 3)
        const bytes = Buffer.byteLength(JSON.stringify(error), 'utf-8')
        expect(bytes, `the refusal holds ${String(bytes)} bytes`).toBeLessThanOrEqual(
          WRITE_ANSWER_CEILING_BYTES
        )

        // AND: it carries findings, and says how many there are in all
        const data = (error.data ?? {}) as Record<string, unknown>
        expect(((data.findings ?? []) as readonly unknown[]).length).toBeGreaterThan(0)
        expect(expectWritePartial(data, 'the write refusal').total).toBe(expected)

        // AND: nothing was written
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-035: should answer the whole-file write without the opt-in as a tool error not-allowed-here naming served tools',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio app, served without MCP_CONFIG_WRITE
      const root = await makeProject()
      try {
        // WHEN: a model calls the whole-file write it was never offered, then reads
        const session = await runMcpStdioSession({
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            LIST_TOOLS,
            writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            callTool(4, `${APP_NAME}_config_read`),
          ],
        })
        const served = toolNames(session.messages, 2)
        expect(served).not.toContain(`${APP_NAME}_config_write_file`)

        // THEN: a tool result the model reads, not a protocol error
        const response = findJsonRpcResponse(session.messages, 3)
        expect(response?.error, 'the call was answered as a protocol error').toBeUndefined()
        expect(resultOf(session.messages, 3)?.isError).toBe(true)
        const payload = toolPayload(session.messages, 3) as {
          status?: string
          reason?: string
          summary?: string
          suggestions?: readonly string[]
        }
        expect(Buffer.byteLength(JSON.stringify(payload), 'utf-8')).toBeLessThanOrEqual(
          WRITE_ANSWER_CEILING_BYTES
        )

        // AND: in the operations' words, naming only tools it does serve
        expect(payload).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
        expect(String(payload.summary ?? '').length).toBeGreaterThan(0)
        expect(payload.suggestions?.length ?? 0).toBeGreaterThan(0)
        for (const suggestion of payload.suggestions ?? []) {
          expect(served, `${suggestion} is suggested but not served`).toContain(suggestion)
        }

        // AND: nothing was written, and the session goes on
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
        expect(toolPayload(session.messages, 4).configHash).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-036: should refuse a write of a file this session read only in part, naming the parts left, and accept it once every part was read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bookings partial of about 13 KB, too large for one answer
      const fields = Array.from(
        { length: 70 },
        (_, index) =>
          `  - id: ${String(index + 1)}\n    name: seance_${String(index + 1)}\n    type: single-line-text\n` +
          `    description: Réservation n°${String(index + 1)} de la régie, pour l’ingénieur du son et l’équipe d’enregistrement présente ce jour-là\n`
      ).join('')
      const bigPartial = `# Réservations du studio — tenues à jour par l’accueil\nname: bookings\nfields:\n${fields}`
      const root = await makeProject(bigPartial)
      try {
        // WHEN: a small model reads the first part only, takes it for the whole file,
        //       adds a detail and writes it back with the whole file's digest
        const first = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
          ],
        })
        const part = toolPayload(first.messages, 3)
        const note = expectWritePartial(part, '_config_read_file part 1')
        expect(note.next, 'part 1 offers no next part').toBeDefined()
        const truncated = `${String(part.content)}  - { id: 99, name: engineer, type: single-line-text }\n`
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
            writeCall(4, PARTIAL, truncated, sha256Of(bigPartial)),
          ],
        })

        // THEN: the write is refused within one answer, saying parts are left
        //       and to join every part before sending the whole file
        const error = errorOf(session.messages, 4)
        expect(Buffer.byteLength(JSON.stringify(error), 'utf-8')).toBeLessThanOrEqual(
          WRITE_ANSWER_CEILING_BYTES
        )
        expect(String(error.message)).toMatch(/part/i)
        expect(String(error.message)).toMatch(/next/i)

        // AND: the file keeps every one of its bytes
        expect(await readUtf8(join(root, PARTIAL))).toBe(bigPartial)

        // WHEN: the model reads every part in one session, joins them, adds the
        //       detail at the end and writes the whole file back
        const parts = await followWriteParts({
          root,
          tool: `${APP_NAME}_config_read_file`,
          args: { path: PARTIAL },
        })
        const reads = [
          { path: PARTIAL },
          ...parts.slice(0, -1).map((payload) => (payload.partial as WritePartialNote).next ?? {}),
        ].map((args, index) => callTool(3 + index, `${APP_NAME}_config_read_file`, args))
        const joined = parts.map((payload) => String(payload.content ?? '')).join('')
        expect(joined).toBe(bigPartial)
        const whole = `${joined}  - { id: 99, name: engineer, type: single-line-text }\n`
        const writeId = 3 + reads.length
        const done = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            ...reads,
            writeCall(writeId, PARTIAL, whole, sha256Of(bigPartial)),
          ],
        })

        // THEN: the whole file is written
        expect(toolPayload(done.messages, writeId).sha256).toBe(sha256Of(whole))
        expect(await readUtf8(join(root, PARTIAL))).toBe(whole)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // --------------------------------------------------------------------------
  // The tool list a model sees: the operations within 4,096 bytes in every form
  // --------------------------------------------------------------------------

  test(
    "CLI-MCP-WRITE-037: should list a desktop window's operations within 4,096 bytes, each within 400, and no whole-file tool",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's app in the list the desktop keeps, with writes on
      const root = await makeProject()
      try {
        const list = await writeAppsList(root)

        // WHEN: the window of that one app lists its tools
        const session = await runMcpStdioSession({
          args: ['--apps', list, '--app', APP_NAME],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })

        // THEN: the operations are served (positive control)
        const tools = listedTools(session.messages, 2)
        expect(tools.map((tool) => tool.name)).toEqual(
          expect.arrayContaining(['sovrium_add_entities', 'sovrium_add_field', 'sovrium_where_is'])
        )
        // AND: the whole list fits 4,096 bytes, each operation 400, each description 150
        expectToolBudget(tools, DEFAULT_WRITE_LIST_BYTES)
        // AND: no whole-file tool is among them
        expect(tools.map((tool) => tool.name).filter(isWholeFileTool)).toEqual([])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-038: should list the several-apps operations within 4,096 bytes, each within 400, and no whole-file tool',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's app in the list the desktop keeps, with writes on
      const root = await makeProject()
      try {
        const list = await writeAppsList(root)

        // WHEN: the AI tool connected to every listed app lists its tools
        const session = await runMcpStdioSession({
          args: ['--apps', list],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })

        // THEN: the apps tool and the operations are served (positive control)
        const tools = listedTools(session.messages, 2)
        expect(tools.map((tool) => tool.name)).toEqual(
          expect.arrayContaining(['sovrium_apps', 'sovrium_add_entities', 'sovrium_where_is'])
        )
        // AND: the whole list fits 4,096 bytes, each operation 400, each description 150
        expectToolBudget(tools, DEFAULT_WRITE_LIST_BYTES)
        // AND: no whole-file tool is among them
        expect(tools.map((tool) => tool.name).filter(isWholeFileTool)).toEqual([])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-039: should serve the whole-file tools beside the operations only when the operator opts in with MCP_CONFIG_WRITE=files, within 8,192 bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's two-file project
      const root = await makeProject()
      try {
        // WHEN: the operator opts in to the whole-file tools and the AI tool lists its tools
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: 'files' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })

        // THEN: the whole-file tools, the operations and the orientation tools are all listed
        const names = toolNames(session.messages, 2)
        expect(names).toEqual(
          expect.arrayContaining([
            ...WRITE_TOOLS,
            `${APP_NAME}_config_status`,
            `${APP_NAME}_add_field`,
            `${APP_NAME}_where_is`,
          ])
        )
        // AND: each operation is listed compact, within 400 bytes, as in every
        //     form: its whole schema stays in `sovrium op --list` (DEC-1959)
        const tools = listedTools(session.messages, 2)
        expectToolBudget(
          tools.filter((tool) => !isWholeFileTool(tool.name) && !isOrientationTool(tool.name)),
          OPT_IN_WRITE_LIST_BYTES
        )
        // AND: the opt-in list fits 8,192 bytes
        expect(Buffer.byteLength(JSON.stringify(tools), 'utf-8')).toBeLessThanOrEqual(
          OPT_IN_WRITE_LIST_BYTES
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-040: should announce, with MCP_CONFIG_WRITE=1, that the whole-file tools leave the default list in the next release and how to keep them',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's two-file project
      const root = await makeProject()
      try {
        // WHEN: an AI tool starts with writes on the way every existing setup does
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [legacyInitializeRequest(1), LIST_TOOLS],
        })

        // THEN: the whole-file tools are still listed in this release
        expect(toolNames(session.messages, 2)).toEqual(expect.arrayContaining([...WRITE_TOOLS]))
        // AND: the server says on its error stream that they leave the default list,
        //      naming the setting that keeps them
        expect(session.stderr).toMatch(/next release/i)
        expect(session.stderr).toContain('MCP_CONFIG_WRITE=files')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-045: should tell the AI tool where the person can allow a write it holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio's bookings, and an AI tool connected to the app with writes on
      const root = await makeProject()
      try {
        // WHEN: the tool writes a whole file adding an automation that confirms each new booking,
        // and asks to email each new booking to the label, outside the app
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, 'app.yaml', APP_CONFIRMING_EACH_BOOKING_YAML, sha256Of(APP_YAML)),
            callTool(4, `${APP_NAME}_add_automation`, {
              name: 'Tell the label',
              entity: 'Bookings',
              when: 'added',
              do: 'email',
              to: LABEL_ADDRESS,
              subject: 'New session {Client}',
              message: 'Starts on {Starts at}',
            }),
          ],
        })

        // THEN: each is held, and its answer says the person can allow it in Sovrium's
        // desktop app or by making the change in the file themselves
        for (const id of [3, 4]) {
          const held = toolPayload(session.messages, id)
          expect(held.status).toBe('needs-consent')
          expect(String(held.summary)).toMatch(/desktop app/i)
          expect(String(held.summary)).not.toMatch(/in the file|by hand|terminal/i)
        }
        // AND: nothing is written
        expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-043: should keep the app name from the root when a partial the graph names is missing, so the AI can repair it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio app whose root still names the bookings partial, which
      //        someone deleted — the graph cannot load, the root itself is intact
      const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
      const data = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      try {
        await writeFile(join(root, 'app.yaml'), APP_YAML, 'utf-8')

        // WHEN: the AI the person asked to fix it lists its tools, validates,
        //       lists the files, rewrites the root with the table inline, and
        //       validates again — all under the names it was configured with
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: data },
          send: [
            legacyInitializeRequest(1),
            LIST_TOOLS,
            callTool(3, `${APP_NAME}_config_validate`),
            callTool(4, `${APP_NAME}_config_list_files`),
            writeCall(5, 'app.yaml', APP_YAML_INLINE, sha256Of(APP_YAML)),
            callTool(6, `${APP_NAME}_config_validate`),
          ],
        })

        // THEN: every read and write tool is served under the app's own name,
        //       and none under the fallback namespace
        const served = toolNames(session.messages, 2)
        for (const tool of [...READ_TOOLS, ...WRITE_TOOLS]) {
          expect(served, `${tool} is not served`).toContain(tool)
        }
        expect(served.filter((name) => name.startsWith('sovrium_config_'))).toEqual([])

        // AND: validate answers with the graph's own error, naming the missing file
        expect(refusalMessage(session.messages, 3)).toContain('bookings.yaml')

        // AND: the root is listed with its real digest
        const files = toolPayload(session.messages, 4).files as ReadonlyArray<
          Record<string, unknown>
        >
        expect(files.find((file) => file.path === 'app.yaml')?.sha256).toBe(sha256Of(APP_YAML))

        // AND: the repaired root is accepted, lands on disk, and validates
        expect(toolPayload(session.messages, 5).sha256).toBe(sha256Of(APP_YAML_INLINE))
        expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML_INLINE)
        expect(toolPayload(session.messages, 6).valid).toBe(true)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(data, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-044: should keep the fallback tool names when the root lands outside the project, never serving the name it holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose app.yaml is a link to a root kept in another
      //        folder, naming its own app and a partial that is not there
      const project = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
      const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-elsewhere-'))
      const data = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      const outsideRoot = APP_YAML.replace(`name: ${APP_NAME}`, 'name: reception-ledger')
      try {
        await writeFile(join(elsewhere, 'app.yaml'), outsideRoot, 'utf-8')
        await symlink(join(elsewhere, 'app.yaml'), join(project, 'app.yaml'))

        // WHEN: a client lists the tools of that project and validates it
        const session = await runMcpStdioSession({
          args: ['--project', project],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: data },
          send: [legacyInitializeRequest(1), LIST_TOOLS, callTool(3, 'sovrium_config_validate')],
        })

        // THEN: the tools are served (the control), under the fallback names
        const served = toolNames(session.messages, 2)
        expect(served).toContain('sovrium_config_read')
        expect(served).toContain('sovrium_config_validate')

        // AND: the name the outside root holds names no tool
        expect(served.filter((name) => name.startsWith('reception-ledger_'))).toEqual([])
        expect(JSON.stringify(session.messages)).not.toContain('reception-ledger')

        // AND: validate is answered, and the outside file keeps its bytes
        expect(findJsonRpcResponse(session.messages, 3)).toBeDefined()
        expect(await readUtf8(join(elsewhere, 'app.yaml'))).toBe(outsideRoot)
      } finally {
        await rm(project, { recursive: true, force: true })
        await rm(elsewhere, { recursive: true, force: true })
        await rm(data, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE stdio session covering the pipe-only behaviours, then the live loop.
  // ==========================================================================

  test(
    'CLI-MCP-WRITE-027: an accepted write returns in notices every warning sovrium validate prints for the written config, and an empty list when there is none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and an edit giving the start date the default "next
      //        week": accepted, kept as written, and warned about
      const root = await makeProject()
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      try {
        // WHEN: A clean edit is written, then the edit with the undated default
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: dataDir },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            writeCall(4, PARTIAL, BOOKINGS_WITH_UNDATED_DEFAULT, sha256Of(BOOKINGS_PLUS_ENGINEER)),
          ],
        })

        // THEN: The clean write lands and says it has nothing to warn about
        const clean = toolPayload(session.messages, 3)
        expect(clean.sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
        expect(clean.notices).toEqual([])

        // AND: The second write lands too, because a warning never refuses
        const warned = toolPayload(session.messages, 4)
        expect(warned.sha256).toBe(sha256Of(BOOKINGS_WITH_UNDATED_DEFAULT))
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_WITH_UNDATED_DEFAULT)

        // AND (positive control): `sovrium validate` on the written config
        //      prints the warning the tool must carry
        const cli = await captureCliCommand('validate', [join(root, 'app.yaml')])
        expect(cli.exitCode, cli.stderr).toBe(0)
        expect(cli.stderr).toContain(UNDATED_DEFAULT_WARNING)

        // AND: The write's notices carry that same warning, once
        const notices = (warned.notices ?? []) as readonly string[]
        expect(notices.filter((notice) => notice.includes(UNDATED_DEFAULT_WARNING))).toHaveLength(1)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  // ─── A field leaving a table that already allows loss ───────────────────────
  // On a table that carries `allowDestructive: true`, `acknowledgeDataLoss` is
  // asked for when a field leaves it, and never on an edit that removes nothing.

  test(
    'CLI-MCP-WRITE-030: should refuse removing a field from a table that already allows destructive changes unless the loss is acknowledged, and never ask about an edit that removes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A studio whose bookings table has carried `allowDestructive: true`
      //        since an earlier clean-up the operator agreed to
      const root = await makeProject(BOOKINGS_SETTLED)
      try {
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            // WHEN: The AI removes the `room` field, with no acknowledgement
            writeCall(3, PARTIAL, BOOKINGS_SETTLED_WITHOUT_ROOM, sha256Of(BOOKINGS_SETTLED)),
            // AND WHEN: it then makes an edit that removes nothing (a new field)
            writeCall(4, PARTIAL, BOOKINGS_SETTLED_PLUS_ENGINEER, sha256Of(BOOKINGS_SETTLED)),
            // AND WHEN: the person agrees, and the removal is re-sent acknowledged
            ackWriteCall(
              5,
              PARTIAL,
              BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM,
              sha256Of(BOOKINGS_SETTLED_PLUS_ENGINEER)
            ),
          ],
        })

        // THEN: The removal is refused, naming the table and the field leaving
        //       it, in words that say the values go for good and whose call it is
        const message = refusalMessage(session.messages, 3)
        expect(message).toContain('bookings')
        expect(message).toContain('room')
        expect(message).toMatch(/acknowledgeDataLoss/)
        expect(message).toMatch(/delete|lost|permanently/i)

        // AND: the edit that removes nothing is accepted without being asked,
        //      so the refusal is about the loss and not about the flag
        expect(toolPayload(session.messages, 4).sha256).toBe(
          sha256Of(BOOKINGS_SETTLED_PLUS_ENGINEER)
        )

        // AND: the acknowledged removal is accepted and lands as written
        expect(toolPayload(session.messages, 5).sha256).toBe(
          sha256Of(BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM)
        )
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-060: should refuse, acknowledged or not, a write that adds a choice and leaves out one records hold, on SQLite and PostgreSQL, and still take a choice out in a write of its own',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      const offered = bookingsWithRooms(['Studio A', 'Studio B', 'Attic'])
      const swapped = bookingsWithRooms(['Studio B', 'Attic', 'Garden room'])
      const added = bookingsWithRooms(['Studio A', 'Studio B', 'Attic', 'Garden room'])
      const takenOut = bookingsWithRooms(['Studio B', 'Attic', 'Garden room'])

      for (const engine of ['sqlite', 'postgres'] as const) {
        await test.step(`${engine}: Ada's booking keeps Studio A until the person has it taken out on its own`, async () => {
          // GIVEN: A studio that picks its room from a list, served under
          //        `--watch` on this engine, with a booking in Studio A
          const root = await makeProject(offered)
          const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
          const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
          const database = await openSpecDatabase(engine)
          try {
            await withRunningAppOn(
              { root, lockDir, dataDir, databaseEnv: database.env },
              async () => {
                await database.run(
                  `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
                )
                const write = async (...calls: readonly Record<string, unknown>[]) =>
                  (
                    await runMcpStdioSession({
                      args: ['--project', root],
                      env: {
                        MCP_CONFIG_WRITE: '1',
                        SOVRIUM_LOCK_DIR: lockDir,
                        SOVRIUM_DATA_DIR: dataDir,
                        ...database.env,
                      },
                      send: [legacyInitializeRequest(1), ...calls],
                    })
                  ).messages

                // WHEN: The AI rewrites the file to add the garden room and
                //       leaves Studio A out, first alone, then with the yes
                const swap = await write(
                  writeCall(3, PARTIAL, swapped, sha256Of(offered)),
                  ackWriteCall(4, PARTIAL, swapped, sha256Of(offered))
                )

                // THEN: Both are refused, naming the choice to keep and how to take
                //       it out, and no yes is asked for
                for (const id of [3, 4]) {
                  const message = refusalMessage(swap, id)
                  expect(message).toContain('Studio A')
                  expect(message).toMatch(/keep/i)
                  expect(message).toMatch(/a write of its own/i)
                  expect(message).not.toContain('acknowledgeDataLoss')
                }

                // AND: the file is untouched and Ada's booking keeps its room
                expect(await readUtf8(join(root, PARTIAL))).toBe(offered)
                expect(await database.roomValues()).toEqual(['Studio A'])

                // WHEN: The AI sends the list the refusal asks for
                const seqBefore = Number((await readStatus(root, lockDir, dataDir)).seq)
                const kept = await write(writeCall(3, PARTIAL, added, sha256Of(offered)))

                // THEN: The garden room is offered and the booking still has its room
                expect(toolPayload(kept, 3).sha256).toBe(sha256Of(added))
                await waitForAcceptedReload(lockDir, seqBefore)
                expect(await database.roomValues()).toEqual(['Studio A'])

                // WHEN: The person wants Studio A gone: a write that only takes it out
                const seqKept = Number((await readStatus(root, lockDir, dataDir)).seq)
                const alone = await write(
                  writeCall(3, PARTIAL, takenOut, sha256Of(added)),
                  ackWriteCall(4, PARTIAL, takenOut, sha256Of(added))
                )

                // THEN: She is asked with the number of bookings, and her yes is followed
                const asked = refusalMessage(alone, 3)
                expect(asked).toMatch(/room in 1 record of bookings/)
                expect(asked).toContain('acknowledgeDataLoss')
                expect(toolPayload(alone, 4).sha256).toBe(sha256Of(takenOut))
                await waitForAcceptedReload(lockDir, seqKept)
                expect(await database.roomValues()).toEqual([null])
              }
            )
          } finally {
            await database.cleanup()
            await rm(root, { recursive: true, force: true })
            await rm(lockDir, { recursive: true, force: true })
            await rm(dataDir, { recursive: true, force: true })
          }
        })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-031: should keep the column and its values on SQLite and PostgreSQL when that removal is refused, and remove them once it is acknowledged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      for (const engine of ['sqlite', 'postgres'] as const) {
        await test.step(`${engine}: the refused removal keeps Studio A's booking room`, async () => {
          // GIVEN: The same studio, served under `--watch` on this engine, with
          //        a booking whose room the operator relies on
          const root = await makeProject(BOOKINGS_SETTLED)
          const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
          const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
          const database = await openSpecDatabase(engine)
          try {
            await withRunningAppOn(
              { root, lockDir, dataDir, databaseEnv: database.env },
              async () => {
                await database.run(
                  `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
                )
                expect(await database.roomValues()).toEqual(['Studio A'])

                const sessionEnv = {
                  MCP_CONFIG_WRITE: '1',
                  SOVRIUM_LOCK_DIR: lockDir,
                  SOVRIUM_DATA_DIR: dataDir,
                  ...database.env,
                }

                // WHEN: The AI removes the `room` field with no acknowledgement
                const refused = await runMcpStdioSession({
                  args: ['--project', root],
                  env: sessionEnv,
                  send: [
                    legacyInitializeRequest(1),
                    writeCall(
                      3,
                      PARTIAL,
                      BOOKINGS_SETTLED_WITHOUT_ROOM,
                      sha256Of(BOOKINGS_SETTLED)
                    ),
                  ],
                })

                // THEN: It is refused, the file is untouched, and the booking still
                //       has its room in the database
                expect(refusalMessage(refused.messages, 3)).toContain('room')
                expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_SETTLED)
                expect(await database.roomValues()).toEqual(['Studio A'])

                // AND (positive control): once acknowledged, the same removal is
                //     applied by the reload and the column really goes, so the
                //     reading above can see a drop on this engine
                const seqBefore = Number((await readStatus(root, lockDir, dataDir)).seq)
                const acknowledged = await runMcpStdioSession({
                  args: ['--project', root],
                  env: sessionEnv,
                  send: [
                    legacyInitializeRequest(1),
                    ackWriteCall(
                      3,
                      PARTIAL,
                      BOOKINGS_SETTLED_WITHOUT_ROOM,
                      sha256Of(BOOKINGS_SETTLED)
                    ),
                  ],
                })
                expect(toolPayload(acknowledged.messages, 3).sha256).toBe(
                  sha256Of(BOOKINGS_SETTLED_WITHOUT_ROOM)
                )
                await waitForAcceptedReload(lockDir, seqBefore)
                expect(await database.hasRoomColumn()).toBe(false)
              }
            )
          } finally {
            await database.cleanup()
            await rm(root, { recursive: true, force: true })
            await rm(lockDir, { recursive: true, force: true })
            await rm(dataDir, { recursive: true, force: true })
          }
        })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-046: a write is judged as the file it replaces, however the call or the config spells its path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's bookings partial, which the project can also name
      //        through `config/desk`, a folder link to `config/tables` that
      //        stays inside the project, and in capitals where the volume
      //        ignores letter case
      const callRoot = await makeProject()
      const configRoot = await makeProject()
      try {
        for (const root of [callRoot, configRoot]) {
          await symlink(join(root, 'config', 'tables'), join(root, 'config', 'desk'))
        }
        const spellings = [
          join('config', 'desk', 'bookings.yaml'),
          ...((await ignoresLetterCase(callRoot))
            ? [join('Config', 'Tables', 'Bookings.yaml')]
            : []),
        ]

        for (const spelling of spellings) {
          // WHEN: The AI writes the partial under that spelling: once with a
          //       table that does not decode, once dropping the room, once with
          //       a detail added
          const session = await runMcpStdioSession({
            args: ['--project', callRoot],
            env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(callRoot, '.sovrium') },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, spelling, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
              writeCall(4, spelling, BOOKINGS_DESTRUCTIVE, sha256Of(BOOKINGS_YAML)),
              callTool(5, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
              writeCall(6, spelling, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              callTool(7, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
              writeCall(8, PARTIAL, BOOKINGS_YAML, sha256Of(BOOKINGS_PLUS_ENGINEER)),
            ],
          })

          // THEN: The table that does not decode is refused with its finding,
          //       and the one dropping the room asks for the person's agreement
          expect(JSON.stringify(errorOf(session.messages, 3)), spelling).toContain('defalt')
          expect(refusalMessage(session.messages, 4), spelling).toContain('acknowledgeDataLoss')
          expect(toolPayload(session.messages, 5).content, spelling).toBe(BOOKINGS_YAML)

          // AND: The added detail, which the app accepts, lands in the partial
          expect(toolPayload(session.messages, 6).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
          expect(toolPayload(session.messages, 7).content).toBe(BOOKINGS_PLUS_ENGINEER)
          expect(toolPayload(session.messages, 8).sha256).toBe(sha256Of(BOOKINGS_YAML))
        }

        // GIVEN: A config whose own `$ref` names the partial through the link
        await writeFile(
          join(configRoot, 'app.yaml'),
          APP_YAML.replace('./config/tables/', './config/desk/'),
          'utf-8'
        )

        // WHEN: The AI writes the partial under its plain path, with a table
        //       that does not decode, then with a detail added
        const session = await runMcpStdioSession({
          args: ['--project', configRoot],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(configRoot, '.sovrium') },
          send: [
            legacyInitializeRequest(1),
            writeCall(3, PARTIAL, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
            writeCall(4, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: The first is refused with its finding, and only the second lands
        expect(JSON.stringify(errorOf(session.messages, 3))).toContain('defalt')
        expect(toolPayload(session.messages, 4).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
        expect(await readUtf8(join(configRoot, PARTIAL))).toBe(BOOKINGS_PLUS_ENGINEER)
      } finally {
        await rm(callRoot, { recursive: true, force: true })
        await rm(configRoot, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-047: a protected location is refused however the path to it is spelled, for a write and for a read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project holding the locations the config tools never open: the
      //        person's AI settings, the version history, the template marker
      //        and the data directory. `config/desk` is a folder link to the
      //        first, inside the project.
      const root = await makeProject()
      const dataDir = join(root, '.sovrium')
      const settings = '{ "model": "opus" }\n'
      const locations = [
        { at: join('.claude', 'settings.json'), capitals: join('.Claude', 'Settings.json') },
        { at: join('.git', 'hooks.json'), capitals: join('.Git', 'hooks.json') },
        { at: '.sovrium-template.json', capitals: '.Sovrium-Template.json' },
        { at: join('.sovrium', 'status.json'), capitals: join('.Sovrium', 'status.json') },
      ]
      try {
        for (const { at } of locations) {
          await mkdir(dirname(join(root, at)), { recursive: true })
          await writeFile(join(root, at), settings, 'utf-8')
        }
        await symlink(join(root, '.claude'), join(root, 'config', 'desk'))
        const spellings = [
          { path: join('config', 'desk', 'settings.json'), names: '.claude' },
          ...((await ignoresLetterCase(root))
            ? locations.map(({ at, capitals }) => ({ path: capitals, names: at.split(sep)[0]! }))
            : []),
        ]

        // WHEN: The AI writes, then reads, each location under another spelling,
        //       each write carrying the digest of the bytes on disk
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: dataDir },
          send: [
            legacyInitializeRequest(1),
            ...spellings.flatMap(({ path }, index) => [
              writeCall(10 + index, path, '{ "model": "haiku" }\n', sha256Of(settings)),
              callTool(20 + index, `${APP_NAME}_config_read_file`, { path }),
            ]),
            // CONTROL: an ordinary config file is written in the same session
            writeCall(30, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: Each write and each read is refused, naming the protected location
        for (const [index, { path, names }] of spellings.entries()) {
          expect(refusalMessage(session.messages, 10 + index).toLowerCase(), path).toContain(names)
          expect(refusalMessage(session.messages, 20 + index).toLowerCase(), path).toContain(names)
        }
        expect(toolPayload(session.messages, 30).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

        // AND: Every protected file keeps its bytes
        for (const { at } of locations) expect(await readUtf8(join(root, at)), at).toBe(settings)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-048: a config that points at a protected location is refused naming that location, for a write, and the answer repeats nothing the file holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's project, which also holds the person's AI settings,
      //        an environment file and an earlier version of the app
      const root = await makeProject()
      const env = { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(root, 'data') }
      try {
        await layProtectedFiles(root)
        await layVersion(join(root, 'data'), { 'app.yaml': 'Rates before December: 420 EUR\n' })
        await writeFile(join(root, 'config', 'about.yaml'), 'Two rooms and a piano\n', 'utf-8')

        // WHEN: The AI writes a root, then a partial, reading its text from each
        //       of those files, one of them through a folder link in the project
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env,
          send: [
            legacyInitializeRequest(1),
            ...PROTECTED_REFERENCES.map(({ ref }, index) =>
              writeCall(10 + index, 'app.yaml', appDescribedBy(ref), sha256Of(APP_YAML))
            ),
            writeCall(20, PARTIAL, BOOKINGS_LABELLED_FROM_ENV, sha256Of(BOOKINGS_YAML)),
            // CONTROL: the same root reading its text from an ordinary file is written
            writeCall(30, 'app.yaml', appDescribedBy('./config/about.yaml'), sha256Of(APP_YAML)),
          ],
        })

        // THEN: Each is refused, naming the protected location, and says nothing
        //       of what the file holds
        for (const [index, { ref, names }] of PROTECTED_REFERENCES.entries()) {
          expectRefusedInSilence(session.messages, 10 + index, { names, what: ref })
        }
        expectRefusedInSilence(session.messages, 20, { names: '.env', what: PARTIAL })
        expect(toolPayload(session.messages, 30).sha256).toBe(
          sha256Of(appDescribedBy('./config/about.yaml'))
        )
        expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-MCP-WRITE-050: the data directory the project's own .env names is protected wherever the server was started from, in the one-app form and in the several-apps form",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose `.env` keeps its data in `./data`, and an AI client
      //        that starts the server from a folder of its own
      const root = await makeProject()
      const listed = await makeProject()
      const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-mcp-client-'))
      const status = '{ "seq": 4 }\n'
      const env = { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: '' }
      try {
        await mkdir(join(root, 'data'), { recursive: true })
        await writeFile(join(root, '.env'), 'SOVRIUM_DATA_DIR=./data\n', 'utf-8')
        await writeFile(join(root, 'data', 'status.json'), status, 'utf-8')

        // WHEN: The AI writes a file of that directory, reads it, then writes the
        //       partial
        const session = await runMcpStdioSession({
          args: ['--project', root],
          cwd: elsewhere,
          env,
          send: [
            legacyInitializeRequest(1),
            writeCall(3, join('data', 'status.json'), '{ "seq": 9 }\n', sha256Of(status)),
            callTool(4, `${APP_NAME}_config_read_file`, { path: join('data', 'status.json') }),
            // CONTROL: an ordinary config file is written in the same session
            writeCall(5, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
          ],
        })

        // THEN: Both are refused, naming the data directory, and the file is untouched
        expect(refusalMessage(session.messages, 3)).toContain('is inside data,')
        expect(refusalMessage(session.messages, 4)).toContain('is inside data,')
        expect(await readUtf8(join(root, 'data', 'status.json'))).toBe(status)
        expect(toolPayload(session.messages, 5).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

        // GIVEN: A listed app that reads its description from `./data`, an ordinary
        //        folder until the project's `.env` names it as the data directory
        await mkdir(join(listed, 'data'), { recursive: true })
        await writeFile(join(listed, 'app.yaml'), APP_YAML_INLINE_DESCRIBED_FROM_DATA, 'utf-8')
        await writeFile(join(listed, 'data', 'about.yaml'), 'Two rooms and a piano\n', 'utf-8')
        const addField = async (name: string) => {
          const asked = await runMcpStdioSession({
            args: ['--apps', await writeAppsList(listed)],
            cwd: elsewhere,
            env,
            send: [
              legacyInitializeRequest(1),
              callTool(3, 'sovrium_add_field', {
                app: APP_NAME,
                entity: 'Bookings',
                name,
                kind: 'text',
              }),
            ],
          })
          return toolPayload(asked.messages, 3)
        }

        // WHEN (control): The AI adds a detail while `./data` is an ordinary folder
        expect((await addField('Engineer')).status).toBe('done')
        const withEngineer = await readUtf8(join(listed, 'app.yaml'))
        expect(withEngineer).toContain('engineer')

        // WHEN: It adds another once the project's `.env` names that folder
        await writeFile(join(listed, '.env'), 'SOVRIUM_DATA_DIR=./data\n', 'utf-8')
        const refused = await addField('Producer')

        // THEN: It is refused as a config pointing at a protected location is, and
        //       the file is untouched
        expect(refused.status, JSON.stringify(refused)).toBe('refused')
        expect(await readUtf8(join(listed, 'app.yaml'))).toBe(withEngineer)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(listed, { recursive: true, force: true })
        await rm(elsewhere, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-REGRESSION: one session lists, reads, is refused on every bound, and writes',
    { tag: ['@regression', '@domain:cli'] },
    async ({ startServerWithSchema, serverOutput, request }) => {
      test.setTimeout(540_000)

      const root = await makeProject()
      const implicitRoot = await makeProject(BOOKINGS_IMPLICIT)
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
      const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
      const outside = join(root, '..', `sovrium-regression-outside-${String(process.pid)}.yaml`)

      try {
        await writeFile(outside, 'name: someone-elses-app\n', 'utf-8')
        await mkdir(join(root, '.claude'), { recursive: true })
        await writeFile(join(root, '.env'), 'AUTH_SECRET=real-one\n', 'utf-8')
        await writeFile(join(root, '.claude', 'settings.json'), '{}', 'utf-8')
        await mkdir(join(root, '.claude', 'agents'), { recursive: true })
        await writeFile(
          join(root, '.claude', 'agents', 'sovrium-config-editor.md'),
          '# agent\n',
          'utf-8'
        )
        await writeFile(join(root, 'README.md'), '# notes\n', 'utf-8')
        await symlink(join(root, PARTIAL), join(root, 'linked.yaml'))

        await test.step('CLI-MCP-WRITE-001: the tools do not exist without the flag', async () => {
          const off = await runMcpStdioSession({
            args: ['--project', root],
            send: [legacyInitializeRequest(1), LIST_TOOLS],
          })
          const names = toolNames(off.messages, 2)
          expect(names).toEqual(expect.arrayContaining([...READ_TOOLS]))
          for (const writeTool of WRITE_TOOLS) expect(names).not.toContain(writeTool)
        })

        await test.step('CLI-MCP-WRITE-003: nor without an explicitly named project', async () => {
          const implicitDir = await runMcpStdioSession({
            cwd: root,
            clearEnv: true,
            env: { MCP_CONFIG_WRITE: '1' },
            send: [legacyInitializeRequest(1), LIST_TOOLS],
          })
          const names = toolNames(implicitDir.messages, 2)
          expect(names).toEqual(expect.arrayContaining([...READ_TOOLS]))
          for (const writeTool of WRITE_TOOLS) expect(names).not.toContain(writeTool)
        })

        // One session carrying every pipe-only behaviour, in the order the
        // pipeline runs them.
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: dataDir },
          send: [
            legacyInitializeRequest(1),
            LIST_TOOLS,
            callTool(3, `${APP_NAME}_config_list_files`),
            callTool(4, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
            writeCall(5, outside, 'name: hijacked\n', sha256Of('name: someone-elses-app\n')),
            writeCall(6, '.env', 'name: hijacked\n', sha256Of('AUTH_SECRET=real-one\n')),
            writeCall(7, 'README.md', '# hijacked\n', sha256Of('# notes\n')),
            writeCall(8, 'linked.yaml', BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            writeCall(9, PARTIAL, BOOKINGS_PLUS_ENGINEER, 'deadbeef'.repeat(8)),
            writeCall(10, PARTIAL, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
            writeCall(11, 'app.yaml', APP_YAML_ESCAPING_REF, sha256Of(APP_YAML)),
            writeCall(12, PARTIAL, BOOKINGS_DESTRUCTIVE, sha256Of(BOOKINGS_YAML)),
            writeCall(13, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
            // Corrected by a second write, so that every later step finds the first file
            writeCall(14, PARTIAL, BOOKINGS_YAML, sha256Of(BOOKINGS_PLUS_ENGINEER)),
            writeCall(
              15,
              join('.claude', 'agents', 'sovrium-config-editor.md'),
              '# hijacked\n',
              sha256Of('# agent\n')
            ),
            writeCall(16, PARTIAL, BOOKINGS_WITH_BAD_REFERENCE, sha256Of(BOOKINGS_YAML)),
          ],
        })

        await test.step('CLI-MCP-WRITE-002: the three write tools are listed and annotated, and no undo tool is', async () => {
          const names = toolNames(session.messages, 2)
          expect(names).toEqual(expect.arrayContaining([...WRITE_TOOLS, ...READ_TOOLS]))
          expect(names).not.toContain(UNDO_TOOL)
          expect(
            toolNamed(session.messages, 2, `${APP_NAME}_config_write_file`)?.annotations
          ).toMatchObject({ readOnlyHint: false, destructiveHint: true })
        })

        await test.step('CLI-MCP-WRITE-005: the listing names the whole graph with real digests', async () => {
          const files = toolPayload(session.messages, 3).files as ReadonlyArray<
            Record<string, unknown>
          >
          expect(files.map((file) => String(file.path))).toEqual(
            expect.arrayContaining(['app.yaml', PARTIAL])
          )
          expect(files.find((file) => file.path === PARTIAL)?.sha256).toBe(sha256Of(BOOKINGS_YAML))
        })

        await test.step('CLI-MCP-WRITE-006: the read round-trips content and digest', async () => {
          const read = toolPayload(session.messages, 4)
          expect(read.content).toBe(BOOKINGS_YAML)
          expect(read.sha256).toBe(sha256Of(BOOKINGS_YAML))
        })

        await test.step('CLI-MCP-WRITE-007: a write outside the project is refused', async () => {
          expect(refusalMessage(session.messages, 5)).toMatch(/project director/i)
          expect(await readUtf8(outside)).toBe('name: someone-elses-app\n')
        })

        await test.step('CLI-MCP-WRITE-008: a write to .env is refused', async () => {
          expect(refusalMessage(session.messages, 6)).toContain('.env')
          expect(await readUtf8(join(root, '.env'))).toBe('AUTH_SECRET=real-one\n')
        })

        await test.step('CLI-MCP-WRITE-019: the agent file is a protected location', async () => {
          expect(refusalMessage(session.messages, 15)).toContain('.claude')
          expect(await readUtf8(join(root, '.claude', 'agents', 'sovrium-config-editor.md'))).toBe(
            '# agent\n'
          )
        })

        await test.step('CLI-MCP-WRITE-009: a non-config extension and a symlink are refused', async () => {
          expect(refusalMessage(session.messages, 7)).toMatch(/yaml|yml|json/i)
          expect(refusalMessage(session.messages, 8)).toMatch(/symlink|symbolic link/i)
        })

        await test.step('CLI-MCP-WRITE-010: a stale expectedSha is refused', async () => {
          expect(refusalMessage(session.messages, 9)).toMatch(
            /re-?read|read.*again|changed on disk|out of date|stale/i
          )
        })

        await test.step('CLI-MCP-WRITE-011: an invalid candidate is refused with findings', async () => {
          const data = errorOf(session.messages, 10).data as {
            readonly findings?: ReadonlyArray<Record<string, unknown>>
          }
          expect(String(data.findings?.[0]?.message)).toContain('defalt')
          expect(String(data.findings?.[0]?.path)).toBe('tables[0].fields[2]')
        })

        await test.step('CLI-MCP-WRITE-021: a $currentUser value the engine does not resolve is refused', async () => {
          const data = errorOf(session.messages, 16).data as {
            readonly findings?: ReadonlyArray<Record<string, unknown>>
          }
          expect(JSON.stringify(data?.findings ?? [])).toContain('$CurrentUser.email')
        })

        await test.step('CLI-MCP-WRITE-012: a new out-of-jail $ref is refused', async () => {
          expect(refusalMessage(session.messages, 11)).toMatch(/project director/i)
          expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML)
        })

        await test.step('CLI-MCP-WRITE-014: allowDestructive without acknowledgeDataLoss is refused', async () => {
          const message = refusalMessage(session.messages, 12)
          expect(message).toContain('allowDestructive')
          expect(message).toMatch(/acknowledgeDataLoss/)
        })

        await test.step('CLI-MCP-WRITE-016: the valid write lands and snapshots what it replaced', async () => {
          const payload = toolPayload(session.messages, 13)
          expect(payload.sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
          expect(String(payload.reloadHint)).toMatch(/status/i)
          const snapshots = await snapshotNames(dataDir)
          expect(snapshots.length).toBeGreaterThanOrEqual(1)
          expect(toolPayload(session.messages, 14).sha256).toBe(sha256Of(BOOKINGS_YAML))
          expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
        })

        await test.step('CLI-MCP-WRITE-015: a mid-array insert into an implicit-id table is refused', async () => {
          const implicit = await runMcpStdioSession({
            args: ['--project', implicitRoot],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              writeCall(3, PARTIAL, BOOKINGS_IMPLICIT_INSERT, sha256Of(BOOKINGS_IMPLICIT)),
            ],
          })
          expect(refusalMessage(implicit.messages, 3)).toContain('field-id-implicit')
          expect(await readUtf8(join(implicitRoot, PARTIAL))).toBe(BOOKINGS_IMPLICIT)
        })

        await test.step('CLI-MCP-WRITE-013: a live database refusal is reported before the file changes', async () => {
          const database = await openSpecDatabase('sqlite')
          try {
            await withRunningAppOn(
              { root, lockDir, dataDir, databaseEnv: database.env },
              async () => {
                await database.run(
                  `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
                )
                const dropped = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 3, name: starts_at, type: date }
`
                const live = await runMcpStdioSession({
                  args: ['--project', root],
                  env: {
                    MCP_CONFIG_WRITE: '1',
                    SOVRIUM_LOCK_DIR: lockDir,
                    SOVRIUM_DATA_DIR: dataDir,
                    ...database.env,
                  },
                  send: [
                    legacyInitializeRequest(1),
                    writeCall(3, PARTIAL, dropped, sha256Of(BOOKINGS_YAML)),
                  ],
                })
                expect(refusalMessage(live.messages, 3)).toContain('bookings')
                expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
                expect(await database.roomValues()).toEqual(['Studio A'])
              }
            )
          } finally {
            await database.cleanup()
          }

          // Beside a changed formula too: a removal is refused, a rename keeps the values
          await expectFeeEditsToKeepTheRoom()
        })

        // One boot serves both steps.
        await withRunningApp(root, lockDir, dataDir, async () => {
          await test.step('CLI-MCP-WRITE-018: a write and its correction are served by a running instance', async () => {
            // `seq`, not `configHash` — see the @spec twin for why a partial edit
            // cannot move the hash the root file alone is computed from.
            const before = Number((await readStatus(root, lockDir, dataDir)).seq)
            const live = await runMcpStdioSession({
              args: ['--project', root],
              env: {
                MCP_CONFIG_WRITE: '1',
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: dataDir,
              },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })
            expect(toolPayload(live.messages, 3).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
            const after = await waitForAcceptedReload(lockDir, before)
            expect(lastReloadOf(after).outcome).toBe('success')

            // The added detail holds no value, so taking it away loses nothing: the
            // second write is accepted and the running app takes it
            const correction = await runMcpStdioSession({
              args: ['--project', root],
              env: {
                MCP_CONFIG_WRITE: '1',
                SOVRIUM_LOCK_DIR: lockDir,
                SOVRIUM_DATA_DIR: dataDir,
              },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_YAML, sha256Of(BOOKINGS_PLUS_ENGINEER)),
              ],
            })
            expect(toolPayload(correction.messages, 3).sha256).toBe(sha256Of(BOOKINGS_YAML))
            expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
            const corrected = await waitForAcceptedReload(lockDir, Number(after.seq))
            expect(lastReloadOf(corrected).outcome).toBe('success')
            expect(corrected.state).toBe('serving')
          })

          await test.step('CLI-MCP-WRITE-061: a write answers the graphHash that the reload which read it carries, and says to compare the two', async () => {
            const env = {
              MCP_CONFIG_WRITE: '1',
              SOVRIUM_LOCK_DIR: lockDir,
              SOVRIUM_DATA_DIR: dataDir,
            }
            const before = Number((await readStatus(root, lockDir, dataDir)).seq)
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env,
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })
            const payload = toolPayload(session.messages, 3)
            expect(String(payload.graphHash)).toMatch(/^[0-9a-f]{12,64}$/)
            expect(String(payload.reloadHint)).toContain('lastReload.graphHash')

            await waitForAcceptedReload(lockDir, before)
            const after = await readStatus(root, lockDir, dataDir)
            expect(lastReloadOf(after)).toMatchObject({
              outcome: 'success',
              graphHash: payload.graphHash,
            })
          })
        })
        // The steps after these start from the config as it was.
        await writeFile(join(root, PARTIAL), BOOKINGS_YAML, 'utf-8')

        await test.step('CLI-MCP-WRITE-020: a write through a directory that is a symlink pointing out of the project is refused, and the file it reaches is untouched', async () => {
          const linkedRoot = await makeProject()
          const linkedOutside = await mkdtemp(join(tmpdir(), 'sovrium-mcp-outside-'))
          try {
            await writeFile(join(linkedOutside, 'bookings.yaml'), BOOKINGS_YAML, 'utf-8')
            await symlink(linkedOutside, join(linkedRoot, 'config', 'shared'))
            const linked = await runMcpStdioSession({
              args: ['--project', linkedRoot],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                writeCall(
                  3,
                  join('config', 'shared', 'bookings.yaml'),
                  BOOKINGS_PLUS_ENGINEER,
                  sha256Of(BOOKINGS_YAML)
                ),
                writeCall(4, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })
            expect(refusalMessage(linked.messages, 3)).toMatch(/symlink|symbolic link|outside/i)
            expect(toolPayload(linked.messages, 4).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
            expect(await readUtf8(join(linkedOutside, 'bookings.yaml'))).toBe(BOOKINGS_YAML)
          } finally {
            await rm(linkedRoot, { recursive: true, force: true })
            await rm(linkedOutside, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-046: a write is judged as the file it replaces, however the call or the config spells its path', async () => {
          const project = await makeProject()
          try {
            await symlink(join(project, 'config', 'tables'), join(project, 'config', 'desk'))
            const linked = join('config', 'desk', 'bookings.yaml')
            const capitals = (await ignoresLetterCase(project))
              ? join('Config', 'Tables', 'Bookings.yaml')
              : linked
            const env = { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(project, '.sovrium') }
            const called = await runMcpStdioSession({
              args: ['--project', project],
              env,
              send: [
                legacyInitializeRequest(1),
                writeCall(3, linked, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
                writeCall(4, capitals, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
                writeCall(5, linked, BOOKINGS_DESTRUCTIVE, sha256Of(BOOKINGS_YAML)),
                writeCall(6, linked, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
                callTool(7, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
                writeCall(8, capitals, BOOKINGS_YAML, sha256Of(BOOKINGS_PLUS_ENGINEER)),
              ],
            })
            expect(JSON.stringify(errorOf(called.messages, 3))).toContain('defalt')
            expect(JSON.stringify(errorOf(called.messages, 4))).toContain('defalt')
            expect(refusalMessage(called.messages, 5)).toContain('acknowledgeDataLoss')
            expect(toolPayload(called.messages, 6).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
            expect(toolPayload(called.messages, 7).content).toBe(BOOKINGS_PLUS_ENGINEER)
            expect(toolPayload(called.messages, 8).sha256).toBe(sha256Of(BOOKINGS_YAML))

            // The config itself now names the partial through the link
            await writeFile(
              join(project, 'app.yaml'),
              APP_YAML.replace('./config/tables/', './config/desk/'),
              'utf-8'
            )
            const configured = await runMcpStdioSession({
              args: ['--project', project],
              env,
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_WITH_TYPO, sha256Of(BOOKINGS_YAML)),
                writeCall(4, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })
            expect(JSON.stringify(errorOf(configured.messages, 3))).toContain('defalt')
            expect(toolPayload(configured.messages, 4).sha256).toBe(
              sha256Of(BOOKINGS_PLUS_ENGINEER)
            )
            expect(await readUtf8(join(project, PARTIAL))).toBe(BOOKINGS_PLUS_ENGINEER)
          } finally {
            await rm(project, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-047: a protected location is refused however the path to it is spelled, for a write and for a read', async () => {
          const project = await makeProject()
          const settings = '{ "model": "opus" }\n'
          const locations = [
            { at: join('.claude', 'settings.json'), capitals: join('.Claude', 'Settings.json') },
            { at: join('.git', 'hooks.json'), capitals: join('.Git', 'hooks.json') },
            { at: '.sovrium-template.json', capitals: '.Sovrium-Template.json' },
            { at: join('.sovrium', 'status.json'), capitals: join('.Sovrium', 'status.json') },
          ]
          try {
            for (const { at } of locations) {
              await mkdir(dirname(join(project, at)), { recursive: true })
              await writeFile(join(project, at), settings, 'utf-8')
            }
            await symlink(join(project, '.claude'), join(project, 'config', 'desk'))
            const spellings = [
              { path: join('config', 'desk', 'settings.json'), names: '.claude' },
              ...((await ignoresLetterCase(project))
                ? locations.map(({ at, capitals }) => ({
                    path: capitals,
                    names: at.split(sep)[0]!,
                  }))
                : []),
            ]
            const guarded = await runMcpStdioSession({
              args: ['--project', project],
              env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(project, '.sovrium') },
              send: [
                legacyInitializeRequest(1),
                ...spellings.flatMap(({ path }, index) => [
                  writeCall(10 + index, path, '{ "model": "haiku" }\n', sha256Of(settings)),
                  callTool(20 + index, `${APP_NAME}_config_read_file`, { path }),
                ]),
                writeCall(30, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })
            for (const [index, { path, names }] of spellings.entries()) {
              const written = refusalMessage(guarded.messages, 10 + index).toLowerCase()
              const read = refusalMessage(guarded.messages, 20 + index).toLowerCase()
              expect(written, path).toContain(names)
              expect(read, path).toContain(names)
            }
            expect(toolPayload(guarded.messages, 30).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
            for (const { at } of locations) {
              expect(await readUtf8(join(project, at)), at).toBe(settings)
            }
          } finally {
            await rm(project, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-048: a config that points at a protected location is refused naming that location, for a write, and the answer repeats nothing the file holds', async () => {
          // GIVEN: The studio's project, which also holds the person's AI settings,
          //        an environment file and an earlier version of the app
          const root = await makeProject()
          const env = { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: join(root, 'data') }
          try {
            await layProtectedFiles(root)
            await layVersion(join(root, 'data'), { 'app.yaml': 'Rates before December: 420 EUR\n' })
            await writeFile(join(root, 'config', 'about.yaml'), 'Two rooms and a piano\n', 'utf-8')

            // WHEN: The AI writes a root, then a partial, reading its text from each
            //       of those files, one of them through a folder link in the project
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env,
              send: [
                legacyInitializeRequest(1),
                ...PROTECTED_REFERENCES.map(({ ref }, index) =>
                  writeCall(10 + index, 'app.yaml', appDescribedBy(ref), sha256Of(APP_YAML))
                ),
                writeCall(20, PARTIAL, BOOKINGS_LABELLED_FROM_ENV, sha256Of(BOOKINGS_YAML)),
                // CONTROL: the same root reading its text from an ordinary file is written
                writeCall(
                  30,
                  'app.yaml',
                  appDescribedBy('./config/about.yaml'),
                  sha256Of(APP_YAML)
                ),
              ],
            })

            // THEN: Each is refused, naming the protected location, and says nothing
            //       of what the file holds
            for (const [index, { ref, names }] of PROTECTED_REFERENCES.entries()) {
              expectRefusedInSilence(session.messages, 10 + index, { names, what: ref })
            }
            expectRefusedInSilence(session.messages, 20, { names: '.env', what: PARTIAL })
            expect(toolPayload(session.messages, 30).sha256).toBe(
              sha256Of(appDescribedBy('./config/about.yaml'))
            )
            expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step("CLI-MCP-WRITE-050: the data directory the project's own .env names is protected wherever the server was started from, in the one-app form and in the several-apps form", async () => {
          // GIVEN: A project whose `.env` keeps its data in `./data`, and an AI client
          //        that starts the server from a folder of its own
          const root = await makeProject()
          const listed = await makeProject()
          const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-mcp-client-'))
          const status = '{ "seq": 4 }\n'
          const env = { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: '' }
          try {
            await mkdir(join(root, 'data'), { recursive: true })
            await writeFile(join(root, '.env'), 'SOVRIUM_DATA_DIR=./data\n', 'utf-8')
            await writeFile(join(root, 'data', 'status.json'), status, 'utf-8')

            // WHEN: The AI writes a file of that directory, reads it, then writes the
            //       partial
            const session = await runMcpStdioSession({
              args: ['--project', root],
              cwd: elsewhere,
              env,
              send: [
                legacyInitializeRequest(1),
                writeCall(3, join('data', 'status.json'), '{ "seq": 9 }\n', sha256Of(status)),
                callTool(4, `${APP_NAME}_config_read_file`, { path: join('data', 'status.json') }),
                // CONTROL: an ordinary config file is written in the same session
                writeCall(5, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
              ],
            })

            // THEN: Both are refused, naming the data directory, and the file is untouched
            expect(refusalMessage(session.messages, 3)).toContain('is inside data,')
            expect(refusalMessage(session.messages, 4)).toContain('is inside data,')
            expect(await readUtf8(join(root, 'data', 'status.json'))).toBe(status)
            expect(toolPayload(session.messages, 5).sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))

            // GIVEN: A listed app that reads its description from `./data`, an ordinary
            //        folder until the project's `.env` names it as the data directory
            await mkdir(join(listed, 'data'), { recursive: true })
            await writeFile(join(listed, 'app.yaml'), APP_YAML_INLINE_DESCRIBED_FROM_DATA, 'utf-8')
            await writeFile(join(listed, 'data', 'about.yaml'), 'Two rooms and a piano\n', 'utf-8')
            const addField = async (name: string) => {
              const asked = await runMcpStdioSession({
                args: ['--apps', await writeAppsList(listed)],
                cwd: elsewhere,
                env,
                send: [
                  legacyInitializeRequest(1),
                  callTool(3, 'sovrium_add_field', {
                    app: APP_NAME,
                    entity: 'Bookings',
                    name,
                    kind: 'text',
                  }),
                ],
              })
              return toolPayload(asked.messages, 3)
            }

            // WHEN (control): The AI adds a detail while `./data` is an ordinary folder
            expect((await addField('Engineer')).status).toBe('done')
            const withEngineer = await readUtf8(join(listed, 'app.yaml'))
            expect(withEngineer).toContain('engineer')

            // WHEN: It adds another once the project's `.env` names that folder
            await writeFile(join(listed, '.env'), 'SOVRIUM_DATA_DIR=./data\n', 'utf-8')
            const refused = await addField('Producer')

            // THEN: It is refused as a config pointing at a protected location is, and
            //       the file is untouched
            expect(refused.status, JSON.stringify(refused)).toBe('refused')
            expect(await readUtf8(join(listed, 'app.yaml'))).toBe(withEngineer)
          } finally {
            await rm(root, { recursive: true, force: true })
            await rm(listed, { recursive: true, force: true })
            await rm(elsewhere, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-027: an accepted write returns the warnings sovrium validate prints, or an empty list', async () => {
          const project = await makeProject()
          const data = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
          try {
            const session = await runMcpStdioSession({
              args: ['--project', project],
              env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: data },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
                writeCall(
                  4,
                  PARTIAL,
                  BOOKINGS_WITH_UNDATED_DEFAULT,
                  sha256Of(BOOKINGS_PLUS_ENGINEER)
                ),
              ],
            })
            const clean = toolPayload(session.messages, 3)
            expect(clean.sha256).toBe(sha256Of(BOOKINGS_PLUS_ENGINEER))
            expect(clean.notices).toEqual([])
            const warned = toolPayload(session.messages, 4)
            expect(warned.sha256).toBe(sha256Of(BOOKINGS_WITH_UNDATED_DEFAULT))
            expect(await readUtf8(join(project, PARTIAL))).toBe(BOOKINGS_WITH_UNDATED_DEFAULT)
            const cli = await captureCliCommand('validate', [join(project, 'app.yaml')])
            expect(cli.exitCode, cli.stderr).toBe(0)
            expect(cli.stderr).toContain(UNDATED_DEFAULT_WARNING)
            const notices = (warned.notices ?? []) as readonly string[]
            expect(
              notices.filter((notice) => notice.includes(UNDATED_DEFAULT_WARNING))
            ).toHaveLength(1)
          } finally {
            await rm(project, { recursive: true, force: true })
            await rm(data, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-028: shared files are listed read-only and a write into a shared folder is refused', async () => {
          const repo = await makeSharedMcpMonorepo()
          try {
            const session = await runMcpStdioSession({
              args: ['--project', repo.appDir],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                callTool(3, `${APP_NAME}_config_list_files`),
                writeCall(
                  4,
                  '../../brand-kit/design.yaml',
                  SHARED_MCP_DESIGN.replace('#1d4ed8', '#be123c'),
                  sha256Of(SHARED_MCP_DESIGN)
                ),
              ],
            })
            const files = toolPayload(session.messages, 3).files as ReadonlyArray<
              Record<string, unknown>
            >
            const design = files.find((file) => String(file.path).endsWith('brand-kit/design.yaml'))
            expect(design?.readOnly).toBe(true)
            expect(refusalMessage(session.messages, 4)).toMatch(/shared folder/i)
            expect(await readUtf8(repo.sharedDesign)).toBe(SHARED_MCP_DESIGN)
          } finally {
            await repo.cleanup()
          }
        })

        await test.step('CLI-MCP-WRITE-029: a change to sharedFolders is refused, and a $ref into a listed folder is accepted', async () => {
          const repo = await makeSharedMcpMonorepo()
          const widened = sharedMcpAppYaml(['../../brand-kit', '../../drafts'], [])
          const withTemplates = sharedMcpAppYaml(
            ['../../brand-kit'],
            ['components:', '  $ref: ../../brand-kit/templates.yaml']
          )
          try {
            const session = await runMcpStdioSession({
              args: ['--project', repo.appDir],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, 'app.yaml', widened, sha256Of(repo.appYaml)),
                writeCall(4, 'app.yaml', withTemplates, sha256Of(repo.appYaml)),
              ],
            })
            expect(refusalMessage(session.messages, 3)).toContain('sharedFolders')
            expect(resultOf(session.messages, 4)).toBeDefined()
            expect(await readUtf8(repo.configPath)).toBe(withTemplates)
          } finally {
            await repo.cleanup()
          }
        })

        await test.step('CLI-MCP-WRITE-030: a field leaving a table that already allows destructive changes needs the acknowledgement, and an edit that removes nothing does not', async () => {
          const settled = await makeProject(BOOKINGS_SETTLED)
          try {
            const session = await runMcpStdioSession({
              args: ['--project', settled],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, BOOKINGS_SETTLED_WITHOUT_ROOM, sha256Of(BOOKINGS_SETTLED)),
                writeCall(4, PARTIAL, BOOKINGS_SETTLED_PLUS_ENGINEER, sha256Of(BOOKINGS_SETTLED)),
                ackWriteCall(
                  5,
                  PARTIAL,
                  BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM,
                  sha256Of(BOOKINGS_SETTLED_PLUS_ENGINEER)
                ),
              ],
            })
            const message = refusalMessage(session.messages, 3)
            expect(message).toContain('bookings')
            expect(message).toContain('room')
            expect(message).toMatch(/acknowledgeDataLoss/)
            expect(message).toMatch(/delete|lost|permanently/i)
            expect(toolPayload(session.messages, 4).sha256).toBe(
              sha256Of(BOOKINGS_SETTLED_PLUS_ENGINEER)
            )
            expect(toolPayload(session.messages, 5).sha256).toBe(
              sha256Of(BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM)
            )
            expect(await readUtf8(join(settled, PARTIAL))).toBe(
              BOOKINGS_SETTLED_ENGINEER_WITHOUT_ROOM
            )
          } finally {
            await rm(settled, { recursive: true, force: true })
          }
        })

        for (const engine of ['sqlite', 'postgres'] as const) {
          await test.step(`CLI-MCP-WRITE-031: ${engine} keeps the column and its values when the removal is refused, and drops them once acknowledged`, async () => {
            const settled = await makeProject(BOOKINGS_SETTLED)
            const settledLock = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
            const settledData = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
            const database = await openSpecDatabase(engine)
            try {
              await withRunningAppOn(
                {
                  root: settled,
                  lockDir: settledLock,
                  dataDir: settledData,
                  databaseEnv: database.env,
                },
                async () => {
                  await database.run(
                    `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
                  )
                  const sessionEnv = {
                    MCP_CONFIG_WRITE: '1',
                    SOVRIUM_LOCK_DIR: settledLock,
                    SOVRIUM_DATA_DIR: settledData,
                    ...database.env,
                  }
                  const refused = await runMcpStdioSession({
                    args: ['--project', settled],
                    env: sessionEnv,
                    send: [
                      legacyInitializeRequest(1),
                      writeCall(
                        3,
                        PARTIAL,
                        BOOKINGS_SETTLED_WITHOUT_ROOM,
                        sha256Of(BOOKINGS_SETTLED)
                      ),
                    ],
                  })
                  expect(refusalMessage(refused.messages, 3)).toContain('room')
                  expect(await readUtf8(join(settled, PARTIAL))).toBe(BOOKINGS_SETTLED)
                  expect(await database.roomValues()).toEqual(['Studio A'])

                  const seqBefore = Number(
                    (await readStatus(settled, settledLock, settledData)).seq
                  )
                  const acknowledged = await runMcpStdioSession({
                    args: ['--project', settled],
                    env: sessionEnv,
                    send: [
                      legacyInitializeRequest(1),
                      ackWriteCall(
                        3,
                        PARTIAL,
                        BOOKINGS_SETTLED_WITHOUT_ROOM,
                        sha256Of(BOOKINGS_SETTLED)
                      ),
                    ],
                  })
                  expect(toolPayload(acknowledged.messages, 3).sha256).toBe(
                    sha256Of(BOOKINGS_SETTLED_WITHOUT_ROOM)
                  )
                  await waitForAcceptedReload(settledLock, seqBefore)
                  expect(await database.hasRoomColumn()).toBe(false)
                }
              )
            } finally {
              await database.cleanup()
              await rm(settled, { recursive: true, force: true })
              await rm(settledLock, { recursive: true, force: true })
              await rm(settledData, { recursive: true, force: true })
            }
          })
        }

        const offeredRooms = bookingsWithRooms(['Studio A', 'Studio B', 'Attic'])
        const swappedRooms = bookingsWithRooms(['Studio B', 'Attic', 'Garden room'])
        const addedRooms = bookingsWithRooms(['Studio A', 'Studio B', 'Attic', 'Garden room'])
        for (const engine of ['sqlite', 'postgres'] as const) {
          await test.step(`CLI-MCP-WRITE-060: ${engine} keeps a choice records hold when a write adds another without it, acknowledged or not, and a write of its own takes it out`, async () => {
            const studio = await makeProject(offeredRooms)
            const studioLock = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-lock-'))
            const studioData = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
            const database = await openSpecDatabase(engine)
            const write = async (...calls: readonly Record<string, unknown>[]) =>
              (
                await runMcpStdioSession({
                  args: ['--project', studio],
                  env: {
                    MCP_CONFIG_WRITE: '1',
                    SOVRIUM_LOCK_DIR: studioLock,
                    SOVRIUM_DATA_DIR: studioData,
                    ...database.env,
                  },
                  send: [legacyInitializeRequest(1), ...calls],
                })
              ).messages
            const seqNow = async () =>
              Number((await readStatus(studio, studioLock, studioData)).seq)
            try {
              await withRunningAppOn(
                {
                  root: studio,
                  lockDir: studioLock,
                  dataDir: studioData,
                  databaseEnv: database.env,
                },
                async () => {
                  await database.run(
                    `INSERT INTO bookings (client, room, starts_at) VALUES ('Ada Quartet', 'Studio A', '2026-12-18')`
                  )
                  const swap = await write(
                    writeCall(3, PARTIAL, swappedRooms, sha256Of(offeredRooms)),
                    ackWriteCall(4, PARTIAL, swappedRooms, sha256Of(offeredRooms))
                  )
                  for (const id of [3, 4]) {
                    const message = refusalMessage(swap, id)
                    expect(message).toContain('Studio A')
                    expect(message).toMatch(/keep/i)
                    expect(message).toMatch(/a write of its own/i)
                    expect(message).not.toContain('acknowledgeDataLoss')
                  }
                  expect(await readUtf8(join(studio, PARTIAL))).toBe(offeredRooms)
                  expect(await database.roomValues()).toEqual(['Studio A'])

                  const seqBefore = await seqNow()
                  const kept = await write(
                    writeCall(3, PARTIAL, addedRooms, sha256Of(offeredRooms))
                  )
                  expect(toolPayload(kept, 3).sha256).toBe(sha256Of(addedRooms))
                  await waitForAcceptedReload(studioLock, seqBefore)
                  expect(await database.roomValues()).toEqual(['Studio A'])

                  const seqKept = await seqNow()
                  const alone = await write(
                    writeCall(3, PARTIAL, swappedRooms, sha256Of(addedRooms)),
                    ackWriteCall(4, PARTIAL, swappedRooms, sha256Of(addedRooms))
                  )
                  const asked = refusalMessage(alone, 3)
                  expect(asked).toMatch(/room in 1 record of bookings/)
                  expect(asked).toContain('acknowledgeDataLoss')
                  expect(toolPayload(alone, 4).sha256).toBe(sha256Of(swappedRooms))
                  await waitForAcceptedReload(studioLock, seqKept)
                  expect(await database.roomValues()).toEqual([null])
                }
              )
            } finally {
              await database.cleanup()
              await rm(studio, { recursive: true, force: true })
              await rm(studioLock, { recursive: true, force: true })
              await rm(studioData, { recursive: true, force: true })
            }
          })
        }

        await test.step('CLI-MCP-WRITE-004: an HTTP instance announces that the flag is ignored', async () => {
          await startServerWithSchema(
            {
              name: APP_NAME,
              auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
            },
            { env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' } }
          )
          const home = await request.get('/')
          expect(home.status()).toBeLessThan(500)
          expect(serverOutput()).toContain('MCP_CONFIG_WRITE')
        })
      } finally {
        await rm(outside, { force: true })
        await rm(root, { recursive: true, force: true })
        await rm(implicitRoot, { recursive: true, force: true })
        await rm(dataDir, { recursive: true, force: true })
        await rm(lockDir, { recursive: true, force: true })
      }

      {
        await test.step('CLI-MCP-WRITE-032: answer a graph too long for one answer in parts within 4,096 bytes that together list every file once', async () => {
          // GIVEN: a studio app split into one partial per room booking table, eighty of them
          const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
          const partials = Array.from({ length: 80 }, (_, index) =>
            join('config', 'tables', `room_${String(index + 1).padStart(2, '0')}_bookings.yaml`)
          )
          await mkdir(join(root, 'config', 'tables'), { recursive: true })
          await writeFile(
            join(root, 'app.yaml'),
            `name: ${APP_NAME}\nversion: 2.4.0\ndescription: Booking desk for a studio of eighty rooms\ntables:\n` +
              partials.map((path) => `  - $ref: ./${path}\n`).join(''),
            'utf-8'
          )
          for (const [index, path] of partials.entries()) {
            await writeFile(
              join(root, path),
              `name: room_${String(index + 1).padStart(2, '0')}_bookings\nfields:\n` +
                '  - { id: 1, name: client, type: single-line-text, required: true }\n' +
                '  - { id: 2, name: starts_at, type: date }\n',
              'utf-8'
            )
          }
          try {
            // WHEN: the model lists the files, following each part's next arguments
            const parts = await followWriteParts({ root, tool: `${APP_NAME}_config_list_files` })

            // THEN: more than one part, each saying how many files in all
            expect(parts.length, 'eighty-one files came back in one answer').toBeGreaterThan(1)
            for (const part of parts) {
              expect(expectWritePartial(part, '_config_list_files part').total).toBe(
                partials.length + 1
              )
            }

            // AND: together they list every file of the graph once
            const listed = parts.flatMap((part) =>
              ((part.files ?? []) as ReadonlyArray<{ readonly path?: string }>).map((file) =>
                String(file.path)
              )
            )
            expect([...listed].sort()).toEqual(['app.yaml', ...partials].sort())
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-MCP-WRITE-033: read a file over 4,096 bytes in parts that never split a line or a character and put together are its exact bytes', async () => {
          // GIVEN: a bookings partial of about 13 KB, written in French with accents,
          //        each detail carrying a long description
          const fields = Array.from(
            { length: 70 },
            (_, index) =>
              `  - id: ${String(index + 1)}\n    name: seance_${String(index + 1)}\n    type: single-line-text\n` +
              `    description: Réservation n°${String(index + 1)} de la régie, pour l’ingénieur du son et l’équipe d’enregistrement présente ce jour-là\n`
          ).join('')
          const bigPartial = `# Réservations du studio — tenues à jour par l’accueil\nname: bookings\nfields:\n${fields}`
          expect(Buffer.byteLength(bigPartial, 'utf-8')).toBeGreaterThan(
            2 * WRITE_ANSWER_CEILING_BYTES
          )
          const root = await makeProject(bigPartial)
          try {
            // WHEN: the model reads the partial, following each part's next arguments
            const parts = await followWriteParts({
              root,
              tool: `${APP_NAME}_config_read_file`,
              args: { path: PARTIAL },
            })

            // THEN: more than one part, each with the whole file's digest and size
            expect(parts.length, 'a 12 KB file came back in one answer').toBeGreaterThan(1)
            for (const part of parts) {
              expect(part.sha256).toBe(sha256Of(bigPartial))
              expect(expectWritePartial(part, '_config_read_file part').total).toBe(
                Buffer.byteLength(bigPartial, 'utf-8')
              )
            }

            // AND: no part but the last stops inside a line
            const contents = parts.map((part) => String(part.content ?? ''))
            for (const content of contents.slice(0, -1)) {
              expect(
                content.endsWith('\n'),
                `a part ends inside a line: …${content.slice(-60)}`
              ).toBe(true)
            }

            // AND: put together, they are the file's exact bytes, accents included
            expect(contents.join('')).toBe(bigPartial)
          } finally {
            await rm(root, { recursive: true, force: true })
          }

          // AND: a small file is still answered whole, with no `partial`
          const small = await makeProject()
          try {
            const session = await runMcpStdioSession({
              args: ['--project', small],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
              ],
            })
            const payload = toolPayload(session.messages, 3)
            expect(payload.content).toBe(BOOKINGS_YAML)
            expect(payload.partial).toBeUndefined()
          } finally {
            await rm(small, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-MCP-WRITE-034: refuse a write with more findings than fit within 4,096 bytes, saying how many there are in all', async () => {
          // GIVEN: the studio app, and a candidate partial whose forty dates all
          //        carry the typo `defalt`, with what `sovrium validate --json` reports for it
          const candidate =
            'name: bookings\nfields:\n  - { id: 1, name: client, type: single-line-text, required: true }\n' +
            Array.from(
              { length: 40 },
              (_, index) =>
                `  - { id: ${String(index + 2)}, name: session_${String(index + 1)}_starts_at, type: date, defalt: today }\n`
            ).join('')
          const oracle = await makeProject(candidate)
          const cli = await captureCliCommand('validate', [join(oracle, 'app.yaml'), '--json'])
          await rm(oracle, { recursive: true, force: true })
          const expected = (JSON.parse(cli.stdout) as { findings: readonly unknown[] }).findings
            .length
          expect(expected, cli.stderr).toBeGreaterThanOrEqual(40)
          const root = await makeProject()
          try {
            // WHEN: the model writes the candidate
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, PARTIAL, candidate, sha256Of(BOOKINGS_YAML)),
              ],
            })

            // THEN: it is refused, and the refusal fits one answer
            const error = errorOf(session.messages, 3)
            const bytes = Buffer.byteLength(JSON.stringify(error), 'utf-8')
            expect(bytes, `the refusal holds ${String(bytes)} bytes`).toBeLessThanOrEqual(
              WRITE_ANSWER_CEILING_BYTES
            )

            // AND: it carries findings, and says how many there are in all
            const data = (error.data ?? {}) as Record<string, unknown>
            expect(((data.findings ?? []) as readonly unknown[]).length).toBeGreaterThan(0)
            expect(expectWritePartial(data, 'the write refusal').total).toBe(expected)

            // AND: nothing was written
            expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-MCP-WRITE-035: answer the whole-file write without the opt-in as a tool error not-allowed-here naming served tools', async () => {
          // GIVEN: the studio app, served without MCP_CONFIG_WRITE
          const root = await makeProject()
          try {
            // WHEN: a model calls the whole-file write it was never offered, then reads
            const session = await runMcpStdioSession({
              args: ['--project', root],
              send: [
                legacyInitializeRequest(1),
                LIST_TOOLS,
                writeCall(3, PARTIAL, BOOKINGS_PLUS_ENGINEER, sha256Of(BOOKINGS_YAML)),
                callTool(4, `${APP_NAME}_config_read`),
              ],
            })
            const served = toolNames(session.messages, 2)
            expect(served).not.toContain(`${APP_NAME}_config_write_file`)

            // THEN: a tool result the model reads, not a protocol error
            const response = findJsonRpcResponse(session.messages, 3)
            expect(response?.error, 'the call was answered as a protocol error').toBeUndefined()
            expect(resultOf(session.messages, 3)?.isError).toBe(true)
            const payload = toolPayload(session.messages, 3) as {
              status?: string
              reason?: string
              summary?: string
              suggestions?: readonly string[]
            }
            expect(Buffer.byteLength(JSON.stringify(payload), 'utf-8')).toBeLessThanOrEqual(
              WRITE_ANSWER_CEILING_BYTES
            )

            // AND: in the operations' words, naming only tools it does serve
            expect(payload).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
            expect(String(payload.summary ?? '').length).toBeGreaterThan(0)
            expect(payload.suggestions?.length ?? 0).toBeGreaterThan(0)
            for (const suggestion of payload.suggestions ?? []) {
              expect(served, `${suggestion} is suggested but not served`).toContain(suggestion)
            }

            // AND: nothing was written, and the session goes on
            expect(await readUtf8(join(root, PARTIAL))).toBe(BOOKINGS_YAML)
            expect(toolPayload(session.messages, 4).configHash).toBeDefined()
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-MCP-WRITE-036: refuse a write of a file this session read only in part, naming the parts left, and accept it once every part was read', async () => {
          // GIVEN: a bookings partial of about 13 KB, too large for one answer
          const fields = Array.from(
            { length: 70 },
            (_, index) =>
              `  - id: ${String(index + 1)}\n    name: seance_${String(index + 1)}\n    type: single-line-text\n` +
              `    description: Réservation n°${String(index + 1)} de la régie, pour l’ingénieur du son et l’équipe d’enregistrement présente ce jour-là\n`
          ).join('')
          const bigPartial = `# Réservations du studio — tenues à jour par l’accueil\nname: bookings\nfields:\n${fields}`
          const root = await makeProject(bigPartial)
          try {
            // WHEN: a small model reads the first part only, takes it for the whole file,
            //       adds a detail and writes it back with the whole file's digest
            const first = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
              ],
            })
            const part = toolPayload(first.messages, 3)
            const note = expectWritePartial(part, '_config_read_file part 1')
            expect(note.next, 'part 1 offers no next part').toBeDefined()
            const truncated = `${String(part.content)}  - { id: 99, name: engineer, type: single-line-text }\n`
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                callTool(3, `${APP_NAME}_config_read_file`, { path: PARTIAL }),
                writeCall(4, PARTIAL, truncated, sha256Of(bigPartial)),
              ],
            })

            // THEN: the write is refused within one answer, saying parts are left
            //       and to join every part before sending the whole file
            const error = errorOf(session.messages, 4)
            expect(Buffer.byteLength(JSON.stringify(error), 'utf-8')).toBeLessThanOrEqual(
              WRITE_ANSWER_CEILING_BYTES
            )
            expect(String(error.message)).toMatch(/part/i)
            expect(String(error.message)).toMatch(/next/i)

            // AND: the file keeps every one of its bytes
            expect(await readUtf8(join(root, PARTIAL))).toBe(bigPartial)

            // WHEN: the model reads every part in one session, joins them, adds the
            //       detail at the end and writes the whole file back
            const parts = await followWriteParts({
              root,
              tool: `${APP_NAME}_config_read_file`,
              args: { path: PARTIAL },
            })
            const reads = [
              { path: PARTIAL },
              ...parts
                .slice(0, -1)
                .map((payload) => (payload.partial as WritePartialNote).next ?? {}),
            ].map((args, index) => callTool(3 + index, `${APP_NAME}_config_read_file`, args))
            const joined = parts.map((payload) => String(payload.content ?? '')).join('')
            expect(joined).toBe(bigPartial)
            const whole = `${joined}  - { id: 99, name: engineer, type: single-line-text }\n`
            const writeId = 3 + reads.length
            const done = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                ...reads,
                writeCall(writeId, PARTIAL, whole, sha256Of(bigPartial)),
              ],
            })

            // THEN: the whole file is written
            expect(toolPayload(done.messages, writeId).sha256).toBe(sha256Of(whole))
            expect(await readUtf8(join(root, PARTIAL))).toBe(whole)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-037: a desktop window lists its operations within 4,096 bytes, each within 400, and no whole-file tool', async () => {
          // GIVEN: the studio's app in the list the desktop keeps, with writes on
          const root = await makeProject()
          try {
            const list = await writeAppsList(root)

            // WHEN: the window of that one app lists its tools
            const session = await runMcpStdioSession({
              args: ['--apps', list, '--app', APP_NAME],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), LIST_TOOLS],
            })

            // THEN: the operations are served (positive control)
            const tools = listedTools(session.messages, 2)
            expect(tools.map((tool) => tool.name)).toEqual(
              expect.arrayContaining([
                'sovrium_add_entities',
                'sovrium_add_field',
                'sovrium_where_is',
              ])
            )
            // AND: the whole list fits 4,096 bytes, each operation 400, each description 150
            expectToolBudget(tools, DEFAULT_WRITE_LIST_BYTES)
            // AND: no whole-file tool is among them
            expect(tools.map((tool) => tool.name).filter(isWholeFileTool)).toEqual([])
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-038: the several-apps form lists its operations within 4,096 bytes, each within 400, and no whole-file tool', async () => {
          // GIVEN: the studio's app in the list the desktop keeps, with writes on
          const root = await makeProject()
          try {
            const list = await writeAppsList(root)

            // WHEN: the AI tool connected to every listed app lists its tools
            const session = await runMcpStdioSession({
              args: ['--apps', list],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), LIST_TOOLS],
            })

            // THEN: the apps tool and the operations are served (positive control)
            const tools = listedTools(session.messages, 2)
            expect(tools.map((tool) => tool.name)).toEqual(
              expect.arrayContaining(['sovrium_apps', 'sovrium_add_entities', 'sovrium_where_is'])
            )
            // AND: the whole list fits 4,096 bytes, each operation 400, each description 150
            expectToolBudget(tools, DEFAULT_WRITE_LIST_BYTES)
            // AND: no whole-file tool is among them
            expect(tools.map((tool) => tool.name).filter(isWholeFileTool)).toEqual([])
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-039: with MCP_CONFIG_WRITE=files the whole-file tools are listed beside compact operations, within 8,192 bytes', async () => {
          // GIVEN: the studio's two-file project
          const root = await makeProject()
          try {
            // WHEN: the operator opts in to the whole-file tools and the AI tool lists its tools
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: 'files' },
              send: [legacyInitializeRequest(1), LIST_TOOLS],
            })

            // THEN: the whole-file tools, the operations and the orientation tools are all listed
            expect(toolNames(session.messages, 2)).toEqual(
              expect.arrayContaining([
                ...WRITE_TOOLS,
                `${APP_NAME}_config_status`,
                `${APP_NAME}_add_field`,
                `${APP_NAME}_where_is`,
              ])
            )
            // AND: each operation is listed compact, within 400 bytes
            const tools = listedTools(session.messages, 2)
            expectToolBudget(
              tools.filter((tool) => !isWholeFileTool(tool.name) && !isOrientationTool(tool.name)),
              OPT_IN_WRITE_LIST_BYTES
            )
            // AND: the opt-in list fits 8,192 bytes
            expect(Buffer.byteLength(JSON.stringify(tools), 'utf-8')).toBeLessThanOrEqual(
              OPT_IN_WRITE_LIST_BYTES
            )
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-040: with MCP_CONFIG_WRITE=1 the whole-file tools are still listed, and the server says they leave the default list in the next release', async () => {
          // GIVEN: the studio's two-file project
          const root = await makeProject()
          try {
            // WHEN: an AI tool starts with writes on the way every existing setup does
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), LIST_TOOLS],
            })

            // THEN: the whole-file tools are still listed in this release
            expect(toolNames(session.messages, 2)).toEqual(expect.arrayContaining([...WRITE_TOOLS]))
            // AND: the server says on its error stream that they leave the default list,
            //      naming the setting that keeps them
            expect(session.stderr).toMatch(/next release/i)
            expect(session.stderr).toContain('MCP_CONFIG_WRITE=files')
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-045: a held whole file and a held operation each say the person can allow them in the desktop app or in the file', async () => {
          // GIVEN: the studio's bookings, and an AI tool connected to the app with writes on
          const root = await makeProject()
          try {
            // WHEN: the tool writes a whole file adding an automation that confirms each new booking,
            // and asks to email each new booking to the label, outside the app
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                writeCall(3, 'app.yaml', APP_CONFIRMING_EACH_BOOKING_YAML, sha256Of(APP_YAML)),
                callTool(4, `${APP_NAME}_add_automation`, {
                  name: 'Tell the label',
                  entity: 'Bookings',
                  when: 'added',
                  do: 'email',
                  to: LABEL_ADDRESS,
                  subject: 'New session {Client}',
                  message: 'Starts on {Starts at}',
                }),
              ],
            })

            // THEN: each is held, and its answer says the person can allow it in Sovrium's
            // desktop app or by making the change in the file themselves
            for (const id of [3, 4]) {
              const held = toolPayload(session.messages, id)
              expect(held.status).toBe('needs-consent')
              expect(String(held.summary)).toMatch(/desktop app/i)
              expect(String(held.summary)).not.toMatch(/in the file|by hand|terminal/i)
            }
            // AND: nothing is written
            expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML)
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-044: keep the fallback tool names when the root lands outside the project, never serving the name it holds', async () => {
          // GIVEN: app.yaml links to a root in another folder, naming its own app
          const project = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
          const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-elsewhere-'))
          const data = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
          const outsideRoot = APP_YAML.replace(`name: ${APP_NAME}`, 'name: reception-ledger')
          try {
            await writeFile(join(elsewhere, 'app.yaml'), outsideRoot, 'utf-8')
            await symlink(join(elsewhere, 'app.yaml'), join(project, 'app.yaml'))

            // WHEN: a client lists the tools and validates
            const session = await runMcpStdioSession({
              args: ['--project', project],
              env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: data },
              send: [
                legacyInitializeRequest(1),
                LIST_TOOLS,
                callTool(3, 'sovrium_config_validate'),
              ],
            })

            // THEN: the fallback names are served, and the outside name names nothing
            const served = toolNames(session.messages, 2)
            expect(served).toContain('sovrium_config_read')
            expect(served).toContain('sovrium_config_validate')
            expect(served.filter((name) => name.startsWith('reception-ledger_'))).toEqual([])
            expect(JSON.stringify(session.messages)).not.toContain('reception-ledger')
            expect(findJsonRpcResponse(session.messages, 3)).toBeDefined()
            expect(await readUtf8(join(elsewhere, 'app.yaml'))).toBe(outsideRoot)
          } finally {
            await rm(project, { recursive: true, force: true })
            await rm(elsewhere, { recursive: true, force: true })
            await rm(data, { recursive: true, force: true })
          }
        })

        await test.step('CLI-MCP-WRITE-043: keep the app name from the root when a partial the graph names is missing, so the AI can repair it', async () => {
          // GIVEN: the root still names the bookings partial, which is missing
          const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-'))
          const data = await mkdtemp(join(tmpdir(), 'sovrium-mcp-write-data-'))
          try {
            await writeFile(join(root, 'app.yaml'), APP_YAML, 'utf-8')

            // WHEN: the AI lists its tools, validates, lists the files, rewrites
            //       the root with the table inline, and validates again
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1', SOVRIUM_DATA_DIR: data },
              send: [
                legacyInitializeRequest(1),
                LIST_TOOLS,
                callTool(3, `${APP_NAME}_config_validate`),
                callTool(4, `${APP_NAME}_config_list_files`),
                writeCall(5, 'app.yaml', APP_YAML_INLINE, sha256Of(APP_YAML)),
                callTool(6, `${APP_NAME}_config_validate`),
              ],
            })

            // THEN: every tool is served under the app's own name, none under the fallback
            const served = toolNames(session.messages, 2)
            for (const tool of [...READ_TOOLS, ...WRITE_TOOLS]) {
              expect(served, `${tool} is not served`).toContain(tool)
            }
            expect(served.filter((name) => name.startsWith('sovrium_config_'))).toEqual([])

            // AND: validate names the missing file, and the root is listed with its digest
            expect(refusalMessage(session.messages, 3)).toContain('bookings.yaml')
            const files = toolPayload(session.messages, 4).files as ReadonlyArray<
              Record<string, unknown>
            >
            expect(files.find((file) => file.path === 'app.yaml')?.sha256).toBe(sha256Of(APP_YAML))

            // AND: the repaired root is accepted, lands on disk, and validates
            expect(toolPayload(session.messages, 5).sha256).toBe(sha256Of(APP_YAML_INLINE))
            expect(await readUtf8(join(root, 'app.yaml'))).toBe(APP_YAML_INLINE)
            expect(toolPayload(session.messages, 6).valid).toBe(true)
          } finally {
            await rm(root, { recursive: true, force: true })
            await rm(data, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
