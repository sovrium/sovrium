/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { captureCliCommand } from './cli'

/**
 * Test doubles for the `instance/*` action family, which supervises other
 * Sovrium apps through `systemctl` and `journalctl`. The E2E harness runs on
 * macOS and in CI containers without systemd, so the specs point
 * `SOVRIUM_SYSTEMCTL_PATH` / `SOVRIUM_JOURNALCTL_PATH` at two shell scripts
 * written here. They answer like the real tools for the calls the family makes,
 * and record every invocation — one line per call, arguments joined by a
 * space — so a spec asserts the exact command line an action produced, and
 * the ABSENCE of the record file proves nothing was spawned at all.
 *
 * `SOVRIUM_INSTANCES_DIR` is a fresh temp directory per spec.
 */

/** The invocation id systemd gave the running unit {@link RUNNING_UNIT_SHOW} describes. */
export const STUB_INVOCATION_ID = '8c1d2b3e4f5a69788796a5b4c3d2e1f0'

/**
 * What `systemctl show --property=… sovrium-app@<slug>.service` answers by
 * default: a running unit whose last start succeeded. It carries no
 * `ExecMainStartTimestamp`, so a reader cannot tell when its process started.
 */
export const RUNNING_UNIT_SHOW = [
  'ActiveState=active',
  'SubState=running',
  'MainPID=4242',
  'NRestarts=1',
  'MemoryCurrent=251658240',
  'Result=success',
  'ExecMainStatus=0',
  `InvocationID=${STUB_INVOCATION_ID}`,
  '',
].join('\n')

/** The journal lines the `journalctl` stub prints. */
export const STUB_JOURNAL_LINES = [
  'Oct 08 09:30:01 fleet-01 sovrium[4242]: 09:30:01 [server] listening on 127.0.0.1:5201',
  'Oct 08 09:30:07 fleet-01 sovrium[4242]: 09:30:07 [automations] 3 automations registered',
  'Oct 08 09:41:12 fleet-01 sovrium[4242]: 09:41:12 [http] GET /api/health 200 2ms',
] as const

/**
 * The journal of an app that crashed on its first request: what
 * {@link HostStubs.setJournalLines} makes the `journalctl` stub print when a
 * spec needs the crash output rather than a healthy app's lines.
 */
export const CRASH_JOURNAL_LINES = [
  'Oct 08 10:02:14 fleet-01 systemd[1]: Started sovrium-app@crm.service - Sovrium app crm.',
  'Oct 08 10:02:15 fleet-01 sovrium[5310]: error: Invalid configuration: tables[0].fields[1].type "phone-numbr" is not a field type',
  'Oct 08 10:02:15 fleet-01 sovrium[5310]:     at loadConfig (/opt/sovrium/current/app.yaml:14:9)',
  'Oct 08 10:02:15 fleet-01 systemd[1]: sovrium-app@crm.service: Main process exited, code=exited, status=1/FAILURE',
] as const

/** The bytes the backup unit stub leaves as `backup/backup.tar.gz`. */
export const STUB_BACKUP_ARCHIVE = 'sovrium-backup-archive-for-crm-2026-10-08'

