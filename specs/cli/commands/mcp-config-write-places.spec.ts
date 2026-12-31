/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import {
  helloAndReady,
  isType,
  makeStudio as makeDesktopStudio,
  startBuilder,
  studioConfigText,
} from '@/specs/helpers/builder-process'

/**
 * E2E Tests for where a config write may put a file, and where a config may point
 *
 * Source: docs/user-stories/as-developer/cli/commands/mcp-config-write-places.md
 * US: US-CLI-COMMANDS-MCP-CONFIG-WRITE-PLACES
 *
 * The rest of the write tools is `mcp-config-write.spec.ts`, whose story has
 * reached its size limit; the ids continue that file's family.
 */

const APP_NAME = 'studio'

/** The studio's root, reading its bookings from a partial. */
const APP_YAML = `name: ${APP_NAME}
version: 2.4.0
description: Booking desk for a two-room recording studio
tables:
  - $ref: ./config/tables/bookings.yaml
`

/** The bookings partial, every field carrying its id. */
const BOOKINGS_YAML = `name: bookings
fields:
  - { id: 1, name: client, type: single-line-text, required: true }
  - { id: 2, name: room, type: single-line-text }
  - { id: 3, name: starts_at, type: date }
`

/** Scaffold the studio's two-file project and return its folder. */
async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-'))
  await mkdir(join(root, 'config', 'tables'), { recursive: true })
  await writeFile(join(root, 'app.yaml'), APP_YAML, 'utf-8')
  await writeFile(join(root, 'config', 'tables', 'bookings.yaml'), BOOKINGS_YAML, 'utf-8')
  return root
}

/** The studio's root, its description read from the file at `ref`. */
const appDescribedBy = (ref: string): string =>
  APP_YAML.replace(
    'description: Booking desk for a two-room recording studio',
    `description: { $ref: ${ref} }`
  )

/** The studio's root, its own name read from the file at `ref`. */
const appNamedBy = (ref: string): string =>
  APP_YAML.replace(`name: ${APP_NAME}`, `name: { $ref: ${ref} }`)

/** A text any config may hold, in JSON and in YAML alike. */
const HIDDEN_TEXT = '"Label rates, lumiere-4471"\n'

/** Hidden files and files of hidden folders, at any depth, and what each refusal names. */
const HIDDEN_FILES = [
  { at: '.mcp.json', names: '.mcp.json' },
  { at: '.github/workflows/nightly.yml', names: '.github' },
  { at: 'apps/crm/.claude/settings.json', names: '.claude' },
  { at: 'apps/crm/.sovrium/status.json', names: '.sovrium' },
  { at: 'public/.well-known/assetlinks.json', names: '.well-known' },
] as const

/** Write `files` (path under `root` to content), making their folders. */
async function layFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content, 'utf-8')
  }
}

/** The brand kit's design tokens, read by the studio app. */
const KIT_DESIGN = "colors:\n  primary: '#1d4ed8'\n  accent: '#f59e0b'\n"

/** The studio app: it lists the brand kit and reads its design there, then `extra`. */
const studioReadingTheKit = (extra: readonly string[] = []): string =>
  [
    `name: ${APP_NAME}`,
    'sharedFolders:',
    '  - ../../brand-kit',
    'design:',
    '  $ref: ../../brand-kit/design.yaml',
    ...extra,
    '',
  ].join('\n')

/** The studio app, its description read from `file` of the brand kit. */
const studioDescribedBy = (file: string): string =>
  studioReadingTheKit(['description:', `  $ref: ../../brand-kit/${file}`])

/** The kit's protected files, and the location each refusal names. */
const KIT_PROTECTED_FILES = [
  { at: '.claude/notes.yaml', names: '.claude' },
  { at: '.git/description.yaml', names: '.git' },
  { at: '.sovrium/about.yaml', names: '.sovrium' },
] as const

/**
 * A monorepo whose `apps/studio/` lists the brand kit. The kit holds an AI's
 * notes, a version-control file and runtime data beside the brand's own texts.
 */
async function makeSharedStudio(): Promise<{
  readonly appDir: string
  readonly cleanup: () => Promise<void>
}> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-shared-')))
  const appDir = join(base, 'apps', 'studio')
  const kit = join(base, 'brand-kit')
  await mkdir(appDir, { recursive: true })
  for (const { at } of KIT_PROTECTED_FILES) {
    await mkdir(dirname(join(kit, at)), { recursive: true })
    await writeFile(join(kit, at), 'Label rates, lumiere-4471\n', 'utf-8')
  }
  await writeFile(join(kit, 'design.yaml'), KIT_DESIGN, 'utf-8')
  await writeFile(join(kit, 'about.yaml'), 'Studio Nord, since 2009\n', 'utf-8')
  await writeFile(join(appDir, 'app.yaml'), studioReadingTheKit(), 'utf-8')
  return { appDir, cleanup: () => rm(base, { recursive: true, force: true }) }
}

const sha256Of = (content: string): string =>
  createHash('sha256').update(content, 'utf-8').digest('hex')

const readUtf8 = async (path: string): Promise<string> => readFile(path, 'utf-8')

