/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect } from '@playwright/test'
import { Database } from 'bun:sqlite'
import { captureCliCommand, startCliInDirectory } from '@/specs/fixtures/cli'
import {
  startFakeLlmServer,
  type FakeLlmServer,
  type FakeLlmTurn,
} from '@/specs/fixtures/fake-llm-server'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { stopServer } from '@/specs/fixtures/server'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { readProject } from '@/specs/helpers/app-layout'
import {
  isType,
  startBuilder,
  STUDIO_APP_ID,
  type Builder,
  type Frame,
} from '@/specs/helpers/builder-process'

/**
 * AN APP ON DISK THAT EDIT OPERATIONS ARE MADE ON, AS A PERSON SEES IT.
 *
 * A project is a folder of files (one, or many joined by `$ref`), its own
 * database, and three ways to act on it: `runOp` (one operation, as an AI tool
 * calls it), `openWindow` (the desktop app's window, the only place a yes or
 * a "go back" can be given) and `whileRunning` (the app itself).
 */

/** The files of a project, by path inside its folder. `app.yaml` is the root file. */
export type ProjectFiles = Readonly<Record<string, string>> & { readonly 'app.yaml': string }

/** A project folder holding `files`. */
export async function makeProject(files: ProjectFiles | string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-op-'))
  const all = typeof files === 'string' ? { 'app.yaml': files } : files
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text, 'utf-8')
  }
  return root
}

/** The desktop app's own folder, beside the project: it outlives a window. */
const desktopFolderOf = (root: string): string => `${root}-desktop`

/** Run `use` on a project holding `files`, then remove its folder. */
export async function withProject(
  files: ProjectFiles | string,
  use: (root: string) => Promise<void>
): Promise<void> {
  const root = await makeProject(files)
  try {
    await use(root)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(desktopFolderOf(root), { recursive: true, force: true })
  }
}

export { readProject }

export interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly changed?: ReadonlyArray<Record<string, unknown>>
  readonly showMe?: string
  readonly losses?: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
}

const databaseEnv = (root: string): Record<string, string> => ({
  DATABASE_URL: `file:${join(root, '.sovrium', 'database.db')}`,
  SOVRIUM_DATA_DIR: join(root, '.sovrium'),
  AUTH_SECRET: 'atelier-lune-spec-secret-0001',
})

/** Make one operation as an AI tool does, and read its one result. */
export async function runOp(
  root: string,
  name: string,
  args: Record<string, unknown>
): Promise<OpResult> {
  const run = await captureCliCommand('op', [
    name,
    '--json',
    JSON.stringify(args),
    '--project',
    root,
  ])
  try {
    return JSON.parse(run.stdout.trim()) as OpResult
  } catch {
    throw new Error(
      `sovrium op ${name} did not print one JSON result.\nexit ${String(run.exitCode)}\n` +
        `stdout: ${run.stdout}\nstderr: ${run.stderr}`
    )
  }
}

/** Record `records` (each table's `records:` list) in the project's own database. */
export async function seedProject(
  root: string,
  records: Readonly<Record<string, string>>
): Promise<void> {
  await mkdir(join(root, 'seed'), { recursive: true })
  await mkdir(join(root, '.sovrium'), { recursive: true })
  for (const [table, rows] of Object.entries(records)) {
    await writeFile(join(root, 'seed', `${table}.yaml`), rows, 'utf-8')
  }
  const seeded = await captureCliCommand('seed', [join(root, 'app.yaml')], {
    env: databaseEnv(root),
  })
  expect(seeded.exitCode, `seeding failed: ${seeded.stderr}`).toBe(0)
  // Records are what the app now holds, not something a later start adds again.
  await rm(join(root, 'seed'), { recursive: true, force: true })
}

/** The rows of `sql`, read from the project's own database while the app is stopped. */
export function rowsOf(root: string, sql: string): readonly Record<string, unknown>[] {
  const database = new Database(join(root, '.sovrium', 'database.db'))
  try {
    return database.query(sql).all() as Record<string, unknown>[]
  } finally {
    database.close()
  }
}

/** Change the project's own database directly, while the app is stopped. */
export function changeRows(root: string, sql: string): void {
  const database = new Database(join(root, '.sovrium', 'database.db'))
  try {
    database.run(sql)
  } finally {
    database.close()
  }
}

/**
 * Run `use` while another program holds the project's database: it can be read,
 * and nothing can be written into it until `use` is over.
 */
export async function whileRecordsAreHeld(root: string, use: () => Promise<void>): Promise<void> {
  const database = new Database(join(root, '.sovrium', 'database.db'))
  try {
    database.run('BEGIN IMMEDIATE')
    await use()
    database.run('ROLLBACK')
  } finally {
    database.close()
  }
}

