/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of the JSON-lines child driver (`./json-lines-child`): a log of
 * the frames a child wrote, indexed by their `type`, that a spec reads frame by
 * frame or waits on, and the loopback guard for any URL a desktop spec hands a
 * child.
 *
 * The desktop speaks JSON lines to three children: the engine (ADR-115 D4, its
 * `session` pair from `desktop-session.ts`), the builder (`sovrium assist`,
 * `builder-channel.ts`), and any stub standing in for either. One log serves
 * them all; each channel's line limit is the caller's to pass.
 *
 * Waiting is event-driven: a waiter is settled by the line that satisfies it or
 * by its own timer, never by a loop that sleeps and looks again.
 */

/** One JSON object a child wrote on a line. */
export type Frame = Readonly<Record<string, unknown>>

export interface LoggedFrame {
  readonly frame: Frame
  /** The `type` field, or `''` when it has none. */
  readonly type: string
  /** Milliseconds since the log was created. */
  readonly at: number
  /** Position among every frame, from 0. */
  readonly index: number
}

export type FrameMatch = string | ((logged: LoggedFrame) => boolean)

export interface WaitOptions {
  readonly timeoutMs?: number
  /** Only frames at or past this index count (`log.count()` before an action). */
  readonly after?: number
}

export interface FrameLog {
  /** Feed one line, as the splitter cut it. */
  readonly line: (text: string) => void
  /** Note a line dropped for its size. */
  readonly oversize: (bytes: number) => void
  /** Every frame so far, or those of one type. */
  readonly frames: (type?: string) => readonly LoggedFrame[]
  /** How many frames so far: an `after` mark for a later wait. */
  readonly count: () => number
  /** The first frame matching `match` at or past `after`, already written or still to come. */
  readonly waitFor: (match: FrameMatch, options?: WaitOptions) => Promise<LoggedFrame>
  /** Lines that were not a JSON object. */
  readonly nonFrames: () => readonly string[]
  /** Sizes of the lines dropped for their size. */
  readonly oversized: () => readonly number[]
  /** Reject every pending wait: the child is gone. */
  readonly close: (reason: string) => void
}

export const DEFAULT_WAIT_MS = 10_000

const matches = (match: FrameMatch, logged: LoggedFrame): boolean =>
  typeof match === 'string' ? logged.type === match : match(logged)

const describeMatch = (match: FrameMatch): string =>
  typeof match === 'string' ? `a "${match}" frame` : 'a matching frame'

export const createFrameLog = (now: () => number = Date.now): FrameLog => {
  const started = now()
  const logged: LoggedFrame[] = []
  const strays: string[] = []
  const dropped: number[] = []
  let closed: string | undefined
  type Waiter = {
    readonly match: FrameMatch
    readonly after: number
    readonly resolve: (frame: LoggedFrame) => void
    readonly reject: (error: Error) => void
    readonly timer: ReturnType<typeof setTimeout>
  }
  const waiters = new Set<Waiter>()

  const settle = (entry: LoggedFrame): void => {
    for (const waiter of [...waiters]) {
      if (entry.index >= waiter.after && matches(waiter.match, entry)) {
        clearTimeout(waiter.timer)
        waiters.delete(waiter)
        waiter.resolve(entry)
      }
    }
  }

  return {
    line: (text) => {
      const parsed = parseObject(text)
      if (parsed === undefined) {
        strays.push(text)
        return
      }
      const entry: LoggedFrame = {
        frame: parsed,
        type: typeof parsed.type === 'string' ? parsed.type : '',
        at: now() - started,
        index: logged.length,
      }
      logged.push(entry)
      settle(entry)
    },
    oversize: (bytes) => {
      dropped.push(bytes)
    },
    frames: (type) => (type === undefined ? [...logged] : logged.filter((f) => f.type === type)),
    count: () => logged.length,
    waitFor: (match, options = {}) => {
      const after = options.after ?? 0
      const found = logged.find((entry) => entry.index >= after && matches(match, entry))
      if (found !== undefined) return Promise.resolve(found)
      if (closed !== undefined) {
        return Promise.reject(new Error(`${describeMatch(match)} never came: ${closed}`))
      }
      const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_MS
      return new Promise<LoggedFrame>((resolve, reject) => {
        const waiter: Waiter = {
          match,
          after,
          resolve,
          reject,
          timer: setTimeout(() => {
            waiters.delete(waiter)
            reject(
              new Error(
                `${describeMatch(match)} did not come within ${timeoutMs} ms; ` +
                  `types seen: ${logged.map((f) => f.type || '?').join(', ') || 'none'}`
              )
            )
          }, timeoutMs),
        }
        waiters.add(waiter)
      })
    },
    nonFrames: () => [...strays],
    oversized: () => [...dropped],
    close: (reason) => {
      closed = reason
      for (const waiter of [...waiters]) {
        clearTimeout(waiter.timer)
        waiters.delete(waiter)
        waiter.reject(new Error(`${describeMatch(waiter.match)} never came: ${reason}`))
      }
    },
  }
}

const parseObject = (text: string): Frame | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Frame)
      : undefined
  } catch {
    return undefined
  }
}

/** One frame as one line, refused when over the channel's limit. */
export const encodeJsonLine = (frame: Frame, maxLineBytes: number): string => {
  const line = JSON.stringify(frame)
  const bytes = Buffer.byteLength(line, 'utf8')
  if (bytes > maxLineBytes) {
    throw new Error(`a frame of ${bytes} bytes exceeds the ${maxLineBytes}-byte line limit`)
  }
  return `${line}\n`
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost'])

/**
 * The base URL a desktop spec hands a child for a server of the test's own
 * (a fake model, a stub cloud): loopback only, so no spec can point the
 * desktop's children at a deployment. `127.0.0.1` by default, the address the
 * shell pins its engines to.
 */
export const loopbackBaseUrl = (port: number, host: '127.0.0.1' | '[::1]' = '127.0.0.1') => {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${port} is not a port`)
  }
  return `http://${host}:${port}`
}

/** Throws unless `url` is plain HTTP on a loopback host. */
export const assertLoopbackUrl = (url: string): string => {
  const parsed = new URL(url)
  if (parsed.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`${url} is not a loopback address; a desktop spec reaches only its own servers`)
  }
  return url
}
