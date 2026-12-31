/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync, execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureBinaryForTestRun } from '../scripts/build/ensure-binary'
import { e2eDatabaseRefusal } from '../scripts/lib/e2e-database'
import { startGlobalAiServer, stopGlobalAiServer } from './fixtures/ai'
import {
  currentE2eRunTag,
  DatabaseTemplateManager,
  E2E_RUN_TAG_ENV,
  e2ePostgresCommandArgs,
  newE2eRunTag,
} from './fixtures/database'
import { ensureDockerRunning } from './fixtures/docker'
import { startGlobalMailpit, stopGlobalMailpit } from './fixtures/email'
import { cleanupFullCorpusCss, writeFullCorpusCss } from './fixtures/full-corpus-css'
import { startGlobalMockServer, stopGlobalMockServer } from './fixtures/mock-server'
import { precompileCommand } from './fixtures/precompile-css'
import {
  REFERENCE_CONTAINER_ENV,
  REFERENCE_CPUSET_ENV,
  REFERENCE_MACHINE,
  perfMachine,
  startReferenceMachine,
} from './fixtures/reference-machine'
import {
  E2E_BINARY_VERIFIED_ENV,
  assertE2eBinaryFresh,
  e2eBinaryPath,
} from './fixtures/spawn-sovrium'
import { startGlobalMinio, stopGlobalMinio } from './fixtures/storage'
import { startGlobalWebhookReceiver, stopGlobalWebhookReceiver } from './fixtures/webhook'
import {
  SUSPEND_LOG_RELATIVE_PATH,
  formatBanner,
  startHostSuspendProbe,
} from './host-suspend-detector'

/**
 * Retry configuration for infrastructure setup
 * Uses longer delays on CI where Docker can be slower to stabilize
 */
const RETRY_CONFIG = {
  maxRetries: process.env.CI ? 3 : 2,
  delayMs: process.env.CI ? 5000 : 2000,
}

/**
 * Helper function to retry an async operation with exponential backoff
 *
 * @param fn - The async function to retry
 * @param name - Human-readable name for logging
 * @param maxRetries - Maximum number of retry attempts (default: from RETRY_CONFIG)
 * @param delayMs - Base delay between retries in milliseconds (default: from RETRY_CONFIG)
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  name: string,
  maxRetries: number = RETRY_CONFIG.maxRetries,
  delayMs: number = RETRY_CONFIG.delayMs
): Promise<T> {
  let lastError: Error | undefined

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))

      if (attempt < maxRetries) {
        // Exponential backoff: delay * 2^(attempt-1)
        const actualDelay = delayMs * Math.pow(2, attempt - 1)
        console.warn(`⚠️ ${name} failed (attempt ${attempt}/${maxRetries}), retrying...`)
        await new Promise((resolve) => setTimeout(resolve, actualDelay))
      }
    }
  }

  // All retries exhausted
  throw new Error(`${name} failed after ${maxRetries} attempts. Last error: ${lastError?.message}`)
}

/**
 * Playwright Global Setup
 *
 * Initializes shared resources before all tests run:
 * - Ensures Docker daemon is running (auto-installs Colima on macOS if needed)
 * - Starts PostgreSQL testcontainer
 * - Creates database template with all migrations applied
 * - Stores container connection URL in environment for test workers
 *
 * **Note:** Docker Desktop is NOT required. This works with any Docker-compatible runtime:
 * - Colima (macOS) - auto-installed if missing
 * - Docker Engine (Linux)
 * - Podman (all platforms)
 * - Docker Desktop (all platforms) - if already installed
 *
 * **Retry Logic:** Infrastructure startup operations are automatically retried
 * to handle transient failures (Docker startup delays, network issues, etc.)
 *
 * This runs once per test run, not per worker.
 */

/**
 * Content hash of the shared stylesheet as published by
 * {@link precompileDefaultCss}. That file is a READ-ONLY baseline for the whole
 * run: every spawned test server receives it as `SOVRIUM_CSS_FILE`, and an
 * app whose own compile key equals the generic one (an undesigned page-only
 * app declaring no component type that carries a group) serves it verbatim;
 * every other app compiles its own narrowed stylesheet. Teardown re-hashes it — see
 * {@link cleanupPrecompiledCss} for why a change is a hard failure.
 */