/** The root config files `folder` holds. */
const rootsIn = async (folder: string): Promise<readonly string[]> =>
  (await readdir(folder)).filter((entry) => /^app\./i.test(entry))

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

/** The refusal text of the response carrying `id`: a refusal is a JSON-RPC error. */
function refusalMessage(messages: ReadonlyArray<Record<string, unknown>>, id: number): string {
  const response = findJsonRpcResponse(messages, id)
  expect(
    response?.result,
    `id=${String(id)} was ANSWERED rather than refused: ${JSON.stringify(response?.result)}`
  ).toBeUndefined()
  const error = response?.error as Record<string, unknown> | undefined
  expect(error, `id=${String(id)} carried neither result nor error`).toBeDefined()
  return String(error?.message ?? '')
}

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

/** A refusal naming the protected location, holding nothing of the file laid there. */
function expectRefusedInSilence(
  messages: ReadonlyArray<Record<string, unknown>>,
  id: number,
  expected: { readonly names: string; readonly what: string }
): void {
  expect(refusalMessage(messages, id), expected.what).toContain(`inside ${expected.names}`)
  const answer = JSON.stringify(findJsonRpcResponse(messages, id)?.error)
  expect(answer, expected.what).not.toMatch(/Label rates|lumiere/)
}

/** A call of one of the studio's config tools. */
function callTool(id: number, tool: string, args: Readonly<Record<string, unknown>> = {}) {
  return {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name: `${APP_NAME}_${tool}`, arguments: args },
  }
}

/** A `_config_write_file` call. */
const writeCall = (id: number, path: string, content: string, expectedSha: string) =>
  callTool(id, 'config_write_file', { path, content, expectedSha })

/** The messages of one session on `project`, writes on, sending `calls`. */
async function writeSession(
  project: string,
  calls: ReadonlyArray<ReturnType<typeof callTool>>,
  env: Readonly<Record<string, string>> = {}
): Promise<ReadonlyArray<Record<string, unknown>>> {
  const session = await runMcpStdioSession({
    args: ['--project', project],
    env: { MCP_CONFIG_WRITE: '1', ...env },
    send: [legacyInitializeRequest(1), ...calls],
  })
  return session.messages
}

/** The names of the tools a session on `project` serves, and everything it said. */
async function servedTools(
  project: string
): Promise<{ readonly names: readonly string[]; readonly said: string }> {
  const session = await runMcpStdioSession({
    args: ['--project', project],
    env: { MCP_CONFIG_WRITE: '1' },
    send: [legacyInitializeRequest(1), { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }],
  })
  const tools = resultOf(session.messages, 2)?.tools as
    ReadonlyArray<{ readonly name: string }> | undefined
  expect(tools, `tools/list answered nothing:\n${session.stderr}`).toBeDefined()
  return {
    names: (tools ?? []).map(({ name }) => name),
    said: `${session.stdout}\n${session.stderr}`,
  }
}

/**
 * A session kept open on `project`, so a file can move between two calls.
 * `ask` writes one message and answers once the response carrying its id came.
 */
function openSession(project: string) {
  const [command, args] = sovriumArgv(['mcp', '--project', project])
  const child = Bun.spawn([command, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
    env: { ...process.env, MCP_CONFIG_WRITE: '1' } as Record<string, string>,
  })
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const received = (): ReadonlyArray<Record<string, unknown>> =>
    text
      .slice(0, text.lastIndexOf('\n') + 1)
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  return {
    async ask(
      message: Readonly<Record<string, unknown>> & { readonly id?: unknown }
    ): Promise<ReadonlyArray<Record<string, unknown>>> {
      child.stdin.write(`${JSON.stringify(message)}\n`)
      while (findJsonRpcResponse(received(), message.id as number) === undefined) {
        const chunk = await reader.read()
        if (chunk.done) throw new Error(`the session ended before answering ${String(message.id)}`)
        text += decoder.decode(chunk.value, { stream: true })
      }
      return received()
    },
    async close(): Promise<void> {
      await child.stdin.end()
      await child.exited
    },
  }
}

/** `config`, declaring the files at `paths` as assets of the app. */
const declaringAssets = (config: string, paths: readonly string[]): string =>
  [
    config.trimEnd(),
    'assets:',
    ...paths.map((path) => `  - { path: ${path}, kind: text }`),
    '',
  ].join('\n')

/** The bookings, written in the root file rather than in a partial. */
const ROOMS_TABLE = `  - id: 1
    name: bookings
    fields:
      - { id: 1, name: client, type: single-line-text, required: true }
      - { id: 2, name: room, type: single-line-text }
`

/** The welcome email's text, wherever a spec keeps it. */
const WELCOME_TEXT = 'Your booking is confirmed.\n'

/** Files of a hidden folder and of the data directory, a link to each, and what a refusal names. */
const HELD_ASSETS = [
  { at: '.notes/welcome.txt', names: '.notes' },
  { at: 'texts/.Drafts/welcome.txt', names: '.Drafts' },
  { at: 'storage/exports/welcome.txt', names: 'storage' },
  { at: 'texts/notes-link/welcome.txt', names: '.notes' },
  { at: 'texts/storage-link/welcome.txt', names: 'storage' },
] as const

