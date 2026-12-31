/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execSync } from 'node:child_process'
import { createConnection } from 'node:net'
import { isDockerRunning } from './docker'
import {
  CONTAINER_LISTING_FORMAT,
  containerPublishing,
  discardCreatedContainer,
  findContainerByExactName,
  isPortConflictError,
  mailpitReadinessBudget,
  mismatchedClaims,
  portTakenMessage,
  publishedHostPorts,
  type ContainerLookup,
  type PortClaim,
} from './mailpit-container'

/**
 * Email received by Mailpit
 */
export type MailpitEmail = {
  ID: string
  From: {
    Name: string
    Address: string
  }
  To: Array<{
    Name: string
    Address: string
  }>
  Cc?: Array<{
    Name: string
    Address: string
  }>
  Bcc?: Array<{
    Name: string
    Address: string
  }>
  ReplyTo?: Array<{
    Name: string
    Address: string
  }>
  Subject: string
  Text: string
  HTML: string
  Created: string
}

/**
 * Mailpit API response for messages list
 */
export type MailpitMessageList = {
  messages: MailpitEmail[]
  total: number
  count: number
}

/**
 * Mailpit configuration options
 */
export type MailpitOptions = {
  /** Web UI port (default: 8025) */
  webPort?: number
  /** SMTP port (default: 1125) */
  smtpPort?: number
  /** Docker container name (default: 'mailpit-test') */
  containerName?: string
  /** Unique test ID for isolation (auto-generated if not provided) */
  testId?: string
}

/**
 * Global Mailpit container state
 * Shared across all tests - started once in global setup
 *
 * **Default port: 1125.** Mailpit's upstream default SMTP port is 1025, but some
 * desktop mail bridges hold 127.0.0.1:1025 — binding there would make every
 * email-related E2E spec time out at `MailpitHelper.waitForEmail`. Port 1125 is free on
 * developer machines and CI runners alike, so the same default works everywhere with no
 * environment-specific branching.
 *
 * **Override.** Export `MAILPIT_SMTP_PORT=<port>` to publish on a different host port.
 * The container name AND the web port are both derived from it, so a single variable
 * fully isolates a run: `MAILPIT_SMTP_PORT=1525` gets its own
 * `sovrium-mailpit-e2e-1525` container on web port 8425, alongside the default
 * `sovrium-mailpit-e2e-1125` on 8025. Derivation matters: with only the container name
 * namespaced, two concurrent runs would collide on web port 8025 and the second would
 * fail to bind. `MAILPIT_WEB_PORT` still overrides the derived value when you need an
 * exact port.
 */
let globalMailpitStarted = false
/** Offset that maps the default SMTP port 1125 to the default web port 8025. */
const WEB_PORT_OFFSET = 6900
const globalSmtpPort = process.env.MAILPIT_SMTP_PORT ? Number(process.env.MAILPIT_SMTP_PORT) : 1125
const globalWebPort = process.env.MAILPIT_WEB_PORT
  ? Number(process.env.MAILPIT_WEB_PORT)
  : globalSmtpPort + WEB_PORT_OFFSET
const globalContainerName =
  process.env.MAILPIT_CONTAINER_NAME ?? `sovrium-mailpit-e2e-${globalSmtpPort}`

/**
 * Whether THIS process created the container (vs. adopted one another run had
 * already started). Teardown removes it only when we own it — see
 * {@link stopGlobalMailpit}.
 */
let globalMailpitOwned = false

/**
 * Find docker executable path
 */
function findDockerPath(): string {
  const paths = ['/opt/homebrew/bin/docker', '/usr/local/bin/docker', '/usr/bin/docker']
  for (const path of paths) {
    try {
      execSync(`test -x ${path}`, { stdio: 'ignore' })
      return path
    } catch {
      // Continue checking
    }
  }
  return 'docker' // Fallback to PATH
}

/**
 * Ensure a Docker image is available locally, pulling with retry if needed.
 * This handles Docker Hub outages gracefully by retrying with exponential backoff.
 *
 * @param dockerPath - Path to docker executable
 * @param image - Docker image name (e.g., 'axllent/mailpit:latest')
 */
async function ensureImageAvailable(dockerPath: string, image: string): Promise<void> {
  // Check if image exists locally
  try {
    execSync(`${dockerPath} image inspect ${image}`, { stdio: 'ignore' })
    return
  } catch {
    // Image not cached, need to pull
  }

  // Pull with retry logic
  const isCI = !!process.env.CI
  const maxAttempts = isCI ? 3 : 2
  const baseDelay = 5000

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      execSync(`${dockerPath} pull ${image}`, {
        stdio: 'pipe',
        timeout: 120_000,
      })
      return
    } catch (error) {
      const errorMessage =
        error instanceof Error && 'stderr' in error
          ? (error as { stderr: Buffer }).stderr?.toString()
          : String(error)

      if (attempt < maxAttempts) {
        const delay = baseDelay * Math.pow(2, attempt - 1)
        console.warn(`⚠️ Image pull failed, retrying...`)
        await new Promise((resolve) => setTimeout(resolve, delay))
      } else {
        throw new Error(
          `Failed to pull Docker image after ${maxAttempts} attempts: ${image}. ` +
            `Docker registry may be unavailable. Error: ${errorMessage}`,
          { cause: error }
        )
      }
    }
  }
}

/**
 * Get Docker container logs for debugging
 * Returns the last N lines of container logs, or an error message if logs cannot be retrieved
 */
function getContainerLogs(containerName: string, tailLines: number = 20): string {
  const dockerPath = findDockerPath()
  try {
    const logs = execSync(`${dockerPath} logs ${containerName} --tail ${tailLines} 2>&1`, {
      encoding: 'utf-8',
      timeout: 5000, // 5 second timeout for log retrieval
    })
    return logs.trim() || '(no logs available)'
  } catch (error) {
    return `(could not retrieve logs: ${error instanceof Error ? error.message : String(error)})`
  }
}