/** Start the app as its owner does, use it at its address, and stop it. */
export async function whileRunning(
  root: string,
  use: (url: string) => Promise<void> = async () => {},
  env: Record<string, string> = {}
): Promise<void> {
  const server = await startCliInDirectory(root, {
    env: { ...databaseEnv(root), ...env },
    timeoutMs: 45_000,
  })
  try {
    await use(server.url)
  } finally {
    await server.cleanup()
  }
}

/**
 * The app as the desktop app runs it beside the window: it takes each saved
 * change without a restart, and the window knows it runs from the lock it
 * leaves in the app's own folder.
 */
export async function whileRunningLive(
  root: string,
  use: (url: string) => Promise<void>,
  env: Record<string, string> = {}
): Promise<void> {
  const child = spawn(...sovriumArgv(['start', join(root, 'app.yaml'), '--watch']), {
    cwd: root,
    stdio: 'pipe',
    env: {
      ...childBaseEnv(),
      ...databaseEnv(root),
      SOVRIUM_LOCK_DIR: '',
      PORT: '0',
      APP_SCHEMA: '',
      APP_SCHEMA_FILE: '',
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
      ...env,
    } as Record<string, string>,
  })
  let output = ''
  child.stdout.on('data', (data: Buffer) => (output += data.toString()))
  child.stderr.on('data', (data: Buffer) => (output += data.toString()))
  const address = () => /http:\/\/localhost:\d+/.exec(output)?.[0]
  try {
    await expect.poll(address, { timeout: 45_000, message: 'the app does not start' }).toBeDefined()
    await use(address() ?? '')
  } finally {
    await stopServer(child)
  }
}

/** The app starts, on the records it holds. */
export const expectStarts = async (root: string, after: string): Promise<void> => {
  await expect(whileRunning(root), `the app does not start after ${after}`).resolves.toBeUndefined()
}

/** Run a scheduled automation once, on the records the app holds. */
export async function runAutomation(
  root: string,
  name: string,
  env: Record<string, string>
): Promise<void> {
  const input = join(root, 'run.json')
  await writeFile(input, JSON.stringify({ trigger: {} }), 'utf-8')
  const tested = await captureCliCommand(
    'automations',
    ['test', name, join(root, 'app.yaml'), '--input', input],
    { env: { ...databaseEnv(root), ...env }, timeout: 90_000 }
  )
  expect(tested.exitCode, `${tested.stdout}\n${tested.stderr}`).toBe(0)
}

/** A day as `YYYY-MM-DD`, `days` away from today (negative: in the past). */
export const dayFromToday = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

// ---------------------------------------------------------------------------
// The desktop app's window
// ---------------------------------------------------------------------------

const LOCAL_MODEL = 'ministral-3:8b'

/** What the person sees of one request: the card it asked, if any, and the change. */
export interface Asked {
  readonly card: Frame | undefined
  readonly change: Frame | undefined
}

export interface Window {
  readonly builder: Builder
  readonly fake: FakeLlmServer
  /** Send a request the model answers with one operation; stops at the card when one is asked. */
  readonly ask: (name: string, args: Record<string, unknown>, text?: string) => Promise<Asked>
  /** Send a request the model answers with these turns, one after the other; every frame until its end. */
  readonly play: (turns: readonly FakeLlmTurn[]) => Promise<readonly Frame[]>
  /** Send a request the model answers with these words alone. */
  readonly say: (content: string) => Promise<void>
  /** Say yes to `card`; the change a request makes, none for a yes to going back. */
  readonly yes: (card: Frame) => Promise<Frame | undefined>
  /**
   * Go back to before the `index`-th request (0: the first); the card or the refusal it
   * answers, none when it is simply done.
   */
  readonly goBack: (index: number) => Promise<Frame | undefined>
  /** The lines of History, newest first. */
  readonly lines: () => Promise<readonly Frame[]>
  readonly close: () => Promise<void>
}

/** The frame the window sends when the person says yes to `card`. */
export const yesTo = (card: Frame): Frame => ({
  type: 'consent',
  planId: card.planId,
  planHash: card.planHash,
  token: randomBytes(32).toString('hex'),
})

/** The card or the refusal among `frames`, when there is one. */
const answerOf = (frames: readonly Frame[]): Frame | undefined =>
  frames.find((frame) => frame.type === 'confirm' || frame.type === 'error')

/**
 * Open the desktop app's window on the project. The model is scripted: it makes
 * the one operation of each `ask`, then says it is done.
 */
