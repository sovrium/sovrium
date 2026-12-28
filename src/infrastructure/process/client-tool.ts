/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Running the PostgreSQL client programs, `pg_dump` and `psql`. */

import { open, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PRIVATE_FILE_MODE } from '@/infrastructure/filesystem/private-modes'
import { makeEmptyFolder } from '@/infrastructure/process/empty-folder'
import { programToStart, startedEnvironment } from '@/infrastructure/process/started-program'

/** One run of a client tool. */
export interface ClientToolCall {
  /** The tool by its name, found by `programToStart`, then its arguments. */
  readonly argv: readonly [tool: string, ...args: readonly string[]]
  /** The folder of the project it works for: no tool of its own is started. */
  readonly project: string
  /** The settings the call itself gives it, such as `PGPASSWORD`. */
  readonly own?: Readonly<Record<string, string | undefined>>
}

/** How much of a script is handed over at a time. */
const CHUNK_BYTES = 64 * 1024

/** How long a tool told to stop has before it is ended. */
const STOP_GRACE_MS = 10_000

/** How long what a tool printed is still read once it is gone. */
const LAST_WORDS_MS = 2000

/**
 * Hand `script` over through a pipe, a piece at a time, for as long as this
 * process and the tool are both there: never as a file, which the tool could go
 * on reading alone. A tool that has gone, or is told to stop, takes no more.
 */
const feed = async (
  stdin: Bun.FileSink,
  script: Uint8Array,
  signal: AbortSignal
): Promise<void> => {
  try {
    for (let from = 0; from < script.length && !signal.aborted; from += CHUNK_BYTES) {
      // Waited for: once the tool reads no more, it is this call that fails on Linux.
      await stdin.write(script.subarray(from, from + CHUNK_BYTES))
      await stdin.flush()
    }
    await stdin.end()
  } catch {
    // Its own exit, and what it printed, say why it reads no more.
  }
}

/** Read `stream` as it comes: what has arrived so far, and the wait for its end. */
const collect = (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader()
  let chunks: readonly Uint8Array[] = []
  const read = async (): Promise<void> => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      chunks = [...chunks, value]
    }
  }
  return {
    ended: read().catch(() => undefined),
    text: (): string => new TextDecoder().decode(Buffer.concat(chunks)),
    release: (): Promise<void> => reader.cancel().catch(() => undefined),
  }
}

/** What a client tool printed, and why it failed when it did. */
export interface ToolEnd {
  readonly output: string
  /** What it reported, unless it exited with 0. */
  readonly failure?: string
}

/** Settles when `work` does, or after `ms`. */
const atMost = async (work: Promise<unknown>, ms: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    work,
    new Promise((settle) => {
      timer = setTimeout(settle, ms)
    }),
  ])
  clearTimeout(timer)
}

/**
 * Run a client tool that reads `script`, until it ends or `signal` aborts, which
 * ends its input and tells it to stop. Never rejects: a tool that cannot be
 * started has printed nothing and says why. It starts in an empty folder: a
 * restore has just written a project into the caller's own.
 */
export const runClientTool = async (
  call: ClientToolCall,
  script: Uint8Array,
  signal: AbortSignal
): Promise<ToolEnd> => {
  const [tool, ...args] = call.argv
  const folder = makeEmptyFolder()
  try {
    const child = Bun.spawn([programToStart(tool, call.project), ...args], {
      cwd: folder.path,
      env: startedEnvironment('postgres-client', call),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    let last: ReturnType<typeof setTimeout> | undefined
    const stop = (): void => {
      child.kill('SIGINT')
      last = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS)
    }
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    const output = collect(child.stdout)
    const errors = collect(child.stderr)
    void feed(child.stdin, script, signal)
    const exitCode = await child.exited
    signal.removeEventListener('abort', stop)
    clearTimeout(last)
    // A program it left running may hold its output open for ever.
    await atMost(Promise.all([output.ended, errors.ended]), LAST_WORDS_MS)
    await Promise.all([output.release(), errors.release()])
    return exitCode === 0
      ? { output: output.text() }
      : {
          output: output.text(),
          failure: `${tool} exited with code ${exitCode}: ${errors.text().trim()}`,
        }
  } catch (cause) {
    return { output: '', failure: cause instanceof Error ? cause.message : String(cause) }
  } finally {
    folder.remove()
  }
}

/**
 * What a client tool prints when it is asked about itself, or `undefined` when
 * it cannot be started, fails, or is still running when `signal` aborts, which
 * ends it. It starts in an empty folder, like {@link runClientTool}.
 *
 * Its answer goes to a file of that folder and not to a pipe: a program it left
 * running would hold a pipe open, and the answer would never end.
 */
export const askClientTool = async (
  call: ClientToolCall,
  signal: AbortSignal
): Promise<string | undefined> => {
  const [tool, ...args] = call.argv
  const folder = makeEmptyFolder()
  try {
    const answer = Bun.file(join(folder.path, 'answer'))
    const child = Bun.spawn([programToStart(tool, call.project), ...args], {
      cwd: folder.path,
      env: startedEnvironment('postgres-client', call),
      stdin: 'ignore',
      stdout: answer,
      stderr: 'ignore',
      signal,
      killSignal: 'SIGKILL',
    })
    return (await child.exited) === 0 ? await answer.text() : undefined
  } catch {
    // Not a program this machine can start: it has no answer either.
    return undefined
  } finally {
    folder.remove()
  }
}

/**
 * Run a client tool with its output sent straight to a new file at `path`,
 * readable by its owner only and created exclusively: the operating system
 * writes the bytes, so none of them pass through this process. Resolves with
 * the file's size; a non-zero exit removes the file and refuses with what the
 * tool reported. It starts in an empty folder, like {@link runClientTool}.
 */
export const runClientToolToFile = async (call: ClientToolCall, path: string): Promise<number> => {
  const [tool, ...args] = call.argv
  const handle = await open(path, 'wx', PRIVATE_FILE_MODE)
  const folder = makeEmptyFolder()
  try {
    const child = Bun.spawn([programToStart(tool, call.project), ...args], {
      cwd: folder.path,
      env: startedEnvironment('postgres-client', call),
      stdin: 'ignore',
      stdout: handle.fd,
      stderr: 'pipe',
    })
    const [errors, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited])
    if (exitCode !== 0) {
      throw new Error(`${tool} exited with code ${exitCode}: ${errors.trim()}`)
    }
    await handle.close()
    return (await stat(path)).size
  } catch (cause) {
    await handle.close().catch(() => undefined)
    await rm(path, { force: true })
    throw cause
  } finally {
    folder.remove()
  }
}