/**
 * Get Docker container state for debugging
 * Returns container status information or error message
 */
function getContainerState(containerName: string): string {
  const dockerPath = findDockerPath()
  try {
    const state = execSync(
      `${dockerPath} inspect ${containerName} --format '{{.State.Status}} (Running: {{.State.Running}}, ExitCode: {{.State.ExitCode}})'`,
      { encoding: 'utf-8', timeout: 5000 }
    )
    return state.trim()
  } catch {
    return '(container not found or inspect failed)'
  }
}

/**
 * Check if Mailpit container is running
 */
export function isMailpitRunning(): boolean {
  return lookupMailpitContainer(findDockerPath()).kind === 'running'
}

/**
 * The container named EXACTLY {@link globalContainerName}. The `--filter` only
 * narrows the listing (it matches by substring); the exact pick is
 * {@link findContainerByExactName}, so a peer worktree's
 * `sovrium-mailpit-auto5c` is never taken for this run's `sovrium-mailpit-auto5`.
 */
function lookupMailpitContainer(dockerPath: string): ContainerLookup {
  try {
    const listing = execSync(
      `${dockerPath} ps -a --filter name=${globalContainerName} --format '${CONTAINER_LISTING_FORMAT}'`,
      { encoding: 'utf-8', timeout: 10_000 }
    )
    return findContainerByExactName(listing, globalContainerName)
  } catch {
    return { kind: 'missing' }
  }
}

const mailpitPortClaims: readonly PortClaim[] = [
  { variable: 'MAILPIT_SMTP_PORT', port: globalSmtpPort, containerPort: 1025 },
  { variable: 'MAILPIT_WEB_PORT', port: globalWebPort, containerPort: 8025 },
]

/** Whether something already accepts TCP connections on 127.0.0.1:`port`. */
function isHostPortTaken(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    const settle = (taken: boolean) => {
      socket.destroy()
      resolve(taken)
    }
    socket.setTimeout(1000, () => settle(false))
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })
}

/**
 * Refuse, before `docker run`, a host port another worktree's container (or a
 * host process) already holds — naming the variable that chose it. Without
 * this, the readiness probe could even answer from a PEER's Mailpit on the
 * same web port and this run would read someone else's mail.
 */
async function assertMailpitPortsFree(dockerPath: string): Promise<void> {
  for (const claim of mailpitPortClaims) {
    if (!(await isHostPortTaken(claim.port))) continue
    const listing = (() => {
      try {
        return execSync(`${dockerPath} ps --format '{{.Names}}\t{{.Ports}}'`, {
          encoding: 'utf-8',
          timeout: 10_000,
        })
      } catch {
        return ''
      }
    })()
    throw new Error(
      portTakenMessage(claim, globalContainerName, containerPublishing(listing, claim.port))
    )
  }
}

/**
 * Refuse to adopt a container of our name that publishes other ports than the
 * ones this run's variables chose (a name reused across worktrees with
 * different `.env.local` files): mail would go to one port and be read back
 * from another.
 */
function assertAdoptedPortsMatch(dockerPath: string): void {
  const mismatched = mismatchedClaims(mailpitPortClaims, (containerPort) => {
    try {
      return publishedHostPorts(
        execSync(`${dockerPath} port ${globalContainerName} ${String(containerPort)}/tcp`, {
          encoding: 'utf-8',
          timeout: 10_000,
        })
      )
    } catch {
      return []
    }
  })
  if (mismatched.length === 0) return
  throw new Error(
    `The existing container ${globalContainerName} does not publish ` +
      mismatched.map((claim) => `${claim.variable}=${String(claim.port)}`).join(' and ') +
      `. Another worktree probably uses the same MAILPIT_CONTAINER_NAME with other ports: ` +
      `give this worktree a MAILPIT_CONTAINER_NAME of its own in its .env.local.`
  )
}

/**
 * Start global Mailpit container
 * Called once in global setup - container is shared across all tests
 */
export async function startGlobalMailpit(): Promise<void> {
  if (globalMailpitStarted && isMailpitRunning()) {
    return
  }

  if (!isDockerRunning()) {
    throw new Error(
      'Docker is not running. Please ensure Docker is started before running E2E tests.'
    )
  }

  const dockerPath = findDockerPath()
  const mailpitImage = 'axllent/mailpit:v1.29'

  // First, ensure the image is available (with retry for registry issues)
  await ensureImageAvailable(dockerPath, mailpitImage)

  // Whether THIS attempt ran `docker run`: only that container is ours to
  // remove when the attempt fails (an adopted one may serve a peer's run).
  let createdHere = false
  try {
    // Exact-name lookup: a peer whose name merely shares a prefix is not ours.
    const existing = lookupMailpitContainer(dockerPath)

    if (existing.kind !== 'missing') {
      // Container exists — adopt it. Another run may be using it right now, so
      // we must not remove it at teardown.
      if (existing.kind === 'stopped') {
        await assertMailpitPortsFree(dockerPath)
        execSync(`${dockerPath} start ${globalContainerName}`, { stdio: 'pipe' })
      }
      // `docker port` reads only a running container, hence after the start.
      assertAdoptedPortsMatch(dockerPath)
    } else {
      await assertMailpitPortsFree(dockerPath)
      // Create new container — ours to remove. The owner labels are the ones
      // specs/ci/setup-shared-containers.ts puts on Postgres and MinIO:
      // `sovrium.e2e=true` is what the CI reapers match, `sovrium.e2e.run` names the CI
      // run that created it.
      execSync(
        `${dockerPath} run -d --name ${globalContainerName} ` +
          `--label sovrium.e2e=true --label sovrium.e2e.run=${process.env.GITHUB_RUN_ID ?? 'local'} ` +
          `-p ${globalSmtpPort}:1025 -p ${globalWebPort}:8025 ${mailpitImage}`,
        { stdio: 'pipe' }
      )
      createdHere = true
      globalMailpitOwned = true
    }

    // Wait for Mailpit to be ready
    await waitForMailpitReady()
    globalMailpitStarted = true
  } catch (error) {
    // Extract Docker error message for better diagnostics
    const dockerError =
      error instanceof Error && 'stderr' in error
        ? (error as { stderr: Buffer }).stderr?.toString().trim()
        : null
    const errorMessage =
      dockerError && isPortConflictError(dockerError)
        ? `${dockerError}\n  ${mailpitPortClaims.map((c) => `${c.variable}=${String(c.port)}`).join(', ')}: ` +
          `give this worktree ports of its own in its .env.local`
        : dockerError || String(error)

    // Capture container diagnostics for debugging CI issues
    const containerState = getContainerState(globalContainerName)
    const containerLogs = getContainerLogs(globalContainerName)

    // A failed setup never runs teardown, so a container this attempt created
    // would outlive the run; remove it now, after reading its diagnostics. The
    // caller's retry then creates a fresh one.
    if (createdHere) {
      discardCreatedContainer(
        (command) => execSync(command, { stdio: 'ignore', timeout: 30_000 }),
        dockerPath,
        globalContainerName
      )
      globalMailpitOwned = false
    }

    throw new Error(
      `Failed to start Mailpit container: ${errorMessage}\n` +
        `  Container: ${globalContainerName}\n` +
        `  Image: ${mailpitImage}\n` +
        `  Ports: SMTP=${globalSmtpPort}, Web=${globalWebPort}\n` +
        `  State: ${containerState}\n` +
        `  Logs: ${containerLogs.split('\n')[0]}...\n` +
        `  Tip: Full logs printed above. Run 'docker ps -a' to check container status`,
      { cause: error }
    )
  }
}