export interface HostStubs {
  /** Root of everything this helper wrote; removed by {@link HostStubs.cleanup}. */
  readonly root: string
  /** `SOVRIUM_INSTANCES_DIR` for the server under test. */
  readonly instancesDir: string
  /** `SOVRIUM_ENGINES_DIR` for the server under test: the engine store, not created up front. */
  readonly enginesDir: string
  readonly systemctlPath: string
  readonly journalctlPath: string
  /** Every `systemctl` call so far, one string per call; `undefined` when none was made. */
  readonly systemctlCalls: () => Promise<readonly string[] | undefined>
  /** Every `journalctl` call so far; `undefined` when none was made. */
  readonly journalctlCalls: () => Promise<readonly string[] | undefined>
  /** Replace what `systemctl show` answers. */
  readonly setShowOutput: (output: string) => Promise<void>
  /** Replace the lines `journalctl` prints (by default {@link STUB_JOURNAL_LINES}). */
  readonly setJournalLines: (lines: readonly string[]) => Promise<void>
  /**
   * Mark every app's `sovrium-proxy@<slug>.service` as running (by default it is
   * not): the state of a live fleet app once it has served one request.
   */
  readonly setProxyActive: (active: boolean) => Promise<void>
  /** Path where the restore-unit stub copies the archive it found in place, at the moment it ran. */
  readonly restoreSeenPath: string
  /** The data directory a supervised app owns — where its SQLite database lives. */
  readonly appDataDir: (slug: string) => string
  /** Its SQLite database, which the seed-unit stub writes to. */
  readonly appDatabase: (slug: string) => string
  /** What the seed-unit stub's `sovrium seed` printed, appended run after run. */
  readonly seedUnitLog: string
  /** What the usage-unit stub's `sovrium usage` printed, appended run after run. */
  readonly usageUnitLog: string
  /**
   * The environment that switches the family on and wires the stubs in.
   * `SOVRIUM_HOST_ACTIONS` is always written explicitly — `''` for off — because
   * the harness copies every `SOVRIUM_*` variable of the parent shell into the
   * server it spawns, so an omitted key would silently inherit one. The same
   * holds for the release download seams `instance/engineInstall` reads:
   * `releaseHost` names a loopback stand-in for GitHub
   * (`SOVRIUM_UPDATE_DOWNLOAD_HOST`), and `releaseKeys` the release keys it
   * trusts in its place (`SOVRIUM_UPDATE_SIGNING_KEYS`, honoured for a loopback
   * host only) — both written `''` when not given.
   */
  readonly env: (options?: {
    readonly hostActions?: boolean
    readonly publicKeys?: string
    readonly releaseHost?: string
    readonly releaseKeys?: string
  }) => Record<string, string>
  readonly cleanup: () => Promise<void>
}

/** The text the `journalctl` stub prints: one line each, newline-terminated. */
const journalText = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('')

const readCalls = async (path: string): Promise<readonly string[] | undefined> => {
  const text = await readFile(path, 'utf8').catch(() => undefined)
  return text === undefined ? undefined : text.split('\n').filter((line) => line !== '')
}

/**
 * Write the `systemctl` and `journalctl` stubs into a fresh temp directory.
 *
 * `systemctl`:
 * - records its arguments;
 * - `show …` prints the canned unit state (see {@link HostStubs.setShowOutput});
 * - `restart sovrium-app@<slug>.service` while the proxy is marked active (see
 *   {@link HostStubs.setProxyActive}) prints `Job for sovrium-app@<slug>.service
 *   canceled.` on stderr and exits 1 — what the real host answers: the proxy
 *   `Requires=` the app, so restarting the app restarts the proxy, whose
 *   `ExecStopPost` queues a stop of the app that cancels the app's own restart
 *   job. A `stop` naming `sovrium-proxy@…` marks the proxy inactive, since the
 *   stop of the proxy and of the app then land in one transaction;
 * - any call naming a unit of the slug `broken` fails with polkit's denial on
 *   stderr and exit status 1, the way the real host refuses a unit it does not
 *   allow;
 * - `start sovrium-backup@<slug>.service` writes {@link STUB_BACKUP_ARCHIVE} to
 *   `<instances>/<slug>/backup/backup.tar.gz`, as the real one-shot unit does;
 * - `start sovrium-restore@<slug>.service` copies
 *   `<instances>/<slug>/restore/restore.tar.gz` to {@link HostStubs.restoreSeenPath},
 *   proving what the unit found when it ran; for the slug `badrestore` it then
 *   fails with exit status 1.
 * - `start sovrium-seed@<slug>.service` plays the host's one-shot seed unit:
 *   it runs the REAL `sovrium seed project/app.json --request
 *   <instances>/<slug>/seed/request.json --report <instances>/<slug>/seed/report.json`
 *   from `<instances>/<slug>/current`, against the app's own data in
 *   {@link HostStubs.appDataDir}, and exits with the command's status — so the
 *   rows a spec counts afterwards were written by the engine's seeder. What the
 *   command printed is appended to {@link HostStubs.seedUnitLog}.
 * - `start sovrium-usage@<slug>.service` plays the host's one-shot usage unit
 *   the same way: it runs the REAL `sovrium usage project/app.json --report
 *   <instances>/<slug>/usage/report.json` from `<instances>/<slug>/current`,
 *   with the app's own environment — its data directory, its SQLite database
 *   and its local storage under {@link HostStubs.appDataDir} — and exits with
 *   the command's status. What the command printed is appended to
 *   {@link HostStubs.usageUnitLog}. For the slug `silent` the unit exits 0 and
 *   writes nothing, as a unit that ran but left no report.
 *
 * `journalctl` records its arguments and prints {@link STUB_JOURNAL_LINES}, or
 * the lines last handed to {@link HostStubs.setJournalLines}.
 */
