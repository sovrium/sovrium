/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE home for the strings that identify how a fixture server boot failed,
 * plus the rule deciding which of those failures is worth retrying.
 *
 * Two collaborators build the same failure messages — `waitForServerPort` in
 * `specs/fixtures/server.ts` and the hand-rolled copy inside `startCliServerWithConfig`
 * in `specs/fixtures.ts`. Both import the constants from here so the retry classifier
 * below can never be reading a message shape that one of them has quietly stopped
 * producing.
 *
 * The classification is an explicit ALLOW-LIST. Anything unmatched is treated as
 * deterministic and is not retried, because the expensive failure mode is
 * retrying a boot that is guaranteed to fail identically: several hundred
 * `rejects` assertions across the suite each pay a second CLI spawn plus a 1 s
 * pause for nothing.
 */

/** `waitForServerPort`: the child process could not be spawned at all. */
export const SPAWN_FAILED = 'Failed to start server process:'

/** `waitForServerPort`: the port banner never appeared within the budget. */
export const PORT_WAIT_TIMEOUT = 'Server did not start within'

/** `startCliServerOnce`: the port bound but `/api/health` answered non-2xx. */
export const HEALTH_CHECK_FAILED = 'Health check failed with status'

/** `refuseSharedLocalhostPort`: another program answers `localhost` on the server's port. */
export const LOCALHOST_PORT_SHARED = 'Another program answers localhost on port'

/** `waitForServerPort`: the child exited before printing its port banner. */
export const EXITED_BEFORE_START = 'Server exited before starting (code '

/**
 * The first line of a child's output that names an error, if there is one.
 *
 * The full boot log is already appended to every "exited before starting"
 * message, so the cause is not missing — it is merely unreadable: several
 * hundred lines follow the headline and the Playwright reporter truncates long
 * attachments, so `[StorageError] S3 bucket "…" is not accessible` never
 * reached the eye behind `Server exited before starting (code 1)`. Hoisting the
 * first error line into the headline is what makes the message diagnosable.
 */
const firstErrorLine = (output: string): string | undefined =>
  output
    .split('\n')
    .find((line) => /^\s*(error:|\[[^\]]*Error\])/i.test(line))
    ?.trim()

/**
 * Build the "exited before starting" message. `code` is `null` when the child
 * was terminated by a signal rather than exiting on its own — a distinction the
 * classifier relies on, so it is preserved verbatim in the message.
 *
 * Two invariants the format must keep, both load-bearing for this module's own
 * classifier: `EXITED_BEFORE_START` stays the literal PREFIX, so `parseExitCode`'s
 * `indexOf` + `/^(null|-?\d+)\)/` still reads the code; and the full `output` stays
 * appended, so `TRANSIENT_OUTPUT` still matches against everything the child printed.
 * When no line names an error the message is the prefix, the code and the output,
 * nothing more.
 */
export const exitedBeforeStart = (code: number | null, output: string): string => {
  const first = firstErrorLine(output)
  const headline = first ? ` — first error: ${first}` : ''
  return `${EXITED_BEFORE_START}${code})${headline}. Output: ${output}`
}

/**
 * Markers of an INFRASTRUCTURE failure appearing in the captured child output.
 *
 * Present deliberately because a transient failure can also exit 1: Postgres
 * connection exhaustion surfaces as an `AggregateError` that the CLI reports
 * before exiting 1, which is indistinguishable from a config refusal by exit
 * code alone. "A clean exit 1 never retries" is therefore too strong a rule —
 * the output has to be inspected.
 *
 * The last four markers are the fingerprints a SUSPENDED HOST leaves. The chain is
 * worth stating once, because none of its links looks like flakiness on its own: the
 * machine sleeps → the wall clock jumps on wake → an AWS SigV4 signature is only valid
 * for 15 minutes, so any sleep longer than that invalidates the signature the storage
 * pre-flight just computed → the S3 bucket check fails → the server refuses to boot →
 * every test that starts a server in that window reports `Server exited before starting
 * (code 1)`. The Postgres and SQLite markers are the same event reaching a different
 * subsystem: a session terminated by the administrator, or a filesystem that stalled
 * through the suspend.
 *
 * These are safe to add to an ALLOW-list whose whole point is to avoid retrying
 * deterministic failures: a config refusal is a signal-free exit carrying none
 * of these strings, so it still never pays a second spawn.
 */
const TRANSIENT_OUTPUT =
  /EADDRINUSE|ECONNREFUSED|ECONNRESET|ETIMEDOUT|AggregateError|too many clients|remaining connection slots|Connection terminated|is not accessible: S3Error|request time and the server's time|terminating connection due to administrator command|disk I\/O error/

/** Parse the exit code out of an `EXITED_BEFORE_START` message. */
const parseExitCode = (message: string): number | null | undefined => {
  const index = message.indexOf(EXITED_BEFORE_START)
  if (index === -1) return undefined
  const rest = message.slice(index + EXITED_BEFORE_START.length)
  const match = /^(null|-?\d+)\)/.exec(rest)
  if (!match) return undefined
  return match[1] === 'null' ? null : Number(match[1])
}

/**
 * Classify a `startCliServer` failure.
 *
 * @returns the signature name when the failure is plausibly transient and the
 *   boot is worth one more attempt, or `undefined` when it is deterministic and
 *   retrying would only double the spawn count.
 *
 * The six transient signatures:
 *   - `spawn-error` — the process could not be created (fd/pid pressure)
 *   - `port-wait-timeout` — no port banner within the budget (a loaded box)
 *   - `health-check` — bound but unhealthy on the first probe
 *   - `localhost-port-shared` — another program holds the same port on the loopback
 *     address clients dial first; a second boot gets another port
 *   - `killed-by-signal` — exit code `null`, i.e. the OS or a reaper killed it
 *   - `exit-with-infra-error` — exited with a code AND the output names an
 *     infrastructure failure
 *
 * Everything else is deterministic, notably:
 *   - a config refusal, which is a signal-free exit 1 carrying no infra marker
 *     (pinned by `src/cli/commands/start.test.ts`)
 *   - exit 0 before the banner, which is a product bug, not flakiness
 */
export function isTransientStartupFailure(error: Error): string | undefined {
  const message = error.message

  if (message.includes(SPAWN_FAILED)) return 'spawn-error'
  if (message.includes(PORT_WAIT_TIMEOUT)) return 'port-wait-timeout'
  if (message.includes(HEALTH_CHECK_FAILED)) return 'health-check'
  if (message.includes(LOCALHOST_PORT_SHARED)) return 'localhost-port-shared'

  const code = parseExitCode(message)
  if (code === undefined) return undefined
  if (code === null) return 'killed-by-signal'
  return TRANSIENT_OUTPUT.test(message) ? 'exit-with-infra-error' : undefined
}