/**
 * Stop and remove the global Mailpit container — but ONLY if this run created
 * it.
 *
 * The container name is machine-global (`sovrium-mailpit-e2e-<smtpPort>`), and
 * `startGlobalMailpit` deliberately ADOPTS an existing one instead of failing. With an
 * unconditional teardown, whichever concurrent run finished first would delete the
 * container out from under every run still in flight, whose next poll would fail with
 * an opaque `TypeError: fetch failed` and report `Email not found`, pointing the reader
 * at the email feature rather than at the harness. Adopters leave the container alone;
 * the creator cleans up, so a normal single run leaves nothing behind.
 *
 * Accepted trade-off: a container this run adopted (from a crashed run, or from
 * a run that outlives ours) is never reaped by us, so its messages accumulate
 * across runs. Predicates are matched newest-first, so a stale message only
 * misleads a poll that fires before the expected mail arrives — a far smaller
 * exposure than deleting a live run's container. Clear it by hand with
 * `docker rm -f sovrium-mailpit-e2e-1125`, or avoid sharing altogether by
 * setting `MAILPIT_SMTP_PORT` — the container name and web port both derive
 * from it.
 */
export async function stopGlobalMailpit(): Promise<void> {
  if (!globalMailpitOwned) {
    globalMailpitStarted = false
    return
  }

  const dockerPath = findDockerPath()
  try {
    execSync(`${dockerPath} stop ${globalContainerName}`, { stdio: 'ignore' })
    execSync(`${dockerPath} rm ${globalContainerName}`, { stdio: 'ignore' })
    globalMailpitStarted = false
    globalMailpitOwned = false
  } catch {
    // Container might not exist, ignore errors
  }
}

/**
 * Wait for Mailpit to be ready
 *
 * The budget is {@link mailpitReadinessBudget}: 60 attempts × 200 ms = 12 s, locally as
 * on CI, so a loaded machine does not overrun it.
 *
 * Requires 2 consecutive successful responses before declaring ready. A single
 * 200 can be misleading: Mailpit's HTTP server binds before the SQLite-backed
 * message store finishes initializing, and the first real API call from a worker
 * can fail with `TypeError: fetch failed` even though the readiness probe passed.
 * Two consecutive successes confirm the server can actually handle requests.
 *
 * Uses the same `127.0.0.1` origin as `MailpitHelper` (not `localhost`) so the
 * readiness probe exercises the exact same code path the tests will use —
 * avoiding IPv6 resolution surprises on Linux CI runners.
 */