export async function openWindow(root: string, locale: 'en' | 'fr' = 'en'): Promise<Window> {
  const outside = desktopFolderOf(root)
  const transcriptDir = join(outside, 'apps', STUDIO_APP_ID)
  await mkdir(transcriptDir, { recursive: true })
  const list = join(outside, 'apps.json')
  await writeFile(
    list,
    JSON.stringify({ version: 1, apps: [{ id: STUDIO_APP_ID, folder: root, name: 'Atelier' }] })
  )
  const next: { turns: readonly FakeLlmTurn[] } = { turns: [] }
  const fake = await startFakeLlmServer({
    script: () => {
      const [turn, ...later] = next.turns
      next.turns = later
      return turn ?? { kind: 'text', content: 'It is done.' }
    },
    ollama: { installed: [{ name: LOCAL_MODEL }] },
  })
  const builder = startBuilder({ root: outside, folder: root, list, transcriptDir })
  builder.send({ type: 'hello', locale, transcriptDir })
  await builder.waitFor('ready', isType('ready'))
  builder.send({
    type: 'provider',
    provider: { kind: 'ollama', baseUrl: fake.ollamaUrl, model: LOCAL_MODEL },
  })

  const send = (
    turns: readonly FakeLlmTurn[],
    text = 'Please make this change to my app'
  ): { readonly from: number; readonly id: string } => {
    next.turns = turns
    const from = builder.frames().length
    const id = randomUUID()
    builder.send({ type: 'message', id, text })
    return { from, id }
  }
  /** Every frame the window sent since `from`, once what it was asked is over. */
  const settled = async (from: number): Promise<readonly Frame[]> => {
    // The conversation is read in turn, after what was asked before it.
    builder.send({ type: 'read', id: randomUUID(), what: 'conversation' })
    await builder.waitFor('the end of what was asked', isType('conversation'), { from })
    return builder.frames().slice(from)
  }
  const lines = async (): Promise<readonly Frame[]> => {
    const from = builder.frames().length
    builder.send({ type: 'read', id: randomUUID(), what: 'history' })
    const history = await builder.waitFor('the history', isType('history'), { from })
    return history.entries as ReadonlyArray<Frame>
  }
  const since = (from: number, type: string): Frame | undefined =>
    builder.frames().slice(from).find(isType(type))

  return {
    builder,
    fake,
    ask: async (name, args, text) => {
      const { from, id } = send(
        [{ kind: 'tool_calls', calls: [{ name: `sovrium_${name}`, arguments: args }] }],
        text
      )
      await builder.waitFor(
        'a card or the end of the request',
        (frame) => frame.type === 'confirm' || (frame.type === 'done' && frame.turnId === id),
        { from }
      )
      return { card: since(from, 'confirm'), change: since(from, 'change') }
    },
    play: async (turns) => {
      const { from, id } = send(turns)
      await builder.waitFor(
        'the end of the request',
        (frame) => frame.type === 'done' && frame.turnId === id,
        { from }
      )
      return builder.frames().slice(from)
    },
    say: async (content) => {
      const { from, id } = send([{ kind: 'text', content }])
      await builder.waitFor(
        'the end of the request',
        (frame) => frame.type === 'done' && frame.turnId === id,
        { from }
      )
    },
    yes: async (card) => {
      const from = builder.frames().length
      builder.send(yesTo(card))
      if (card.turnId === undefined) await settled(from)
      else await builder.waitFor('the end of the request', isType('done'), { from })
      const change = since(from, 'change')
      if (card.turnId !== undefined && change === undefined) {
        throw new Error(
          `the person said yes and nothing changed: ${JSON.stringify(builder.frames().slice(from))}`
        )
      }
      return change
    },
    lines: () => lines(),
    goBack: async (index) => {
      const checkpoints = (await lines())
        .filter((entry) => entry.canGoBack === true)
        .toSorted((a, b) => String(a.at).localeCompare(String(b.at)))
      expect(checkpoints[index], `no change ${String(index)} to go back on`).toBeDefined()
      const from = builder.frames().length
      builder.send({ type: 'restore', checkpointId: checkpoints[index]?.id })
      return answerOf(await settled(from))
    },
    close: async () => {
      await builder.close()
      await fake.close()
    },
  }
}

/** Run `use` in a window on the project, then close it. */
export async function inWindow(
  root: string,
  use: (window: Window) => Promise<void>,
  locale: 'en' | 'fr' = 'en'
): Promise<void> {
  const window = await openWindow(root, locale)
  try {
    await use(window)
  } finally {
    await window.close()
  }
}
