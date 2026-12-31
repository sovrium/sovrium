/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { readAppText } from '@/specs/helpers/app-layout'

/**
 * The desktop's side of the builder channel, for specs that spawn the builder
 * (`sovrium assist --apps <list> --app <id>`) and speak its keyed JSON lines,
 * as the desktop app's native side does for one window.
 *
 * Contract: `src/domain/models/api/config/builder-channel.ts`. The same shape lives
 * inline in `specs/cli/commands/assist.spec.ts`; a frame needing no AI (a read, a
 * restore, a rename) is driven from here.
 */

export type Frame = Readonly<Record<string, unknown>>

/** The id of the app in the list file. */
export const STUDIO_APP_ID = 'atelier-lune'

/** The studio's identifier, which a rename never touches. */
export const STUDIO_NAME = 'atelier'

/** The name people read before any rename. */
export const STUDIO_DISPLAY_NAME = 'Atelier Lune'

const studioYaml = `# Atelier Lune: the clients of a two-person design studio.
name: ${STUDIO_NAME}
displayName: ${STUDIO_DISPLAY_NAME}
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
pages:
  - name: clients
    path: /clients
    components:
      - type: table
        dataSource:
          table: clients
        columns:
          - { field: company, label: Company }
`

export interface Studio {
  /** The scratch root: the app's folder, the list file, the transcript folder. */
  readonly root: string
  readonly folder: string
  readonly list: string
  /** Outside the app's folder, as the desktop app's own data folder is. */
  readonly transcriptDir: string
}

/** The studio's folder, its list file and a transcript folder outside it. */
export async function makeStudio(): Promise<Studio> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-builder-'))
  const folder = join(root, 'Atelier Lune')
  await mkdir(join(folder, 'public'), { recursive: true })
  await writeFile(join(folder, 'app.yaml'), studioYaml, 'utf-8')
  const list = join(root, 'apps.json')
  await writeFile(
    list,
    JSON.stringify(
      { version: 1, apps: [{ id: STUDIO_APP_ID, folder, name: STUDIO_DISPLAY_NAME }] },
      undefined,
      2
    ),
    'utf-8'
  )
  const transcriptDir = join(root, 'desktop-data', 'apps', STUDIO_APP_ID)
  await mkdir(transcriptDir, { recursive: true })
  return { root, folder, list, transcriptDir }
}

/** The studio's configuration, as text, whichever files it is kept in. */
export const studioConfigText = (studio: Studio): Promise<string> => readAppText(studio.folder)

/** The environment the builder starts with: the machine's, without any AI setting. */
export function builderEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (/^(AI_|OLLAMA_|OPENAI_|ANTHROPIC_|MISTRAL_|GOOGLE_)/.test(name)) continue
    env[name] = value
  }
  return { ...env, SOVRIUM_INSTALL_METHOD: 'desktop' }
}

export interface Builder {
  /** Every keyed frame read on stdout so far, parsed. */
  readonly frames: () => readonly Frame[]
  /** Write one frame, keyed with this spawn's key. */
  readonly send: (frame: Frame) => void
  /** The first frame after `from` (an index in `frames()`) matching `match`; rejects on exit. */
  readonly waitFor: (
    what: string,
    match: (frame: Frame) => boolean,
    options?: { readonly from?: number; readonly timeoutMs?: number }
  ) => Promise<Frame>
  /** Close stdin (the desktop going away) and wait for the exit. */
  readonly close: () => Promise<number | undefined>
  /** End it at once, wherever it is, as a computer that turns off does. */
  readonly kill: () => Promise<void>
}

/** Spawn the builder for the studio, as the desktop app does for one window. */
export function startBuilder(
  studio: Studio,
  verb: readonly string[] = ['assist', '--apps', studio.list, '--app', STUDIO_APP_ID]
): Builder {
  const key = randomBytes(32).toString('hex')
  const [command, args] = sovriumArgv([...verb])
  const child = Bun.spawn([command, ...args], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: builderEnv(),
  })
  const frames: Frame[] = []
  let errText = ''
  const waiters: Array<{ readonly check: () => void }> = []

  const onLine = (line: string): void => {
    try {
      const parsed = JSON.parse(line) as Frame
      if (parsed.k !== key) return
      frames.push(parsed)
      for (const waiter of [...waiters]) waiter.check()
    } catch {
      // A line that is not JSON is no frame.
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

  return {
    frames: () => [...frames],
    send: (frame) => {
      void child.stdin.write(`${JSON.stringify({ v: 1, k: key, ...frame })}\n`)
      void child.stdin.flush()
    },
    waitFor: (what, match, options = {}) => {
      const from = options.from ?? 0
      const timeoutMs = options.timeoutMs ?? 30_000
      const found = (): Frame | undefined => frames.slice(from).find(match)
      const already = found()
      if (already !== undefined) return Promise.resolve(already)
      return new Promise<Frame>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `waited for ${what}, none within ${String(timeoutMs)} ms; frames: ${JSON.stringify(frames.slice(from))}`
            )
          )
        }, timeoutMs)
        const waiter = {
          check: () => {
            const frame = found()
            if (frame === undefined) return
            clearTimeout(timer)
            waiters.splice(waiters.indexOf(waiter), 1)
            resolve(frame)
          },
        }
        waiters.push(waiter)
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
    kill: async () => {
      child.kill('SIGKILL')
      await child.exited
    },
  }
}

/** A frame of `type`. */
export const isType =
  (type: string) =>
  (frame: Frame): boolean =>
    frame.type === type

/** `hello`, then the `ready` that answers it. */
export async function helloAndReady(builder: Builder, studio: Studio): Promise<Frame> {
  builder.send({ type: 'hello', locale: 'en', transcriptDir: studio.transcriptDir })
  return builder.waitFor('ready', isType('ready'))
}

/** The scripted add of a due date to invoices: one call, then the summary. */
export const ADD_DUE_DATE = [
  {
    kind: 'tool_calls' as const,
    content: 'I will add a due date to each invoice.',
    calls: [
      {
        name: 'sovrium_add_field',
        arguments: { entity: 'Invoices', name: 'Due date', kind: 'date' },
      },
    ],
  },
  { kind: 'text' as const, content: 'Invoices now have a due date.' },
]

/** Go back to before the change `id`, saying yes to the card that asks first. */
export async function goBackWithYes(
  builder: Pick<Builder, 'frames' | 'send' | 'waitFor'>,
  id: unknown
): Promise<Frame> {
  const from = builder.frames().length
  builder.send({ type: 'restore', checkpointId: id })
  const card = await builder.waitFor('a card for going back', isType('confirm'), { from })
  builder.send({
    type: 'consent',
    planId: card.planId,
    planHash: card.planHash,
    token: randomBytes(32).toString('hex'),
  })
  return card
}
