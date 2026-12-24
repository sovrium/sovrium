/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { Effect, Layer, type Scope } from 'effect'
import {
  ComputerFailure,
  ComputerHost,
  type ComputerOpenTarget,
} from '@/application/ports/services/computer-host'
import { clipboardTextRefusal } from '@/domain/models/app/automations/actions/computer/computer-clipboard-service'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import {
  computerPathRefusal,
  isComputerOpenFileType,
  isComputerOpenUrl,
} from '@/domain/models/app/automations/actions/computer/computer-path-service'
import { computerStatusOutput } from '@/domain/models/app/automations/actions/computer/computer-status-service'
import {
  computerAccessRefusal,
  DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS,
  parseComputerEnv,
  type ComputerConfig,
  type ComputerExecutor,
} from '@/domain/models/process-env/computer'
import { logWarning } from '@/infrastructure/logging/logger'
import { processDesktopChannel } from './computer-desktop-channel'
import { checkOpenable, makeFolderFiles } from './computer-folder-files'
import { pathRefused, placeFailure, type FolderBinding } from './computer-folder-place'
import { unsupportedOsAdapter, type ComputerOsAdapter } from './computer-host-adapter'
import { macosAdapter } from './computer-host-macos'
import { honouredRecorderDir, recorderAdapter } from './computer-host-recorder'
import { makeKeepAwakeRuns } from './computer-keep-awake-runs'

/**
 * The `ComputerHost` Live ([internal ref] D1, D3): it routes each operation.
 *
 *   - the switch first: the family off answers `computer_unavailable`, and
 *     nothing reaches the desktop app or the OS;
 *   - what a person sees (`notify`, `clipboard`) goes to the desktop app over
 *     its channel (`computer-desktop-channel.ts`), and is
 *     `computer_unsupported` on an engine running without it — there is no
 *     engine-side fallback; a clipboard text over its limit is refused before
 *     the desktop app is asked;
 *   - what the engine does itself (`keepAwake`, `print`, `status`) goes to the
 *     OS adapter of this system, `computer_unsupported` where none was measured;
 *   - a person's files (`files`) are the engine's own work too
 *     (`computer-folder-files.ts`), over the folders bound at each use: the
 *     person's grants under the desktop app, the folder variables on a server;
 *   - `open` checks its target in the engine, then asks the desktop app.
 *
 * Under the loopback-only recorder seam (`SOVRIUM_TEST_COMPUTER_HOST`) the OS
 * adapter is the recorder, said once at boot: it records a print's source,
 * type, size and digest, never its bytes. Reads `process.env` once, when
 * the layer is built; the boot has already refused a value it cannot read.
 */

type Env = Readonly<Record<string, string | undefined>>

/** The configuration, or the family off when the environment could not be read. */
export const configOf = (env: Env): ComputerConfig => {
  const parsed = parseComputerEnv(env)
  return parsed.ok
    ? parsed.config
    : {
        access: 'off',
        accessDefaulted: true,
        desktop: false,
        keepAwakeMaxMs: DEFAULT_COMPUTER_KEEP_AWAKE_MAX_MS,
        folders: new Map(),
        ignoredFolderVariables: [],
      }
}

/** The OS adapter of this engine, its boot warnings said once. */
const adapterOf = (config: ComputerConfig): ComputerOsAdapter => {
  const recorder = honouredRecorderDir(config.testHostDir)
  if (recorder.ignored !== undefined) logWarning(`[computer] ${recorder.ignored}`)
  if (recorder.dir !== undefined) {
    logWarning('[computer] computer host operations are recorded, not performed')
    return recorderAdapter(recorder.dir, process.pid)
  }
  return process.platform === 'darwin'
    ? macosAdapter(process.pid)
    : unsupportedOsAdapter(process.platform)
}

/** `operation` when the family may act through `executor`, its refusal otherwise. */
const gated = <A>(
  config: ComputerConfig,
  executor: ComputerExecutor,
  operation: () => Effect.Effect<A, ComputerFailure>
): Effect.Effect<A, ComputerFailure> => {
  const refusal = computerAccessRefusal(config, executor)
  return refusal === undefined
    ? Effect.suspend(operation)
    : Effect.fail(
        new ComputerFailure({
          code: refusal.code,
          message: computerFailureMessage(refusal.code, refusal.detail),
        })
      )
}

/** The folders bound now: the person's grants under the desktop app, the folder variables on a server. */
export const currentBinding = (config: ComputerConfig): Effect.Effect<FolderBinding> =>
  config.desktop
    ? processDesktopChannel().grants.pipe(
        Effect.map(
          (grants): FolderBinding =>
            (name) =>
              grants.get(name)
        )
      )
    : Effect.succeed((name) => config.folders.get(name))

