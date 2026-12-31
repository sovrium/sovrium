/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { readListenerState } from '@/specs/fixtures/cli-server-readiness'
import { generateSigningKey } from '@/specs/fixtures/host-actions'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import {
  CURRENT_VERSION,
  FAKE_BINARY,
  FAKE_VERSION,
  ORIGINAL_BINARY,
  RATE_LIMITED_REPLY,
  RATE_LIMIT_RESET_EPOCH_SECONDS,
  SESSION_ADVISORY,
  OLD_WEBHOOK_ADVISORY,
  WITHDRAWN_EXPORT_ADVISORY,
  UNFIXED_UPLOAD_ADVISORY,
  LATEST_RELEASE_PATH,
  ADVISORIES_PATH,
  advisory,
  checkEnv,
  freshHome,
  releaseEnv,
  startReleaseServer,
  statusReads,
} from '@/specs/helpers/release-host'
import type { SigningKey } from '@/specs/fixtures/host-actions'
import type { FakeAdvisory, Recorded } from '@/specs/helpers/release-host'

/**
 * E2E Tests for `sovrium update` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/update.md
 *
 * These tests cover the *invocation contract* of `sovrium update`: subcommand
 * dispatch, no-args parsing, error formatting on network failure, and the
 * source-aware dispatch (binary self-replace vs. delegating to Homebrew/Scoop
 * vs. instructing for Docker). They do NOT exercise the privileged
 * atomic-replace path against a real release.
 *
 * Test seams (consumed by `src/cli/commands/update.ts`):
 * - `SOVRIUM_INSTALL_METHOD` forces the detected install method. Without it,
 *   detection reads no environment at all: it looks only at the running
 *   binary's own path — `…/Cellar/sovrium/…` is Homebrew, `…/scoop/apps/sovrium/…`
 *   is Scoop (case- and separator-insensitive) — and otherwise falls through to
 *   `binary`. Docker is never inferred; the official image declares itself by
 *   setting `SOVRIUM_INSTALL_METHOD=docker`, as the desktop app does with
 *   `desktop`. The override is what lets the `homebrew`/`scoop`/`docker`
 *   branches be exercised at all on a CI runner that has none of those package
 *   managers installed. Only the values in `INSTALL_METHODS` are honoured;
 *   anything else is ignored and detection runs.
 * - `SOVRIUM_DISABLE_NETWORK` skips all network calls (offline).
 * - `SOVRIUM_UPDATE_API_HOST` redirects the GitHub API host (point at an
 *   unroutable IP to force the failure path).
 * - `SOVRIUM_UPDATE_DRY_RUN` prints the package-manager command instead of
 *   spawning it.
 * - `SOVRIUM_UPDATE_DOWNLOAD_HOST` redirects the release-asset host, and
 *   `SOVRIUM_UPDATE_INSTALL_PATH` names the binary to replace instead of the
 *   running executable. Both API and download hosts are reached over plain
 *   HTTP only when they are a loopback address, which is what lets
 *   `startReleaseServer` stand in for GitHub. The install-path seam is
 *   load-bearing for safety: under `bun run src/cli/index.ts` the running
 *   executable is Bun itself, which a successful self-replace would overwrite.
 * - `SOVRIUM_UPDATE_SIGNING_KEYS` (`<id>:<base64>[,…]`, the format of
 *   `SOVRIUM_BUNDLE_PUBLIC_KEYS`) replaces the release signing keys the binary
 *   embeds, so a spec can sign its stand-in release with a key it has just
 *   generated. It is honoured ONLY when the download host is a loopback
 *   address: a release fetched from anywhere else is always judged against the
 *   embedded keys, so the seam can never make a real download trust a key the
 *   binary does not ship.
 */

/** The same, trusting `key` as the only release signing key. */
const signedReleaseEnv = (
  release: { readonly host: string; readonly installPath: string },
  key: SigningKey
) => ({ ...releaseEnv(release), SOVRIUM_UPDATE_SIGNING_KEYS: key.publicKeysEntry })

/** The requests for a release's files: any of them means something was downloaded. */
const downloads = (requests: Recorded) =>
  requests.filter((r) => r.path.includes('/releases/download/'))

/** The last non-empty line of an output: where every notice puts its upgrade command. */
const lastLine = (output: string): string =>
  output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1) ?? ''

/** The line of an output that names `id`, or '' when none does. */
const lineNaming = (output: string, id: string): string =>
  output.split('\n').find((line) => line.includes(id)) ?? ''

/** The `Options:` row of a help text that describes `flag`, or '' when none does. */
const optionRow = (help: string, flag: string): string =>
  help.split('\n').find((line) => line.trimStart().startsWith(`${flag} `)) ?? ''

/** A version newer than the running one, given to `--latest`: not the one the stand-in names newest. */
const OFFERED_VERSION = '900.0.0'

/** Covers the running version, and the offered version is the release that fixes it. */
const FIXED_BY_OFFER_ADVISORY = advisory({
  id: 'GHSA-2fgh-7qmv-x3rc',
  severity: 'critical',
  summary: 'Password reset link accepted twice',
  range: `<= ${CURRENT_VERSION}`,
  patched: OFFERED_VERSION,
})

/** Names a fix before the offered version, while its range still covers that version. */
const INCOMPLETE_FIX_ADVISORY = advisory({
  id: 'GHSA-h8jw-5cxp-q6mg',
  severity: 'medium',
  summary: 'Calendar feed readable after its link is revoked',
  range: `>= 0.31.0, <= ${OFFERED_VERSION}`,
  patched: '899.0.0',
})

/** Covers the running version, and a release before the offered one fixes it. */
const EARLIER_FIX_ADVISORY = advisory({
  id: 'GHSA-v9rf-3m2w-j7qx',
  severity: 'low',
  summary: 'Form draft kept after its owner is removed',
  range: '< 850.0.0',
  patched: '850.0.0',
})

/** Published without saying which versions it covers; `patched` is the fix it names, if any. */
const advisoryWithoutRange = (patched: string | null) =>
  advisory({
    id: 'GHSA-9pjr-5w3f-m2hx',
    severity: 'high',
    summary: 'Shared calendar readable by a removed member',
    range: null,
    patched,
  })

/** One advisory as the JSON release status lists it. */
const statusEntry = (
  { ghsa_id, severity, summary, html_url }: FakeAdvisory,
  fix: { readonly fixedIn: string | null; readonly fixedByLatest: boolean }
) => ({ id: ghsa_id, severity, summary, url: html_url, ...fix })

/** What the JSON release status says of advisories that were not established. */
const unreadAdvisories = (read: 'advisories' | 'network', message: unknown) => ({
  advisories: null,
  failure: { read, message },
})

/** The one JSON document `--json` prints: stdout parses whole, so nothing stands beside it. */
const expectOneDocument = (result: {
  readonly stdout: string
  readonly stderr: string
}): Readonly<Record<string, unknown>> => {
  expect(result.stdout, `stdout is one JSON document. stderr: ${result.stderr}`).toMatch(
    /^\{[^]*\}\n?$/
  )
  return JSON.parse(result.stdout) as Readonly<Record<string, unknown>>
}

/**
 * Boot `sovrium start` on a minimal app, keeping stdout and stderr APART (the
 * shared fixtures merge them, and the startup notice's stream is a criterion),
 * and stop it once it serves and `until` holds, after `settleMs` more.
 *
 * The cooldown of the automatic check lives under the user's home
 * (`~/.sovrium/last-update-check`), so each boot is given its own `HOME`: a
 * fresh one for a first start, the same one again for a second start within
 * the window. Lock and data directories are private to the boot. If `until`
 * never holds, the boot stops at the deadline and the caller's assertions say
 * what was missing.
 */
const startAndWatch = async (options: {
  readonly configPath: string
  readonly home: string
  readonly env: Readonly<Record<string, string>>
  readonly until?: (output: { readonly stdout: string; readonly stderr: string }) => boolean
  readonly settleMs?: number
}): Promise<{ readonly stdout: string; readonly stderr: string; readonly served: boolean }> => {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-update-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-update-data-'))
  const child = spawn(...sovriumArgv(['start', options.configPath]), {
    env: {
      ...childBaseEnv(),
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      PORT: '0',
      INVOCATION_ID: '',
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      HOME: options.home,
      // Stated, never inherited: the runner exports `SOVRIUM_UPDATE_CHECK=off`
      // to every child, so the switch is set here and a caller's `env` wins.
      SOVRIUM_UPDATE_CHECK: 'on',
      SOVRIUM_DISABLE_NETWORK: '',
      ...options.env,
    },
    stdio: 'pipe',
  })
  const out: string[] = []
  const err: string[] = []
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => out.push(chunk))
  child.stderr?.on('data', (chunk: string) => err.push(chunk))
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))

  const deadline = Date.now() + 25_000
  const until = options.until ?? (() => true)
  let served = false
  while (Date.now() < deadline && child.exitCode === null) {
    const output = { stdout: out.join(''), stderr: err.join('') }
    served = readListenerState(output.stdout + output.stderr).servingPort !== null
    if (served && until(output)) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 1000))
  child.kill('SIGTERM')
  const killTimer = setTimeout(() => child.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(killTimer)
  await rm(lockDir, { recursive: true, force: true })
  await rm(dataDir, { recursive: true, force: true })
  return { stdout: out.join(''), stderr: err.join(''), served }
}

/** A notice of either level has been printed, on either stream. */
const noticePrinted = (output: { readonly stdout: string; readonly stderr: string }) =>
  /Update available|Security update|new version of Sovrium/.test(output.stdout + output.stderr)

/** The app every start-notice spec boots: nothing in it bears on the release status. */
const NOTICE_APP = JSON.stringify({ name: 'atelier-marceau' })