/** The data directory of the asset specs, an ordinary-looking folder of the project. */
const STORAGE_ENV = (project: string) => ({ SOVRIUM_DATA_DIR: join(project, 'storage') })

/** The studio's project with a welcome text in an ordinary folder and in each held place. */
async function makeProjectWithTexts(): Promise<string> {
  const project = await realpath(await makeProject())
  await layFiles(project, {
    'texts/welcome.txt': WELCOME_TEXT,
    '.notes/welcome.txt': WELCOME_TEXT,
    'texts/.Drafts/welcome.txt': WELCOME_TEXT,
    'storage/exports/welcome.txt': WELCOME_TEXT,
  })
  await symlink(join(project, '.notes'), join(project, 'texts', 'notes-link'))
  await symlink(join(project, 'storage', 'exports'), join(project, 'texts', 'storage-link'))
  return project
}

/**
 * An asset is written from a tool only when its file is an ordinary one: an
 * entry added or changed whose file is in a hidden
 * folder or the data directory is refused, links followed. An app that already
 * declares one takes every other edit, by file and by operation.
 */
const expectHeldAssetsNotWritten = async (): Promise<void> => {
  // GIVEN: A project whose ordinary, hidden and data folders each hold a text,
  //        and links to the last two
  const project = await makeProjectWithTexts()
  const env = STORAGE_ENV(project)
  const configPath = join(project, 'app.yaml')
  try {
    // WHEN: The AI declares each as an asset of the app, then the ordinary one
    const ordinary = declaringAssets(APP_YAML, ['texts/welcome.txt'])
    const added = await writeSession(
      project,
      [
        ...HELD_ASSETS.map(({ at }, index) =>
          writeCall(10 + index, 'app.yaml', declaringAssets(APP_YAML, [at]), sha256Of(APP_YAML))
        ),
        writeCall(40, 'app.yaml', ordinary, sha256Of(APP_YAML)),
      ],
      env
    )

    // THEN: Only the ordinary one is written; each other answer names the asset
    //       and its place, and says to copy the file
    for (const [index, { at, names }] of HELD_ASSETS.entries()) {
      const said = refusalMessage(added, 10 + index)
      expect(said, at).toContain(`the asset ${at} is inside ${names}`)
      expect(said, at).toContain('Copy the file to an ordinary folder')
    }
    expect(toolPayload(added, 40).sha256).toBe(sha256Of(ordinary))

    // GIVEN: An app whose person declared a hidden one by hand
    const byHand = declaringAssets(APP_YAML, ['.notes/welcome.txt'])
    const threeRooms = byHand.replace('two-room', 'three-room')
    await writeFile(configPath, byHand, 'utf-8')

    // WHEN: The AI changes the description, then moves that entry to the data
    //       directory
    const kept = await writeSession(
      project,
      [
        writeCall(10, 'app.yaml', threeRooms, sha256Of(byHand)),
        writeCall(
          20,
          'app.yaml',
          threeRooms.replace('.notes/welcome.txt', 'storage/exports/welcome.txt'),
          sha256Of(threeRooms)
        ),
      ],
      env
    )

    // THEN: The changed entry is refused, and the other edit is written
    expect(toolPayload(kept, 10).sha256).toBe(sha256Of(threeRooms))
    expect(refusalMessage(kept, 20)).toContain('storage/exports/welcome.txt is inside storage')
    expect(await readUtf8(configPath)).toBe(threeRooms)

    // GIVEN: The same app, its bookings written in the root file
    const inOneFile = threeRooms.replace('  - $ref: ./config/tables/bookings.yaml\n', ROOMS_TABLE)
    await writeFile(configPath, inOneFile, 'utf-8')

    // WHEN: An operation adds a detail to them
    const detailed = await writeSession(
      project,
      [callTool(30, 'add_field', { entity: 'bookings', name: 'Notes', kind: 'long-text' })],
      env
    )

    // THEN: It is done, and the hand-written entry is still there
    expect(toolPayload(detailed, 30).status).toBe('done')
    expect(await readUtf8(configPath)).toMatch(/name: notes[\s\S]*\.notes\/welcome\.txt/)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

/** The model that adds a detail to the clients, so that a checkpoint is made first. */
const ADD_CLIENT_CITY = [
  {
    kind: 'tool_calls' as const,
    calls: [
      {
        name: 'sovrium_add_field',
        arguments: { entity: 'Clients', name: 'City', kind: 'text' },
      },
    ],
  },
  { kind: 'text' as const, content: 'Your clients now have a city.' },
]

const DESKTOP_MODEL = 'ministral-3:8b'
const DESKTOP_TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'

/** An app that names a file, and the same app once the person has taken that out by hand. */
type Naming = {
  readonly file: string
  readonly added: (config: string) => string
  readonly takenOut: (config: string) => string
}

const asAnAsset = (file: string): Naming => ({
  file,
  added: (config) => declaringAssets(config, [file]),
  takenOut: (config) => config.replace(/^assets:\n(?: .*\n?)+/m, ''),
})

/**
 * In the desktop chat: a checkpoint is made while the app names a file, the
 * person takes that out by hand, then goes back.
 * Going back asks first: the person says yes.
 */
const goBackToAnAppNaming = async (
  naming: Naming
): Promise<{
  readonly checkpoint: string
  readonly before: string
  readonly after: string
  readonly said: string
}> => {
  const studio = await makeDesktopStudio()
  const fake = await startFakeLlmServer({
    script: ADD_CLIENT_CITY,
    ollama: { installed: [{ name: DESKTOP_MODEL }] },
  })
  await layFiles(studio.folder, { [naming.file]: WELCOME_TEXT })
  const checkpoint = naming.added(await studioConfigText(studio))
  await writeFile(join(studio.folder, 'app.yaml'), checkpoint, 'utf-8')
  const builder = startBuilder(studio)
  try {
    await helloAndReady(builder, studio)
    builder.send({
      type: 'provider',
      provider: { kind: 'ollama', baseUrl: fake.ollamaUrl, model: DESKTOP_MODEL },
    })
    builder.send({ type: 'message', id: DESKTOP_TURN, text: 'Add a city to my clients' })
    await builder.waitFor('the end of the request', isType('done'))
    const changed = await studioConfigText(studio)
    const before = naming.takenOut(changed)
    expect(before, 'the file is still named').not.toContain(naming.file)
    await writeFile(join(studio.folder, 'app.yaml'), before, 'utf-8')

    builder.send({ type: 'read', id: randomUUID(), what: 'history' })
    const history = await builder.waitFor('the history', isType('history'))
    const entry = (history.entries as ReadonlyArray<Readonly<Record<string, unknown>>>).find(
      ({ canGoBack }) => canGoBack === true
    )
    expect(entry, 'no checkpoint before the request').toBeDefined()
    builder.send({ type: 'restore', checkpointId: entry?.id })
    const answered = (frame: Readonly<Record<string, unknown>>): boolean =>
      isType('error')(frame) || isType('confirm')(frame)
    const card = await builder.waitFor('the answer to going back', answered)
    if (card.type === 'confirm') {
      builder.send({
        type: 'consent',
        planId: card.planId,
        planHash: card.planHash,
        token: randomBytes(32).toString('hex'),
      })
    }
    await expect
      .poll(
        async () =>
          builder.frames().some(isType('error')) || (await studioConfigText(studio)) !== before,
        { timeout: 15_000 }
      )
      .toBe(true)
    const error = builder.frames().find(isType('error'))
    return {
      checkpoint,
      before,
      after: await studioConfigText(studio),
      said: String(error?.text ?? ''),
    }
  } finally {
    await builder.close()
    await fake.close()
    await rm(studio.root, { recursive: true, force: true })
  }
}

/** Going back in the desktop chat brings back an ordinary file, and no hidden one. */
const expectGoingBackBringsNoHiddenFile = async (): Promise<void> => {
  // GIVEN: A version of the app that declared a text of a hidden folder as an asset,
  //        taken out by the person since
  // WHEN: They go back to it
  const hidden = await goBackToAnAppNaming(asAnAsset('.notes/welcome.txt'))

  // THEN: Going back is refused and nothing is written
  expect(hidden.said).toContain('Going back was refused. Nothing was written.')
  expect(hidden.after).toBe(hidden.before)

  // CONTROL: The same walk with a text of an ordinary folder goes back
  const ordinary = await goBackToAnAppNaming(asAnAsset('texts/welcome.txt'))
  expect(ordinary.said).toBe('')
  expect(ordinary.after).toBe(ordinary.checkpoint)
}

test.describe('US-CLI-COMMANDS-MCP-CONFIG-WRITE-PLACES: where a config write may put a file', () => {
  test(
    'CLI-MCP-WRITE-051: a write that would put a second root config beside the current one is refused naming the current root, and a partial of the same name in a subfolder is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's project, its root config called `app.yml` in one copy
      //        and `app.yaml` in the other
      for (const { root: rootFile, others } of [
        { root: 'app.yml', others: ['app.yaml', 'App.YAML'] },
        { root: 'app.yaml', others: ['app.yml', 'App.YML'] },
      ]) {
        const project = await makeProject()
        try {
          await rm(join(project, 'app.yaml'))
          await writeFile(join(project, rootFile), APP_YAML, 'utf-8')
          // The name in capitals is the same name only where the volume ignores case
          const names = (await ignoresLetterCase(project)) ? others : others.slice(0, 1)
          const threeRooms = APP_YAML.replace('two-room', 'three-room')

          // WHEN: The AI writes the app under each other root name
          const session = await writeSession(project, [
            ...names.map((name, index) => writeCall(10 + index, name, threeRooms, sha256Of(''))),
            // CONTROL: a partial of the same name, in a subfolder, is written
            writeCall(20, join('config', 'tables', others[0]!), BOOKINGS_YAML, sha256Of('')),
          ])

          // THEN: Each is refused, naming the file the app is read from, and the
          //       project folder still holds that one root file
          for (const [index, name] of names.entries()) {
            const message = refusalMessage(session, 10 + index)
            expect(message, `${name} beside ${rootFile}`).toContain(rootFile)
          }
          expect(await rootsIn(project)).toEqual([rootFile])
          expect(await readUtf8(join(project, rootFile))).toBe(APP_YAML)
          expect(toolPayload(session, 20).sha256).toBe(sha256Of(BOOKINGS_YAML))

          // WHEN: The AI writes the current root, reading its table from that partial
          const pointed = APP_YAML.replace('tables/bookings.yaml', `tables/${others[0]!}`)
          const rootSession = await writeSession(project, [
            writeCall(3, rootFile, pointed, sha256Of(APP_YAML)),
          ])

          // THEN: It is written
          expect(toolPayload(rootSession, 3).sha256).toBe(sha256Of(pointed))
          expect(await readUtf8(join(project, rootFile))).toBe(pointed)
        } finally {
          await rm(project, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    'CLI-MCP-WRITE-052: a config that points at a protected location inside a shared folder is refused naming that location, and the answer repeats nothing the file holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio app of a monorepo, listing the brand kit. The kit is a
      //        folder people work in: it holds an AI's notes, a version-control
      //        file and runtime data beside the brand's own texts.
      const { appDir, cleanup } = await makeSharedStudio()
      const configPath = join(appDir, 'app.yaml')
      const appYaml = studioReadingTheKit()
      try {
        // WHEN: The AI writes a root reading its description from each of them
        const session = await writeSession(
          appDir,
          KIT_PROTECTED_FILES.map(({ at }, index) =>
            writeCall(10 + index, 'app.yaml', studioDescribedBy(at), sha256Of(appYaml))
          )
        )

        // THEN: Each is refused, naming the protected location, says nothing of what
        //       the file holds, and leaves the root as it was
        for (const [index, { at, names }] of KIT_PROTECTED_FILES.entries()) {
          expectRefusedInSilence(session, 10 + index, { names, what: at })
        }
        expect(await readUtf8(configPath)).toBe(appYaml)

        // WHEN: The AI reads the description from an ordinary file of the kit
        const ordinary = await writeSession(appDir, [
          writeCall(3, 'app.yaml', studioDescribedBy('about.yaml'), sha256Of(appYaml)),
        ])

        // THEN: It is written
        expect(toolPayload(ordinary, 3).sha256).toBe(sha256Of(studioDescribedBy('about.yaml')))
        expect(await readUtf8(configPath)).toBe(studioDescribedBy('about.yaml'))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MCP-WRITE-053: a hidden file, or a file in a hidden folder at any depth, is refused naming the location for a write, a read and a $ref, and the answer repeats nothing it holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio's project, which also holds the files other programs
      //        keep there, each in a hidden place, some deep under a subfolder
      const project = await makeProject()
      const versions = await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-data-'))
      const hidden = Object.fromEntries(HIDDEN_FILES.map(({ at }) => [at, HIDDEN_TEXT]))
      const clients =
        'name: clients\nfields:\n  - { id: 1, name: company, type: single-line-text }\n'
      try {
        await layFiles(project, hidden)

        // WHEN: The AI writes each, reads each, and points the app at each
        const session = await writeSession(project, [
          ...HIDDEN_FILES.flatMap(({ at }, index) => [
            writeCall(10 + index, at, '"Label rates, 2027"\n', sha256Of(HIDDEN_TEXT)),
            callTool(20 + index, 'config_read_file', { path: at }),
            writeCall(30 + index, 'app.yaml', appDescribedBy(`./${at}`), sha256Of(APP_YAML)),
          ]),
          // CONTROL: ordinary partials beside them are written and read
          writeCall(40, 'apps/crm/tables/clients.yaml', clients, sha256Of('')),
          callTool(41, 'config_read_file', { path: 'config/tables/bookings.yaml' }),
        ])

        // THEN: Each is refused, naming the hidden place and nothing the file
        //       holds, and every file keeps its bytes
        for (const [index, { at, names }] of HIDDEN_FILES.entries()) {
          expectRefusedInSilence(session, 10 + index, { names, what: `writing ${at}` })
          expectRefusedInSilence(session, 20 + index, { names, what: `reading ${at}` })
          expectRefusedInSilence(session, 30 + index, { names, what: `a $ref to ${at}` })
          expect(await readUtf8(join(project, at)), at).toBe(HIDDEN_TEXT)
        }
        expect(await readUtf8(join(project, 'app.yaml'))).toBe(APP_YAML)
        expect(toolPayload(session, 40).sha256).toBe(sha256Of(clients))
        expect(toolPayload(session, 41).content).toBe(BOOKINGS_YAML)

        // GIVEN: The person wrote such a $ref by hand
        const byHand = appDescribedBy('./.mcp.json')
        await writeFile(join(project, 'app.yaml'), byHand, 'utf-8')

        // WHEN: The AI takes it out
        const repaired = await writeSession(project, [
          writeCall(3, 'app.yaml', APP_YAML, sha256Of(byHand)),
        ])

        // THEN: The server serves the app under its name, and the write is accepted
        expect(toolPayload(repaired, 3).sha256).toBe(sha256Of(APP_YAML))
      } finally {
        await rm(project, { recursive: true, force: true })
        await rm(versions, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-054: a hidden place inside a shared folder is refused too, and a project or a shared folder that itself sits under a hidden folder works as any other',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The studio app and the brand kit it lists, both kept under a hidden
      //        folder of the person's computer
      const base = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-hidden-')))
      const appDir = join(base, '.workspaces', 'apps', 'studio')
      const appYaml = studioReadingTheKit()
      const described = studioDescribedBy('texts/about.yaml')
      try {
        await layFiles(join(base, '.workspaces'), {
          'apps/studio/app.yaml': appYaml,
          'brand-kit/design.yaml': KIT_DESIGN,
          'brand-kit/texts/about.yaml': 'Studio Nord, since 2009\n',
          'brand-kit/texts/.drafts/about.yaml': HIDDEN_TEXT,
        })

        // WHEN: The AI reads the description from the kit, once from a hidden
        //       folder of the kit and once from an ordinary one
        const session = await writeSession(appDir, [
          writeCall(
            10,
            'app.yaml',
            studioDescribedBy('texts/.drafts/about.yaml'),
            sha256Of(appYaml)
          ),
          writeCall(20, 'app.yaml', described, sha256Of(appYaml)),
          callTool(30, 'config_read_file', { path: 'app.yaml' }),
        ])

        // THEN: The first is refused, naming the hidden folder of the kit, and says
        //       nothing of what the file holds
        expectRefusedInSilence(session, 10, { names: '.drafts', what: 'a hidden draft' })

        // AND: The hidden folder above them both is no reason to refuse
        expect(toolPayload(session, 20).sha256).toBe(sha256Of(described))
        expect(toolPayload(session, 30).content).toBe(described)
      } finally {
        await rm(base, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-055: the name the tools are served under is never read from a protected place, and is still read from an ordinary file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const project = await makeProject()
      const places = ['.claude/label.yaml', 'apps/crm/.notes/label.yaml'] as const
      try {
        await layFiles(project, {
          ...Object.fromEntries(places.map((at) => [at, 'reception-ledger\n'])),
          'config/label.yaml': 'front-desk\n',
        })
        for (const at of places) {
          // GIVEN: A root whose own name is read from a protected place
          await writeFile(join(project, 'app.yaml'), appNamedBy(`./${at}`), 'utf-8')

          // WHEN: A client lists the tools of that project
          const served = await servedTools(project)

          // THEN: They are served under the fallback name, and nothing the server
          //       says repeats what the file holds
          expect(served.names, at).toContain('sovrium_config_read')
          expect(served.said, at).not.toContain('reception-ledger')
        }

        // CONTROL: a name read from an ordinary partial names the tools
        await writeFile(join(project, 'app.yaml'), appNamedBy('./config/label.yaml'), 'utf-8')
        expect((await servedTools(project)).names).toContain('front-desk_config_read')
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-056: a second root config is refused beside the root of an app kept in a subfolder of the project, and beside a root renamed since the session began',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const monorepo = await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-above-'))
      const project = await makeProject()
      const threeRooms = APP_YAML.replace('two-room', 'three-room')
      try {
        // GIVEN: A project folder above the app, whose root config is named to the server
        await layFiles(monorepo, {
          'apps/studio/app.yaml': APP_YAML,
          'apps/studio/config/tables/bookings.yaml': BOOKINGS_YAML,
        })

        // WHEN: The AI writes `app.yml` beside that root
        const session = await writeSession(
          monorepo,
          [
            writeCall(10, 'apps/studio/app.yml', threeRooms, sha256Of('')),
            // CONTROL: a partial of that name, then the root itself, are written
            writeCall(20, 'apps/studio/config/tables/app.yml', BOOKINGS_YAML, sha256Of('')),
            writeCall(21, 'apps/studio/app.yaml', threeRooms, sha256Of(APP_YAML)),
          ],
          { SOVRIUM_CONFIG_FILE: 'apps/studio/app.yaml' }
        )

        // THEN: It is refused naming the current root, and the app keeps one root
        expect(refusalMessage(session, 10)).toContain('app.yaml')
        expect(await rootsIn(join(monorepo, 'apps', 'studio'))).toEqual(['app.yaml'])
        expect(toolPayload(session, 20).sha256).toBe(sha256Of(BOOKINGS_YAML))
        expect(toolPayload(session, 21).sha256).toBe(sha256Of(threeRooms))

        // GIVEN: A session on the studio's project, whose root the person renames
        const open = openSession(project)
        try {
          await open.ask(legacyInitializeRequest(1))
          const before = await open.ask(callTool(2, 'config_read_file', { path: 'app.yaml' }))
          expect(toolPayload(before, 2).sha256).toBe(sha256Of(APP_YAML))
          await rename(join(project, 'app.yaml'), join(project, 'app.yml'))

          // WHEN: The AI writes the app under the name it had
          const after = await open.ask(writeCall(3, 'app.yaml', threeRooms, sha256Of('')))

          // THEN: It is refused naming the root of today, and that one stands alone
          expect(refusalMessage(after, 3)).toContain('app.yml')
          expect(await rootsIn(project)).toEqual(['app.yml'])
          expect(await readUtf8(join(project, 'app.yml'))).toBe(APP_YAML)
        } finally {
          await open.close()
        }
      } finally {
        await rm(monorepo, { recursive: true, force: true })
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MCP-WRITE-057: an asset added or changed whose file is in a hidden folder or the data directory is refused naming the place, links included, and an app that already declares one takes every other edit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose ordinary, hidden and data folders each hold a text
      // WHEN: The AI declares each as an asset, then edits an app that already
      //       declares a hidden one
      // THEN: Only the ordinary asset and the unrelated edits are written
      await expectHeldAssetsNotWritten()
    }
  )

  test(
    'CLI-MCP-WRITE-058: going back in the desktop chat to a version that declares an asset of a hidden folder, taken out since, is refused and writes nothing, and one of an ordinary folder is brought back',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A checkpoint whose app names a file the person took out since
      // WHEN: The person goes back to it
      // THEN: It is refused for a hidden folder, and done for an ordinary one
      await expectGoingBackBringsNoHiddenFile()
    }
  )

  test(
    'CLI-MCP-WRITE-PLACES-REGRESSION: one root config per app, and no hidden place in the project or a shared folder',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const project = await makeProject()
      const { appDir, cleanup } = await makeSharedStudio()
      const versions = await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-data-'))
      const above = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-mcp-places-above-')))
      try {
        await test.step('CLI-MCP-WRITE-051: a second root config is refused naming the current one', async () => {
          // GIVEN: The studio's project, read from `app.yaml`
          const partial = join('config', 'tables', 'app.yml')
          const pointed = APP_YAML.replace('tables/bookings.yaml', 'tables/app.yml')

          // WHEN: The AI writes `app.yml` beside it, then a partial of that name
          const messages = await writeSession(project, [
            writeCall(10, 'app.yml', APP_YAML, sha256Of('')),
            writeCall(20, partial, BOOKINGS_YAML, sha256Of('')),
          ])

          // THEN: The first is refused, the second written, and the root still takes a write
          expect(refusalMessage(messages, 10)).toContain('app.yaml')
          expect(await readdir(project)).not.toContain('app.yml')
          expect(toolPayload(messages, 20).sha256).toBe(sha256Of(BOOKINGS_YAML))
          const root = await writeSession(project, [
            writeCall(3, 'app.yaml', pointed, sha256Of(APP_YAML)),
          ])
          expect(toolPayload(root, 3).sha256).toBe(sha256Of(pointed))
        })

        await test.step('CLI-MCP-WRITE-052: a protected location inside a shared folder is refused in silence', async () => {
          // GIVEN: The studio app listing a brand kit that holds protected files
          const appYaml = studioReadingTheKit()

          // WHEN: The AI reads the description from each of them
          const messages = await writeSession(
            appDir,
            KIT_PROTECTED_FILES.map(({ at }, index) =>
              writeCall(10 + index, 'app.yaml', studioDescribedBy(at), sha256Of(appYaml))
            )
          )

          // THEN: Each is refused naming its location; an ordinary file is accepted
          for (const [index, { at, names }] of KIT_PROTECTED_FILES.entries()) {
            expectRefusedInSilence(messages, 10 + index, { names, what: at })
          }
          const ordinary = await writeSession(appDir, [
            writeCall(3, 'app.yaml', studioDescribedBy('about.yaml'), sha256Of(appYaml)),
          ])
          expect(toolPayload(ordinary, 3).sha256).toBe(sha256Of(studioDescribedBy('about.yaml')))
        })

        await test.step('CLI-MCP-WRITE-053: a hidden place at any depth is refused in silence for a write, a read and a $ref', async () => {
          // GIVEN: The studio's project, which also holds other programs' hidden files
          await writeFile(join(project, 'app.yaml'), APP_YAML, 'utf-8')
          await layFiles(
            project,
            Object.fromEntries(HIDDEN_FILES.map(({ at }) => [at, HIDDEN_TEXT]))
          )

          // WHEN: The AI writes each, reads each, and points the app at each
          const messages = await writeSession(project, [
            ...HIDDEN_FILES.flatMap(({ at }, index) => [
              writeCall(10 + index, at, '"Label rates, 2027"\n', sha256Of(HIDDEN_TEXT)),
              callTool(20 + index, 'config_read_file', { path: at }),
              writeCall(30 + index, 'app.yaml', appDescribedBy(`./${at}`), sha256Of(APP_YAML)),
            ]),
            callTool(41, 'config_read_file', { path: 'config/tables/bookings.yaml' }),
          ])

          // THEN: Each is refused naming the hidden place; an ordinary partial is read
          for (const [index, { at, names }] of HIDDEN_FILES.entries()) {
            expectRefusedInSilence(messages, 10 + index, { names, what: `writing ${at}` })
            expectRefusedInSilence(messages, 20 + index, { names, what: `reading ${at}` })
            expectRefusedInSilence(messages, 30 + index, { names, what: `a $ref to ${at}` })
            expect(await readUtf8(join(project, at)), at).toBe(HIDDEN_TEXT)
          }
          expect(toolPayload(messages, 41).content).toBe(BOOKINGS_YAML)

          // WHEN: The AI takes out such a $ref the person wrote by hand
          const byHand = appDescribedBy('./.mcp.json')
          await writeFile(join(project, 'app.yaml'), byHand, 'utf-8')
          const repaired = await writeSession(project, [
            writeCall(3, 'app.yaml', APP_YAML, sha256Of(byHand)),
          ])

          // THEN: The write is accepted
          expect(toolPayload(repaired, 3).sha256).toBe(sha256Of(APP_YAML))
        })

        await test.step('CLI-MCP-WRITE-054: a hidden place of a shared folder is refused, a hidden folder above it is not', async () => {
          // GIVEN: The studio app and its brand kit, both under a hidden folder
          const hiddenApp = join(above, '.workspaces', 'apps', 'studio')
          const appYaml = studioReadingTheKit()
          const described = studioDescribedBy('texts/about.yaml')
          await layFiles(join(above, '.workspaces'), {
            'apps/studio/app.yaml': appYaml,
            'brand-kit/design.yaml': KIT_DESIGN,
            'brand-kit/texts/about.yaml': 'Studio Nord, since 2009\n',
            'brand-kit/texts/.drafts/about.yaml': HIDDEN_TEXT,
          })

          // WHEN: The AI reads the description from a hidden folder of the kit, then
          //       from an ordinary one
          const draft = studioDescribedBy('texts/.drafts/about.yaml')
          const messages = await writeSession(hiddenApp, [
            writeCall(10, 'app.yaml', draft, sha256Of(appYaml)),
            writeCall(20, 'app.yaml', described, sha256Of(appYaml)),
          ])

          // THEN: Only the first is refused, naming the hidden folder of the kit
          expectRefusedInSilence(messages, 10, { names: '.drafts', what: 'a hidden draft' })
          expect(toolPayload(messages, 20).sha256).toBe(sha256Of(described))
        })

        await test.step("CLI-MCP-WRITE-055: the tools' name is never read from a protected place", async () => {
          // GIVEN: A root whose own name is read from a protected place
          await layFiles(project, {
            'apps/crm/.notes/label.yaml': 'reception-ledger\n',
            'config/label.yaml': 'front-desk\n',
          })
          await writeFile(
            join(project, 'app.yaml'),
            appNamedBy('./apps/crm/.notes/label.yaml'),
            'utf-8'
          )

          // WHEN: A client lists the tools
          const served = await servedTools(project)

          // THEN: They carry the fallback name, and nothing said repeats the file
          expect(served.names).toContain('sovrium_config_read')
          expect(served.said).not.toContain('reception-ledger')

          // AND: A name read from an ordinary partial names them
          await writeFile(join(project, 'app.yaml'), appNamedBy('./config/label.yaml'), 'utf-8')
          expect((await servedTools(project)).names).toContain('front-desk_config_read')
        })

        await test.step('CLI-MCP-WRITE-056: a second root config is refused in the app folder, and beside a renamed root', async () => {
          // GIVEN: A project folder above the app, whose root config is named to the server
          await layFiles(above, {
            'apps/studio/app.yaml': APP_YAML,
            'apps/studio/config/tables/bookings.yaml': BOOKINGS_YAML,
          })

          // WHEN: The AI writes `app.yml` beside that root
          const messages = await writeSession(
            above,
            [writeCall(10, 'apps/studio/app.yml', APP_YAML, sha256Of(''))],
            { SOVRIUM_CONFIG_FILE: 'apps/studio/app.yaml' }
          )

          // THEN: It is refused naming the current root
          expect(refusalMessage(messages, 10)).toContain('app.yaml')
          expect(await rootsIn(join(above, 'apps', 'studio'))).toEqual(['app.yaml'])

          // GIVEN: A session on the studio's project, whose root the person renames
          await writeFile(join(project, 'app.yaml'), APP_YAML, 'utf-8')
          const open = openSession(project)
          try {
            await open.ask(legacyInitializeRequest(1))
            await rename(join(project, 'app.yaml'), join(project, 'app.yml'))

            // WHEN: The AI writes the app under the name it had
            const after = await open.ask(writeCall(3, 'app.yaml', APP_YAML, sha256Of('')))

            // THEN: It is refused naming the root of today
            expect(refusalMessage(after, 3)).toContain('app.yml')
            expect(await rootsIn(project)).toEqual(['app.yml'])
          } finally {
            await open.close()
          }
        })

        await test.step('CLI-MCP-WRITE-057: a hidden or stored asset is not written, and every other edit is', async () => {
          await expectHeldAssetsNotWritten()
        })

        await test.step('CLI-MCP-WRITE-058: going back in the desktop chat brings back no hidden file', async () => {
          await expectGoingBackBringsNoHiddenFile()
        })
      } finally {
        await rm(project, { recursive: true, force: true })
        await rm(versions, { recursive: true, force: true })
        await rm(above, { recursive: true, force: true })
        await cleanup()
      }
    }
  )
})
