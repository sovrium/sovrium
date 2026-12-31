/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pure half of the multi-process harness (`./process-group.ts`,
 * `./config-reload.ts`): the rules those fixtures enforce and the polling
 * helper their specs wait with, kept free of Playwright so a Bun unit test can
 * pin every refusal without booting anything.
 */

/**
 * The `DATABASE_URL` spellings that select SQLite (`src/infrastructure/database`
 * resolves the dialect from the scheme): a file, the `sqlite:` scheme, or the
 * in-memory database.
 */
const SQLITE_URL = /^(?:file:|sqlite:|:memory:)/i

const POSTGRES_URL = /^postgres(?:ql)?:\/\//i

/**
 * Why a process group refuses to start on this database URL, or `undefined`
 * when it may.
 *
 * Two processes on one SQLite FILE are not a deployment Sovrium supports
 * (ADR-065 D2: the engine refuses the shared process roles on SQLite), so a
 * spec that reached for this fixture on SQLite is measuring a configuration no
 * operator can run. An unknown scheme is refused for the same reason a typo in
 * `DATABASE_URL` is: the harness would otherwise boot two default-SQLite
 * processes, each on its own file, and every "process B saw it" assertion would
 * be false for a reason that has nothing to do with the code under test.
 */
export function postgresOnlyRefusal(url: string | undefined): string | undefined {
  if (url === undefined || url.trim() === '') {
    return (
      'A process group needs a PostgreSQL database and none was provisioned. ' +
      'The E2E global setup starts the container; is TEST_DATABASE_CONTAINER_URL set?'
    )
  }
  if (SQLITE_URL.test(url)) {
    return (
      `A process group refuses SQLite (${url.split('?')[0]}): two engine processes share ` +
      'state only through PostgreSQL (ADR-065 D2). Run this spec on the default PostgreSQL ' +
      'database instead of `databaseEngine: "sqlite"`.'
    )
  }
  if (!POSTGRES_URL.test(url)) {
    return `A process group needs a postgres:// URL; got an unknown scheme in "${url.split(':')[0]}:…".`
  }
  return undefined
}

/** What {@link eventually} needs to know besides the probe. */
export interface EventuallyOptions<T> {
  /** One line naming what is awaited, printed in the failure. */
  readonly description: string
  /** Accept the probed value. Default: any value that is not `undefined`. */
  readonly until?: (value: T) => boolean
  /** Total budget. Default 15 000 ms. */
  readonly timeoutMs?: number
  /** Pause between probes. Default 200 ms. */
  readonly intervalMs?: number
}

const DEFAULT_EVENTUALLY_TIMEOUT_MS = 15_000
const DEFAULT_EVENTUALLY_INTERVAL_MS = 200

const describeValue = (value: unknown): string => {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text.length > 400 ? `${text.slice(0, 400)}…` : text
  } catch {
    return String(value)
  }
}

/**
 * Probe until the value is accepted, and return it.
 *
 * Written for "process B eventually sees what process A did": a write through
 * one process reaches another only through the database (or, under ADR-065, its
 * notification bridge), so the read on the other side is a poll, never a single
 * request. Differs from `expect.poll` in three ways a cross-process spec needs:
 * it RETURNS the accepted value (the spec usually asserts on it next), a probe
 * that throws counts as "not yet" rather than failing the spec (process B may be
 * mid-restart), and the failure names the last value seen and the last error, so
 * a timeout reads as "B kept answering []" rather than as a bare timeout.
 */
export async function eventually<T>(
  probe: () => Promise<T>,
  options: EventuallyOptions<T>
): Promise<T> {
  const until = options.until ?? ((value: T) => value !== undefined)
  const timeoutMs = options.timeoutMs ?? DEFAULT_EVENTUALLY_TIMEOUT_MS
  const intervalMs = options.intervalMs ?? DEFAULT_EVENTUALLY_INTERVAL_MS
  const deadline = Date.now() + timeoutMs
  const seen: { value?: { readonly v: T }; error?: unknown; probes: number } = { probes: 0 }

  for (;;) {
    seen.probes += 1
    try {
      const value = await probe()
      seen.value = { v: value }
      if (until(value)) return value
    } catch (error) {
      seen.error = error
    }
    if (Date.now() >= deadline) break
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }

  const last = seen.value === undefined ? 'no value' : describeValue(seen.value.v)
  const error =
    seen.error === undefined
      ? ''
      : `; last error: ${seen.error instanceof Error ? seen.error.message : String(seen.error)}`
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for: ${options.description} ` +
      `(${seen.probes} probes; last value: ${last}${error})`
  )
}

/**
 * Write `content` to `path` so a watcher never reads half of it: the bytes go to
 * a sibling temporary file in the same directory, which is then renamed over
 * the target. A rename within one directory is atomic on every filesystem the
 * suite runs on, so `fs.watch` sees one complete file or the previous one.
 *
 * Pure over its two filesystem primitives, so the order of operations is
 * unit-testable.
 */
export async function writeFileAtomically(
  path: string,
  content: string,
  fs: {
    readonly writeFile: (path: string, content: string) => Promise<void>
    readonly rename: (from: string, to: string) => Promise<void>
  },
  suffix: string = `${process.pid}-${Date.now()}`
): Promise<void> {
  const temporary = `${path}.${suffix}.tmp`
  await fs.writeFile(temporary, content)
  await fs.rename(temporary, path)
}