export async function createHostStubs(): Promise<HostStubs> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-host-actions-'))
  const instancesDir = join(root, 'instances')
  const enginesDir = join(root, 'engines')
  const systemctlPath = join(root, 'systemctl')
  const journalctlPath = join(root, 'journalctl')
  const systemctlLog = join(root, 'systemctl.calls')
  const journalctlLog = join(root, 'journalctl.calls')
  const showPath = join(root, 'show.txt')
  const journalPath = join(root, 'journal.txt')
  const restoreSeenPath = join(root, 'restore-seen.tar.gz')
  const stateDir = join(root, 'state')
  const seedUnitLog = join(root, 'seed-unit.log')
  const usageUnitLog = join(root, 'usage-unit.log')
  const cliScript = join(process.cwd(), 'src', 'cli', 'index.ts')
  const proxyActivePath = join(root, 'proxy-active')

  await writeFile(showPath, RUNNING_UNIT_SHOW)
  await writeFile(journalPath, journalText(STUB_JOURNAL_LINES))
  await writeFile(proxyActivePath, '0')
  await writeFile(
    systemctlPath,
    [
      '#!/bin/sh',
      `printf '%s\\n' "$*" >> '${systemctlLog}'`,
      'case "$*" in',
      `  *@broken.*) echo "Failed to $1 sovrium-app@broken.service: Access denied" >&2; exit 1 ;;`,
      'esac',
      'case "$1" in',
      `  show) cat '${showPath}' ;;`,
      '  restart)',
      `    if [ "$(cat '${proxyActivePath}')" = 1 ]; then echo "Job for $2 canceled." >&2; exit 1; fi ;;`,
      '  stop)',
      `    case "$*" in *sovrium-proxy@*) printf 0 > '${proxyActivePath}' ;; esac ;;`,
      '  start)',
      '    case "$2" in',
      '      sovrium-backup@*)',
      '        slug="${2#sovrium-backup@}"; slug="${slug%.service}"',
      `        mkdir -p '${instancesDir}'/"$slug"/backup`,
      `        printf '%s' '${STUB_BACKUP_ARCHIVE}' > '${instancesDir}'/"$slug"/backup/backup.tar.gz ;;`,
      '      sovrium-restore@*)',
      '        slug="${2#sovrium-restore@}"; slug="${slug%.service}"',
      `        cp '${instancesDir}'/"$slug"/restore/restore.tar.gz '${restoreSeenPath}'`,
      '        if [ "$slug" = badrestore ]; then echo "sovrium-restore@badrestore.service failed" >&2; exit 1; fi ;;',
      '      sovrium-seed@*)',
      '        slug="${2#sovrium-seed@}"; slug="${slug%.service}"',
      `        mkdir -p '${stateDir}'/"$slug"`,
      `        cd '${instancesDir}'/"$slug"/current || exit 1`,
      `        SOVRIUM_DATA_DIR='${stateDir}'/"$slug" DATABASE_URL="file:${stateDir}/$slug/database.db" AUTH_SECRET=host-stub-seed-unit-secret bun run '${cliScript}' seed project/app.json --request '${instancesDir}'/"$slug"/seed/request.json --report '${instancesDir}'/"$slug"/seed/report.json >> '${seedUnitLog}' 2>&1 || exit 1 ;;`,
      '      sovrium-usage@*)',
      '        slug="${2#sovrium-usage@}"; slug="${slug%.service}"',
      '        if [ "$slug" = silent ]; then exit 0; fi',
      `        mkdir -p '${stateDir}'/"$slug" '${instancesDir}'/"$slug"/usage`,
      `        cd '${instancesDir}'/"$slug"/current || exit 1`,
      `        SOVRIUM_DATA_DIR='${stateDir}'/"$slug" DATABASE_URL="file:${stateDir}/$slug/database.db" STORAGE_PROVIDER=local STORAGE_LOCAL_DIRECTORY='${stateDir}'/"$slug"/storage AUTH_SECRET=host-stub-seed-unit-secret bun run '${cliScript}' usage project/app.json --report '${instancesDir}'/"$slug"/usage/report.json >> '${usageUnitLog}' 2>&1 || exit $? ;;`,
      '    esac ;;',
      'esac',
      'exit 0',
      '',
    ].join('\n')
  )
  await writeFile(
    journalctlPath,
    [
      '#!/bin/sh',
      `printf '%s\\n' "$*" >> '${journalctlLog}'`,
      `cat '${journalPath}'`,
      'exit 0',
      '',
    ].join('\n')
  )
  await chmod(systemctlPath, 0o755)
  await chmod(journalctlPath, 0o755)

  return {
    root,
    instancesDir,
    enginesDir,
    systemctlPath,
    journalctlPath,
    restoreSeenPath,
    appDataDir: (slug) => join(stateDir, slug),
    appDatabase: (slug) => join(stateDir, slug, 'database.db'),
    seedUnitLog,
    usageUnitLog,
    systemctlCalls: () => readCalls(systemctlLog),
    journalctlCalls: () => readCalls(journalctlLog),
    setShowOutput: (output) => writeFile(showPath, output),
    setJournalLines: (lines) => writeFile(journalPath, journalText(lines)),
    setProxyActive: (active) => writeFile(proxyActivePath, active ? '1' : '0'),
    env: (options) => ({
      SOVRIUM_HOST_ACTIONS: options?.hostActions === false ? '' : '1',
      SOVRIUM_INSTANCES_DIR: instancesDir,
      SOVRIUM_SYSTEMCTL_PATH: systemctlPath,
      SOVRIUM_JOURNALCTL_PATH: journalctlPath,
      SOVRIUM_BUNDLE_PUBLIC_KEYS: options?.publicKeys ?? '',
      SOVRIUM_ENGINES_DIR: enginesDir,
      SOVRIUM_UPDATE_DOWNLOAD_HOST: options?.releaseHost ?? '',
      SOVRIUM_UPDATE_SIGNING_KEYS: options?.releaseKeys ?? '',
    }),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

/** A loopback port whose health endpoint starts answering only after a delay. */
export interface SlowBootingApp {
  readonly port: number
  /** Stop listening (or cancel the pending start). */
  readonly stop: () => Promise<void>
}

/**
 * A supervised app that is still booting: its loopback port refuses
 * connections for `delayMs`, then answers `GET /api/health` with 200, the
 * way a Sovrium app does once its server listens. The port is reserved by
 * binding it once and releasing it, so nothing listens until the delay ends.
 */
export async function startSlowBootingApp(delayMs: number): Promise<SlowBootingApp> {
  const reserve = createServer()
  await new Promise<void>((resolve) => reserve.listen(0, '127.0.0.1', resolve))
  const address = reserve.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => reserve.close(() => resolve()))
  let server: ReturnType<typeof Bun.serve> | undefined
  const timer = setTimeout(() => {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port,
      fetch: (request) =>
        new URL(request.url).pathname === '/api/health'
          ? Response.json({ status: 'ok' })
          : new Response('not found', { status: 404 }),
    })
  }, delayMs)
  return {
    port,
    stop: async () => {
      clearTimeout(timer)
      await server?.stop(true)
    },
  }
}