let precompiledCssHash: string | undefined

const hashFile = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex')

/**
 * Pre-compile the default CSS bundle once so every spawned test server can
 * skip its own ~500ms–2s compile step. Sets `TEST_PRECOMPILED_CSS_PATH` on
 * success; non-fatal on failure (servers fall back to per-instance compile).
 *
 * Success is determined by the file actually existing with non-zero size,
 * NOT by stdout parsing — Bun/Effect can emit warnings to stdout that would
 * otherwise corrupt a `parseInt(stdout)` heuristic and silently leave the
 * env var unset, causing dependent specs (e.g. CLI-LOG-VERBOSE-004) to fail
 * on CI with `[WARN] [CSS] Pre-compiled CSS not found` leaking into output.
 */
function precompileDefaultCss(): void {
  const cssPath = join(tmpdir(), `sovrium-test-css-${process.pid}.css`)
  // Stamped exactly as `sovrium build` stamps its file, with the GENERIC (app-free)
  // hash: a server only serves a pre-compiled file whose first line records the engine
  // and inputs that built it, and the generic hash is accepted only by an app whose own
  // stamp equals it (`acceptsPrecompiledStamp`). The generic compile is CORE alone
  // (ADR-059 D3), so an app declaring a component type with a group compiles its own
  // sheet. An unstamped file would be set aside by every test server with a warning in
  // its output, and the fast path this exists for would be lost.
  //
  // The stamp also covers the compile PATH, so under SOVRIUM_E2E_BINARY the
  // verified binary writes the file itself (see ./fixtures/precompile-css.ts);
  // a from-source file would be refused by every binary server.
  const binary = process.env[E2E_BINARY_VERIFIED_ENV]
  const command = precompileCommand(cssPath, binary)
  // A leftover file would pass the size check below even when this compile
  // writes nothing (the binary exits 1 WITHOUT writing on a fallback compile).
  rmSync(cssPath, { force: true })
  try {
    execFileSync(command.file, [...command.args], {
      encoding: 'utf-8',
      timeout: 30_000,
      cwd: process.cwd(),
      env: command.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    // The compile failed (non-zero exit or timeout). Surface stderr if available
    // so CI logs show the actual reason — silent failures here cause downstream
    // spec flakes that are hard to diagnose.
    const stderr =
      error instanceof Error && 'stderr' in error && error.stderr
        ? String(error.stderr).trim()
        : undefined
    console.warn(
      'CSS pre-compilation failed (non-fatal):',
      error instanceof Error ? error.message : error,
      stderr ? `\nstderr: ${stderr}` : ''
    )
    return
  }
  // Fact-based success check: the file must exist with non-zero size.
  // Don't trust stdout — Bun/Effect can emit warnings that would corrupt
  // a `parseInt(stdout)` heuristic.
  try {
    const stat = statSync(cssPath)
    if (stat.size > 0) {
      process.env.TEST_PRECOMPILED_CSS_PATH = cssPath
      precompiledCssHash = hashFile(cssPath)
      console.log(`Pre-compiled CSS: ${(stat.size / 1024).toFixed(1)} KB`)
    } else {
      console.warn(`CSS pre-compilation produced empty file at ${cssPath} (non-fatal)`)
    }
  } catch (error) {
    console.warn(
      `CSS pre-compilation file not found at ${cssPath} (non-fatal):`,
      error instanceof Error ? error.message : error
    )
  }
}

/**
 * Start the in-process support servers every E2E run needs regardless of
 * whether the Docker containers are externally provisioned (CI shared mode)
 * or started here (local dev):
 *   - AI mock server (OpenAI-compatible) — ephemeral port on CI, stable 4100 locally
 *   - Webhook receiver — ephemeral port on CI, stable 4200 locally
 *   - Mock server (OAuth2 + external-HTTP-service stand-in) — ephemeral on CI
 *
 * These are lightweight Bun servers; they live for the lifetime of this global-setup
 * process (which Playwright keeps alive across the whole run), so they remain reachable
 * from every spawned test server. This is the same code path local dev uses — keeping
 * CI and local identical eliminates the "passes locally, 500s in CI" class of bug that
 * starting these servers from short-lived workflow steps would bring.
 */
async function startInProcessServers(): Promise<void> {
  // AI mock server spawns a Bun subprocess — retry covers a transient
  // spawn/bind hiccup on a busy runner.
  //
  // Same ephemeral-port rule as the two siblings below: a machine can still hold 4100
  // from a previous run, and the child's bind failure is indistinguishable from a
  // graceful exit — so the health poll would answer 200 from the STRAY and the run
  // would proceed with a mock nobody owns. Let the OS assign the port instead, and
  // publish the ACTUAL bound port so forked workers resolve it.
  const aiRequestedPort = process.env.AI_TEST_PORT ? parseInt(process.env.AI_TEST_PORT, 10) : 0
  const aiPort = await withRetry(() => startGlobalAiServer(aiRequestedPort), 'AI server startup')
  process.env.AI_TEST_PORT = aiPort.toString()
  console.log(`AI mock server started on port ${aiPort}`)

  // Default to port 0 (OS-assigned ephemeral) to avoid EADDRINUSE collisions when
  // concurrent runs share a machine.
  //
  // Locally too: several git worktrees can run E2E side by side on one dev machine, and
  // a sibling holding a fixed port would abort globalSetup with ZERO tests executed — a
  // worse false signal than a failing test, because it reads as "nothing to test"
  // rather than "something failed". The actual port is logged below either way, and
  // WEBHOOK_TEST_PORT pins it explicitly when you genuinely need a predictable one.
  const webhookRequestedPort = process.env.WEBHOOK_TEST_PORT
    ? parseInt(process.env.WEBHOOK_TEST_PORT, 10)
    : 0
  const webhookPort = await startGlobalWebhookReceiver(webhookRequestedPort)
  process.env.WEBHOOK_TEST_PORT = webhookPort.toString()
  console.log(`Webhook receiver started on port ${webhookPort}`)

  const mockServerRequestedPort = process.env.MOCK_SERVER_PORT
    ? parseInt(process.env.MOCK_SERVER_PORT, 10)
    : 0
  const mockServerPort = await startGlobalMockServer(mockServerRequestedPort)
  process.env.MOCK_SERVER_PORT = mockServerPort.toString()
  console.log(`Mock server started on port ${mockServerPort}`)
}

/** Tear down the in-process support servers started by {@link startInProcessServers}. */
async function stopInProcessServers(): Promise<void> {
  await stopGlobalAiServer()
  await stopGlobalWebhookReceiver()
  await stopGlobalMockServer()
}

/**
 * Verify the shared stylesheet was not mutated during the run, then remove it.
 *
 * The published file is a read-only baseline shared by EVERY spawned test server
 * (`SOVRIUM_CSS_FILE`), and the apps whose stamp it matches serve it verbatim. A single
 * server that writes to it therefore repaints every such page that follows, in every
 * worker, deterministically and with no trace in the poisoned spec's own result.
 *
 * That is far too quiet to leave unguarded, so a changed hash fails the run outright
 * rather than merely warning. The boot-time search-index pre-render does not emit the
 * artifact (`emitPrecompiledCss` in `generate-static.ts`); this catches any other
 * writer.
 */
/**
 * The Tailwind compile cache directory this run created, or `undefined` when
 * the caller supplied `SOVRIUM_TAILWIND_CACHE_DIR` (then it is theirs to keep).
 */
let ownedTailwindCacheDir: string | undefined

/**
 * One Tailwind compile cache per run, shared by every server it boots.
 *
 * `SOVRIUM_TAILWIND_CACHE_DIR` reaches every spawned server through the `SOVRIUM_*`
 * forwarding in `buildServerEnv` (and the CLI helpers' full `process.env`), so setting
 * it here, before the workers fork, is the one line that wires it. Set only when
 * absent: a developer pointing it somewhere on purpose keeps that directory, and
 * teardown never deletes it.
 */
function provisionTailwindCacheDir(): void {
  if (process.env.SOVRIUM_TAILWIND_CACHE_DIR) return
  ownedTailwindCacheDir = mkdtempSync(join(tmpdir(), 'sovrium-e2e-tailwind-'))
  process.env.SOVRIUM_TAILWIND_CACHE_DIR = ownedTailwindCacheDir
}

function cleanupTailwindCacheDir(): void {
  if (ownedTailwindCacheDir === undefined) return
  rmSync(ownedTailwindCacheDir, { recursive: true, force: true })
  ownedTailwindCacheDir = undefined
}

/**
 * `SOVRIUM_E2E_BINARY`: verify the named binary ONCE, loudly, before any
 * worker forks, and hand the verdict down so no worker re-hashes the tree.
 *
 * A stale or missing binary throws here with the rebuild command — the run
 * stops before a single spec validates old code. Runs AFTER
 * `ensureBinaryForTestRun`, so a run with the `@packaging` tier in scope has
 * already rebuilt a stale `./sovrium` by the time it is checked.
 */
function verifyE2eBinary(): void {
  const binary = e2eBinaryPath()
  if (binary === undefined) return
  const reason = assertE2eBinaryFresh(binary)
  process.env[E2E_BINARY_VERIFIED_ENV] = binary
  console.log(`E2E servers run the compiled binary ${binary} (${reason})`)
}

async function cleanupPrecompiledCss(): Promise<void> {
  const cssPath = process.env.TEST_PRECOMPILED_CSS_PATH
  if (!cssPath) return

  let mutation: string | undefined
  if (precompiledCssHash) {
    try {
      const currentHash = hashFile(cssPath)
      if (currentHash !== precompiledCssHash) {
        mutation =
          `The shared pre-compiled stylesheet was MODIFIED during this run.\n` +
          `  Path:     ${cssPath}\n` +
          `  Expected: ${precompiledCssHash}\n` +
          `  Actual:   ${currentHash}\n` +
          `  This file is a read-only baseline served verbatim by every ` +
          `zero-config test server, so any write to it silently repaints ` +
          `unrelated specs' pages and corrupts their visual baselines.\n` +
          `  Find the writer: it is a process given SOVRIUM_CSS_FILE that ` +
          `reaches writePrecompiledCSS() (src/infrastructure/css/cache/css-cache-service.ts).`
      }
    } catch {
      // File already gone — nothing to verify.
    }
  }

  try {
    const { unlink } = await import('node:fs/promises')
    await unlink(cssPath)
  } catch {
    // Ignore cleanup errors
  }

  if (mutation) {
    throw new Error(mutation)
  }
}

/**
 * Resolve the Colima Docker socket, rather than assuming where it lives.
 *
 * A hardcoded `unix://$HOME/.colima/docker.sock` exists on a stock Colima install:
 * Colima binds BOTH a profile socket at `~/.colima/<profile>/docker.sock` and a
 * top-level `~/.colima/docker.sock` (two distinct sockets, not a symlink). It stops
 * being right the moment Colima runs under a non-`default` profile (`colima start -p
 * <name>`), and when it does the failure surfaces as testcontainers reporting every
 * discovery strategy "not applicable" — a symptom several steps removed from the wrong
 * path that caused it.
 *
 * Docker's own context is the authority for where the daemon listens, so ask it
 * first and only fall back to probing the conventional locations. If neither
 * yields a socket that exists, FAIL LOUDLY: writing an unverified DOCKER_HOST
 * turns a clear "no socket here" into an opaque container-startup failure much
 * later, and a value we could not verify is worse than no value at all.
 *
 * Not reached on CI: the `E2E_SHARED_CONTAINERS === 'true'` branch returns long
 * before this, and the Linux runner uses `/var/run/docker.sock` with a `default`
 * context in any case.
 */
function resolveColimaDockerHost(dockerPath: string): string {
  // 1. Ask Docker where the current context actually points.
  const endpoint = (() => {
    try {
      return execSync(`${dockerPath} context inspect --format '{{.Endpoints.docker.Host}}'`, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch {
      return ''
    }
  })()

  if (endpoint.startsWith('unix://')) {
    const socketPath = endpoint.slice('unix://'.length)
    if (socketExists(socketPath)) return endpoint
  }

  // 2. Fall back to the conventional layouts, newest first.
  const home = process.env.HOME ?? ''
  const candidates = [
    join(home, '.colima', 'default', 'docker.sock'),
    join(home, '.colima', 'docker.sock'),
  ]
  const found = candidates.find((candidate) => socketExists(candidate))
  if (found) return `unix://${found}`

  // 3. Nothing verifiable — say exactly what was tried.
  throw new Error(
    'Docker context is "colima" but no Colima socket could be found.\n' +
      `  ${dockerPath} context inspect reported: ${endpoint || '(no usable endpoint)'}\n` +
      `  Probed: ${candidates.join(', ')}\n` +
      '  Start Colima (`colima start`), or if it runs under a non-default profile\n' +
      '  export DOCKER_HOST=unix://$HOME/.colima/<profile>/docker.sock before the run.\n' +
      '  Refusing to set an unverified DOCKER_HOST: a wrong value fails later and\n' +
      '  much less legibly, as testcontainers reporting every strategy "not applicable".'
  )
}

/** True when `path` exists AND is a unix socket — an ordinary file is not one. */
function socketExists(path: string): boolean {
  try {
    return statSync(path).isSocket()
  } catch {
    return false
  }
}

/**
 * Drop the test databases THIS run created, whatever their age, and say how
 * many. A test drops its own database on teardown; what is left here is a
 * crashed or interrupted worker's clone, which on the CI shared container the
 * age-aware orphan sweep would otherwise keep for 30 minutes. Best-effort: a
 * teardown never fails a run.
 */
async function dropThisRunsDatabases(
  connectionUrl: string | undefined,
  existing?: DatabaseTemplateManager
): Promise<void> {
  const runTag = currentE2eRunTag()
  if (runTag === undefined) return
  if (existing === undefined && connectionUrl === undefined) return
  const manager = existing ?? new DatabaseTemplateManager(connectionUrl ?? '')
  try {
    const dropped = await manager.dropRunDatabases(runTag)
    console.log(`[e2e-teardown] dropped ${dropped} leftover test database(s) of run ${runTag}`)
  } finally {
    if (existing === undefined) await manager.close()
  }
}

/**
 * Watch for the host freezing under us.
 *
 * A host sleep mid-run freezes every Playwright worker with it, and the suite reports
 * the damage as ordinary test failures — a stall group of exactly `workers` tests all
 * timing out at 180 s, then a cascade of `Server exited before starting (code 1)` once
 * MinIO's 15-minute SigV4 window has been blown. Nothing in that output says the
 * machine was asleep.
 *
 * The probe lives HERE rather than in `scripts/dev/e2e-run.ts` because globalSetup
 * runs for EVERY Playwright invocation — including `bun run quality`'s Smart
 * E2E step and any ad-hoc `bunx playwright test`, both of which bypass the
 * `test:e2e*` scripts and so never reach the wrapper. One probe in the
 * orchestrator process is enough: a host-level suspend freezes the whole
 * machine, so per-worker probes would only duplicate the finding.
 *
 * Skipped on CI, where the runner does not sleep and the extra timer would be
 * noise. See `specs/host-suspend-detector.ts` for why detection triggers
 * on the wall clock and only the LABEL depends on the monotonic clock.
 */
function startSuspendWatch(): () => void {
  if (process.env.CI) return () => {}

  const probe = startHostSuspendProbe({
    logPath: join(process.cwd(), SUSPEND_LOG_RELATIVE_PATH),
  })

  return () => {
    const banner = formatBanner(probe.stop())
    if (banner) console.error(banner)
  }
}

export default async function globalSetup() {
  // `bun test:e2e*` refuses this earlier; a run that calls Playwright itself
  // (CI, a script) reaches only here.
  const databaseRefusal = e2eDatabaseRefusal(process.argv.slice(2), process.env)
  if (databaseRefusal !== undefined) throw new Error(databaseRefusal)

  console.log('Starting test environment...')

  const reportSuspends = startSuspendWatch()

  // The @packaging tier (specs/infrastructure/binary-packaging-tier/) runs the REAL
  // compiled ./sovrium, and `requireExecutableBinary` hard-throws when it is absent. CI
  // builds it inline before this step; locally, a run that greps @regression sweeps the
  // packaging tier in, and would fail those specs on a clean checkout.
  //
  // Build it here when, and only when, the packaging tier is actually in scope
  // for this invocation, and only when the binary is missing or stale relative to
  // a content fingerprint of its build inputs. A current binary costs ~420 ms to
  // verify; a narrow run (`playwright test <spec paths>`, which is what
  // check-quality.ts's smart-E2E emits) costs nothing at all. See
  // scripts/build/ensure-binary.ts for the scope rule and its stated limits.
  //
  // Placed above the CI shared-container early-return so BOTH branches get it —
  // in CI the workflow's concurrent build has already written the stamp, so this
  // re-verifies and does not rebuild.
  const binaryGate = ensureBinaryForTestRun()
  if (binaryGate.rebuilt) {
    console.log(`Compiled ./sovrium for the @packaging tier (${binaryGate.reason})`)
  }
  verifyE2eBinary()
  provisionTailwindCacheDir()

  // SSRF guarding is ALWAYS ON by default (security-posture.ts). The ~30
  // webhook / http / mock-server suites legitimately fetch loopback targets
  // (127.0.0.1:42xx). Set the narrow private-outbound opt-out HERE — at the
  // very top, BEFORE the CI-shared-containers early-return below — so BOTH the
  // CI-shared and local branches inherit it. Workers are forked after
  // globalSetup runs, so they inherit this process.env; the server fixture
  // (specs/fixtures/server.ts) forwards SOVRIUM_* to spawned servers, so the
  // spawned servers see it too. Specs that need SSRF enforcement ACTIVE (e.g.
  // remote-schema-ssrf.spec.ts) explicitly BLANK this flag in their spawn env.
  process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'

  // One tag per Playwright run, inherited by every worker and appended to each
  // test database name (`generateTestDatabaseName`), so the teardowns below can
  // drop exactly this run's leftovers on a container concurrent runs share.
  process.env[E2E_RUN_TAG_ENV] = newE2eRunTag()

  // CI shared containers mode: PostgreSQL / Mailpit / MinIO were already
  // started by setup-shared-containers.ts and are torn down by the
  // e2e-teardown job. We still start the lightweight in-process servers
  // (AI mock / webhook receiver / mock server) and pre-compile CSS HERE —
  // those are NOT shared across jobs and must run in this long-lived
  // global-setup process so they stay reachable for the whole run.
  const referenceMachine = perfMachine() === REFERENCE_MACHINE
  if (process.env.E2E_SHARED_CONTAINERS === 'true' && process.env.TEST_DATABASE_CONTAINER_URL) {
    if (referenceMachine) {
      throw new Error(
        '[reference-machine] REFUSED: a shared PostgreSQL is not confined with the server'
      )
    }
    console.log('Using shared containers (CI mode) — skipping Docker container startup')
    await startInProcessServers()
    precompileDefaultCss()
    writeFullCorpusCss()
    console.log('Test environment ready (shared-container mode)')
    return async () => {
      console.log('Cleaning up in-process servers (shared-container mode)...')
      await dropThisRunsDatabases(process.env.TEST_DATABASE_CONTAINER_URL)
      await stopInProcessServers()
      await cleanupPrecompiledCss()
      cleanupFullCorpusCss()
      cleanupTailwindCacheDir()
      reportSuspends()
    }
  }

  // Ensure Docker daemon is running (auto-install/start if needed)
  // On macOS: auto-installs Colima if no Docker found
  // On Linux/Windows: starts existing Docker installation
  await withRetry(() => ensureDockerRunning(), 'Docker startup')

  // Configure testcontainers for Colima BEFORE any container starts
  // Colima maps the socket to the standard Docker path inside the VM
  // Find docker executable
  const dockerPath =
    ['/opt/homebrew/bin/docker', '/usr/local/bin/docker', '/usr/bin/docker'].find((path) => {
      try {
        execSync(`test -x ${path}`, { stdio: 'ignore' })
        return true
      } catch {
        return false
      }
    }) || 'docker'

  const currentContext = execSync(`${dockerPath} context show`, { encoding: 'utf-8' }).trim()
  if (currentContext === 'colima') {
    // Point DOCKER_HOST at the REAL Colima socket, resolved rather than assumed.
    process.env.DOCKER_HOST = resolveColimaDockerHost(dockerPath)
    // But tell testcontainers to mount the VM's socket path
    process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE = '/var/run/docker.sock'
  }

  // Start Mailpit container for email testing (with retry for flaky Docker networking)
  await withRetry(() => startGlobalMailpit(), 'Mailpit startup')

  // Start MinIO container for storage testing (with retry for flaky Docker networking)
  const minio = await withRetry(() => startGlobalMinio(), 'MinIO startup')
  process.env.MINIO_PORT = minio.port.toString()
  console.log(`MinIO started on port ${minio.port}`)

  // Start the lightweight in-process support servers (AI mock / webhook
  // receiver / mock server) — shared with the CI shared-container branch
  // above so both paths are identical.
  await startInProcessServers()

  // Dynamic import of testcontainers AFTER Docker config is fixed
  const { PostgreSqlContainer } = await import('@testcontainers/postgresql')

  // Start PostgreSQL container (with retry for transient Docker issues).
  // `SOVRIUM_E2E_POSTGRES_IMAGE` swaps the image for one local run (an optional
  // lane on an image carrying PostGIS, say); unset, every run is unchanged. It
  // reaches this local path only: CI's shared container
  // (`specs/ci/setup-shared-containers.ts`) reuses a container by NAME and
  // would keep its old image, so it deliberately does not read the variable.
  // `perf:check --reference-machine`: PostgreSQL and every server in ONE container
  // capped at 2 CPUs / 4 GiB, read back and refused when it did not take
  // (`./fixtures/reference-machine.ts`). Never retried: a second try is not a
  // reason to trust the first's refusal less.
  const image = process.env.SOVRIUM_E2E_POSTGRES_IMAGE ?? 'pgvector/pgvector:pg16'
  const reference = referenceMachine
    ? await startReferenceMachine({
        projectRoot: process.cwd(),
        image,
        cpuset: process.env[REFERENCE_CPUSET_ENV] ?? '',
      })
    : undefined
  const container =
    reference === undefined
      ? await withRetry(
          () => new PostgreSqlContainer(image).withCommand(e2ePostgresCommandArgs()).start(),
          'PostgreSQL container startup'
        )
      : undefined
  if (reference !== undefined) process.env[REFERENCE_CONTAINER_ENV] = reference.containerId

  const connectionUrl = reference?.connectionUri ?? container?.getConnectionUri() ?? ''

  // Store connection URL for test workers
  process.env.TEST_DATABASE_CONTAINER_URL = connectionUrl

  // Create template manager and initialize template database (with retry for DB setup)
  const templateManager = new DatabaseTemplateManager(connectionUrl)
  await withRetry(() => templateManager.createTemplate(), 'Database template creation')

  // Pre-compile default CSS once for all test servers (saves ~500ms-2s per server start).
  // Tests with custom themes will still compile fresh CSS at runtime.
  precompileDefaultCss()
  // The whole-corpus stylesheet, a reference for specs weighing what an app is served.
  writeFullCorpusCss()

  console.log('Test environment ready')

  // Return teardown function
  return async () => {
    console.log('Cleaning up environment...')
    await dropThisRunsDatabases(undefined, templateManager)
    await templateManager.cleanup()
    await (reference ?? container)?.stop()
    await stopGlobalMailpit()
    await stopGlobalMinio()
    await stopInProcessServers()
    await cleanupPrecompiledCss()
    cleanupFullCorpusCss()
    cleanupTailwindCacheDir()
    // Last, so a frozen run's banner is the final thing on screen rather than
    // being scrolled away by cleanup chatter.
    reportSuspends()
  }
}