test.describe('US-CLI-COMMANDS-UPDATE: `sovrium update` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-UPDATE-001: `sovrium update --help` exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium update --help` is invoked
      const { exitCode } = await captureCliCommand('update', ['--help'], { timeout: 15_000 })

      // THEN: Exits 0 — the subcommand is reachable from dispatch
      expect(exitCode).toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-002: `sovrium update` prints the current installed version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available, package.json has a real version
      const pkg = JSON.parse(await readFile('package.json', 'utf-8'))
      const expectedVersion = pkg.version

      // WHEN: `sovrium update` runs as a binary install with the network
      // disabled (so no atomic-replace is attempted under test).
      const { stdout, stderr } = await captureCliCommand('update', [], {
        env: { SOVRIUM_INSTALL_METHOD: 'binary', SOVRIUM_DISABLE_NETWORK: '1' },
        timeout: 15_000,
      })

      // THEN: The current version appears in the combined output
      expect(stdout + stderr).toContain(expectedVersion)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-003: network unavailable exits non-zero with a clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary install with the GitHub API host overridden to an
      // unroutable address (TEST-NET-1 per RFC 5737, guaranteed unreachable).
      // WHEN: `sovrium update` is invoked
      const { stderr, exitCode } = await captureCliCommand('update', [], {
        env: {
          SOVRIUM_INSTALL_METHOD: 'binary',
          SOVRIUM_UPDATE_API_HOST: '192.0.2.1',
          NODE_OPTIONS: '--dns-result-order=ipv4first',
        },
        timeout: 30_000,
      })

      // THEN: Exits non-zero and stderr names the network failure
      expect(exitCode).not.toBe(0)
      expect(stderr.length).toBeGreaterThan(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-004: does not emit "An error has occurred" banner on any failure',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary install forced into a deterministic network failure
      // WHEN: `sovrium update` runs against an unroutable API host
      const { stderr, stdout } = await captureCliCommand('update', [], {
        env: {
          SOVRIUM_INSTALL_METHOD: 'binary',
          SOVRIUM_UPDATE_API_HOST: '192.0.2.1',
        },
        timeout: 30_000,
      })

      // THEN: Output never collapses to the generic placeholder banner.
      // The handler must surface its own diagnostic, not the Effect default.
      expect(stderr).not.toMatch(/^An error has occurred\.?\s*$/m)
      expect(stdout).not.toMatch(/^An error has occurred\.?\s*$/m)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-005: a Homebrew install delegates to `brew upgrade sovrium/tap/sovrium`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Homebrew-managed install (dry-run so brew is not actually invoked)
      // WHEN: `sovrium update` is invoked
      const { stdout, exitCode } = await captureCliCommand('update', [], {
        env: { SOVRIUM_INSTALL_METHOD: 'homebrew', SOVRIUM_UPDATE_DRY_RUN: '1' },
        timeout: 15_000,
      })

      // THEN: It resolves to the fully-qualified tap formula (bare `sovrium`
      // fails to resolve when the tap isn't tapped), exits cleanly
      expect(stdout).toContain('brew upgrade sovrium/tap/sovrium')
      expect(exitCode).toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-006: a Scoop install delegates to `scoop update sovrium`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A Scoop-managed install (dry-run so scoop is not actually invoked)
      // WHEN: `sovrium update` is invoked
      const { stdout, exitCode } = await captureCliCommand('update', [], {
        env: { SOVRIUM_INSTALL_METHOD: 'scoop', SOVRIUM_UPDATE_DRY_RUN: '1' },
        timeout: 15_000,
      })

      // THEN: It resolves to the Scoop update command, exits cleanly
      expect(stdout).toContain('scoop update sovrium')
      expect(exitCode).toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-007: a Docker install instructs `docker pull` (no self-update)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A container install (a container cannot replace its own image)
      // WHEN: `sovrium update` is invoked
      const { stdout, exitCode } = await captureCliCommand('update', [], {
        env: { SOVRIUM_INSTALL_METHOD: 'docker' },
        timeout: 15_000,
      })

      // THEN: It prints the `docker pull` instruction, exits cleanly
      expect(stdout).toContain('docker pull ghcr.io/sovrium/sovrium:latest')
      expect(exitCode).toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-008: `npm` is not an install method — no deprecation notice is printed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The npm distribution is retired, so `npm` is no longer one of the
      // recognised install methods. `SOVRIUM_INSTALL_METHOD=npm` is therefore an
      // unrecognised value: the override is ignored and detection runs normally.
      //
      // Detection keys off the running binary's path, so the fall-through
      // depends on where the executable under test lives. We therefore do NOT
      // assert which method it lands on — that is detection's contract, not
      // this criterion's. Instead we keep the run inert whatever it resolves
      // to, and assert only the durable claim: the npm deprecation notice is gone.
      //   - `SOVRIUM_UPDATE_DRY_RUN` — if a package-manager branch resolved, it
      //     prints its command instead of spawning it.
      //   - `SOVRIUM_DISABLE_NETWORK` — the binary branch never reaches the
      //     download/self-replace path.
      // WHEN: `sovrium update` runs with the retired value forced
      const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
        env: {
          SOVRIUM_INSTALL_METHOD: 'npm',
          SOVRIUM_DISABLE_NETWORK: '1',
          SOVRIUM_UPDATE_DRY_RUN: '1',
        },
        timeout: 15_000,
      })

      // THEN: The npm deprecation notice is never printed, and the run exits 0
      expect(stdout + stderr).not.toContain('The sovrium npm package is deprecated')
      expect(exitCode).toBe(0)
    }
  )

  // ─── The desktop install (ADR-036 D8) ─────────────────────────────────────

  test(
    'CLI-COMMANDS-UPDATE-009: a desktop install declines and names the Sovrium app as the updater',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the marker the desktop shell sets on the sidecar it supervises.
      // The shell carries its own signed updater, so a binary that also updated
      // itself would leave the pair mismatched.
      // WHEN: `sovrium update` is invoked under it
      const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
        env: { SOVRIUM_INSTALL_METHOD: 'desktop' },
        timeout: 15_000,
      })

      // THEN: it says who owns the update, and exits 0 the way the docker branch
      // does — both are "this install is managed elsewhere, here is where", and
      // a non-zero exit would report a correct refusal as a failure.
      expect(exitCode).toBe(0)
      expect(stdout + stderr).toMatch(/Sovrium app/i)
      expect(stdout + stderr).not.toContain('brew upgrade')
      expect(stdout + stderr).not.toContain('scoop update')
      expect(stdout + stderr).not.toContain('docker pull')
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-010: a desktop install reaches neither a package manager nor the network',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an environment rigged so that EVERY other branch is observable.
      // `SOVRIUM_UPDATE_DRY_RUN` makes a package-manager branch print its
      // command instead of spawning it, and an unroutable API host makes the
      // binary branch fail loudly. So if the desktop marker were ignored and
      // detection fell through, this invocation could not stay quiet.
      const desktopEnv = {
        SOVRIUM_INSTALL_METHOD: 'desktop',
        SOVRIUM_UPDATE_DRY_RUN: '1',
        SOVRIUM_UPDATE_API_HOST: '192.0.2.1',
      }

      // WHEN: `sovrium update` runs under the desktop marker
      const desktop = await captureCliCommand('update', [], { env: desktopEnv, timeout: 30_000 })

      // THEN: it exits 0 with no package-manager command and no network failure
      expect(desktop.exitCode).toBe(0)
      expect(desktop.stdout).not.toMatch(/brew|scoop|powershell/i)
      expect(desktop.stderr).not.toMatch(/could not reach|releases api/i)

      // AND: the SAME environment with the marker removed does reach one of
      // those branches. Without this control the assertions above would hold
      // for a command that simply printed nothing, and an unrecognised value
      // falling through to `binary` would pass on a host with no network.
      const fallThrough = await captureCliCommand('update', [], {
        env: { ...desktopEnv, SOVRIUM_INSTALL_METHOD: 'binary' },
        timeout: 30_000,
      })
      expect(fallThrough.exitCode).not.toBe(0)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-011: a release whose checksum cannot be fetched is refused and nothing is replaced',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release whose archive is published but whose .sha256 is not
      const release = await startReleaseServer({ withChecksum: false })
      try {
        // WHEN: a binary install runs `sovrium update`
        const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
          env: releaseEnv(release),
          timeout: 30_000,
        })

        // THEN: it exits 1, says the checksum could not be verified, names the
        // opt-out, and leaves the installed binary byte-for-byte as it was
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/checksum/i)
        expect(stderr).toContain('Nothing was replaced')
        expect(stderr).toContain('--insecure-skip-checksum')
        expect(stdout + stderr).not.toContain('installed without verification')
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-012: `--insecure-skip-checksum` installs without verification and says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same release with no published checksum
      const release = await startReleaseServer({ withChecksum: false })
      try {
        // WHEN: the operator explicitly opts out of verification
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'update',
          ['--insecure-skip-checksum'],
          { env: releaseEnv(release), timeout: 30_000 }
        )

        // THEN: the new binary replaces the old one, and the output warns that
        // it was not verified
        expect(exitCode).toBe(0)
        expect(stdout + stderr).toMatch(/checksum not verified/i)
        expect(stdout + stderr).toContain('--insecure-skip-checksum')
        expect(stdout + stderr).toContain(`Sovrium v${FAKE_VERSION}`)
        expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-013: a release signed by a trusted release key is verified and installed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release with its checksum, signed by the release key the
      // binary trusts
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: (archive) => releaseKey.sign(archive),
      })
      try {
        // WHEN: a binary install runs `sovrium update`
        const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
          env: signedReleaseEnv(release, releaseKey),
          timeout: 30_000,
        })

        // THEN: both checks pass, the result says the signature was verified,
        // and the new binary replaced the old one
        expect(exitCode).toBe(0)
        expect(stdout + stderr).toMatch(/checksum verified/i)
        expect(stdout + stderr).toMatch(/signature verified/i)
        expect(stdout + stderr).toContain(`Sovrium v${FAKE_VERSION}`)
        expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-014: a release with a checksum but no signature is refused and nothing is replaced',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release whose checksum is published and correct, but
      // whose `.sig` is not — the checksum alone comes from the same release
      // page a tamperer would edit, so it proves integrity and never authorship
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({ withChecksum: true })
      try {
        // WHEN: a binary install runs `sovrium update`
        const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
          env: signedReleaseEnv(release, releaseKey),
          timeout: 30_000,
        })

        // THEN: it exits 1, says the signature could not be verified, gives the
        // same report-it guidance as a checksum refusal, names the opt-out, and
        // leaves the installed binary byte for byte as it was
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(stderr).toContain('Nothing was replaced')
        expect(stderr).toContain('security@sovrium.com')
        expect(stderr).toContain('--insecure-skip-checksum')
        expect(stdout + stderr).not.toMatch(/signature verified/i)
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-015: a signature that does not match the downloaded archive is refused and nothing is replaced',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a release whose `.sig` was made by the trusted key over OTHER
      // bytes — an archive swapped after it was signed, its checksum re-written
      // to match the swap
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: () => releaseKey.sign('sovrium-999.0.0 archive as it was signed'),
      })
      try {
        // WHEN: a binary install runs `sovrium update`
        const { stderr, exitCode } = await captureCliCommand('update', [], {
          env: signedReleaseEnv(release, releaseKey),
          timeout: 30_000,
        })

        // THEN: refused like a checksum mismatch, nothing replaced
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(stderr).toContain('Nothing was replaced')
        expect(stderr).toContain('security@sovrium.com')
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-016: a release signed by a key the binary does not trust is refused and nothing is replaced',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a release correctly signed over its own bytes — but by a key that
      // is not among the release keys the binary trusts, as a tamperer holding
      // their own key would sign it, even under the trusted key's name: a
      // `.sig` carries no key id, so only the key bytes can vouch for it
      const releaseKey = generateSigningKey('release-2026')
      const strangerKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: (archive) => strangerKey.sign(archive),
      })
      try {
        // WHEN: a binary install that trusts only the release key updates
        const { stderr, exitCode } = await captureCliCommand('update', [], {
          env: signedReleaseEnv(release, releaseKey),
          timeout: 30_000,
        })

        // THEN: refused, nothing replaced — a valid signature by an unknown key
        // proves nothing about who built the archive
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(stderr).toContain('Nothing was replaced')
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-017: `--insecure-skip-checksum` installs an unsigned release and says neither the checksum nor the signature was verified',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a release with neither a checksum nor a signature
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({ withChecksum: false })
      try {
        // WHEN: the operator explicitly opts out of verification
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'update',
          ['--insecure-skip-checksum'],
          { env: signedReleaseEnv(release, releaseKey), timeout: 30_000 }
        )

        // THEN: the new binary is installed, and both the warning before the
        // download and the result name the signature as well as the checksum
        expect(exitCode).toBe(0)
        expect(stderr).toMatch(/warning:.*--insecure-skip-checksum.*signature/is)
        expect(stdout + stderr).toMatch(/checksum not verified/i)
        expect(stdout + stderr).toMatch(/signature not verified/i)
        expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-018: a rate-limited releases API is reported as a rate limit with its reset time, not as an unreachable API',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      for (const status of [403, 429] as const) {
        // GIVEN: a releases API that has spent this address's anonymous quota,
        // which resets at 14:07 UTC, and no other road to the newest release
        const release = await startReleaseServer({
          withChecksum: true,
          rateLimited: { status, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
        })
        try {
          // WHEN: a binary install runs `sovrium update` in a UTC shell
          const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
            env: { ...releaseEnv(release), TZ: 'UTC' },
            timeout: 30_000,
          })

          // THEN: it names the real cause and when it ends, and how to avoid it
          expect(exitCode, `answer ${status}`).toBe(1)
          expect(stderr).toContain('GitHub API rate limit reached')
          expect(stderr).toContain('resets at 14:07')
          expect(stderr).toContain('GITHUB_TOKEN')

          // THEN: it does not claim the API could not be reached, and nothing was replaced
          expect(stdout + stderr).not.toMatch(/could not reach/i)
          expect(stderr).toContain('Nothing was replaced')
          expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-019: with a token in GITHUB_TOKEN or GH_TOKEN, a releases API host other than https://api.github.com and every download get no authorization header, and the update still installs',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release, signed by the release key the binary trusts,
      // served by a stand-in for the API host that is not https://api.github.com.
      // A GitHub token belongs to GitHub's API alone; that it reaches
      // https://api.github.com, and that GH_TOKEN wins over GITHUB_TOKEN, cannot
      // be observed from a loopback stand-in and is pinned by the unit tests of
      // the release-status reads and the release download.
      const releaseKey = generateSigningKey('release-2026')
      const tokens = [
        { GITHUB_TOKEN: 'ghp_atelierMarceau4821' },
        { GH_TOKEN: 'gho_atelierMarceau7310' },
      ] as const
      for (const token of tokens) {
        const release = await startReleaseServer({
          withChecksum: true,
          signWith: (archive) => releaseKey.sign(archive),
        })
        try {
          // WHEN: a binary install runs `sovrium update` with the token set
          const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
            env: { ...signedReleaseEnv(release, releaseKey), ...token },
            timeout: 30_000,
          })

          // THEN: the update still completes: the token is not needed to read
          // the release from that host
          expect(exitCode, stdout + stderr).toBe(0)

          // THEN: the releases API on that host was asked once, without any
          // authorization header
          const apiCalls = release.requests.filter(
            (r) => r.path === '/repos/sovrium/sovrium/releases/latest'
          )
          expect(apiCalls).toHaveLength(1)
          expect(apiCalls[0]!.authorization, JSON.stringify(token)).toBeUndefined()

          // THEN: no download of the release's files carried one either
          const downloads = release.requests.filter((r) => r.path.includes('/releases/download/'))
          expect(downloads.length).toBeGreaterThan(0)
          expect(downloads.every((r) => r.authorization === undefined)).toBe(true)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-020: when the releases API is rate-limited, reads the newest version from the latest-release download road and still installs it, verified',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a rate-limited releases API, while the download host still
      // redirects `releases/latest/download/<file>` to the newest release, which
      // is signed by the release key the binary trusts
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: (archive) => releaseKey.sign(archive),
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
        latestDownload: true,
      })
      try {
        // WHEN: a binary install runs `sovrium update`
        const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
          env: { ...signedReleaseEnv(release, releaseKey), TZ: 'UTC' },
          timeout: 30_000,
        })

        // THEN: it found the newest version through the download road, said why
        // it took it, and installed that release with both checks passing
        expect(exitCode, stdout + stderr).toBe(0)
        expect(
          release.requests.some((r) =>
            r.path.startsWith('/sovrium/sovrium/releases/latest/download/')
          )
        ).toBe(true)
        expect(stdout + stderr).toMatch(/rate limit/i)
        expect(stdout + stderr).toMatch(/checksum verified/i)
        expect(stdout + stderr).toMatch(/signature verified/i)
        expect(stdout + stderr).toContain(`Sovrium v${FAKE_VERSION}`)
        expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-021: a releases API reply that is not a readable release is reported as an unreadable reply with its status and content type, not as an unreachable API',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const replies = [
        // a captive portal or a proxy answering in GitHub's place
        {
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html><body><h1>Wi-Fi Hôtel Lumen</h1><p>Accept the terms to continue.</p></body></html>',
        },
        // valid JSON that is no release at all
        { contentType: 'application/json', body: 'null' },
      ] as const
      for (const apiReply of replies) {
        // GIVEN: a releases API that answers 200 with a body that is not a release
        const release = await startReleaseServer({ withChecksum: true, apiReply })
        try {
          // WHEN: a binary install runs `sovrium update`
          const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
            env: releaseEnv(release),
            timeout: 30_000,
          })

          // THEN: it says the reply could not be read, with the status and the
          // content type it got, so a proxy is not mistaken for no network
          expect(exitCode, apiReply.contentType).toBe(1)
          expect(stderr).toMatch(/unreadable reply/i)
          expect(stderr).toContain('HTTP 200')
          expect(stderr).toContain(apiReply.contentType)

          // THEN: it does not claim the API could not be reached, and nothing was replaced
          expect(stdout + stderr).not.toMatch(/could not reach/i)
          expect(stdout + stderr).not.toMatch(/check your network/i)
          expect(stderr).toContain('Nothing was replaced')
          expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
        } finally {
          await release.close()
        }
      }
    }
  )

  // ─── Release status: `sovrium update --check` (DEC-1751) ──────────────────

  test(
    'CLI-COMMANDS-UPDATE-022: `sovrium update --check` on the newest release with no advisory covering it says it is up to date, exits 0, and changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the running version is the newest release, and the only
      // published advisory covers versions long before it
      const release = await startReleaseServer({
        withChecksum: true,
        latestVersion: CURRENT_VERSION,
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: checkEnv(release),
          timeout: 30_000,
        })

        // THEN: both reads were made, and the answer is "up to date", exit 0
        expect(statusReads(release.requests).map((r) => r.path.split('?')[0])).toEqual(
          expect.arrayContaining([LATEST_RELEASE_PATH, ADVISORIES_PATH])
        )
        expect(stdout, stderr).toContain(
          `Up to date: Sovrium v${CURRENT_VERSION} is the latest release.`
        )
        expect(stdout).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
        expect(exitCode, stdout + stderr).toBe(0)

        // THEN: nothing was downloaded or replaced
        expect(downloads(release.requests)).toHaveLength(0)
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-023: `sovrium update --check` with a newer release says an update is available, ends with the upgrade command, exits 1, and downloads nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release, signed and complete, and no advisory covering
      // the running version
      const releaseKey = generateSigningKey('release-2026')
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: (archive) => releaseKey.sign(archive),
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status — a release it
        // could install is right there, so only `--check` keeps it from doing so
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: { ...signedReleaseEnv(release, releaseKey), SOVRIUM_UPDATE_CHECK: 'on' },
          timeout: 30_000,
        })

        // THEN: it names the newer release and the running one, closes with the
        // command that would upgrade this install, and exits 1
        expect(stdout, stderr).toContain(
          `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
        )
        expect(lastLine(stdout)).toBe('To upgrade: sovrium update')
        expect(stdout).not.toContain('Security update')
        expect(exitCode, stdout + stderr).toBe(1)

        // THEN: nothing was downloaded, and the installed binary is untouched
        expect(downloads(release.requests)).toHaveLength(0)
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-024: `sovrium update --check` lists each published advisory covering the running version with its fix, leaves out advisories that do not cover it or are not published, and exits 2',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: three advisories — one published and covering the running
      // version (fixed in the newer release), one published for old versions
      // only, one covering the running version but withdrawn
      const release = await startReleaseServer({
        withChecksum: true,
        advisories: [SESSION_ADVISORY, OLD_WEBHOOK_ADVISORY, WITHDRAWN_EXPORT_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: checkEnv(release),
          timeout: 30_000,
        })

        // THEN: the security level, counting the one advisory that applies,
        // with its id, severity, summary and the release that fixes it
        expect(stdout, stderr).toContain(
          `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
        )
        const line = lineNaming(stdout, SESSION_ADVISORY.ghsa_id)
        expect(line).toContain('(high)')
        expect(line).toContain(SESSION_ADVISORY.summary)
        expect(line).toContain(`fixed in v${FAKE_VERSION}`)

        // THEN: neither the advisory for old versions nor the withdrawn one is listed
        expect(stdout).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
        expect(stdout).not.toContain(WITHDRAWN_EXPORT_ADVISORY.ghsa_id)

        // THEN: it closes with the upgrade command, exits 2, and changed nothing
        expect(lastLine(stdout)).toBe('To upgrade: sovrium update')
        expect(exitCode, stdout + stderr).toBe(2)
        expect(downloads(release.requests)).toHaveLength(0)
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-025: `sovrium update --check` ends with the upgrade command of each install method, Docker and the desktop app included, and never runs a package manager',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        { method: 'homebrew', upgrade: 'To upgrade: brew upgrade sovrium/tap/sovrium' },
        { method: 'scoop', upgrade: 'To upgrade: scoop update sovrium' },
        { method: 'docker', upgrade: 'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest' },
        {
          method: 'desktop',
          upgrade: 'To upgrade: open the Sovrium app and use its update check.',
        },
      ] as const
      for (const { method, upgrade } of cases) {
        // GIVEN: a newer release and no advisory, for an install of this kind,
        // with the package-manager dry run on so a run would show as `Dry run:`
        const release = await startReleaseServer({ withChecksum: true })
        try {
          // WHEN: it asks for its release status
          const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
            env: {
              ...checkEnv(release),
              SOVRIUM_INSTALL_METHOD: method,
              SOVRIUM_UPDATE_DRY_RUN: '1',
            },
            timeout: 30_000,
          })

          // THEN: the same status for every method, closed by this method's own
          // upgrade line, and exit 1
          expect(stdout, `${method}: ${stderr}`).toContain(
            `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
          )
          expect(lastLine(stdout), method).toBe(upgrade)
          expect(exitCode, `${method}: ${stdout}${stderr}`).toBe(1)

          // THEN: the command was printed, never run, and nothing was downloaded
          expect(stdout + stderr, method).not.toContain('Dry run:')
          expect(downloads(release.requests), method).toHaveLength(0)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-026: when the advisories cannot be read, `--check` reports an update available with the advisories unchecked, or unknown on the newest release, and never "up to date" or "security update"',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release, while the advisory read hits a spent quota
      const behind = await startReleaseServer({
        withChecksum: true,
        advisoriesReply: RATE_LIMITED_REPLY,
      })
      try {
        // WHEN: a binary install asks for its release status
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: checkEnv(behind),
          timeout: 30_000,
        })

        // THEN: the advisory read was attempted, the update is reported, and the
        // unread advisories are said to be unchecked — no security claim either way
        expect(statusReads(behind.requests).some((r) => r.path.startsWith(ADVISORIES_PATH))).toBe(
          true
        )
        expect(stdout, stderr).toContain(
          `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
        )
        expect(stdout).toContain('Security advisories could not be checked')
        expect(stdout).not.toContain('Security update')
        expect(stdout).not.toContain('Up to date')
        expect(lastLine(stdout)).toBe('To upgrade: sovrium update')
        expect(exitCode, stdout + stderr).toBe(1)
      } finally {
        await behind.close()
      }

      // GIVEN: the running version is the newest release, while a proxy
      // answers the advisory read with its own page
      const current = await startReleaseServer({
        withChecksum: true,
        latestVersion: CURRENT_VERSION,
        advisoriesReply: {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: '<!doctype html><html><body><h1>Proxy Atelier Marceau</h1><p>Sign in to continue.</p></body></html>',
        },
      })
      try {
        // WHEN: the same install asks again
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: checkEnv(current),
          timeout: 30_000,
        })

        // THEN: whether this release is affected is exactly what is unknown, so
        // the status is unknown, exit 3 — never "up to date"
        expect(stdout, stderr).toContain('Release status unknown')
        expect(stdout).not.toContain('Up to date')
        expect(stdout).not.toContain('Security update')
        expect(exitCode, stdout + stderr).toBe(3)
      } finally {
        await current.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-027: when the newest version cannot be read, `--check` reports the status as unknown, exits 3, and never says "up to date"',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a releases API that has spent this address's quota and no other
      // road to the newest release, while the advisory read itself would answer
      const release = await startReleaseServer({
        withChecksum: true,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
        advisories: [OLD_WEBHOOK_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: { ...checkEnv(release), TZ: 'UTC' },
          timeout: 30_000,
        })

        // THEN: the status is unknown, the reason is the rate limit, and it exits 3
        expect(stdout, stderr).toContain('Release status unknown')
        expect(stdout + stderr).toMatch(/rate limit/i)
        expect(stdout).not.toContain('Up to date')
        expect(exitCode, stdout + stderr).toBe(3)
        expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-028: a published advisory with no fixed release that covers the newest release is reported as a security update with no fixed release yet, and points at the advisory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the running version is the newest release, and a published
      // advisory covers it with no patched version
      const release = await startReleaseServer({
        withChecksum: true,
        latestVersion: CURRENT_VERSION,
        advisories: [UNFIXED_UPLOAD_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: checkEnv(release),
          timeout: 30_000,
        })

        // THEN: the security level, the advisory marked as not fixed yet, and
        // its page in place of an upgrade that would not help
        expect(stdout, stderr).toContain(
          `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
        )
        expect(lineNaming(stdout, UNFIXED_UPLOAD_ADVISORY.ghsa_id)).toContain(
          'no fixed release yet'
        )
        expect(stdout).toContain(UNFIXED_UPLOAD_ADVISORY.html_url)
        expect(stdout).not.toContain('To upgrade:')
        expect(stdout).not.toContain('Up to date')
        expect(exitCode, stdout + stderr).toBe(2)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-029: a mirror named by `SOVRIUM_UPDATE_API_HOST` serves both the release read and the advisory read, and receives no GitHub token with either',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a mirror standing in for GitHub's API host, and both GitHub
      // token variables set in the shell
      const mirror = await startReleaseServer({
        withChecksum: true,
        advisories: [SESSION_ADVISORY],
      })
      try {
        // WHEN: a binary install asks for its release status through the mirror
        const { stdout, stderr, exitCode } = await captureCliCommand('update', ['--check'], {
          env: {
            ...checkEnv(mirror),
            GITHUB_TOKEN: 'ghp_atelierMarceau4821',
            GH_TOKEN: 'gho_atelierMarceau7310',
          },
          timeout: 30_000,
        })

        // THEN: the mirror answered both reads: the advisory covering the
        // running version is reported (exit 2)
        expect(exitCode, stdout + stderr).toBe(2)

        // THEN: both reads reached the mirror, and neither carried an
        // authorization header
        const latest = mirror.requests.filter((r) => r.path === LATEST_RELEASE_PATH)
        const advisories = mirror.requests.filter((r) => r.path.startsWith(ADVISORIES_PATH))
        expect(latest).toHaveLength(1)
        expect(advisories.length).toBeGreaterThan(0)
        expect([...latest, ...advisories].map((r) => r.authorization)).toEqual(
          [...latest, ...advisories].map(() => undefined)
        )
      } finally {
        await mirror.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-030: `SOVRIUM_UPDATE_CHECK=off` does not stop an explicit `--check`; `SOVRIUM_DISABLE_NETWORK=1` does, and `--check` then reports unknown without a request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a newer release, and an operator who turned the automatic check off
      const release = await startReleaseServer({ withChecksum: true })
      try {
        // WHEN: they ask for the release status explicitly
        const asked = await captureCliCommand('update', ['--check'], {
          env: { ...checkEnv(release), SOVRIUM_UPDATE_CHECK: 'off' },
          timeout: 30_000,
        })

        // THEN: an explicit request still checks: both reads, and the answer
        expect(statusReads(release.requests).length).toBeGreaterThanOrEqual(2)
        expect(asked.stdout, asked.stderr).toContain(
          `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
        )
        expect(asked.exitCode).toBe(1)

        // WHEN: the same install runs with every network call disabled
        const before = release.requests.length
        const offline = await captureCliCommand('update', ['--check'], {
          env: { ...checkEnv(release), SOVRIUM_DISABLE_NETWORK: '1' },
          timeout: 30_000,
        })

        // THEN: no request at all, and the status is unknown, saying why, exit 3
        expect(release.requests).toHaveLength(before)
        expect(offline.stdout, offline.stderr).toContain(
          'Release status unknown: network access is disabled'
        )
        expect(offline.stdout).not.toContain('Up to date')
        expect(offline.exitCode).toBe(3)
      } finally {
        await release.close()
      }
    }
  )

  // ─── Release status: the `sovrium start` notice (DEC-1751) ────────────────

  test(
    'CLI-COMMANDS-UPDATE-031: `sovrium start` with a newer release prints the update notice on stderr, never stdout, ending with the upgrade command',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a newer release, no advisory, and a binary install that has not
      // checked in the last 24 hours
      const release = await startReleaseServer({ withChecksum: true })
      const home = await freshHome()
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      try {
        // WHEN: the operator starts the server
        const { stdout, stderr, served } = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: noticePrinted,
        })
        expect(served, stdout + stderr).toBe(true)

        // THEN: the notice is on stderr, naming both versions and closing with
        // the command that upgrades this install
        expect(stderr, stdout).toContain(
          `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
        )
        expect(lineNaming(stderr, 'To upgrade:').trim()).toBe('To upgrade: sovrium update')

        // THEN: stdout, where the banner and the app's own output go, carries none of it
        expect(stdout).not.toContain('Update available')
        expect(stdout).not.toContain('new version of Sovrium')
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-032: `sovrium start` on a version a published advisory covers prints the security notice on stderr, naming the advisory and its fix',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a published advisory covering the running version, fixed in the
      // newer release, beside one for old versions only
      const release = await startReleaseServer({
        withChecksum: true,
        advisories: [SESSION_ADVISORY, OLD_WEBHOOK_ADVISORY],
      })
      const home = await freshHome()
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      try {
        // WHEN: the operator starts the server
        const { stdout, stderr, served } = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: noticePrinted,
        })
        expect(served, stdout + stderr).toBe(true)

        // THEN: the security notice is on stderr, with the advisory and its fix
        expect(stderr, stdout).toContain(
          `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
        )
        const line = lineNaming(stderr, SESSION_ADVISORY.ghsa_id)
        expect(line).toContain(SESSION_ADVISORY.summary)
        expect(line).toContain(`fixed in v${FAKE_VERSION}`)
        expect(lineNaming(stderr, 'To upgrade:').trim()).toBe('To upgrade: sovrium update')

        // THEN: the advisory that does not cover this version is not named
        expect(stdout + stderr).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-033: a Docker install gets the startup notice, ending with `docker pull`, a Homebrew install ends with `brew upgrade`, and a desktop sidecar makes no release request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a newer release, no advisory
      const release = await startReleaseServer({ withChecksum: true })
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      const homes: string[] = []
      const startAs = async (method: string, until = noticePrinted) => {
        const home = await freshHome()
        homes.push(home)
        return startAndWatch({
          configPath,
          home,
          env: { ...checkEnv(release), SOVRIUM_INSTALL_METHOD: method },
          until,
        })
      }
      try {
        // WHEN: the official Docker image starts (it declares itself `docker`)
        const docker = await startAs('docker')

        // THEN: its log carries the notice, closed by the image's upgrade command
        expect(docker.served, docker.stdout + docker.stderr).toBe(true)
        expect(docker.stderr, docker.stdout).toContain(
          `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
        )
        expect(lineNaming(docker.stderr, 'To upgrade:').trim()).toBe(
          'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest'
        )

        // WHEN: a Homebrew install starts
        const homebrew = await startAs('homebrew')

        // THEN: its notice closes with Homebrew's own command
        expect(lineNaming(homebrew.stderr, 'To upgrade:').trim()).toBe(
          'To upgrade: brew upgrade sovrium/tap/sovrium'
        )

        // WHEN: the desktop app's sidecar starts, against the same stand-in
        const before = release.requests.length
        const desktop = await startAs('desktop', () => true)

        // THEN: it made no release request and printed no notice: the app owns updates
        expect(desktop.served, desktop.stdout + desktop.stderr).toBe(true)
        expect(release.requests).toHaveLength(before)
        expect(noticePrinted(desktop)).toBe(false)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        for (const home of homes) await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-034: `SOVRIUM_UPDATE_CHECK=off`, or `SOVRIUM_DISABLE_NETWORK=1`, keeps `sovrium start` from making any release request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a newer release, and a binary install that has not checked today
      const release = await startReleaseServer({ withChecksum: true })
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      const homes: string[] = []
      const startWith = async (
        env: Record<string, string>,
        until: (output: { readonly stdout: string; readonly stderr: string }) => boolean = () =>
          true
      ) => {
        const home = await freshHome()
        homes.push(home)
        return startAndWatch({
          configPath,
          home,
          env: { ...checkEnv(release), ...env },
          until,
          settleMs: 3000,
        })
      }
      try {
        // WHEN: the operator turned the check off
        const off = await startWith({ SOVRIUM_UPDATE_CHECK: 'off' })

        // THEN: the server serves, and no release request left it, and no notice
        expect(off.served, off.stdout + off.stderr).toBe(true)
        expect(release.requests).toHaveLength(0)
        expect(noticePrinted(off)).toBe(false)

        // WHEN: the operator disabled every network call instead
        const offline = await startWith({ SOVRIUM_DISABLE_NETWORK: '1' })

        // THEN: no release request either
        expect(offline.served, offline.stdout + offline.stderr).toBe(true)
        expect(release.requests).toHaveLength(0)

        // WHEN: the same install starts with the check left on (the control)
        const on = await startWith({}, noticePrinted)

        // THEN: the stand-in was asked, so the two silences above were the switches'
        expect(statusReads(release.requests).length).toBeGreaterThan(0)
        expect(noticePrinted(on)).toBe(true)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        for (const home of homes) await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-035: an up-to-date install that checked at start makes no release request on a second start within 24 hours',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the running version is the newest release, with no advisory
      const release = await startReleaseServer({
        withChecksum: true,
        latestVersion: CURRENT_VERSION,
      })
      const home = await freshHome()
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      try {
        // WHEN: the server starts for the first time today
        const first = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: () => release.requests.some((r) => r.path === LATEST_RELEASE_PATH),
        })

        // THEN: it checked, and found nothing to say
        expect(first.served, first.stdout + first.stderr).toBe(true)
        expect(statusReads(release.requests).length).toBeGreaterThan(0)
        expect(noticePrinted(first)).toBe(false)

        // WHEN: it starts again an instant later, as the same user
        const before = release.requests.length
        const second = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          settleMs: 3000,
        })

        // THEN: the check made at the first start counts: no request this time
        expect(second.served, second.stdout + second.stderr).toBe(true)
        expect(release.requests).toHaveLength(before)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-036: a failed check at start also counts: a second start within 24 hours makes no release request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a releases API whose quota is spent, with no other road to the
      // newest release — the check at start will fail
      const release = await startReleaseServer({
        withChecksum: true,
        rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
      })
      const home = await freshHome()
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      try {
        // WHEN: the server starts, and its check fails
        const first = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: () => release.requests.some((r) => r.path === LATEST_RELEASE_PATH),
        })

        // THEN: it asked, served anyway, and claimed nothing
        expect(first.served, first.stdout + first.stderr).toBe(true)
        expect(statusReads(release.requests).length).toBeGreaterThan(0)
        expect(first.stdout + first.stderr).not.toContain('Up to date')

        // WHEN: it starts again an instant later — a restart loop, say
        const before = release.requests.length
        const second = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          settleMs: 3000,
        })

        // THEN: the failed check counted too: no request on the second start
        expect(second.served, second.stdout + second.stderr).toBe(true)
        expect(release.requests).toHaveLength(before)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-037: a second start within 24 hours repeats a kept security notice without a new request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a published advisory covering the running version, fixed in the
      // newer release, and a first start that found it
      const release = await startReleaseServer({
        withChecksum: true,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      const configPath = await createTempConfigFile(NOTICE_APP, 'json')
      try {
        const first = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: noticePrinted,
        })
        expect(first.stderr, first.stdout).toContain(SESSION_ADVISORY.ghsa_id)

        // WHEN: the server restarts within the day, as the same user
        const before = release.requests.length
        const second = await startAndWatch({
          configPath,
          home,
          env: checkEnv(release),
          until: noticePrinted,
        })

        // THEN: the kept security notice is shown again, from the kept result
        expect(second.stderr, second.stdout).toContain(
          `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
        )
        expect(lineNaming(second.stderr, SESSION_ADVISORY.ghsa_id)).toContain(
          `fixed in v${FAKE_VERSION}`
        )
        expect(lineNaming(second.stderr, 'To upgrade:').trim()).toBe('To upgrade: sovrium update')

        // THEN: without asking GitHub again
        expect(release.requests).toHaveLength(before)
      } finally {
        await release.close()
        await cleanupTempConfigFile(configPath)
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-038: `sovrium update --help` names `--check`, its exit codes and `SOVRIUM_UPDATE_CHECK`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: the operator reads the help of `sovrium update`
      const { stdout, exitCode } = await captureCliCommand('update', ['--help'], {
        timeout: 15_000,
      })

      // THEN: it documents the check mode, what each exit code means, and the off switch
      expect(exitCode).toBe(0)
      expect(optionRow(stdout, '--check')).toMatch(/changes nothing|without changing/i)
      expect(stdout).toMatch(/\b0\b[^\n\d]*up to date/i)
      expect(stdout).toMatch(/\b1\b[^\n\d]*update available/i)
      expect(stdout).toMatch(/\b2\b[^\n\d]*security update/i)
      expect(stdout).toMatch(/\b3\b[^\n\d]*unknown/i)
      expect(lineNaming(stdout, 'SOVRIUM_UPDATE_CHECK')).toContain('off')
    }
  )

  // ─── Release status for a program: `--json` and `--latest` (DEC-2020) ─────

  test(
    'CLI-COMMANDS-UPDATE-039: `sovrium update --check --json` prints one JSON document on stdout and nothing else, at each of the four statuses, with the exit code of the status',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        {
          options: { latestVersion: CURRENT_VERSION, advisories: [OLD_WEBHOOK_ADVISORY] },
          exitCode: 0,
          document: {
            status: 'up-to-date',
            latest: CURRENT_VERSION,
            advisories: [],
            failure: null,
          },
        },
        {
          options: { advisories: [OLD_WEBHOOK_ADVISORY] },
          exitCode: 1,
          document: {
            status: 'update-available',
            latest: FAKE_VERSION,
            advisories: [],
            failure: null,
          },
        },
        {
          options: { advisories: [SESSION_ADVISORY] },
          exitCode: 2,
          document: {
            status: 'security-update',
            latest: FAKE_VERSION,
            advisories: [
              {
                id: SESSION_ADVISORY.ghsa_id,
                severity: 'high',
                summary: SESSION_ADVISORY.summary,
                url: SESSION_ADVISORY.html_url,
                fixedIn: FAKE_VERSION,
                fixedByLatest: true,
              },
            ],
            failure: null,
          },
        },
        {
          // no road to the newest release, while the advisories would answer
          options: {
            rateLimited: {
              status: 403 as const,
              resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS,
            },
            advisories: [SESSION_ADVISORY],
          },
          exitCode: 3,
          document: {
            status: 'unknown',
            latest: null,
            advisories: null,
            failure: { read: 'latest', message: expect.stringMatching(/rate limit/i) },
          },
        },
      ]
      for (const { options, exitCode, document } of cases) {
        // GIVEN: a stand-in GitHub whose two reads lead to this status
        const release = await startReleaseServer({ withChecksum: true, ...options })
        try {
          // WHEN: a program asks for the release status as JSON
          const result = await captureCliCommand('update', ['--check', '--json'], {
            env: checkEnv(release),
            timeout: 30_000,
          })

          // THEN: stdout is the document alone, whole: these keys and no other
          expect(expectOneDocument(result), document.status).toEqual({
            format: 'sovrium-release-status',
            schemaVersion: 1,
            current: CURRENT_VERSION,
            ...document,
          })

          // THEN: the exit code says the same status as the text answer's
          expect(result.exitCode, `${document.status}: ${result.stderr}`).toBe(exitCode)

          // THEN: nothing was downloaded or replaced
          expect(downloads(release.requests), document.status).toHaveLength(0)
          expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-040: the JSON release status lists the advisories covering the running version, gravest first, each saying whether the version compared with fixes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: five published advisories covering the running version, listed
      // in no order of gravity, beside one for old versions and a withdrawn one
      const release = await startReleaseServer({
        withChecksum: true,
        advisories: [
          EARLIER_FIX_ADVISORY,
          OLD_WEBHOOK_ADVISORY,
          SESSION_ADVISORY,
          INCOMPLETE_FIX_ADVISORY,
          WITHDRAWN_EXPORT_ADVISORY,
          FIXED_BY_OFFER_ADVISORY,
          UNFIXED_UPLOAD_ADVISORY,
        ],
      })
      try {
        // WHEN: a program compares the running version with the one it offers
        const result = await captureCliCommand(
          'update',
          ['--check', '--json', '--latest', OFFERED_VERSION],
          { env: checkEnv(release), timeout: 30_000 }
        )
        const document = expectOneDocument(result)

        // THEN: a security update, whose advisories read critical, high (by
        // identifier), medium, low, each with whether the offered version fixes it
        expect(document['status']).toBe('security-update')
        expect(document['latest']).toBe(OFFERED_VERSION)
        expect(document['advisories']).toEqual([
          // fixed by the offered version itself
          statusEntry(FIXED_BY_OFFER_ADVISORY, { fixedIn: OFFERED_VERSION, fixedByLatest: true }),
          // no release fixes it yet
          statusEntry(UNFIXED_UPLOAD_ADVISORY, { fixedIn: null, fixedByLatest: false }),
          // fixed only in a release after the offered one
          statusEntry(SESSION_ADVISORY, { fixedIn: FAKE_VERSION, fixedByLatest: false }),
          // a fix is named before the offered version, whose range still covers it
          statusEntry(INCOMPLETE_FIX_ADVISORY, { fixedIn: '899.0.0', fixedByLatest: false }),
          // fixed in a release before the offered one
          statusEntry(EARLIER_FIX_ADVISORY, { fixedIn: '850.0.0', fixedByLatest: true }),
        ])
        expect(document['failure']).toBeNull()
        expect(result.exitCode, result.stderr).toBe(2)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-041: `sovrium update --check --latest <version>` compares with that version and makes one request, for the advisories, never for the newest release',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        {
          args: ['--check', '--json', '--latest', OFFERED_VERSION],
          exitCode: 1,
          says: [`"latest": "${OFFERED_VERSION}"`, '"status": "update-available"'],
        },
        // the tag spelling, joined to the flag; the version is already the running one
        {
          args: ['--check', '--json', `--latest=v${CURRENT_VERSION}`],
          exitCode: 0,
          says: [`"latest": "${CURRENT_VERSION}"`, '"status": "up-to-date"'],
        },
        // the text answer takes it too
        {
          args: ['--check', '--latest', OFFERED_VERSION],
          exitCode: 1,
          says: [`Update available: Sovrium v${OFFERED_VERSION} (you run v${CURRENT_VERSION}).`],
        },
      ] as const
      for (const { args, exitCode, says } of cases) {
        const asked = args.join(' ')
        // GIVEN: a GitHub that would name another newest release, and whose
        // spent quota would send a lookup to the download host as well
        const release = await startReleaseServer({
          withChecksum: true,
          rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
          latestDownload: true,
          advisories: [OLD_WEBHOOK_ADVISORY],
        })
        try {
          // WHEN: the desktop app's engine is asked about the version it is given
          const {
            stdout,
            stderr,
            exitCode: code,
          } = await captureCliCommand('update', args, {
            env: { ...checkEnv(release), SOVRIUM_INSTALL_METHOD: 'desktop' },
            timeout: 30_000,
          })

          // THEN: the answer compares the running version with the one given
          for (const text of says) expect(stdout, `${asked}: ${stderr}`).toContain(text)
          expect(stdout, asked).not.toContain(FAKE_VERSION)
          expect(code, `${asked}: ${stderr}`).toBe(exitCode)

          // THEN: the advisories were the only thing asked for, on either host
          expect(
            release.requests.map((r) => r.path.split('?')[0]),
            asked
          ).toEqual([ADVISORIES_PATH])
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-042: the JSON release status tells advisories that were read and none apply (an empty list) from advisories that were not read (null), and says which read failed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        {
          name: 'read, none apply',
          latest: OFFERED_VERSION,
          options: { advisories: [OLD_WEBHOOK_ADVISORY] },
          env: { SOVRIUM_DISABLE_NETWORK: '' },
          document: { status: 'update-available', advisories: [], failure: null },
          exitCode: 1,
          requests: 1,
        },
        {
          name: 'not read, a newer version offered',
          latest: OFFERED_VERSION,
          options: { advisoriesReply: RATE_LIMITED_REPLY },
          env: { SOVRIUM_DISABLE_NETWORK: '' },
          document: {
            status: 'update-available',
            advisories: null,
            failure: { read: 'advisories', message: expect.stringMatching(/rate limit/i) },
          },
          exitCode: 1,
          requests: 1,
        },
        {
          name: 'not read, nothing newer',
          latest: CURRENT_VERSION,
          options: {
            advisoriesReply: {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
              body: '<!doctype html><html><body><h1>Proxy Atelier Marceau</h1></body></html>',
            },
          },
          env: { SOVRIUM_DISABLE_NETWORK: '' },
          document: {
            status: 'unknown',
            advisories: null,
            failure: { read: 'advisories', message: expect.stringContaining('text/html') },
          },
          exitCode: 3,
          requests: 1,
        },
        {
          name: 'network access disabled',
          latest: OFFERED_VERSION,
          options: { advisories: [SESSION_ADVISORY] },
          env: { SOVRIUM_DISABLE_NETWORK: '1' },
          document: {
            status: 'unknown',
            advisories: null,
            failure: { read: 'network', message: 'network access is disabled' },
          },
          exitCode: 3,
          requests: 0,
        },
      ]
      for (const { name, latest, options, env, document, exitCode, requests } of cases) {
        // GIVEN: an advisory read that ends this way
        const release = await startReleaseServer({ withChecksum: true, ...options })
        try {
          // WHEN: a program asks for the status against a version it names
          const result = await captureCliCommand(
            'update',
            ['--check', '--json', '--latest', latest],
            { env: { ...checkEnv(release), ...env }, timeout: 30_000 }
          )

          // THEN: the document never turns a read that failed into "none apply",
          // names that read, and still carries the version it was given
          expect(expectOneDocument(result), name).toEqual({
            format: 'sovrium-release-status',
            schemaVersion: 1,
            current: CURRENT_VERSION,
            latest,
            ...document,
          })
          expect(result.exitCode, `${name}: ${result.stderr}`).toBe(exitCode)
          expect(release.requests, name).toHaveLength(requests)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-043: `sovrium update --check --latest` with a value that is not a version, or with none, exits 3 with a message on stderr and asks for nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        { args: ['--check', '--json', '--latest', 'newest'], says: '"newest" is not a version' },
        { args: ['--check', '--latest', '0.51'], says: '"0.51" is not a version' },
        { args: ['--check', '--latest', '--json'], says: '--latest is given no version' },
      ] as const
      // GIVEN: a GitHub that would answer both reads
      const release = await startReleaseServer({
        withChecksum: true,
        advisories: [SESSION_ADVISORY],
      })
      try {
        for (const { args, says } of cases) {
          const asked = args.join(' ')
          // WHEN: the version to compare with is not one
          const { stdout, stderr, exitCode } = await captureCliCommand('update', args, {
            env: checkEnv(release),
            timeout: 30_000,
          })

          // THEN: stderr says what is wrong and shows a version, stdout carries
          // no answer a program could read, and the exit code is "unknown"
          expect(stderr, asked).toContain(says)
          expect(stderr, asked).toContain('nothing was checked')
          expect(stderr, asked).toMatch(/such as \d+\.\d+\.\d+/)
          expect(stdout, asked).toBe('')
          expect(exitCode, `${asked}: ${stderr}`).toBe(3)
        }

        // THEN: no newest release was looked up in its place
        expect(release.requests).toHaveLength(0)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-044: `--json` or `--latest` without `--check` is refused with exit 1 before any request, and nothing is installed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        { args: ['--json'], method: 'binary' },
        { args: ['--latest', OFFERED_VERSION], method: 'binary' },
        { args: ['--json', '--latest', OFFERED_VERSION], method: 'binary' },
        // refused ahead of the install method: no package manager either
        { args: ['--json'], method: 'homebrew' },
      ] as const
      const releaseKey = generateSigningKey('release-2026')
      for (const { args, method } of cases) {
        const asked = `${method}: ${args.join(' ')}`
        // GIVEN: a newer release, signed and complete, so an update left to run
        // would replace the installed binary
        const release = await startReleaseServer({
          withChecksum: true,
          signWith: (archive) => releaseKey.sign(archive),
        })
        try {
          // WHEN: the flags of the check are given without the check
          const { stdout, stderr, exitCode } = await captureCliCommand('update', args, {
            env: {
              ...signedReleaseEnv(release, releaseKey),
              SOVRIUM_INSTALL_METHOD: method,
              SOVRIUM_UPDATE_DRY_RUN: '1',
            },
            timeout: 60_000,
          })

          // THEN: it is refused, naming the flag and the one it goes with
          expect(stderr, asked).toContain(args[0])
          expect(stderr, asked).toContain('with --check, so nothing was changed')
          expect(stdout, asked).toBe('')
          expect(exitCode, `${asked}: ${stderr}`).toBe(1)

          // THEN: nothing was asked for, and the installed binary is untouched
          expect(release.requests, asked).toHaveLength(0)
          expect(await readFile(release.installPath, 'utf-8'), asked).toBe(ORIGINAL_BINARY)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-045: `sovrium update --help` names `--json` and `--latest <version>` as flags of `--check`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: the operator reads the help of `sovrium update`
      const { stdout, exitCode } = await captureCliCommand('update', ['--help'], {
        timeout: 15_000,
      })

      // THEN: the usage shows both beside the check, and each row says what it
      // does and that it goes with `--check`
      expect(exitCode).toBe(0)
      expect(stdout).toContain('sovrium update --check [--json] [--latest <version>]')
      expect(optionRow(stdout, '--json')).toMatch(/with --check.*JSON/i)
      expect(optionRow(stdout, '--latest')).toMatch(/--latest <version>.*with --check.*compare/i)
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-046: `--check` with a value, `--check=true` or `--check=false`, is the check, with `--json=true` and `--latest=<version>` beside it too: it reports the status and installs nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const newest = `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
      const bothReads = [ADVISORIES_PATH, LATEST_RELEASE_PATH]
      const cases = [
        { args: ['--check=true'], says: newest, reads: bothReads },
        { args: ['--check=false'], says: newest, reads: bothReads },
        {
          args: ['--check=true', '--json=true', `--latest=${OFFERED_VERSION}`],
          says: `"latest": "${OFFERED_VERSION}"`,
          reads: [ADVISORIES_PATH],
        },
      ] as const
      const releaseKey = generateSigningKey('release-2026')
      for (const { args, says, reads } of cases) {
        const asked = args.join(' ')
        // GIVEN: a newer release, signed and complete, that an update would install
        const release = await startReleaseServer({
          withChecksum: true,
          signWith: (archive) => releaseKey.sign(archive),
        })
        try {
          // WHEN: the check is asked for, its flag given a value
          const { stdout, stderr, exitCode } = await captureCliCommand('update', args, {
            env: signedReleaseEnv(release, releaseKey),
            timeout: 60_000,
          })

          // THEN: the installed binary is untouched, and only the status was read
          expect(await readFile(release.installPath, 'utf-8'), asked).toBe(ORIGINAL_BINARY)
          expect(release.requests.map((r) => r.path.split('?')[0]).sort(), asked).toEqual(
            [...reads].sort()
          )

          // THEN: it answers with the status and its exit code
          expect(stdout, `${asked}: ${stderr}`).toContain(says)
          expect(exitCode, `${asked}: ${stderr}`).toBe(1)
        } finally {
          await release.close()
        }
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-047: `sovrium update` refuses a flag or a word it does not read, naming it, with exit 1, or 3 beside `--check`, before any request, and changes nothing; `--help=true` prints the help',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        // a flag another command owns, bare and with a value of its own
        { args: ['--dry-run'], names: '--dry-run' },
        { args: ['--force'], names: '--force' },
        { args: ['--api-key=sk-atelier-marceau'], names: '--api-key' },
        // a consent is taken bare or not at all
        { args: ['--insecure-skip-checksum=false'], names: '--insecure-skip-checksum' },
        // a word: `update` installs the newest release, never one it is given
        { args: ['0.49.0'], names: '"0.49.0"' },
        // ahead of the install method: no package manager either
        { args: ['--dry-run'], names: '--dry-run', method: 'homebrew' },
        // beside the check, where exit 1 already means an update is available
        { args: ['--check', '--dry-run'], names: '--dry-run', exitCode: 3, undone: 'checked' },
      ]
      const releaseKey = generateSigningKey('release-2026')
      for (const { args, names, method = 'binary', exitCode = 1, undone = 'changed' } of cases) {
        const asked = `${method}: ${args.join(' ')}`
        // GIVEN: a newer release, signed and complete, that an update would install
        const release = await startReleaseServer({
          withChecksum: true,
          signWith: (archive) => releaseKey.sign(archive),
        })
        try {
          // WHEN: `sovrium update` is given something it does not read
          const result = await captureCliCommand('update', args, {
            env: {
              ...signedReleaseEnv(release, releaseKey),
              SOVRIUM_INSTALL_METHOD: method,
              SOVRIUM_UPDATE_DRY_RUN: '1',
            },
            timeout: 60_000,
          })

          // THEN: nothing was asked for, and the installed binary is untouched
          expect(release.requests, asked).toHaveLength(0)
          expect(await readFile(release.installPath, 'utf-8'), asked).toBe(ORIGINAL_BINARY)

          // THEN: stderr names it, without the value it carried, and says where
          // the flags are listed
          expect(result.stderr, asked).toMatch(/sovrium update does not read /)
          expect(result.stderr, asked).toContain(names)
          expect(result.stderr, asked).toContain(`so nothing was ${undone}.`)
          expect(result.stderr, asked).toContain('sovrium update --help')
          expect(result.stderr, asked).not.toContain('sk-atelier-marceau')
          expect(result.stdout, asked).toBe('')
          expect(result.exitCode, `${asked}: ${result.stderr}`).toBe(exitCode)
        } finally {
          await release.close()
        }
      }

      // GIVEN: the same newer release
      const release = await startReleaseServer({
        withChecksum: true,
        signWith: (archive) => releaseKey.sign(archive),
      })
      try {
        const env = signedReleaseEnv(release, releaseKey)
        const plain = await captureCliCommand('update', ['--help'], { env, timeout: 30_000 })

        // WHEN: the help is asked for, its flag given a value
        const help = await captureCliCommand('update', ['--help=true'], { env, timeout: 60_000 })

        // THEN: it is the same help, and nothing else happened
        expect(release.requests, '--help=true').toHaveLength(0)
        expect(await readFile(release.installPath, 'utf-8'), '--help=true').toBe(ORIGINAL_BINARY)
        expect(plain.stdout).toContain('Usage: sovrium update')
        expect(help.stdout, help.stderr).toBe(plain.stdout)
        expect(help.exitCode, help.stderr).toBe(0)
      } finally {
        await release.close()
      }
    }
  )

  test(
    'CLI-COMMANDS-UPDATE-048: a published advisory that gives no version range counts against the running version, unless the fix it names is that version or an earlier one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const cases = [
        {
          name: 'no fix named, on the newest release',
          patched: null,
          latest: CURRENT_VERSION,
          status: 'security-update',
          fix: { fixedIn: null, fixedByLatest: false },
          exitCode: 2,
        },
        {
          name: 'fixed by the version compared with',
          patched: OFFERED_VERSION,
          latest: OFFERED_VERSION,
          status: 'security-update',
          fix: { fixedIn: OFFERED_VERSION, fixedByLatest: true },
          exitCode: 2,
        },
        {
          name: 'fixed by the running version',
          patched: CURRENT_VERSION,
          latest: CURRENT_VERSION,
          status: 'up-to-date',
          fix: undefined,
          exitCode: 0,
        },
      ]
      for (const { name, patched, latest, status, fix, exitCode } of cases) {
        // GIVEN: a published advisory that does not say which versions it covers
        const published = advisoryWithoutRange(patched)
        const release = await startReleaseServer({ withChecksum: true, advisories: [published] })
        try {
          // WHEN: a program asks for the status against a version it names
          const result = await captureCliCommand(
            'update',
            ['--check', '--json', '--latest', latest],
            { env: checkEnv(release), timeout: 30_000 }
          )

          // THEN: the advisory is listed until its fix is the version that runs
          expect(expectOneDocument(result), name).toEqual({
            format: 'sovrium-release-status',
            schemaVersion: 1,
            status,
            current: CURRENT_VERSION,
            latest,
            advisories: fix === undefined ? [] : [statusEntry(published, fix)],
            failure: null,
          })
          expect(result.exitCode, `${name}: ${result.stderr}`).toBe(exitCode)
        } finally {
          await release.close()
        }
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-UPDATE-REGRESSION: full `sovrium update` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(480_000)
      const pkg = JSON.parse(await readFile('package.json', 'utf-8'))
      const expectedVersion = pkg.version

      await test.step('CLI-COMMANDS-UPDATE-001: --help exits 0', async () => {
        const { exitCode } = await captureCliCommand('update', ['--help'], { timeout: 15_000 })
        expect(exitCode).toBe(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-002: prints current version', async () => {
        const { stdout, stderr } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'binary', SOVRIUM_DISABLE_NETWORK: '1' },
          timeout: 15_000,
        })
        expect(stdout + stderr).toContain(expectedVersion)
      })

      await test.step('CLI-COMMANDS-UPDATE-003: network failure exits non-zero', async () => {
        const { stderr, exitCode } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'binary', SOVRIUM_UPDATE_API_HOST: '192.0.2.1' },
          timeout: 30_000,
        })
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-004: no generic-error banner', async () => {
        const { stderr, stdout } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'binary', SOVRIUM_UPDATE_API_HOST: '192.0.2.1' },
          timeout: 30_000,
        })
        expect(stderr).not.toMatch(/^An error has occurred\.?\s*$/m)
        expect(stdout).not.toMatch(/^An error has occurred\.?\s*$/m)
      })

      await test.step('CLI-COMMANDS-UPDATE-005: Homebrew delegates to brew', async () => {
        const { stdout, exitCode } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'homebrew', SOVRIUM_UPDATE_DRY_RUN: '1' },
          timeout: 15_000,
        })
        expect(stdout).toContain('brew upgrade sovrium/tap/sovrium')
        expect(exitCode).toBe(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-006: Scoop delegates to scoop', async () => {
        const { stdout, exitCode } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'scoop', SOVRIUM_UPDATE_DRY_RUN: '1' },
          timeout: 15_000,
        })
        expect(stdout).toContain('scoop update sovrium')
        expect(exitCode).toBe(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-007: Docker instructs docker pull', async () => {
        const { stdout, exitCode } = await captureCliCommand('update', [], {
          env: { SOVRIUM_INSTALL_METHOD: 'docker' },
          timeout: 15_000,
        })
        expect(stdout).toContain('docker pull ghcr.io/sovrium/sovrium:latest')
        expect(exitCode).toBe(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-008: no npm deprecation notice', async () => {
        const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
          env: {
            SOVRIUM_INSTALL_METHOD: 'npm',
            SOVRIUM_DISABLE_NETWORK: '1',
            SOVRIUM_UPDATE_DRY_RUN: '1',
          },
          timeout: 15_000,
        })
        expect(stdout + stderr).not.toContain('The sovrium npm package is deprecated')
        expect(exitCode).toBe(0)
      })

      await test.step('CLI-COMMANDS-UPDATE-011: a missing checksum is refused, nothing replaced', async () => {
        const release = await startReleaseServer({ withChecksum: false })
        try {
          const { stderr, exitCode } = await captureCliCommand('update', [], {
            env: releaseEnv(release),
            timeout: 30_000,
          })
          expect(exitCode).toBe(1)
          expect(stderr).toContain('--insecure-skip-checksum')
          expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
        } finally {
          await release.close()
        }
      })

      await test.step('CLI-COMMANDS-UPDATE-012: the explicit opt-out installs with a warning', async () => {
        const release = await startReleaseServer({ withChecksum: false })
        try {
          const { stdout, stderr, exitCode } = await captureCliCommand(
            'update',
            ['--insecure-skip-checksum'],
            { env: releaseEnv(release), timeout: 30_000 }
          )
          expect(exitCode).toBe(0)
          expect(stdout + stderr).toMatch(/checksum not verified/i)
          expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
        } finally {
          await release.close()
        }
      })

      const releaseKey = generateSigningKey('release-2026')
      /**
       * Run `sovrium update` trusting `releaseKey`, against a release signed by
       * `signWith` (no `.sig` when undefined), checksummed unless the run opts out.
       */
      const updateSigned = async (
        signWith: ((archive: Uint8Array) => string) | undefined,
        flags: readonly string[] = []
      ) => {
        const withChecksum = !flags.includes('--insecure-skip-checksum')
        const release = await startReleaseServer({ withChecksum, signWith })
        try {
          const result = await captureCliCommand('update', [...flags], {
            env: signedReleaseEnv(release, releaseKey),
            timeout: 30_000,
          })
          return { ...result, installed: await readFile(release.installPath, 'utf-8') }
        } finally {
          await release.close()
        }
      }

      await test.step('CLI-COMMANDS-UPDATE-013: a release signed by a trusted key is verified and installed', async () => {
        const { stdout, stderr, exitCode, installed } = await updateSigned((archive) =>
          releaseKey.sign(archive)
        )
        expect(exitCode).toBe(0)
        expect(stdout + stderr).toMatch(/signature verified/i)
        expect(installed).toBe(FAKE_BINARY)
      })

      await test.step('CLI-COMMANDS-UPDATE-014: a missing signature is refused, nothing replaced', async () => {
        const { stderr, exitCode, installed } = await updateSigned(undefined)
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(installed).toBe(ORIGINAL_BINARY)
      })

      await test.step('CLI-COMMANDS-UPDATE-015: a signature over other bytes is refused, nothing replaced', async () => {
        const { stderr, exitCode, installed } = await updateSigned(() =>
          releaseKey.sign('sovrium-999.0.0 archive as it was signed')
        )
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(installed).toBe(ORIGINAL_BINARY)
      })

      await test.step('CLI-COMMANDS-UPDATE-016: a signature by an untrusted key is refused, nothing replaced', async () => {
        const strangerKey = generateSigningKey('release-2026')
        const { stderr, exitCode, installed } = await updateSigned((archive) =>
          strangerKey.sign(archive)
        )
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/signature/i)
        expect(installed).toBe(ORIGINAL_BINARY)
      })

      await test.step('CLI-COMMANDS-UPDATE-017: the opt-out installs an unsigned release, naming the signature too', async () => {
        const { stdout, stderr, exitCode, installed } = await updateSigned(undefined, [
          '--insecure-skip-checksum',
        ])
        expect(exitCode).toBe(0)
        expect(stdout + stderr).toMatch(/signature not verified/i)
        expect(installed).toBe(FAKE_BINARY)
      })

      {
        await test.step('CLI-COMMANDS-UPDATE-REGRESSION-2: a desktop install declines to update itself and touches nothing — CLI-COMMANDS-UPDATE-009: the refusal names the Sovrium app and exits 0', async () => {
          const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
            env: { SOVRIUM_INSTALL_METHOD: 'desktop' },
            timeout: 15_000,
          })
          expect(exitCode).toBe(0)
          expect(stdout + stderr).toMatch(/Sovrium app/i)
          expect(stdout + stderr).not.toContain('docker pull')
        })

        await test.step('CLI-COMMANDS-UPDATE-010: no package manager and no network, unlike the fall-through', async () => {
          const desktopEnv = {
            SOVRIUM_INSTALL_METHOD: 'desktop',
            SOVRIUM_UPDATE_DRY_RUN: '1',
            SOVRIUM_UPDATE_API_HOST: '192.0.2.1',
          }
          const desktop = await captureCliCommand('update', [], {
            env: desktopEnv,
            timeout: 30_000,
          })
          expect(desktop.exitCode).toBe(0)
          expect(desktop.stdout).not.toMatch(/brew|scoop|powershell/i)

          const fallThrough = await captureCliCommand('update', [], {
            env: { ...desktopEnv, SOVRIUM_INSTALL_METHOD: 'binary' },
            timeout: 30_000,
          })
          expect(fallThrough.exitCode).not.toBe(0)
        })
      }

      // ── A releases API that refuses or cannot be read
      {
        const releaseKey = generateSigningKey('release-2026')

        await test.step('CLI-COMMANDS-UPDATE-REGRESSION-3: an update from an address that spent its GitHub API quota says so, names the token that lifts the limit, and still finds the newest release — CLI-COMMANDS-UPDATE-018: the rate limit is named with its reset time', async () => {
          const release = await startReleaseServer({
            withChecksum: true,
            rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
          })
          try {
            const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
              env: { ...releaseEnv(release), TZ: 'UTC' },
              timeout: 30_000,
            })
            expect(exitCode).toBe(1)
            expect(stderr).toContain('GitHub API rate limit reached')
            expect(stderr).toContain('resets at 14:07')
            expect(stdout + stderr).not.toMatch(/could not reach/i)
          } finally {
            await release.close()
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-019: a token is not sent to an API host other than GitHub, nor with a download', async () => {
          const release = await startReleaseServer({
            withChecksum: true,
            signWith: (archive) => releaseKey.sign(archive),
          })
          try {
            const { exitCode } = await captureCliCommand('update', [], {
              env: {
                ...signedReleaseEnv(release, releaseKey),
                GITHUB_TOKEN: 'ghp_atelierMarceau4821',
              },
              timeout: 30_000,
            })
            expect(exitCode).toBe(0)
            const api = release.requests.find(
              (r) => r.path === '/repos/sovrium/sovrium/releases/latest'
            )
            expect(api).toBeDefined()
            expect(api?.authorization).toBeUndefined()
            expect(
              release.requests
                .filter((r) => r.path.includes('/releases/download/'))
                .every((r) => r.authorization === undefined)
            ).toBe(true)
          } finally {
            await release.close()
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-020: the download road finds the newest release when the API refuses', async () => {
          const release = await startReleaseServer({
            withChecksum: true,
            signWith: (archive) => releaseKey.sign(archive),
            rateLimited: { status: 429, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
            latestDownload: true,
          })
          try {
            const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
              env: { ...signedReleaseEnv(release, releaseKey), TZ: 'UTC' },
              timeout: 30_000,
            })
            expect(exitCode, stdout + stderr).toBe(0)
            expect(stdout + stderr).toMatch(/signature verified/i)
            expect(await readFile(release.installPath, 'utf-8')).toBe(FAKE_BINARY)
          } finally {
            await release.close()
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-021: an unreadable reply is named with its status and content type', async () => {
          const release = await startReleaseServer({
            withChecksum: true,
            apiReply: {
              contentType: 'text/html; charset=utf-8',
              body: '<html>Accept the terms</html>',
            },
          })
          try {
            const { stdout, stderr, exitCode } = await captureCliCommand('update', [], {
              env: releaseEnv(release),
              timeout: 30_000,
            })
            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/unreadable reply/i)
            expect(stderr).toContain('HTTP 200')
            expect(stderr).toContain('text/html')
            expect(stdout + stderr).not.toMatch(/could not reach/i)
            expect(await readFile(release.installPath, 'utf-8')).toBe(ORIGINAL_BINARY)
          } finally {
            await release.close()
          }
        })
      }

      // ── Release status: `sovrium update --check`
      {
        /** Ask for the release status against a stand-in started with `options`. */
        const checkAgainst = async (
          options: Parameters<typeof startReleaseServer>[0],
          env: Readonly<Record<string, string>> = {},
          args: readonly string[] = ['--check']
        ) => {
          const release = await startReleaseServer(options)
          try {
            const result = await captureCliCommand('update', args, {
              env: { ...checkEnv(release), ...env },
              timeout: 30_000,
            })
            return {
              ...result,
              requests: [...release.requests],
              installed: await readFile(release.installPath, 'utf-8'),
            }
          } finally {
            await release.close()
          }
        }

        await test.step('CLI-COMMANDS-UPDATE-022: the newest release with no covering advisory is up to date, exit 0', async () => {
          const { stdout, stderr, exitCode, requests, installed } = await checkAgainst({
            withChecksum: true,
            latestVersion: CURRENT_VERSION,
            advisories: [OLD_WEBHOOK_ADVISORY],
          })
          expect(statusReads(requests).map((r) => r.path.split('?')[0])).toEqual(
            expect.arrayContaining([LATEST_RELEASE_PATH, ADVISORIES_PATH])
          )
          expect(stdout, stderr).toContain(
            `Up to date: Sovrium v${CURRENT_VERSION} is the latest release.`
          )
          expect(stdout).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
          expect(exitCode).toBe(0)
          expect(downloads(requests)).toHaveLength(0)
          expect(installed).toBe(ORIGINAL_BINARY)
        })

        await test.step('CLI-COMMANDS-UPDATE-023: a newer release is an update, closed by the upgrade command, exit 1', async () => {
          const { stdout, stderr, exitCode, requests, installed } = await checkAgainst(
            {
              withChecksum: true,
              signWith: (archive) => releaseKey.sign(archive),
              advisories: [OLD_WEBHOOK_ADVISORY],
            },
            { SOVRIUM_UPDATE_SIGNING_KEYS: releaseKey.publicKeysEntry }
          )
          expect(stdout, stderr).toContain(
            `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
          )
          expect(lastLine(stdout)).toBe('To upgrade: sovrium update')
          expect(stdout).not.toContain('Security update')
          expect(exitCode).toBe(1)
          expect(downloads(requests)).toHaveLength(0)
          expect(installed).toBe(ORIGINAL_BINARY)
        })

        await test.step('CLI-COMMANDS-UPDATE-024: only a published covering advisory is listed, with its fix, exit 2', async () => {
          const { stdout, stderr, exitCode, requests } = await checkAgainst({
            withChecksum: true,
            advisories: [SESSION_ADVISORY, OLD_WEBHOOK_ADVISORY, WITHDRAWN_EXPORT_ADVISORY],
          })
          expect(stdout, stderr).toContain(
            `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
          )
          const line = lineNaming(stdout, SESSION_ADVISORY.ghsa_id)
          expect(line).toContain('(high)')
          expect(line).toContain(SESSION_ADVISORY.summary)
          expect(line).toContain(`fixed in v${FAKE_VERSION}`)
          expect(stdout).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
          expect(stdout).not.toContain(WITHDRAWN_EXPORT_ADVISORY.ghsa_id)
          expect(lastLine(stdout)).toBe('To upgrade: sovrium update')
          expect(exitCode).toBe(2)
          expect(downloads(requests)).toHaveLength(0)
        })

        await test.step('CLI-COMMANDS-UPDATE-025: every install method gets its own upgrade line, and nothing runs', async () => {
          const cases = [
            { method: 'homebrew', upgrade: 'To upgrade: brew upgrade sovrium/tap/sovrium' },
            { method: 'scoop', upgrade: 'To upgrade: scoop update sovrium' },
            { method: 'docker', upgrade: 'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest' },
            {
              method: 'desktop',
              upgrade: 'To upgrade: open the Sovrium app and use its update check.',
            },
          ] as const
          for (const { method, upgrade } of cases) {
            const { stdout, stderr, exitCode, requests } = await checkAgainst(
              { withChecksum: true },
              { SOVRIUM_INSTALL_METHOD: method, SOVRIUM_UPDATE_DRY_RUN: '1' }
            )
            expect(stdout, `${method}: ${stderr}`).toContain(
              `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
            )
            expect(lastLine(stdout), method).toBe(upgrade)
            expect(exitCode, method).toBe(1)
            expect(stdout + stderr, method).not.toContain('Dry run:')
            expect(downloads(requests), method).toHaveLength(0)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-026: unread advisories degrade to an update said unchecked, or to unknown', async () => {
          const behind = await checkAgainst({
            withChecksum: true,
            advisoriesReply: RATE_LIMITED_REPLY,
          })
          expect(statusReads(behind.requests).some((r) => r.path.startsWith(ADVISORIES_PATH))).toBe(
            true
          )
          expect(behind.stdout, behind.stderr).toContain(
            `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
          )
          expect(behind.stdout).toContain('Security advisories could not be checked')
          expect(behind.stdout).not.toContain('Security update')
          expect(behind.stdout).not.toContain('Up to date')
          expect(lastLine(behind.stdout)).toBe('To upgrade: sovrium update')
          expect(behind.exitCode).toBe(1)

          const current = await checkAgainst({
            withChecksum: true,
            latestVersion: CURRENT_VERSION,
            advisoriesReply: {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
              body: '<html><h1>Proxy Atelier Marceau</h1></html>',
            },
          })
          expect(current.stdout, current.stderr).toContain('Release status unknown')
          expect(current.stdout).not.toContain('Up to date')
          expect(current.stdout).not.toContain('Security update')
          expect(current.exitCode).toBe(3)
        })

        await test.step('CLI-COMMANDS-UPDATE-027: an unread newest version is unknown, exit 3', async () => {
          const { stdout, stderr, exitCode, installed } = await checkAgainst(
            {
              withChecksum: true,
              rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
              advisories: [OLD_WEBHOOK_ADVISORY],
            },
            { TZ: 'UTC' }
          )
          expect(stdout, stderr).toContain('Release status unknown')
          expect(stdout + stderr).toMatch(/rate limit/i)
          expect(stdout).not.toContain('Up to date')
          expect(exitCode).toBe(3)
          expect(installed).toBe(ORIGINAL_BINARY)
        })

        await test.step('CLI-COMMANDS-UPDATE-028: an unfixed advisory on the newest release points at the advisory', async () => {
          const { stdout, stderr, exitCode } = await checkAgainst({
            withChecksum: true,
            latestVersion: CURRENT_VERSION,
            advisories: [UNFIXED_UPLOAD_ADVISORY],
          })
          expect(stdout, stderr).toContain(
            `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
          )
          expect(lineNaming(stdout, UNFIXED_UPLOAD_ADVISORY.ghsa_id)).toContain(
            'no fixed release yet'
          )
          expect(stdout).toContain(UNFIXED_UPLOAD_ADVISORY.html_url)
          expect(stdout).not.toContain('To upgrade:')
          expect(stdout).not.toContain('Up to date')
          expect(exitCode).toBe(2)
        })

        await test.step('CLI-COMMANDS-UPDATE-029: a mirror serves both reads, and gets no token with either', async () => {
          const { stdout, stderr, exitCode, requests } = await checkAgainst(
            { withChecksum: true, advisories: [SESSION_ADVISORY] },
            { GITHUB_TOKEN: 'ghp_atelierMarceau4821', GH_TOKEN: 'gho_atelierMarceau7310' }
          )
          expect(exitCode, stdout + stderr).toBe(2)
          const latest = requests.filter((r) => r.path === LATEST_RELEASE_PATH)
          const advisories = requests.filter((r) => r.path.startsWith(ADVISORIES_PATH))
          expect(latest).toHaveLength(1)
          expect(advisories.length).toBeGreaterThan(0)
          expect([...latest, ...advisories].map((r) => r.authorization)).toEqual(
            [...latest, ...advisories].map(() => undefined)
          )
        })

        await test.step('CLI-COMMANDS-UPDATE-030: the switch off still checks on request; a disabled network does not', async () => {
          const asked = await checkAgainst({ withChecksum: true }, { SOVRIUM_UPDATE_CHECK: 'off' })
          expect(statusReads(asked.requests).length).toBeGreaterThanOrEqual(2)
          expect(asked.stdout, asked.stderr).toContain(
            `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
          )
          expect(asked.exitCode).toBe(1)

          const offline = await checkAgainst(
            { withChecksum: true },
            { SOVRIUM_DISABLE_NETWORK: '1' }
          )
          expect(offline.requests).toHaveLength(0)
          expect(offline.stdout, offline.stderr).toContain(
            'Release status unknown: network access is disabled'
          )
          expect(offline.stdout).not.toContain('Up to date')
          expect(offline.exitCode).toBe(3)
        })

        await test.step('CLI-COMMANDS-UPDATE-038: the help names --check, its exit codes and the switch', async () => {
          const { stdout, exitCode } = await captureCliCommand('update', ['--help'], {
            timeout: 15_000,
          })
          expect(exitCode).toBe(0)
          expect(optionRow(stdout, '--check')).toMatch(/changes nothing|without changing/i)
          expect(stdout).toMatch(/\b0\b[^\n\d]*up to date/i)
          expect(stdout).toMatch(/\b1\b[^\n\d]*update available/i)
          expect(stdout).toMatch(/\b2\b[^\n\d]*security update/i)
          expect(stdout).toMatch(/\b3\b[^\n\d]*unknown/i)
          expect(lineNaming(stdout, 'SOVRIUM_UPDATE_CHECK')).toContain('off')
        })

        await test.step('CLI-COMMANDS-UPDATE-039: --json prints one document and nothing else, at each status, with its exit code', async () => {
          const session = statusEntry(SESSION_ADVISORY, {
            fixedIn: FAKE_VERSION,
            fixedByLatest: true,
          })
          const cases = [
            {
              options: { latestVersion: CURRENT_VERSION, advisories: [OLD_WEBHOOK_ADVISORY] },
              exitCode: 0,
              document: { status: 'up-to-date', latest: CURRENT_VERSION, advisories: [] },
              failure: null,
            },
            {
              options: { advisories: [OLD_WEBHOOK_ADVISORY] },
              exitCode: 1,
              document: { status: 'update-available', latest: FAKE_VERSION, advisories: [] },
              failure: null,
            },
            {
              options: { advisories: [SESSION_ADVISORY] },
              exitCode: 2,
              document: { status: 'security-update', latest: FAKE_VERSION, advisories: [session] },
              failure: null,
            },
            {
              options: {
                rateLimited: {
                  status: 403 as const,
                  resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS,
                },
                advisories: [SESSION_ADVISORY],
              },
              exitCode: 3,
              document: { status: 'unknown', latest: null, advisories: null },
              failure: { read: 'latest', message: expect.stringMatching(/rate limit/i) },
            },
          ]
          for (const { options, exitCode, document, failure } of cases) {
            const result = await checkAgainst({ withChecksum: true, ...options }, {}, [
              '--check',
              '--json',
            ])
            expect(expectOneDocument(result), document.status).toEqual({
              format: 'sovrium-release-status',
              schemaVersion: 1,
              current: CURRENT_VERSION,
              ...document,
              failure,
            })
            expect(result.exitCode, `${document.status}: ${result.stderr}`).toBe(exitCode)
            expect(downloads(result.requests), document.status).toHaveLength(0)
            expect(result.installed).toBe(ORIGINAL_BINARY)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-040: the covering advisories read gravest first, each with whether the version compared with fixes it', async () => {
          const result = await checkAgainst(
            {
              withChecksum: true,
              advisories: [
                EARLIER_FIX_ADVISORY,
                OLD_WEBHOOK_ADVISORY,
                SESSION_ADVISORY,
                INCOMPLETE_FIX_ADVISORY,
                WITHDRAWN_EXPORT_ADVISORY,
                FIXED_BY_OFFER_ADVISORY,
                UNFIXED_UPLOAD_ADVISORY,
              ],
            },
            {},
            ['--check', '--json', '--latest', OFFERED_VERSION]
          )
          const document = expectOneDocument(result)
          expect(document['status']).toBe('security-update')
          expect(document['latest']).toBe(OFFERED_VERSION)
          expect(document['advisories']).toEqual([
            statusEntry(FIXED_BY_OFFER_ADVISORY, { fixedIn: OFFERED_VERSION, fixedByLatest: true }),
            statusEntry(UNFIXED_UPLOAD_ADVISORY, { fixedIn: null, fixedByLatest: false }),
            statusEntry(SESSION_ADVISORY, { fixedIn: FAKE_VERSION, fixedByLatest: false }),
            statusEntry(INCOMPLETE_FIX_ADVISORY, { fixedIn: '899.0.0', fixedByLatest: false }),
            statusEntry(EARLIER_FIX_ADVISORY, { fixedIn: '850.0.0', fixedByLatest: true }),
          ])
          expect(document['failure']).toBeNull()
          expect(result.exitCode, result.stderr).toBe(2)
        })

        await test.step('CLI-COMMANDS-UPDATE-041: --latest compares with the version given and asks for the advisories alone', async () => {
          const cases = [
            {
              args: ['--check', '--json', '--latest', OFFERED_VERSION],
              exitCode: 1,
              says: [`"latest": "${OFFERED_VERSION}"`, '"status": "update-available"'],
            },
            {
              args: ['--check', '--json', `--latest=v${CURRENT_VERSION}`],
              exitCode: 0,
              says: [`"latest": "${CURRENT_VERSION}"`, '"status": "up-to-date"'],
            },
            {
              args: ['--check', '--latest', OFFERED_VERSION],
              exitCode: 1,
              says: [
                `Update available: Sovrium v${OFFERED_VERSION} (you run v${CURRENT_VERSION}).`,
              ],
            },
          ]
          for (const { args, exitCode, says } of cases) {
            const asked = args.join(' ')
            const result = await checkAgainst(
              {
                withChecksum: true,
                rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
                latestDownload: true,
                advisories: [OLD_WEBHOOK_ADVISORY],
              },
              { SOVRIUM_INSTALL_METHOD: 'desktop' },
              args
            )
            for (const text of says) {
              expect(result.stdout, `${asked}: ${result.stderr}`).toContain(text)
            }
            expect(result.stdout, asked).not.toContain(FAKE_VERSION)
            expect(result.exitCode, `${asked}: ${result.stderr}`).toBe(exitCode)
            expect(
              result.requests.map((r) => r.path.split('?')[0]),
              asked
            ).toEqual([ADVISORIES_PATH])
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-042: read and none apply is an empty list, not read is null with the read that failed', async () => {
          const cases = [
            {
              latest: OFFERED_VERSION,
              options: { advisories: [OLD_WEBHOOK_ADVISORY] },
              env: {},
              document: { status: 'update-available', advisories: [], failure: null },
              exitCode: 1,
              requests: 1,
            },
            {
              latest: OFFERED_VERSION,
              options: { advisoriesReply: RATE_LIMITED_REPLY },
              env: {},
              document: {
                status: 'update-available',
                ...unreadAdvisories('advisories', expect.stringMatching(/rate limit/i)),
              },
              exitCode: 1,
              requests: 1,
            },
            {
              latest: CURRENT_VERSION,
              options: {
                advisoriesReply: {
                  status: 200,
                  headers: { 'content-type': 'text/html; charset=utf-8' },
                  body: '<html><h1>Proxy Atelier Marceau</h1></html>',
                },
              },
              env: {},
              document: {
                status: 'unknown',
                ...unreadAdvisories('advisories', expect.stringContaining('text/html')),
              },
              exitCode: 3,
              requests: 1,
            },
            {
              latest: OFFERED_VERSION,
              options: { advisories: [SESSION_ADVISORY] },
              env: { SOVRIUM_DISABLE_NETWORK: '1' },
              document: {
                status: 'unknown',
                ...unreadAdvisories('network', 'network access is disabled'),
              },
              exitCode: 3,
              requests: 0,
            },
          ]
          for (const { latest, options, env, document, exitCode, requests } of cases) {
            const name = `${document.status}, ${requests} request(s), against ${latest}`
            const result = await checkAgainst(
              { withChecksum: true, ...options },
              { SOVRIUM_DISABLE_NETWORK: '', ...env },
              ['--check', '--json', '--latest', latest]
            )
            expect(expectOneDocument(result), name).toEqual({
              format: 'sovrium-release-status',
              schemaVersion: 1,
              current: CURRENT_VERSION,
              latest,
              ...document,
            })
            expect(result.exitCode, `${name}: ${result.stderr}`).toBe(exitCode)
            expect(result.requests, name).toHaveLength(requests)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-043: a --latest that is no version, or none, exits 3 on stderr and asks for nothing', async () => {
          const cases = [
            {
              args: ['--check', '--json', '--latest', 'newest'],
              says: '"newest" is not a version',
            },
            { args: ['--check', '--latest', '0.51'], says: '"0.51" is not a version' },
            { args: ['--check', '--latest', '--json'], says: '--latest is given no version' },
          ]
          for (const { args, says } of cases) {
            const asked = args.join(' ')
            const { stdout, stderr, exitCode, requests } = await checkAgainst(
              { withChecksum: true, advisories: [SESSION_ADVISORY] },
              {},
              args
            )
            expect(stderr, asked).toContain(says)
            expect(stderr, asked).toContain('nothing was checked')
            expect(stderr, asked).toMatch(/such as \d+\.\d+\.\d+/)
            expect(stdout, asked).toBe('')
            expect(exitCode, `${asked}: ${stderr}`).toBe(3)
            expect(requests, asked).toHaveLength(0)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-044: --json or --latest without --check is refused, exit 1, and nothing is installed', async () => {
          const cases = [
            { args: ['--json'], method: 'binary' },
            { args: ['--latest', OFFERED_VERSION], method: 'binary' },
            { args: ['--json', '--latest', OFFERED_VERSION], method: 'binary' },
            { args: ['--json'], method: 'homebrew' },
          ]
          for (const { args, method } of cases) {
            const asked = `${method}: ${args.join(' ')}`
            const { stdout, stderr, exitCode, requests, installed } = await checkAgainst(
              { withChecksum: true, signWith: (archive) => releaseKey.sign(archive) },
              {
                SOVRIUM_UPDATE_SIGNING_KEYS: releaseKey.publicKeysEntry,
                SOVRIUM_INSTALL_METHOD: method,
                SOVRIUM_UPDATE_DRY_RUN: '1',
              },
              args
            )
            expect(stderr, asked).toContain(args[0])
            expect(stderr, asked).toContain('with --check, so nothing was changed')
            expect(stdout, asked).toBe('')
            expect(exitCode, `${asked}: ${stderr}`).toBe(1)
            expect(requests, asked).toHaveLength(0)
            expect(installed, asked).toBe(ORIGINAL_BINARY)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-045: the help names --json and --latest <version> as flags of --check', async () => {
          const { stdout, exitCode } = await captureCliCommand('update', ['--help'], {
            timeout: 15_000,
          })
          expect(exitCode).toBe(0)
          expect(stdout).toContain('sovrium update --check [--json] [--latest <version>]')
          expect(optionRow(stdout, '--json')).toMatch(/with --check.*JSON/i)
          expect(optionRow(stdout, '--latest')).toMatch(
            /--latest <version>.*with --check.*compare/i
          )
        })

        await test.step('CLI-COMMANDS-UPDATE-046: --check given a value is still the check, and installs nothing', async () => {
          const newest = `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
          const bothReads = [ADVISORIES_PATH, LATEST_RELEASE_PATH]
          const cases = [
            { args: ['--check=true'], says: newest, reads: bothReads },
            { args: ['--check=false'], says: newest, reads: bothReads },
            {
              args: ['--check=true', '--json=true', `--latest=${OFFERED_VERSION}`],
              says: `"latest": "${OFFERED_VERSION}"`,
              reads: [ADVISORIES_PATH],
            },
          ]
          for (const { args, says, reads } of cases) {
            const asked = args.join(' ')
            const { stdout, stderr, exitCode, requests, installed } = await checkAgainst(
              { withChecksum: true, signWith: (archive) => releaseKey.sign(archive) },
              { SOVRIUM_UPDATE_SIGNING_KEYS: releaseKey.publicKeysEntry },
              args
            )
            expect(installed, asked).toBe(ORIGINAL_BINARY)
            expect(requests.map((r) => r.path.split('?')[0]).toSorted(), asked).toEqual(
              reads.toSorted()
            )
            expect(stdout, `${asked}: ${stderr}`).toContain(says)
            expect(exitCode, `${asked}: ${stderr}`).toBe(1)
          }
        })

        await test.step('CLI-COMMANDS-UPDATE-047: a flag or a word it does not read is refused by name, before any request', async () => {
          const signed = {
            withChecksum: true,
            signWith: (archive: Uint8Array) => releaseKey.sign(archive),
          }
          const keys = { SOVRIUM_UPDATE_SIGNING_KEYS: releaseKey.publicKeysEntry }
          const cases = [
            { args: ['--dry-run'], names: '--dry-run', undone: 'changed', code: 1 },
            {
              args: ['--api-key=sk-atelier-marceau'],
              names: '--api-key',
              undone: 'changed',
              code: 1,
            },
            {
              args: ['--insecure-skip-checksum=false'],
              names: 'a value on --insecure-skip-checksum',
              undone: 'changed',
              code: 1,
            },
            { args: ['0.49.0'], names: '"0.49.0"', undone: 'changed', code: 1 },
            { args: ['--check', '--dry-run'], names: '--dry-run', undone: 'checked', code: 3 },
          ]
          for (const { args, names, undone, code } of cases) {
            const asked = args.join(' ')
            const { stdout, stderr, exitCode, requests, installed } = await checkAgainst(
              signed,
              keys,
              args
            )
            expect(requests, asked).toHaveLength(0)
            expect(installed, asked).toBe(ORIGINAL_BINARY)
            expect(stderr, asked).toContain(
              `sovrium update does not read ${names}, so nothing was ${undone}.`
            )
            expect(stderr, asked).toContain('sovrium update --help')
            expect(stderr, asked).not.toContain('sk-atelier-marceau')
            expect(stdout, asked).toBe('')
            expect(exitCode, `${asked}: ${stderr}`).toBe(code)
          }

          const help = await checkAgainst(signed, keys, ['--help=true'])
          expect(help.requests).toHaveLength(0)
          expect(help.installed).toBe(ORIGINAL_BINARY)
          expect(help.stdout, help.stderr).toContain('Usage: sovrium update')
          expect(help.exitCode, help.stderr).toBe(0)
        })

        await test.step('CLI-COMMANDS-UPDATE-048: an advisory with no version range counts until its fix is the version that runs', async () => {
          const cases = [
            {
              patched: null,
              latest: CURRENT_VERSION,
              status: 'security-update',
              fix: { fixedIn: null, fixedByLatest: false },
              code: 2,
            },
            {
              patched: OFFERED_VERSION,
              latest: OFFERED_VERSION,
              status: 'security-update',
              fix: { fixedIn: OFFERED_VERSION, fixedByLatest: true },
              code: 2,
            },
            {
              patched: CURRENT_VERSION,
              latest: CURRENT_VERSION,
              status: 'up-to-date',
              fix: undefined,
              code: 0,
            },
          ]
          for (const { patched, latest, status, fix, code } of cases) {
            const published = advisoryWithoutRange(patched)
            const result = await checkAgainst({ withChecksum: true, advisories: [published] }, {}, [
              '--check',
              '--json',
              '--latest',
              latest,
            ])
            expect(expectOneDocument(result), `fixed in ${patched}`).toMatchObject({
              status,
              advisories: fix === undefined ? [] : [statusEntry(published, fix)],
              failure: null,
            })
            expect(result.exitCode, result.stderr).toBe(code)
          }
        })
      }

      // ── Release status: the startup check and its cooldown
      {
        const configPath = await createTempConfigFile(NOTICE_APP, 'json')
        try {
          await test.step('CLI-COMMANDS-UPDATE-031: a newer release is noticed at start on stderr, never stdout', async () => {
            const release = await startReleaseServer({ withChecksum: true })
            const home = await freshHome()
            try {
              const { stdout, stderr, served } = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: noticePrinted,
              })
              expect(served, stdout + stderr).toBe(true)
              expect(stderr, stdout).toContain(
                `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
              )
              expect(lineNaming(stderr, 'To upgrade:').trim()).toBe('To upgrade: sovrium update')
              expect(stdout).not.toContain('Update available')
              expect(stdout).not.toContain('new version of Sovrium')
            } finally {
              await release.close()
              await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-032: a covering advisory is noticed at start, with its fix', async () => {
            const release = await startReleaseServer({
              withChecksum: true,
              advisories: [SESSION_ADVISORY, OLD_WEBHOOK_ADVISORY],
            })
            const home = await freshHome()
            try {
              const { stdout, stderr, served } = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: noticePrinted,
              })
              expect(served, stdout + stderr).toBe(true)
              expect(stderr, stdout).toContain(
                `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
              )
              const line = lineNaming(stderr, SESSION_ADVISORY.ghsa_id)
              expect(line).toContain(SESSION_ADVISORY.summary)
              expect(line).toContain(`fixed in v${FAKE_VERSION}`)
              expect(lineNaming(stderr, 'To upgrade:').trim()).toBe('To upgrade: sovrium update')
              expect(stdout + stderr).not.toContain(OLD_WEBHOOK_ADVISORY.ghsa_id)
            } finally {
              await release.close()
              await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-033: Docker and Homebrew get their own upgrade line; the desktop sidecar asks nothing', async () => {
            const release = await startReleaseServer({ withChecksum: true })
            const homes: string[] = []
            const startAs = async (method: string, until = noticePrinted) => {
              const home = await freshHome()
              homes.push(home)
              return startAndWatch({
                configPath,
                home,
                env: { ...checkEnv(release), SOVRIUM_INSTALL_METHOD: method },
                until,
              })
            }
            try {
              const docker = await startAs('docker')
              expect(docker.served, docker.stdout + docker.stderr).toBe(true)
              expect(docker.stderr, docker.stdout).toContain(
                `Update available: Sovrium v${FAKE_VERSION} (you run v${CURRENT_VERSION}).`
              )
              expect(lineNaming(docker.stderr, 'To upgrade:').trim()).toBe(
                'To upgrade: docker pull ghcr.io/sovrium/sovrium:latest'
              )
              const homebrew = await startAs('homebrew')
              expect(lineNaming(homebrew.stderr, 'To upgrade:').trim()).toBe(
                'To upgrade: brew upgrade sovrium/tap/sovrium'
              )
              const before = release.requests.length
              const desktop = await startAs('desktop', () => true)
              expect(desktop.served, desktop.stdout + desktop.stderr).toBe(true)
              expect(release.requests).toHaveLength(before)
              expect(noticePrinted(desktop)).toBe(false)
            } finally {
              await release.close()
              for (const home of homes) await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-034: the switch off, or a disabled network, keeps start from asking', async () => {
            const release = await startReleaseServer({ withChecksum: true })
            const homes: string[] = []
            const startWith = async (
              env: Record<string, string>,
              until: (output: {
                readonly stdout: string
                readonly stderr: string
              }) => boolean = () => true
            ) => {
              const home = await freshHome()
              homes.push(home)
              return startAndWatch({
                configPath,
                home,
                env: { ...checkEnv(release), ...env },
                until,
                settleMs: 3000,
              })
            }
            try {
              const off = await startWith({ SOVRIUM_UPDATE_CHECK: 'off' })
              expect(off.served, off.stdout + off.stderr).toBe(true)
              expect(release.requests).toHaveLength(0)
              expect(noticePrinted(off)).toBe(false)
              const offline = await startWith({ SOVRIUM_DISABLE_NETWORK: '1' })
              expect(offline.served, offline.stdout + offline.stderr).toBe(true)
              expect(release.requests).toHaveLength(0)
              const on = await startWith({}, noticePrinted)
              expect(statusReads(release.requests).length).toBeGreaterThan(0)
              expect(noticePrinted(on)).toBe(true)
            } finally {
              await release.close()
              for (const home of homes) await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-035: an up-to-date start counts, the next start asks nothing', async () => {
            const release = await startReleaseServer({
              withChecksum: true,
              latestVersion: CURRENT_VERSION,
            })
            const home = await freshHome()
            try {
              const first = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: () => release.requests.some((r) => r.path === LATEST_RELEASE_PATH),
              })
              expect(first.served, first.stdout + first.stderr).toBe(true)
              expect(noticePrinted(first)).toBe(false)
              const before = release.requests.length
              const second = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                settleMs: 3000,
              })
              expect(second.served, second.stdout + second.stderr).toBe(true)
              expect(release.requests).toHaveLength(before)
            } finally {
              await release.close()
              await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-036: a failed start check counts too', async () => {
            const release = await startReleaseServer({
              withChecksum: true,
              rateLimited: { status: 403, resetEpochSeconds: RATE_LIMIT_RESET_EPOCH_SECONDS },
            })
            const home = await freshHome()
            try {
              const first = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: () => release.requests.some((r) => r.path === LATEST_RELEASE_PATH),
              })
              expect(first.served, first.stdout + first.stderr).toBe(true)
              expect(first.stdout + first.stderr).not.toContain('Up to date')
              const before = release.requests.length
              const second = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                settleMs: 3000,
              })
              expect(second.served, second.stdout + second.stderr).toBe(true)
              expect(release.requests).toHaveLength(before)
            } finally {
              await release.close()
              await rm(home, { recursive: true, force: true })
            }
          })

          await test.step('CLI-COMMANDS-UPDATE-037: a kept security notice is repeated within the day without a request', async () => {
            const release = await startReleaseServer({
              withChecksum: true,
              advisories: [SESSION_ADVISORY],
            })
            const home = await freshHome()
            try {
              const first = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: noticePrinted,
              })
              expect(first.stderr, first.stdout).toContain(SESSION_ADVISORY.ghsa_id)
              const before = release.requests.length
              const second = await startAndWatch({
                configPath,
                home,
                env: checkEnv(release),
                until: noticePrinted,
              })
              expect(second.stderr, second.stdout).toContain(
                `Security update: Sovrium v${CURRENT_VERSION} is affected by 1 published advisory.`
              )
              expect(lineNaming(second.stderr, SESSION_ADVISORY.ghsa_id)).toContain(
                `fixed in v${FAKE_VERSION}`
              )
              expect(lineNaming(second.stderr, 'To upgrade:').trim()).toBe(
                'To upgrade: sovrium update'
              )
              expect(release.requests).toHaveLength(before)
            } finally {
              await release.close()
              await rm(home, { recursive: true, force: true })
            }
          })
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )
})