/** An Ed25519 key pair, with the public half in the form `SOVRIUM_BUNDLE_PUBLIC_KEYS` takes. */
export interface SigningKey {
  readonly keyId: string
  /** The 32 raw public-key bytes, base64. */
  readonly publicKeyBase64: string
  /** The 32-byte seed, base64 — what `crypto/sign` reads from `$env`. */
  readonly seedBase64: string
  /** `<keyId>:<publicKeyBase64>`, one entry of `SOVRIUM_BUNDLE_PUBLIC_KEYS`. */
  readonly publicKeysEntry: string
  /** Detached signature over `data`, base64. */
  readonly sign: (data: Uint8Array | string) => string
  /** Whether `signatureBase64` is this key's signature over `data` — an independent verifier. */
  readonly verify: (data: Uint8Array | string, signatureBase64: string) => boolean
}

const bytesOf = (data: Uint8Array | string): Uint8Array =>
  typeof data === 'string' ? Buffer.from(data, 'utf8') : data

/** Generate a fresh Ed25519 key, as the control plane holds one. */
export function generateSigningKey(keyId: string): SigningKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicKeyBase64 = publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64')
  const seedBase64 = privateKey
    .export({ format: 'der', type: 'pkcs8' })
    .subarray(-32)
    .toString('base64')
  return {
    keyId,
    publicKeyBase64,
    seedBase64,
    publicKeysEntry: `${keyId}:${publicKeyBase64}`,
    sign: (data) => sign(null, bytesOf(data), privateKey).toString('base64'),
    verify: (data, signatureBase64) =>
      verify(null, bytesOf(data), publicKey, Buffer.from(signatureBase64, 'base64')),
  }
}