/** The engine's file operations, each gated and confined to the folders bound at its use. */
const gatedFiles = (config: ComputerConfig): ComputerHost['Service']['files'] => {
  const withFiles = <A>(
    span: string,
    use: (files: ComputerHost['Service']['files']) => Effect.Effect<A, ComputerFailure>
  ): Effect.Effect<A, ComputerFailure> =>
    gated(config, 'engine', () =>
      currentBinding(config).pipe(Effect.flatMap((binding) => use(makeFolderFiles(binding))))
    ).pipe(Effect.withSpan(span))
  return {
    list: (place) => withFiles('computer.files.list', (files) => files.list(place)),
    read: (place, maxBytes) =>
      withFiles('computer.files.read', (files) => files.read(place, maxBytes)),
    write: (place, bytes, options) =>
      withFiles('computer.files.write', (files) => files.write(place, bytes, options)),
    search: (query) => withFiles('computer.files.search-gated', (files) => files.search(query)),
    copy: (from, to, options) =>
      withFiles('computer.files.copy', (files) => files.copy(from, to, options)),
    move: (from, to, options) =>
      withFiles('computer.files.move', (files) => files.move(from, to, options)),
  }
}

/**
 * Open an address or a file through the desktop app, after the engine's own
 * checks ([internal ref] D6): an address the open rules accept, a file of an allowed
 * type, inside its folder, plain and not executable. A refused target never
 * reaches the desktop app.
 */
const openThroughDesktop = (
  config: ComputerConfig,
  target: ComputerOpenTarget
): Effect.Effect<void, ComputerFailure> =>
  gated(config, 'desktop', () =>
    Effect.gen(function* () {
      if ('url' in target) {
        if (!isComputerOpenUrl(target.url)) {
          return yield* placeFailure(
            'path_refused',
            'the address is not opened: only http, https and mailto addresses are, written whole.'
          )
        }
        return yield* processDesktopChannel().request('open', { url: target.url })
      }
      const refusal = computerPathRefusal(target.path)
      if (refusal !== undefined) return yield* pathRefused(target.folder, target.path, refusal)
      if (!isComputerOpenFileType(target.path.split('/').at(-1) ?? '')) {
        return yield* placeFailure(
          'file_type_refused',
          `"${target.path}" in the folder "${target.folder}" is not a document type that is opened.`
        )
      }
      const binding = yield* currentBinding(config)
      yield* checkOpenable(binding, target)
      return yield* processDesktopChannel().request('open', {
        folder: target.folder,
        path: target.path,
      })
    })
  ).pipe(Effect.withSpan('computer.open'))

/** Put `text` on the clipboard through the desktop app; an empty text is refused before it is asked. */
const clipboardThroughDesktop = (
  config: ComputerConfig,
  text: string
): Effect.Effect<void, ComputerFailure> =>
  gated(config, 'desktop', () => {
    const refusal = clipboardTextRefusal(text)
    return refusal === undefined
      ? processDesktopChannel().request('clipboard', { text })
      : Effect.fail(placeFailure('text_too_large', refusal))
  }).pipe(Effect.withSpan('computer.clipboard'))

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const makeComputerHost = (env: Env): Effect.Effect<ComputerHost['Service'], never, Scope.Scope> =>
  Effect.gen(function* () {
    const config = configOf(env)
    // Under the desktop app, read its channel from boot on: its `hello` is already waiting.
    if (config.desktop) processDesktopChannel()
    const adapter = adapterOf(config)
    const runs = yield* makeKeepAwakeRuns(adapter, config.keepAwakeMaxMs)
    const off = config.access === 'off'
    return {
      notify: (args) =>
        gated(config, 'desktop', () => processDesktopChannel().request('notify', { ...args })).pipe(
          Effect.withSpan('computer.notify')
        ),
      clipboard: (text) => clipboardThroughDesktop(config, text),
      print: (job, run) =>
        gated(config, 'engine', () =>
          adapter.print({
            ...job,
            run,
            size: job.bytes.byteLength,
            sha256: sha256Hex(job.bytes),
          })
        ).pipe(Effect.withSpan('computer.print')),
      status: (run) =>
        gated(config, 'engine', () => adapter.status({ run })).pipe(
          Effect.map(computerStatusOutput),
          Effect.withSpan('computer.status')
        ),
      open: (target) => openThroughDesktop(config, target),
      files: gatedFiles(config),
      keepAwake: {
        hold: (run) =>
          gated(config, 'engine', () => runs.hold(run)).pipe(
            Effect.withSpan('computer.keep-awake')
          ),
        working: (run, heldEarlier) => (off ? Effect.void : runs.working(run, heldEarlier)),
        waiting: (runId) => (off ? Effect.void : runs.waiting(runId)),
        ended: (runId) => (off ? Effect.void : runs.ended(runId)),
        notes: (runId) => (off ? Effect.succeed([]) : runs.notes(runId)),
      },
    }
  })

/** The live layer, reading `process.env` once when built. */
export const ComputerHostLive = Layer.effect(ComputerHost, makeComputerHost(process.env))