async function waitForMailpitReady(): Promise<void> {
  const { maxAttempts, delayMs } = mailpitReadinessBudget()
  const baseUrl = `http://127.0.0.1:${globalWebPort}`
  const requiredConsecutiveSuccesses = 2

  let consecutiveSuccesses = 0
  for (let i = 0; i < maxAttempts; i++) {
    try {
      // Per-attempt timeout: a hung connect would otherwise burn the whole poll budget
      const response = await fetch(`${baseUrl}/api/v1/messages`, {
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) {
        consecutiveSuccesses += 1
        if (consecutiveSuccesses >= requiredConsecutiveSuccesses) {
          return
        }
      } else {
        consecutiveSuccesses = 0
      }
    } catch {
      // Not ready yet - this is expected during startup
      consecutiveSuccesses = 0
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }

  // Provide helpful error message with diagnostic info
  const totalWaitTime = (maxAttempts * delayMs) / 1000
  throw new Error(
    `Mailpit did not become ready within ${totalWaitTime}s. ` +
      `Check if Docker is running and port ${globalWebPort} is available. ` +
      `Run 'docker ps' to see container status.`
  )
}

/**
 * Generate a unique test ID for email isolation
 * Uses timestamp + random suffix for uniqueness
 */
export function generateTestId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `t${timestamp}${random}`
}

/**
 * Mailpit Helper for E2E Email Testing
 *
 * Provides utilities to interact with Mailpit SMTP server and web API.
 * Each test gets its own isolated namespace via testId - emails are filtered
 * by this ID to prevent test interference when running in parallel.
 *
 * @example
 * ```typescript
 * const mailpit = new MailpitHelper({ testId: 'test123' })
 *
 * // Generate namespaced email address for this test
 * const email = mailpit.email('user') // 'user-test123@test.local'
 *
 * // ... trigger email sending in your app using the namespaced address ...
 *
 * // Wait for email to arrive (automatically filtered by testId)
 * const received = await mailpit.waitForEmail(
 *   (e) => e.To[0]?.Address === mailpit.email('user')
 * )
 *
 * // Verify email content
 * expect(received.Subject).toBe('Welcome!')
 * ```
 */
export class MailpitHelper {
  private readonly baseUrl: string
  private readonly smtpPort: number
  /** Unique test ID for email isolation */
  readonly testId: string
  /** Email domain used for test emails */
  readonly domain = 'test.local'

  constructor(options?: MailpitOptions) {
    const webPort = options?.webPort ?? globalWebPort
    this.smtpPort = options?.smtpPort ?? globalSmtpPort
    this.baseUrl = `http://127.0.0.1:${webPort}` // Use explicit IPv4 to avoid IPv6 resolution issues
    this.testId = options?.testId ?? generateTestId()
  }

  /**
   * Fetch with retry for transient network errors.
   * Retries up to 4 times with exponential backoff (500ms, 1000ms, 2000ms, 4000ms)
   * on transport-level failures. HTTP errors (4xx/5xx) are NOT retried.
   *
   * Retries on: TypeError (Bun surfaces network failures as TypeError),
   * socket hang up, ECONNRESET, ECONNREFUSED, ETIMEDOUT, and our own
   * per-attempt timeout aborts — all of which indicate the Mailpit container
   * is momentarily unreachable (restart, OOM, network blip, stalled socket)
   * rather than a bug in the test.
   *
   * Two defenses against the `TypeError: fetch failed` class of flakes seen
   * in CI under concurrent-job runner saturation:
   *
   * 1. Per-attempt `AbortSignal.timeout(10000)` — without this, a hung TCP connection
   *    (stale keep-alive socket, SYN queue saturated) can burn the full `waitForEmail`
   *    poll budget on a single fetch call. A 10s cap lets each attempt fail fast so the
   *    retry logic can actually retry. 10s gives the runner time to schedule the fetch
   *    when the CPU is contended by other concurrent CI jobs.
   * 2. `Connection: close` header — Bun/undici maintains keep-alive
   *    connections to Mailpit, but the Go HTTP server closes idle conns
   *    after its own timeout. The client can then reuse a half-open socket
   *    and get `ECONNRESET` reported as the opaque `TypeError: fetch failed`.
   *    Forcing fresh TCP connections avoids this entirely — the overhead is
   *    negligible for a localhost test helper.
   *
   * Retry budget: 6 attempts × 10s each + exponential backoff (500, 1000,
   * 2000, 4000, 8000 ms between attempts) = up to ~75s worst case.
   *
   * **Deadline.** Polling callers (`waitForEmail` / `waitForAnyEmail`) pass their own
   * absolute deadline so this retry cycle can never overrun the budget the caller
   * advertises. Without it, one unreachable-Mailpit cycle would burn ~75s inside a 10s
   * poll and the failure would still read `Email not found within 10000ms`, a number
   * that has nothing to do with the time actually spent. Non-polling callers pass no
   * deadline and keep the full retry budget.
   */
  private async fetchWithRetry(
    url: string,
    init?: RequestInit,
    deadline?: number
  ): Promise<Response> {
    const maxAttempts = 6
    const baseDelay = 500
    const defaultPerAttemptTimeoutMs = 10_000
    const remaining = () => (deadline === undefined ? Infinity : deadline - Date.now())

    // Merge caller headers with `Connection: close` — defaults to close even if
    // caller didn't set any headers; caller-provided headers override if conflicting.
    const mergedHeaders = {
      Connection: 'close',
      ...(init?.headers as Record<string, string> | undefined),
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Never let one attempt outlive the caller's budget.
      const perAttemptTimeoutMs = Math.min(defaultPerAttemptTimeoutMs, Math.max(remaining(), 1))
      // Fresh AbortController per attempt — a previous attempt's abort must not
      // leak into the next one. AbortSignal.timeout() creates a self-firing signal
      // that cannot be canceled, so we can use it directly without cleanup.
      const timeoutSignal = AbortSignal.timeout(perAttemptTimeoutMs)
      try {
        return await fetch(url, { ...init, headers: mergedHeaders, signal: timeoutSignal })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const name = error instanceof Error ? error.name : ''
        // Our own per-attempt timeout surfaces as a TimeoutError / AbortError. We
        // want to retry those (the whole point of the per-attempt cap is to give
        // the retry loop another shot), NOT propagate them as if the caller aborted.
        const isOurTimeout = timeoutSignal.aborted
        // Caller-initiated aborts (via init.signal) should never be retried.
        const isCallerAbort =
          !isOurTimeout && (name === 'AbortError' || message.toLowerCase().includes('abort'))
        // Transport-level errors that indicate the remote is temporarily unreachable.
        // Under 6-worker CI load, the shared Mailpit container can briefly drop
        // connections; any of these errors warrant a retry.
        const isTransient =
          !isCallerAbort &&
          (isOurTimeout ||
            error instanceof TypeError ||
            message.includes('socket hang up') ||
            message.includes('ECONNRESET') ||
            message.includes('ECONNREFUSED') ||
            message.includes('ETIMEDOUT') ||
            message.includes('fetch failed'))

        const delay = baseDelay * Math.pow(2, attempt - 1)
        // Stop retrying once the caller's budget can no longer fit the backoff
        // plus a meaningful attempt — the poll loop will decide what to do next.
        if (isTransient && attempt < maxAttempts && remaining() > delay) {
          await new Promise((resolve) => setTimeout(resolve, delay))
          continue
        }

        throw error
      }
    }

    // Unreachable, but TypeScript needs it
    throw new Error('fetchWithRetry: exhausted attempts')
  }

  /**
   * Generate a namespaced email address for this test
   * Creates addresses like: user-t1234abc@test.local
   *
   * @param localPart - The local part of the email (e.g., 'user', 'admin')
   * @returns Namespaced email address unique to this test
   *
   * @example
   * mailpit.email('user')     // 'user-t1234abc@test.local'
   * mailpit.email('admin')    // 'admin-t1234abc@test.local'
   * mailpit.email('new')      // 'new-t1234abc@test.local'
   */
  email(localPart: string): string {
    return `${localPart}-${this.testId}@${this.domain}`
  }

  /**
   * Check if an email address belongs to this test's namespace
   */
  isOwnEmail(address: string): boolean {
    return address.includes(`-${this.testId}@`)
  }

  /**
   * Clear all emails in the mailbox
   * Call this at the start of each test for isolation
   */
  async clearEmails(): Promise<void> {
    try {
      const response = await this.fetchWithRetry(`${this.baseUrl}/api/v1/messages`, {
        method: 'DELETE',
      })
      if (!response.ok) {
        throw new Error(`Failed to clear emails: ${response.status}`)
      }
    } catch (error) {
      throw new Error(`Failed to clear emails: ${error}`, { cause: error })
    }
  }

  /**
   * Get all emails in the mailbox (unfiltered)
   * For most use cases, prefer getOwnEmails() which filters by testId
   */
  async getAllEmails(deadline?: number): Promise<MailpitEmail[]> {
    try {
      const response = await this.fetchWithRetry(
        `${this.baseUrl}/api/v1/messages`,
        undefined,
        deadline
      )
      if (!response.ok) {
        throw new Error(`Failed to get emails: ${response.status}`)
      }
      const data = (await response.json()) as MailpitMessageList
      return data.messages || []
    } catch (error) {
      throw new Error(`Failed to get emails: ${error}`, { cause: error })
    }
  }

  /**
   * Get emails belonging to this test's namespace only
   * Uses Mailpit's server-side search API (to: filter) for efficient filtering.
   *
   * Why server-side search: the global /api/v1/messages endpoint returns only the
   * most recent 50 messages from a shared mailbox. Under 6-worker concurrent load,
   * a slow test's target email can slide out of that window before the poller sees
   * it. Server-side `to:` filtering restricts the result set to this testId's
   * namespace, eliminating pagination races.
   *
   * NEVER falls back to the global list. That list holds only the newest 50
   * messages of the mailbox every worker shares, so under load it can hold
   * another test's mail (read as this one's) or none of this test's (read as
   * "not sent yet"). A failed search throws, naming the search error and the
   * address; the polling callers record it and search again until their own
   * deadline, so the retry is bounded and the final error says why.
   */
  async getEmails(deadline?: number): Promise<MailpitEmail[]> {
    // Mailpit's `to:` filter does substring matching on recipient addresses.
    // Our namespaced emails have the form `<local>-<testId>@test.local`,
    // so searching for the testId uniquely identifies this test's emails.
    const messages = await this.searchRecipient(this.testId, deadline)
    // Defense in depth: confirm each match truly belongs to this test.
    return messages.filter((email) => email.To.some((to) => this.isOwnEmail(to.Address)))
  }

  /**
   * Mailpit's server-side `to:` search, or an error naming the recipient query
   * and the search failure. The only path the polling readers use.
   */
  private async searchRecipient(recipient: string, deadline?: number): Promise<MailpitEmail[]> {
    try {
      return await this.searchMessages(`to:${recipient}`, deadline)
    } catch (error) {
      throw new Error(
        `Mailpit search for to:${recipient} failed (no fallback to the shared latest-50 list): ` +
          `${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  }

  /**
   * Get email count for this test's namespace
   */
  async getEmailCount(): Promise<number> {
    const emails = await this.getEmails()
    return emails.length
  }

  /**
   * Wait for an email matching the predicate to arrive
   * Automatically filters to only emails in this test's namespace
   *
   * @param predicate - Function to match the expected email
   * @param options - Timeout and polling options
   * @returns The matching email
   * @throws Error if no matching email arrives within timeout
   *
   * @example
   * ```typescript
   * // Wait for email to namespaced recipient
   * const email = await mailpit.waitForEmail(
   *   (e) => e.To[0]?.Address === mailpit.email('user')
   * )
   *
   * // Wait for email with specific subject (still filtered by testId)
   * const email = await mailpit.waitForEmail(
   *   (e) => e.Subject.toLowerCase().includes('password')
   * )
   * ```
   */
  async waitForEmail(
    predicate: (email: MailpitEmail) => boolean,
    options?: { timeout?: number; interval?: number }
  ): Promise<MailpitEmail> {
    // The CI default of 90s absorbs Mailpit `fetch failed` errors when concurrent jobs saturate the
    // runner. The local 10s default is deliberately kept BELOW Playwright's 30s local per-test
    // timeout so this helper's error — which names the last transport error — is the one that
    // surfaces, rather than a generic `Test timeout of 30000ms exceeded`. The budget is enforced by
    // handing `deadline` down to fetchWithRetry.
    const timeout = options?.timeout ?? (process.env.CI ? 90_000 : 10_000)
    const interval = options?.interval ?? (process.env.CI ? 250 : 100)
    const startTime = Date.now()
    const deadline = startTime + timeout
    // Track last error for diagnostics if we time out
    let lastError: unknown = null
    let consecutiveFetchFailures = 0

    while (Date.now() < deadline) {
      try {
        const emails = await this.getEmails(deadline) // Already filtered by testId (server-side)
        consecutiveFetchFailures = 0
        // Sort by creation time (newest first) to get the most recent matching email
        const sortedEmails = emails.sort(
          (a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime()
        )
        const email = sortedEmails.find(predicate)
        if (email) {
          // Fetch full email details (list API doesn't include HTML/Text body)
          // Handle race condition: email may be deleted between list and fetch
          try {
            return await this.getEmailById(email.ID)
          } catch (fetchError) {
            lastError = fetchError
            // Email was deleted between list and fetch, continue polling
          }
        }
      } catch (listError) {
        lastError = listError
        consecutiveFetchFailures += 1
      }
      // Linear backoff after repeated failures to avoid hammering Mailpit when it's under load
      const backoffInterval = Math.min(interval * (1 + consecutiveFetchFailures), 1000)
      await new Promise((resolve) => setTimeout(resolve, backoffInterval))
    }

    const diagnostic = lastError ? ` (last error: ${String(lastError)})` : ''
    throw new Error(
      `Email not found within ${timeout}ms — ${Date.now() - startTime}ms elapsed ` +
        `(testId: ${this.testId})${diagnostic}`
    )
  }

  /**
   * Wait for any email matching the predicate (no testId filtering)
   *
   * Prefer `waitForEmail` with a `mailpit.email('<local>')` recipient. Mailpit is ONE
   * mailbox shared by every worker and every test server, and this method returns the
   * NEWEST match in the whole of it. A predicate keyed on a FIXED address
   * (`'alice@example.com'`) therefore matches whichever parallel copy of the test sent
   * last: a token read that way belongs to another server and its accept fails, and a
   * subject/body read that way passes even when THIS server sent nothing.
   *
   * Legitimate only when the predicate cannot match another test's message:
   * the recipient is unique by construction but outside this test's namespace
   * (e.g. an address carrying its own `Date.now()` stamp), or the message was
   * sent to an address the test does not choose. Never with a fixed literal.
   *
   * @param predicate - Function to match the expected email
   * @param options - Timeout and polling options
   * @returns The matching email
   * @throws Error if no matching email arrives within timeout
   *
   * @example
   * ```typescript
   * // Wait for bootstrap admin verification email
   * const email = await mailpit.waitForAnyEmail(
   *   (e) => e.To[0]?.Address === 'admin@example.com' &&
   *          e.Subject.toLowerCase().includes('verify')
   * )
   * ```
   */
  async waitForAnyEmail(
    predicate: (email: MailpitEmail) => boolean,
    options?: { timeout?: number; interval?: number }
  ): Promise<MailpitEmail> {
    // See `waitForEmail` for why the local default stays under Playwright's
    // 30s per-test timeout, and why `deadline` is threaded into the fetches.
    const timeout = options?.timeout ?? (process.env.CI ? 90_000 : 10_000)
    const interval = options?.interval ?? (process.env.CI ? 250 : 100)
    const startTime = Date.now()
    const deadline = startTime + timeout
    let lastError: unknown = null
    let consecutiveFetchFailures = 0

    while (Date.now() < deadline) {
      try {
        const emails = await this.getAllEmails(deadline) // Get ALL emails (no testId filtering)
        consecutiveFetchFailures = 0
        // Sort by creation time (newest first) to get the most recent matching email
        const sortedEmails = emails.sort(
          (a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime()
        )
        const email = sortedEmails.find(predicate)
        if (email) {
          // Fetch full email details (list API doesn't include HTML/Text body)
          // Handle race condition: email may be deleted between list and fetch
          try {
            return await this.getEmailById(email.ID)
          } catch (fetchError) {
            lastError = fetchError
            // Email was deleted between list and fetch, continue polling
          }
        }
      } catch (listError) {
        lastError = listError
        consecutiveFetchFailures += 1
      }
      const backoffInterval = Math.min(interval * (1 + consecutiveFetchFailures), 1000)
      await new Promise((resolve) => setTimeout(resolve, backoffInterval))
    }

    const diagnostic = lastError ? ` (last error: ${String(lastError)})` : ''
    throw new Error(
      `Email not found within ${timeout}ms — ${Date.now() - startTime}ms elapsed ` +
        `(no testId filter)${diagnostic}`
    )
  }

  /**
   * Get email by ID (for detailed content)
   */
  async getEmailById(id: string): Promise<MailpitEmail> {
    try {
      const response = await this.fetchWithRetry(`${this.baseUrl}/api/v1/message/${id}`)
      if (!response.ok) {
        throw new Error(`Failed to get email: ${response.status}`)
      }
      return (await response.json()) as MailpitEmail
    } catch (error) {
      throw new Error(`Failed to get email: ${error}`, { cause: error })
    }
  }

  /**
   * The raw headers Mailpit received for one message, by LOWER-CASE name.
   *
   * Mailpit returns each header with its canonical capitalisation and every
   * value it saw (a header may repeat), so a lookup reads
   * `headers['list-unsubscribe']?.[0]`. Read-only: it cannot disturb a peer's
   * messages in the shared container.
   */
  async getHeaders(id: string): Promise<Record<string, readonly string[]>> {
    try {
      const response = await this.fetchWithRetry(
        `${this.baseUrl}/api/v1/message/${encodeURIComponent(id)}/headers`
      )
      if (!response.ok) {
        throw new Error(`Failed to get headers: ${response.status}`)
      }
      const raw = (await response.json()) as Record<string, readonly string[]>
      // Two spellings of one name (never expected from Mailpit) merge rather
      // than one silently replacing the other.
      return Object.entries(raw).reduce<Record<string, readonly string[]>>(
        (acc, [name, values]) => {
          const key = name.toLowerCase()
          return { ...acc, [key]: [...(acc[key] ?? []), ...values] }
        },
        {}
      )
    } catch (error) {
      throw new Error(`Failed to get headers: ${error}`, { cause: error })
    }
  }

  /**
   * Get the latest email sent to a specific address
   * Waits for the email to arrive if not immediately available
   *
   * @param toAddress - The recipient email address to search for
   * @param options - Timeout and polling options
   * @returns The latest email with normalized property names (lowercase)
   * @throws Error if no email to this address arrives within timeout
   *
   * @example
   * ```typescript
   * const email = await mailpit.getLatestEmail('user@example.com')
   * const token = email.html.match(/token=([^"&\s]+)/)?.[1]
   * ```
   */
  async getLatestEmail(
    toAddress: string,
    options?: { timeout?: number; interval?: number }
  ): Promise<{
    id: string
    from: { name: string; address: string }
    to: Array<{ name: string; address: string }>
    subject: string
    text: string
    html: string
    created: string
  }> {
    const timeout = options?.timeout ?? (process.env.CI ? 90_000 : 10_000)
    const interval = options?.interval ?? (process.env.CI ? 250 : 100)
    const startTime = Date.now()
    let lastError: unknown = null
    let consecutiveFetchFailures = 0

    while (Date.now() - startTime < timeout) {
      try {
        // Server-side search only; a failed search throws into the catch below
        // and is retried on the next poll (see getEmails for why no fallback).
        // Defense in depth: Mailpit's `to:` does substring match; verify exact address.
        const matchingEmails = (await this.searchRecipient(toAddress, startTime + timeout)).filter(
          (email) => email.To.some((to) => to.Address === toAddress)
        )

        consecutiveFetchFailures = 0
        // Sort by creation time (newest first)
        matchingEmails.sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime())

        const email = matchingEmails[0]
        if (email) {
          // Fetch full email details (list API doesn't include HTML/Text body)
          // Handle race condition: email may be deleted between list and fetch
          try {
            const fullEmail = await this.getEmailById(email.ID)
            // Return normalized object with lowercase property names for convenience
            return {
              id: fullEmail.ID,
              from: { name: fullEmail.From.Name, address: fullEmail.From.Address },
              to: fullEmail.To.map((t) => ({ name: t.Name, address: t.Address })),
              subject: fullEmail.Subject,
              text: fullEmail.Text,
              html: fullEmail.HTML,
              created: fullEmail.Created,
            }
          } catch (fetchError) {
            lastError = fetchError
            // Email was deleted between list and fetch, continue polling
          }
        }
      } catch (listError) {
        lastError = listError
        consecutiveFetchFailures += 1
      }
      const backoffInterval = Math.min(interval * (1 + consecutiveFetchFailures), 1000)
      await new Promise((resolve) => setTimeout(resolve, backoffInterval))
    }

    const diagnostic = lastError ? ` (last error: ${String(lastError)})` : ''
    throw new Error(`No email to ${toAddress} found within ${timeout}ms${diagnostic}`)
  }

  /** Get messages matching a query (Mailpit search API) */
  async getMessages(query?: string): Promise<MailpitEmail[]> {
    if (query) {
      return this.searchMessages(query)
    }
    return this.getEmails()
  }

  /**
   * Search messages using Mailpit's search API. A polling caller passes its
   * absolute `deadline`, so one stalled fetch cannot outlive its budget (see
   * `fetchWithRetry`).
   */
  async searchMessages(query: string, deadline?: number): Promise<MailpitEmail[]> {
    try {
      const response = await this.fetchWithRetry(
        `${this.baseUrl}/api/v1/search?query=${encodeURIComponent(query)}`,
        undefined,
        deadline
      )
      if (!response.ok) {
        throw new Error(`Failed to search emails: ${response.status}`)
      }
      const data = (await response.json()) as MailpitMessageList
      return data.messages || []
    } catch (error) {
      throw new Error(`Failed to search emails: ${error}`, { cause: error })
    }
  }

  /** Delete all messages (alias for clearEmails) */
  async deleteAllMessages(): Promise<void> {
    return this.clearEmails()
  }

  /**
   * Get SMTP configuration environment variables for Mailpit
   * These should be set in process.env when starting the server
   */
  getSmtpEnv(from?: string, options?: { fromName?: string }) {
    return {
      // Use explicit IPv4 address to avoid IPv6 resolution issues
      // Mailpit typically only binds to IPv4, so 'localhost' can fail on systems
      // that prefer IPv6 (resolving to ::1 instead of 127.0.0.1)
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: this.smtpPort.toString(),
      // Plain SMTP is only acceptable because Mailpit is on loopback: keep the host 127.0.0.1.
      SMTP_SECURE: 'false',
      ...(from && { SMTP_FROM: from }),
      ...(options?.fromName && { SMTP_FROM_NAME: options.fromName }),
    }
  }
}

// =============================================================================
// Email Content Extraction Helpers
// =============================================================================

/**
 * Extract a token/parameter from a URL found in email HTML content.
 *
 * The query parameter is read first (`?token=` / `&token=`, in an `href` or a plain URL), which is
 * how verification links carry their token. When none is present and `paramName` is `'token'`, the
 * token is read from the PATH of a password-reset link instead: Better Auth's reset link is
 * `<base>/api/auth/reset-password/<TOKEN>?callbackURL=...`.
 *
 * @param html - The HTML content of the email
 * @param paramName - The URL parameter name to extract (e.g., 'token', 'code')
 * @returns The extracted token value (decoded), or null if not found
 *
 * @example
 * ```typescript
 * const html = '<a href="http://localhost:3000/verify?token=abc123">Verify</a>'
 * const token = extractTokenFromUrl(html, 'token')
 * // Returns: 'abc123'
 *
 * const reset = '<a href="http://localhost:3000/api/auth/reset-password/xyz789?callbackURL=%2Freset">Reset</a>'
 * extractTokenFromUrl(reset, 'token')
 * // Returns: 'xyz789'
 * ```
 */
export function extractTokenFromUrl(html: string, paramName: string): string | null {
  // Match URLs with the specified parameter
  const urlRegex = new RegExp(`href=["']([^"']*[?&]${paramName}=([^"'&]+)[^"']*)["']`, 'i')
  const match = html.match(urlRegex)

  if (match?.[2]) {
    return decodeURIComponent(match[2])
  }

  // Also try to find plain URLs (not in href)
  const plainUrlRegex = new RegExp(`[?&]${paramName}=([^\\s&"'<>]+)`, 'i')
  const plainMatch = html.match(plainUrlRegex)

  if (plainMatch?.[1]) {
    return decodeURIComponent(plainMatch[1])
  }

  // Password-reset links carry the token in the path, not the query
  if (paramName !== 'token') {
    return null
  }
  const pathMatch = html.match(/href=["'][^"']*\/reset-password\/([^?#"'/]+)/i)

  return pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : null
}

/**
 * Extract a verification/reset URL from email HTML content.
 *
 * @param html - The HTML content of the email
 * @param pathPattern - A regex pattern to match the URL path (e.g., /verify-email, /reset-password)
 * @returns The full URL, or null if not found
 *
 * @example
 * ```typescript
 * const html = '<a href="http://localhost:3000/api/auth/verify-email?token=abc123">Verify</a>'
 * const url = extractUrlFromEmail(html, /verify-email/)
 * // Returns: 'http://localhost:3000/api/auth/verify-email?token=abc123'
 * ```
 * @public
 */
export function extractUrlFromEmail(html: string, pathPattern: RegExp): string | null {
  // Match href URLs containing the path pattern
  const urlRegex = /href=["']([^"']+)["']/gi
  let match

  while ((match = urlRegex.exec(html)) !== null) {
    const url = match[1]
    if (url && pathPattern.test(url)) {
      return url
    }
  }

  return null
}

/**
 * Extract an OTP (One-Time Password) code from email text content.
 * Looks for 6-digit numeric codes commonly used in 2FA.
 *
 * @param text - The text content of the email
 * @returns The extracted OTP code, or null if not found
 *
 * @example
 * ```typescript
 * const text = 'Your verification code is: 123456'
 * const otp = extractOtpCode(text)
 * // Returns: '123456'
 * ```
 * @public
 */
export function extractOtpCode(text: string): string | null {
  // Match standalone 6-digit codes (common OTP format)
  const otpRegex = /\b(\d{6})\b/
  const match = text.match(otpRegex)
  return match?.[1] ?? null
}

/**
 * Extract backup codes from email text content.
 * Backup codes are typically alphanumeric codes used for account recovery.
 *
 * @param text - The text content of the email
 * @returns Array of backup codes found
 *
 * @example
 * ```typescript
 * const text = 'Your backup codes: ABC123, DEF456, GHI789'
 * const codes = extractBackupCodes(text)
 * // Returns: ['ABC123', 'DEF456', 'GHI789']
 * ```
 * @public
 */
export function extractBackupCodes(text: string): string[] {
  // Match alphanumeric codes (typically 6-10 characters)
  const codeRegex = /\b([A-Z0-9]{6,10})\b/g
  const codes: string[] = []
  let match

  while ((match = codeRegex.exec(text)) !== null) {
    if (match[1]) {
      codes.push(match[1])
    }
  }

  return codes
}

/**
 * Assert that an email was received with expected properties.
 *
 * @param email - The Mailpit email to validate
 * @param expectations - Expected email properties
 * @throws Error if any expectation is not met
 *
 * @example
 * ```typescript
 * assertEmailReceived(email, {
 *   to: 'user@example.com',
 *   from: 'noreply@myapp.example',
 *   subjectContains: 'Verify your email'
 * })
 * ```
 */
export function assertEmailReceived(
  email: MailpitEmail,
  expectations: {
    to?: string
    from?: string
    subjectContains?: string
    subjectEquals?: string
    bodyContains?: string
  }
): void {
  if (expectations.to) {
    const toAddresses = email.To.map((t) => t.Address)
    if (!toAddresses.includes(expectations.to)) {
      throw new Error(
        `Expected email to be sent to "${expectations.to}", but was sent to: ${toAddresses.join(', ')}`
      )
    }
  }

  if (expectations.from) {
    if (email.From.Address !== expectations.from) {
      throw new Error(
        `Expected email from "${expectations.from}", but was from: ${email.From.Address}`
      )
    }
  }

  if (expectations.subjectContains) {
    if (!email.Subject.includes(expectations.subjectContains)) {
      throw new Error(
        `Expected email subject to contain "${expectations.subjectContains}", but subject was: ${email.Subject}`
      )
    }
  }

  if (expectations.subjectEquals) {
    if (email.Subject !== expectations.subjectEquals) {
      throw new Error(
        `Expected email subject to equal "${expectations.subjectEquals}", but subject was: ${email.Subject}`
      )
    }
  }

  if (expectations.bodyContains) {
    const body = email.HTML || email.Text
    if (!body.includes(expectations.bodyContains)) {
      throw new Error(
        `Expected email body to contain "${expectations.bodyContains}", but it was not found`
      )
    }
  }
}

/**
 * Wait for an email matching recipient and subject pattern.
 * Convenience wrapper around mailpit.waitForEmail.
 *
 * @param mailpit - The MailpitHelper instance
 * @param options - Email matching options
 * @returns The matching email
 *
 * @example
 * ```typescript
 * const email = await waitForEmailTo(mailpit, {
 *   to: 'user@example.com',
 *   subjectContains: 'Verify'
 * })
 * ```
 * @public
 */
export async function waitForEmailTo(
  mailpit: { waitForEmail: (predicate: (email: MailpitEmail) => boolean) => Promise<MailpitEmail> },
  options: {
    to: string
    subjectContains?: string
  }
): Promise<MailpitEmail> {
  return mailpit.waitForEmail((email) => {
    const toMatch = email.To.some((t) => t.Address === options.to)
    const subjectMatch = options.subjectContains
      ? email.Subject.toLowerCase().includes(options.subjectContains.toLowerCase())
      : true
    return toMatch && subjectMatch
  })
}
