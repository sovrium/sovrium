/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dirname } from 'node:path'
import { getCurrentVersion } from '@/cli/commands/update'
import { checkForUpdatesInBackground } from '@/cli/commands/update-notice'
import { START_HELP_TEXT } from '@/cli/runtime/command-help'
import { warnDeprecatedKeys } from '@/cli/runtime/config-deprecation-warnings'
import { offerFailureReport, withoutSecretValues } from '@/cli/runtime/failure-report'
import { lazyImportIndex, lazyImportLogger, lazyImportCli } from '@/cli/runtime/lazy-modules'
import { stopCommand } from '@/cli/runtime/run-command'
import { formatConfigRejection, isConfigRejectedError } from '@/domain/errors/config-rejected'
import { isEngineFailureError } from '@/domain/errors/engine-failure-error'
import { OPERATOR_FIX_GUIDANCE, operatorFixOf } from '@/domain/errors/operator-fixable-error'
import { authorshipWriteWarnings } from '@/domain/models/app/automations/authorship-write-validation'
import { anonymousWebhookDestinationWarnings } from '@/domain/models/app/automations/trigger/webhook-anonymous-destination-validation'
import { sessionWebhookCacheWarnings } from '@/domain/models/app/automations/trigger/webhook-session-validation'
import { missingSignInPageWarnings } from '@/domain/models/app/pages/built-in-sign-in-page-service'
import { formUserFieldOptionWarnings } from '@/domain/models/app/pages/form-user-field-options-validation'
import { isDesktopEnv } from '@/domain/models/process-env/browser'
import {
  isStrictPortBoot,
  resolveBindHost,
  resolveListenUnix,
  resolveSovriumLogFormat,
} from '@/domain/models/process-env/server-lifecycle'
import { formatLine, printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { formatRuntimeError } from '@/infrastructure/logging/format-runtime-error'
import {
  activateLogFormat,
  reserveStdoutForDesktopFrames,
} from '@/infrastructure/logging/log-format'
import { installAppSelfSeedRunner } from '@/infrastructure/process/app-self-seeder-live'
import {
  isProcessRunning,
  listenLabel,
  readLockFile,
  removeLockFile,
} from '@/infrastructure/server/lock-file'
import { listenPhrase, lockLiveness } from '@/infrastructure/server/lock-liveness'
import {
  findPortHolderPid,
  isPortFree,
  portInUseMessage,
  resolveHostAddresses,
} from '@/infrastructure/server/port-availability'
import { declareReloadsOnSave } from '@/infrastructure/server/status-file'
import {
  isPublicDirOptOut,
  missingNamedPublicDir,
  readPublicDirEnv,
  resolveDefaultPublicDir,
} from './option-parsing'
import { resolveConfigAnchor } from './reload-server'
import { loadProjectSecrets } from './secret-store'
import { holdReloadPath } from './start-watch'
import { collectConfigAttribution } from './validate'
import type { StartOptions } from '@/application/use-cases/server/start-server-options'
import type { SimpleServer } from '@/index'

/**
 * What a start Sovrium could not complete prints: the failure, then the
 * prefilled bug report it offers — never for a refusal, which the caller
 * prints as prose instead, and never for a failure the operator can fix (a
 * missing variable, an unreachable database), which prints its fix instead
 * and keeps nothing for `--last-error`.
 */
const startFailureText = (error: unknown): string => {
  const failure = isEngineFailureError(error) ? error.failure : error
  const fix = operatorFixOf(failure)
  if (fix !== undefined) {
    return withoutSecretValues(
      `Failed to start server: ${formatRuntimeError(failure)}\n${OPERATOR_FIX_GUIDANCE[fix]}`
    )
  }
  const report = offerFailureReport({
    command: 'start',
    error: failure,
    text: formatRuntimeError(failure),
  })
  return `${withoutSecretValues(`Failed to start server: ${formatRuntimeError(error)}`)}\n\n${report}`
}

const showStartHelp = (): void => {
  printLine(START_HELP_TEXT)
}

/**
 * Parse server options from environment variables.
 *
 * `publicDir` here surfaces the RAW env value (including the `'none'` opt-out
 * sentinel) so the caller can apply opt-out semantics with full knowledge —
 * masking it inside this helper would lose the distinction between "unset"
 * and "explicitly disabled". Path resolution / default fallback is the
 * caller's job (see `handleStartCommand`).
 */
const parseStartOptions = (): StartOptions => {
  const port = Bun.env.PORT
  // The public-assets directory may be configured purely via the env var,
  // with no PORT set, so it must be read independently of the port. The bind
  // host is not read here: `createServer` resolves it (`resolveBindHost`), so
  // the retired-`HOSTNAME` line is printed by the one place that binds.
  const publicDir = readPublicDirEnv()

  const parsedPort = port ? parseInt(port, 10) : undefined
  if (parsedPort !== undefined && (isNaN(parsedPort) || parsedPort < 0 || parsedPort > 65_535)) {
    return stopCommand(
      1,
      `Error: Invalid port number "${port}". Must be between 0 and 65535 (0 = auto-select).`
    )
  }

  return {
    ...(parsedPort !== undefined && { port: parsedPort }),
    ...(publicDir && { publicDir }),
  }
}

/** The port a boot with no `PORT` binds, as `createServer` resolves it. */
const DEFAULT_PORT = 3000

/**
 * Refuse a strict boot (`isStrictPortBoot`) whose port another process holds,
 * BEFORE the boot touches anything: no migration has run and no lock or status
 * file exists, which is what lets the refusal say it changed nothing. The real
 * bind refuses too (`startBunServer`), closing the window after this probe.
 */
const refuseBusyStrictPort = async (options: StartOptions): Promise<void> => {
  const port = options.port ?? DEFAULT_PORT
  // A socket-bound boot (`SOVRIUM_LISTEN_UNIX`) opens no port to collide on.
  if (port === 0 || !isStrictPortBoot(process.env) || resolveListenUnix(process.env) !== undefined)
    return
  const hostname = options.hostname ?? resolveBindHost(process.env).host
  if (isPortFree(hostname, port, await resolveHostAddresses(hostname))) return
  const holderPid = findPortHolderPid(port)
  return stopCommand(1, portInUseMessage({ hostname, port, holderPid, changedNothing: true }))
}

/**
 * What a completed boot hands its caller: the running server and the config it
 * runs. `sovrium dev` prints its session block from it; `sovrium start` ignores it.
 */
export interface StartedSession {
  readonly server: SimpleServer
  readonly configFile: string | undefined
  readonly configPath: string | undefined
  /** What a `--watch` boot watches (`Watching … for changes`); absent otherwise. */
  readonly watching?: string | undefined
}

/**
 * How a caller that prints its own startup document embeds a start:
 * `deferBanner` leaves out the banner (handed back as
 * `server.startupReport`) and the `[watch] Watching …` line (handed back as
 * `watching`). `sovrium dev` is that caller.
 */
export interface StartEmbedding {
  readonly deferBanner?: boolean
}

/**
 * Handle the 'start' command
 *
 * Resolves once the server serves (and, from a config file, once the reload
 * path is held — under `--watch`, after `Watching … for changes` is printed);
 * the process then stays alive on the server's own handles.
 *
 * `helpRequested` is forwarded from `src/cli/index.ts` when `--help`/`-h`
 * follows a positional (e.g. `start app.yaml --watch --help`). Without this
 * short-circuit, `--watch` would attach an `fs.watch` handle and keep the
 * process alive forever —.
 */
export const handleStartCommand = async (
  filePath?: string,
  watchMode = false,
  publicDir?: string | false,
  helpRequested = false
): Promise<StartedSession | undefined> => {
  if (helpRequested) {
    showStartHelp()
    return undefined
  }
  return runStart(filePath, watchMode, publicDir, {})
}

/** A `--watch` start embedded in a caller's own startup document; see {@link StartEmbedding}. */
export const startEmbedded = (
  configFile: string,
  publicDir: string | false | undefined
): Promise<StartedSession> => runStart(configFile, true, publicDir, { deferBanner: true })

/** One start, from the parsed command line or for an embedding caller. */
const runStart = async (
  filePath: string | undefined,
  watchMode: boolean,
  publicDir: string | false | undefined,
  embedding: StartEmbedding
): Promise<StartedSession> => {
  // Before anything prints: every line this server writes follows the format.
  activateLogFormat(resolveSovriumLogFormat(process.env))
  // Under the desktop app, stdout carries the channel's frames alone ([internal ref] D4).
  if (isDesktopEnv(process.env)) reserveStdoutForDesktopFrames()

  const { start } = await lazyImportIndex()
  const { logDebug } = await lazyImportLogger()
  const { resolveAppSchema } = await lazyImportCli()

  // `configFile` — NOT the `filePath` parameter — is what every anchor below
  // keys off. The two differ in exactly one case: auto-discovery, where the
  // operator named no file so `filePath` stays `undefined` while a config sits
  // in the working directory all the same. Reading `filePath` there left
  // `public/`, the config hash, `SOVRIUM_CONTENT_DIR` and `--watch` unanchored,
  // so `sovrium start --watch` beside an `app.yaml` watched nothing at all.
  // Deprecated keys still decode, so only a walk of the raw config sees them.
  const { app, configFile, bootConfigText, bootReadStartedAt, bootGraph } = warnDeprecatedKeys(
    await resolveAppSchema('start', filePath)
  )
  // The values `sovrium secret set` kept for this project, where the environment sets none.
  if (configFile !== undefined) await loadProjectSecrets(configFile)
  // A per-caller answer a shared cache may keep: told once, at boot, never refused.
  sessionWebhookCacheWarnings(app).forEach((warning) => printStderr(`Warning: ${warning}`))
  // A step that sets who made or changed a record still loads; the value is never written.
  authorshipWriteWarnings(app).forEach((warning) => printStderr(`Warning: ${warning}`))
  // A webhook anyone calls, sending where its caller says: told at boot, never refused.
  anonymousWebhookDestinationWarnings(app).forEach((warning) => printStderr(`Warning: ${warning}`))
  // A page form's choice list on a user column is read by no control.
  formUserFieldOptionWarnings(app).forEach((warning) => printStderr(`Warning: ${warning}`))
  // No page at the sign-in path: the engine serves its own there, unbranded.
  missingSignInPageWarnings(app).forEach((warning) => printStderr(`Warning: ${warning}`))
  const envOptions = parseStartOptions()
  // Fallback chain: explicit --publicDir flag wins; otherwise SOVRIUM_PUBLIC_DIR
  // env var; otherwise the anchored `./public` next to the config file. The
  // `--no-publicDir` flag and the `SOVRIUM_PUBLIC_DIR=none` sentinel BOTH
  // disable serving outright (no env-fallback, no default). When the config
  // is inline (`APP_SCHEMA=...`) there is no anchor → no default.
  const envValue = envOptions.publicDir
  const explicitOptOut = publicDir === false || isPublicDirOptOut(envValue)
  const userResolvedPublicDir = explicitOptOut
    ? undefined
    : ((publicDir || undefined) ?? envValue ?? resolveDefaultPublicDir(configFile))

  // Public-pages search artifacts are NOT emitted here. `startServer` builds
  // them as a step of its own boot sequence, which is what makes them a
  // property of the server rather than of this command — the `--watch` reload
  // and the in-process E2E fixture boot the same server and would get a 404
  // on `/sovrium-search/*` if only this call site emitted them.
  //
  // The ephemeral-publicDir allocation lives in the boot too, for the same reason: an
  // inline config (`APP_SCHEMA=...`, no `--publicDir`, no file anchor) has
  // nowhere to put the artifacts, and the boot is the only place that knows
  // whether it needs one. All this command still owes the boot is the one bit
  // it alone can answer — whether static assets were REFUSED (`--no-publicDir`,
  // `SOVRIUM_PUBLIC_DIR=none`) as opposed to merely left unset, which is the
  // difference between "allocate a temp dir for search" and "serve nothing".
  const options: StartOptions = {
    ...envOptions,
    ...(userResolvedPublicDir && { publicDir: userResolvedPublicDir }),
    ...(explicitOptOut && { publicDirOptOut: true }),
  }

  // What identifies this config, for the lock file and `X-Sovrium-Config`.
  // Shared with every `--watch` reload so the two never hash different bytes.
  const { configHash, configPath } = await resolveConfigAnchor(configFile, app)

  // Anchor relative markdown/contentDir paths to the config-file directory so
  // content resolves regardless of the process CWD (mirrors resolveDefaultPublicDir).
  // An explicit SOVRIUM_CONTENT_DIR (e.g. from the E2E harness, which has no
  // config-file path) always wins; the presentation resolvers read this env var.
  if (configPath && !process.env['SOVRIUM_CONTENT_DIR']) {
    process.env['SOVRIUM_CONTENT_DIR'] = dirname(configPath)
  }

  // Check for existing lock file (stale or active)
  const existingLock = await readLockFile()
  // A pid that exists is not enough: a half-exited server, or a program handed
  // the pid after a reboot, exists and serves nothing.
  const liveness =
    existingLock === undefined ? undefined : await lockLiveness(existingLock, isProcessRunning)
  if (existingLock && liveness === 'serving') {
    // Active server — refuse to start
    return stopCommand(
      1,
      `Error: Server already running (PID: ${existingLock.pid}, ${listenLabel(existingLock)})`
    )
  }
  // Before the stale-lock cleanup, so a refusal really leaves the disk untouched.
  await refuseBusyStrictPort(options)
  if (existingLock) {
    // Stale lock — clean up and continue
    const why =
      liveness === 'silent' ? `does not answer on ${listenPhrase(existingLock)}` : 'is not running'
    printStderr(`Removing stale lock file (PID ${existingLock.pid} ${why})`)
    await removeLockFile()
  }

  logDebug(`[CLI] App: ${app.name}${app.description ? ` - ${app.description}` : ''}`)
  if (configFile) logDebug(`[CLI] Config: ${configFile}`)
  if (options.port) logDebug(`[CLI] Port: ${options.port}`)
  if (options.hostname) logDebug(`[CLI] Hostname: ${options.hostname}`)
  if (options.publicDir) logDebug(`[CLI] Public directory: ${options.publicDir}`)
  if (watchMode) logDebug(`[CLI] Watch mode: enabled`)
  // A directory the operator NAMED and got wrong is warned about once; the
  // server still starts. A missing default `./public` stays quiet.
  const missingPublicDir = explicitOptOut
    ? undefined
    : missingNamedPublicDir((publicDir || undefined) ?? envValue)
  if (missingPublicDir) {
    const text = `Public directory not found: ${missingPublicDir} — no static files are served`
    printStderr(formatLine({ glyph: 'warn', text }).join('\n'))
  }

  // Start the server.
  //
  // A REFUSED CONFIG IS NOT A CRASH. A refusal is prose the author should read;
  // a fault is a stack an engineer should trace. So the refusal prints as prose
  // and everything else keeps its stack — that contrast is the rule, and it is
  // recorded on `ConfigRejectedError` itself.
  //
  // BOTH BRANCHES GO THROUGH `printStderr`. The fault branch does not pass the
  // Error OBJECT to `Console.error` for Bun's pretty printer: that printer
  // colours its output on a TTY, which the terminal-output rules ban outright.
  // `formatRuntimeError` keeps the diagnosis: it returns `.stack` for a plain
  // Error and unwraps an Effect `FiberFailure` through `Cause.pretty` — strictly
  // better than the pretty printer, which renders a FiberFailure as the useless
  // "An error has occurred". The one thing it lacks is Bun's source-context
  // window (the excerpt from `src/index.ts`); the stack that window decorates
  // survives, and it is the stack the contrast above actually turns on. Same helper the `[search-index]` site upstream uses.
  //
  // The `$ref` source map, so a refusal names the partial each problem lives in
  // exactly as `sovrium validate` does — the report is meant to be the same one.
  const attribution = await collectConfigAttribution(configFile)
  // The seeder an `app/seed` step runs: `sovrium seed`'s, on the seed folder
  // beside this config, loaded on the first run rather than at every start.
  installAppSelfSeedRunner(async (request) =>
    (await import('@/cli/commands/seed/self')).createAppSelfSeedRunner(configPath)(request)
  )
  // Refused when read, for every reason `sovrium validate` gives, with its
  // sentence: before any table is migrated, and never as a defect to report.
  const { configReadRefusals } = await import('./validate-post-decode-checks')
  const readCheck = (decoded: Readonly<{ readonly raw: unknown; readonly app: unknown }>) =>
    configReadRefusals(decoded, {
      ...attribution,
      ...(options.publicDir !== undefined && { publicDir: options.publicDir }),
    })
  const deferBanner = embedding.deferBanner === true
  declareReloadsOnSave(watchMode && configFile !== undefined)
  const server = await start(
    app,
    { ...options, configHash, configPath, ...(deferBanner ? { deferBanner } : {}) },
    attribution,
    readCheck
  ).catch((error) => {
    printStderr(
      isConfigRejectedError(error)
        ? formatConfigRejection(error, 'started')
        : startFailureText(error)
    )
    // Terminate process - imperative statement required for CLI
    return stopCommand(1)
  })

  // Non-blocking background release check (at most daily; see update-notice.ts)
  const version = await getCurrentVersion()

  void checkForUpdatesInBackground(version)

  // The reload path, on every start from a config file: `sovrium reload`
  // (SIGUSR1) runs it, and under --watch every save of the config graph does.
  const watching = configFile
    ? await holdReloadPath({
        configFile,
        server,
        app,
        configHash,
        configPath,
        options,
        watch: watchMode,
        announceWatching: !deferBanner,
        bootConfigText,
        bootReadStartedAt,
        bootGraph,
      })
    : undefined
  return { server, configFile, configPath, watching }
}