/** A real bundle written by `sovrium bundle`, read back entry by entry. */
export interface AppBundle {
  /** The archive bytes, base64 — the `bundle.base64` form of `instance/apply`. */
  readonly archiveBase64: string
  /** The archive as a data URI, for a `file/upload` step that stores it. */
  readonly archiveDataUri: string
  /** The exact bytes of the archive's `manifest.json`, which a bundle signature covers. */
  readonly manifestBytes: Uint8Array
  /** Every entry of the archive, by path. */
  readonly entries: ReadonlyMap<string, Uint8Array>
}

/** The small app every bundle in these specs packages. */
export const BUNDLED_APP_YAML = [
  'name: crm',
  'tables:',
  '  - id: 1',
  '    name: clients',
  '    fields:',
  '      - id: 1',
  '        name: company',
  '        type: single-line-text',
  '',
].join('\n')

/**
 * Package {@link BUNDLED_APP_YAML} with the real `sovrium bundle`, so the
 * archive a spec applies is exactly what a developer's deploy uploads.
 */
export async function buildAppBundle(): Promise<AppBundle> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-src-'))
  try {
    const configPath = join(scratch, 'app.yaml')
    const archivePath = join(scratch, 'crm.tar.gz')
    await writeFile(configPath, BUNDLED_APP_YAML)
    const result = await captureCliCommand('bundle', [configPath, '--output', archivePath])
    if (result.exitCode !== 0) {
      throw new Error(`sovrium bundle failed (${String(result.exitCode)}): ${result.stderr}`)
    }
    const archive = new Uint8Array(await readFile(archivePath))
    const entries = await readArchiveEntries(archive)
    const manifestBytes = entries.get('manifest.json')
    if (manifestBytes === undefined) throw new Error('the bundle holds no manifest.json')
    const archiveBase64 = Buffer.from(archive).toString('base64')
    return {
      archiveBase64,
      archiveDataUri: `data:application/gzip;base64,${archiveBase64}`,
      manifestBytes,
      entries,
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** Read every entry of a tar.gz into memory. */
export async function readArchiveEntries(
  archive: Uint8Array
): Promise<ReadonlyMap<string, Uint8Array>> {
  const files = await new Bun.Archive(archive).files()
  const entries = new Map<string, Uint8Array>()
  for (const [path, file] of files) {
    entries.set(path, new Uint8Array(await file.arrayBuffer()))
  }
  return entries
}

/** Write entries back into a tar.gz — how a spec alters a bundle after it was signed. */
export async function writeArchive(entries: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const bytes = await new Bun.Archive(Object.fromEntries(entries), { compress: 'gzip' }).bytes()
  return Buffer.from(bytes).toString('base64')
}

/** A local-provider storage directory that a spec writes into directly. */
export interface SharedLocalStore {
  /** `STORAGE_PROVIDER=local` pointed at the directory, to merge into a boot's env. */
  readonly env: Record<string, string>
  /** Write an object under `key` straight to disk: no upload, no catalog row. */
  readonly put: (key: string, bytes: Uint8Array) => Promise<void>
  /** Write a sparse object reporting `size` bytes to stat while occupying no disk. */
  readonly putSparse: (key: string, size: number) => Promise<void>
  readonly cleanup: () => Promise<void>
}

/**
 * A storage directory shared with another process — the shape of a fleet where
 * the control plane writes a bundle the agent then reads by its key. An object
 * written here exists in the store and has no row in the reading app's storage
 * catalog, exactly like one another app uploaded.
 */
export async function createSharedLocalStore(): Promise<SharedLocalStore> {
  const directory = await mkdtemp(join(tmpdir(), 'sovrium-shared-store-'))
  const pathOf = async (key: string): Promise<string> => {
    const path = join(directory, key)
    await mkdir(dirname(path), { recursive: true })
    return path
  }
  return {
    env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
    put: async (key, bytes) => writeFile(await pathOf(key), bytes),
    putSparse: async (key, size) => {
      const path = await pathOf(key)
      await writeFile(path, new Uint8Array())
      await truncate(path, size)
    },
    cleanup: () => rm(directory, { recursive: true, force: true }),
  }
}

/** A release as `instance/apply` leaves it: the config, its seed files, `current` and `status.json`. */
export interface InstalledRelease {
  /** `<instances>/<slug>/rev-<revision>` */
  readonly releaseDir: string
  /** `<releaseDir>/project/app.json` — the config the seed unit is given. */
  readonly configPath: string
}

/**
 * Lay a release of `slug` out under the instances directory as
 * `instance/apply` writes one — `rev-<revision>/manifest.json` (entries listed,
 * not hashed), `project/app.json`, its seed files under `seed/`, `current`
 * pointing at it relatively, and
 * `status.json` naming the revision — without verifying or restarting anything.
 * For the specs of the actions that read the CURRENT release rather than
 * write one.
 */
export async function installRelease(
  instancesDir: string,
  release: {
    readonly slug: string
    readonly revision: string
    readonly config: Readonly<Record<string, unknown>>
    /** Seed files by name (`companies.yaml`); none leaves no `seed/` folder at all. */
    readonly seedFiles: Readonly<Record<string, string>>
  }
): Promise<InstalledRelease> {
  const appDir = join(instancesDir, release.slug)
  const releaseDir = join(appDir, `rev-${release.revision}`)
  const configPath = join(releaseDir, 'project', 'app.json')
  await mkdir(dirname(configPath), { recursive: true })
  await writeFile(configPath, JSON.stringify(release.config, undefined, 2))
  const seedNames = Object.keys(release.seedFiles)
  if (seedNames.length > 0) {
    await mkdir(join(releaseDir, 'seed'), { recursive: true })
    for (const name of seedNames) {
      await writeFile(join(releaseDir, 'seed', name), release.seedFiles[name] ?? '')
    }
  }
  // Only its presence matters to the commands that read a release: it is what
  // marks `rev-<revision>/` as an unpacked bundle, whose seed files sit beside
  // `project/` rather than inside it.
  await writeFile(
    join(releaseDir, 'manifest.json'),
    JSON.stringify({
      version: 1,
      entries: [
        { path: 'project/app.json' },
        ...seedNames.map((name) => ({ path: `seed/${name}` })),
      ],
    })
  )
  await symlink(`rev-${release.revision}`, join(appDir, 'current'))
  await writeFile(
    join(appDir, 'status.json'),
    JSON.stringify({ revision: release.revision, port: 5201 })
  )
  return { releaseDir, configPath }
}
