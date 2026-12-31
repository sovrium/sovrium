/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Drive a child that speaks JSON lines, frame by frame: what the desktop shell
 * does with the builder (`sovrium assist`) and with the engine's keyed channel.
 *
 * `driveJsonLines(child, …)` attaches to a child some other code spawned (the
 * engine from `./computer-desktop` once it exposes its child, a server
 * fixture's process); `startJsonLinesChild` spawns one itself, with an env the
 * spec states and nothing inherited but `PATH` and `HOME`, the way the shell
 * starts its builder. Lines are cut by the same splitter as the computer
 * fixture (`createLineSplitter`), so a frame split across two pipe chunks
 * arrives whole and an oversize line is dropped whole.
 *
 * ```ts
 * import { test } from '@/specs/fixtures/json-lines-child'
 *
 * test('the builder says ready', async ({ startJsonLinesChild }) => {
 *   const builder = await startJsonLinesChild(['assist', '--apps', apps, '--app', id], {
 *     env: { SOVRIUM_INSTALL_METHOD: 'desktop' },
 *     maxLineBytes: 262_144,
 *   })
 *   builder.send({ v: 1, k: key, type: 'hello', locale: 'en', transcriptDir })
 *   const ready = await builder.waitFor('ready')
 *   expect(ready.frame.model).toBeTruthy()
 * })
 * ```
 *
 * Teardown kills each child it started by PID (SIGTERM, then SIGKILL).
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { test as base } from '@/specs/fixtures'
import { createLineSplitter } from './computer-desktop-core'
import {
  createFrameLog,
  encodeJsonLine,
  type Frame,
  type FrameMatch,
  type LoggedFrame,
  type WaitOptions,
} from './json-lines-core'
import { sovriumArgv, type ServerRuntime } from './spawn-sovrium'

export type { Frame, LoggedFrame } from './json-lines-core'

export interface JsonLinesChild {
  readonly pid: number
  /** Write one frame, refused over the channel's line limit. */
  readonly send: (frame: Frame) => void
  /** Write any text as a line, unchecked: protocol specs only. */
  readonly sendRaw: (line: string) => void
  /** Every frame so far, or those of one `type`. */
  readonly frames: (type?: string) => readonly LoggedFrame[]
  /** A mark for `waitFor(…, { after })`. */
  readonly count: () => number
  /** The first frame matching, already written or still to come. */
  readonly waitFor: (match: FrameMatch, options?: WaitOptions) => Promise<LoggedFrame>
  /** stdout lines that were not JSON objects. */
  readonly nonFrames: () => readonly string[]
  /** Sizes of the stdout lines dropped for their size. */
  readonly oversized: () => readonly number[]
  readonly stderr: () => string
  /** Close stdin, as the shell going away does; resolves with the exit code. */
  readonly closeStdin: (timeoutMs?: number) => Promise<number | null>
  /** Resolves with the exit code once the child is gone. */
  readonly exited: Promise<number | null>
  /** SIGTERM, then SIGKILL after `graceMs`, by PID. */
  readonly stop: (graceMs?: number) => Promise<number | null>
}

export interface DriveOptions {
  /** The channel's line limit (the engine's 65,536; the builder's 262,144). */
  readonly maxLineBytes: number
}

export const driveJsonLines = (child: ChildProcess, options: DriveOptions): JsonLinesChild => {
  if (child.stdin === null || child.stdout === null || child.pid === undefined) {
    throw new Error('driveJsonLines needs a child spawned with piped stdin and stdout')
  }
  const log = createFrameLog()
  const splitter = createLineSplitter(
    { onLine: log.line, onOversize: log.oversize },
    options.maxLineBytes
  )
  let stderrText = ''
  child.stdout.on('data', (chunk: Buffer) => splitter.push(chunk))
  child.stdout.on('end', () => splitter.end())
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrText += chunk.toString('utf8')
  })
  const exited = new Promise<number | null>((resolve) => {
    if (child.exitCode !== null) {
      resolve(child.exitCode)
      return
    }
    child.once('exit', (code) => resolve(code))
  })
  void exited.then((code) => log.close(`the child exited with ${code}`))

  const waitExit = (timeoutMs: number): Promise<number | null | 'timeout'> =>
    Promise.race([
      exited,
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs)),
    ])

  const stop = async (graceMs = 3000): Promise<number | null> => {
    if (child.exitCode !== null || child.signalCode !== null) return child.exitCode
    child.kill('SIGTERM')
    const first = await waitExit(graceMs)
    if (first !== 'timeout') return first
    child.kill('SIGKILL')
    return exited
  }

  return {
    pid: child.pid,
    send: (frame) => {
      child.stdin?.write(encodeJsonLine(frame, options.maxLineBytes))
    },
    sendRaw: (line) => {
      child.stdin?.write(line.endsWith('\n') ? line : `${line}\n`)
    },
    frames: log.frames,
    count: log.count,
    waitFor: log.waitFor,
    nonFrames: log.nonFrames,
    oversized: log.oversized,
    stderr: () => stderrText,
    closeStdin: async (timeoutMs = 5000) => {
      child.stdin?.end()
      const code = await waitExit(timeoutMs)
      return code === 'timeout' ? stop() : code
    },
    exited,
    stop,
  }
}

export interface StartJsonLinesChildOptions extends DriveOptions {
  /** The child's whole env, beside `PATH` and `HOME`. */
  readonly env?: Readonly<Record<string, string>>
  readonly cwd?: string
  /** Run this program instead of Sovrium (a stub builder, a stub engine). */
  readonly command?: string
  readonly runtime?: ServerRuntime
}

const spawnChild = (args: readonly string[], options: StartJsonLinesChildOptions): ChildProcess => {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    ...options.env,
  }
  const [command, argv] =
    options.command !== undefined
      ? [options.command, args]
      : sovriumArgv(args, { runtime: options.runtime })
  return spawn(command, [...argv], {
    cwd: options.cwd,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}

export const test = base.extend<{
  startJsonLinesChild: (
    args: readonly string[],
    options: StartJsonLinesChildOptions
  ) => Promise<JsonLinesChild>
}>({
  startJsonLinesChild: async ({}, use) => {
    const started: JsonLinesChild[] = []
    await use(async (args, options) => {
      const child = spawnChild(args, options)
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => resolve())
        child.once('error', reject)
      })
      const driven = driveJsonLines(child, options)
      started.push(driven)
      return driven
    })
    await Promise.all(started.map((child) => child.stop()))
  },
})
