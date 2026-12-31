/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Readiness of a Sovrium server a script booted with `PORT=0`: read the port off
 * its listen banner, then poll `/api/health` until the socket answers.
 *
 * The child itself is started by `CommandService.start` (SC2), which binds it to
 * a scope that SIGTERMs then SIGKILLs it on release; these two functions only
 * WATCH it. Extracted from `scripts/harness/measure-load.ts`, the first script to
 * boot a server this way, so the behaviour capture reads the banner by the same
 * rules rather than relearning the two traps below.
 *
 * Imported by `scripts/harness/measure-load.ts` and
 * `scripts/harness/console-capture/behaviour/host-boot.ts`.
 */

/**
 * The part of a Bun `Subprocess` this module reads. Structural, so a test can
 * hand it two streams and a promise; a stream that is not a `ReadableStream`
 * (an inherited one) is simply not read.
 */
export interface WatchedChild {
  readonly stdout: unknown
  readonly stderr: unknown
  readonly exited: Promise<number>
}

/** One readiness probe's deadline. The loop around it has its own. */
export const READY_POLL_TIMEOUT_MS = 2000

/** How long `/api/health` may take to answer after the banner. */
export const READY_DEADLINE_MS = 30_000

/**
 * The base URL in the first COMPLETE line carrying a listen banner, or
 * `undefined`. By default normalised to `127.0.0.1`, for a caller that pins
 * `HOSTNAME` (a request to `localhost` can resolve to `::1` on macOS). A caller
 * that does NOT pin it passes `keepHost`: the server then listens on
 * `localhost` only, and `127.0.0.1` is refused.
 *
 * Only newline-terminated lines are read. stdout arrives in arbitrary chunks, so
 * matching the raw buffer resolves `:5631` out of `:56312` whenever a chunk
 * boundary falls inside the port.
 */
export const bannerUrlFrom = (buffer: string, keepHost = false): string | undefined => {
  const match = buffer
    .split('\n')
    .slice(0, -1)
    .map((line) => line.match(/https?:\/\/(localhost|127\.0\.0\.1):(\d+)(?!\d)/))
    .find((m): m is RegExpMatchArray => m !== null)
  if (match === undefined) return undefined
  return `http://${keepHost ? (match[1] ?? 'localhost') : '127.0.0.1'}:${match[2] ?? ''}`
}

/** What a booted server exposes once its banner has been read. */
export interface BannerWatch {
  readonly url: string
  /** The last {@link TAIL_LIMIT} characters of output, for a failure message. */
  readonly tail: () => string
}

const TAIL_LIMIT = 4000

export interface BannerOptions {
  /**
   * Keep reading both streams after the banner, discarding all but a tail.
   *
   * A piped child that nobody reads blocks on its next write once the pipe
   * buffer (~64 KB) is full — a server logging one line per request wedges
   * mid-run. A short measurement never gets there; an hour of captures does.
   */
  readonly keepDraining?: boolean
  /** Answer the banner's own host (`localhost`) instead of `127.0.0.1`. */
  readonly keepHost?: boolean
}

/**
 * Resolve the base URL from the child's `→ http://localhost:<port>` banner.
 *
 * `CommandService.start` hands back a Bun `Subprocess`, whose streams are Web
 * `ReadableStream`s, so both are pumped with `getReader().read()`. The child
 * exiting first, or no banner within `timeoutMs`, rejects with the output so far.
 */
export const watchBanner = (
  proc: WatchedChild,
  label: string,
  timeoutMs: number,
  options: BannerOptions = {}
): Promise<BannerWatch> =>
  new Promise((resolve, reject) => {
    let buffer = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(
        new Error(
          `[${label}] server did not print a listen banner within ${timeoutMs} ms.\n` +
            `Output so far:\n${buffer.slice(-2000)}`
        )
      )
    }, timeoutMs)

    const finish = (run: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      run()
    }
    const tail = (): string => buffer.slice(-TAIL_LIMIT)

    const pump = async (stream: unknown): Promise<void> => {
      if (!(stream instanceof ReadableStream)) return
      const decoder = new TextDecoder()
      const reader = (stream as ReadableStream<Uint8Array>).getReader()
      try {
        while (!settled || options.keepDraining === true) {
          const { value, done } = await reader.read()
          if (done) return
          buffer += decoder.decode(value, { stream: true })
          if (settled) {
            if (buffer.length > TAIL_LIMIT * 2) buffer = tail()
            continue
          }
          const url = bannerUrlFrom(buffer, options.keepHost === true)
          if (url !== undefined) finish(() => resolve({ url, tail }))
        }
      } catch {
        // The stream errored (the process was killed mid-read): nothing more to
        // read; the exit and timeout races still apply.
      } finally {
        reader.releaseLock()
      }
    }

    void pump(proc.stdout)
    void pump(proc.stderr)
    void proc.exited.then((code) => {
      finish(() =>
        reject(new Error(`[${label}] server exited (code ${code}) before listening:\n${buffer}`))
      )
    })
  })

/** {@link watchBanner}, answering only the URL. */
export const waitForBanner = async (
  proc: WatchedChild,
  label: string,
  timeoutMs: number,
  options: BannerOptions = {}
): Promise<string> => (await watchBanner(proc, label, timeoutMs, options)).url

/**
 * Poll `/api/health` until it answers 2xx.
 *
 * The banner is printed by the process, not by the socket, so a request issued
 * the instant it appears can still lose the race. Each probe has its own
 * deadline: a connect that hangs would otherwise spend the whole budget and
 * report a healthy server as never ready.
 */
export const waitForReady = async (
  baseUrl: string,
  label: string,
  deadlineMs: number = READY_DEADLINE_MS
): Promise<void> => {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    try {
      if (
        (
          await fetch(`${baseUrl}/api/health`, {
            signal: AbortSignal.timeout(READY_POLL_TIMEOUT_MS),
          })
        ).ok
      )
        return
    } catch {
      // Not listening yet — retry until the deadline.
    }
    await Bun.sleep(100)
  }
  throw new Error(
    `[${label}] ${baseUrl}/api/health never became ready within ${String(deadlineMs / 1000)} s`
  )
}
