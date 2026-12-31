/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import {
  FileTransfer,
  type TransferAnswer,
  type TransferFailed,
  type TransferRequest,
} from '@/application/ports/services/file-transfer'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import {
  DEFAULT_TRANSFER_TIMEOUT_MS,
  MAX_TRANSFER_LIST_ENTRIES,
} from '@/domain/models/app/automations/actions/transfer'
import {
  confineTransferPath,
  isRetryableTransferFailure,
  matchesTransferPattern,
  redactTransferPaths,
  remoteDirectoryOf,
  remoteNameOf,
  temporaryUploadPath,
  transferBaseDirectory,
} from '@/domain/models/app/automations/actions/transfer/transfer-path-service'
import {
  resolveAutomationMaxTransferBytes,
  SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR,
} from '@/domain/models/process-env/automation-transfer-bytes'
import { resolveFileRef } from '../document/file-ref'
import { writeGeneratedFile } from '../document/output'
import { typedOwnProp } from '../document/run'
import { fileRefOf } from '../file/ref-origin'
import { actionAttributes } from '../shared'
import { baseDirectoryOf, transferServerOf } from './transfer-server'
import type { ActionHandler, ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * The `transfer` family: `upload`, `download`, `list`, `rename` and `delete`
 * on an SFTP or FTP-over-TLS server a connection names.
 *
 * Every path is confined under the connection's base directory before any
 * connection (`confineTransferPath`); an upload larger than
 * `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` is refused before connecting and a
 * download fails as its bytes pass it. The server is reached through the
 * `FileTransfer` port, under the step's one deadline. A failure says whether
 * it may be retried: a download or a listing on any transport failure, an
 * upload, a rename or a delete only when nothing of it was sent; a path, a
 * size, a host key or a sign-in refusal never. The outputs carry the remote
 * path, the size and the date, never a credential.
 */

type Props = Readonly<Record<string, unknown>>

const stringOf = (props: Props, name: string): string =>
  typeof props[name] === 'string' ? props[name] : ''

const numberOf = (props: Props, name: string, fallback: number): number =>
  typeof props[name] === 'number' ? props[name] : fallback

const failed = (
  operator: string,
  step: string,
  message: string,
  retryable: boolean
): ActionOutcome => ({
  status: 'failure',
  error: `transfer.${operator} '${step}': ${message}`,
  retryable,
})

/** A refusal before any connection: never retried. */
class Refused extends Data.TaggedError('TransferRefused')<{ readonly message: string }> {}

const refused = (message: string): Readonly<Refused> => new Refused({ message })

const confined = (base: string, path: string) =>
  Effect.suspend(() => {
    const result = confineTransferPath(base, path)
    return result.ok ? Effect.succeed(result.remote) : Effect.fail(refused(result.refusal))
  })

/** The failure as the step's outcome: the bound named for a size refusal. */
const outcomeOfFailure = (
  operator: string,
  step: string,
  failure: Readonly<Refused> | Readonly<TransferFailed>
): ActionOutcome => {
  if (failure._tag === 'TransferRefused') return failed(operator, step, failure.message, false)
  const { stage } = failure
  const message =
    stage === 'too-large'
      ? `${failure.message}, the bound ${SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR} sets; nothing of it was kept`
      : failure.message
  return failed(operator, step, message, isRetryableTransferFailure(operator, stage, failure.sent))
}

/** Send one request to the step's server, under its deadline. */
const send = (app: App, props: Props, request: TransferRequest) =>
  Effect.gen(function* () {
    const server = yield* transferServerOf(app, stringOf(props, 'connection'))
    if ('refusal' in server) return yield* refused(server.refusal)
    const deadline = numberOf(props, 'timeout', DEFAULT_TRANSFER_TIMEOUT_MS)
    return yield* (yield* FileTransfer).transfer(server, request, deadline)
  })

/** Every path the step names, as written and as it lands on the server. */
const pathsOf = (app: App, props: Props): readonly string[] => {
  const base = baseDirectoryOf(app, stringOf(props, 'connection'))
  return ['path', 'from', 'to']
    .map((name) => stringOf(props, name))
    .filter((path) => path !== '')
    .flatMap((path) => {
      const confinedPath = confineTransferPath(base, path)
      return confinedPath.ok ? [path, confinedPath.remote] : [path]
    })
}

/** A confidential automation's failure, every road: what failed, never where. */
const quietened = (
  outcome: ActionOutcome,
  [action, app, automation]: Readonly<Parameters<ActionHandler>>
): ActionOutcome =>
  automation.confidential === true && outcome.error !== undefined
    ? {
        ...outcome,
        error: redactTransferPaths(outcome.error, pathsOf(app, (action['props'] ?? {}) as Props)),
      }
    : outcome

/** Run one operator's program as the step: its output, or its failure. */
const asStep =
  <E extends Readonly<Refused> | Readonly<TransferFailed>, R>(
    operator: string,
    program: (
      props: Props,
      context: Readonly<Parameters<ActionHandler>>
    ) => Effect.Effect<Record<string, unknown>, E, R>
  ) =>
  (...context: Readonly<Parameters<ActionHandler>>) => {
    const [action] = context
    const props = (action['props'] ?? {}) as Props
    const step = String(action['name'] ?? '')
    return program(props, context).pipe(
      Effect.match({
        onFailure: (failure): ActionOutcome =>
          quietened(outcomeOfFailure(operator, step, failure), context),
        onSuccess: (output): ActionOutcome => ({ status: 'success', output }),
      }),
      Effect.withSpan(`automations.handle-transfer-${operator}`, {
        attributes: actionAttributes(action),
      })
    )
  }

/** The 16 hex digits of an upload's temporary name. */
const randomHex16 = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')

/** The directories between the base directory and `remote`'s, outermost first. */
const directoriesUnder = (base: string, remote: string): readonly string[] => {
  const root = transferBaseDirectory(base)
  const parent = remoteDirectoryOf(remote)
  const relative = parent === root ? '' : parent.slice(root === '/' ? 1 : root.length + 1)
  const segments = relative === '' ? [] : relative.split('/')
  return segments.map(
    (_, index) => `${root === '/' ? '' : root}/${segments.slice(0, index + 1).join('/')}`
  )
}

const uploadProgram = (
  props: Props,
  [, app, automation, runContext]: Readonly<Parameters<ActionHandler>>
) =>
  Effect.gen(function* () {
    const connection = stringOf(props, 'connection')
    const base = baseDirectoryOf(app, connection)
    const path = stringOf(props, 'path')
    const remote = yield* confined(base, path)
    const maxBytes = resolveAutomationMaxTransferBytes(yield* ProcessEnv)
    const bytes =
      props['input'] === undefined
        ? new TextEncoder().encode(stringOf(props, 'content'))
        : (yield* resolveFileRef(
            fileRefOf(typedOwnProp(props, 'input', runContext), 'input', runContext),
            { app, automation, runContext },
            maxBytes
          ).pipe(Effect.mapError((error) => refused(error.message)))).bytes
    if (bytes.byteLength > maxBytes) {
      return yield* refused(
        `the file is larger than ${String(maxBytes)} bytes, the bound ${SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR} sets; nothing was sent`
      )
    }
    yield* send(app, props, {
      kind: 'upload',
      remote,
      temporary: temporaryUploadPath(remote, randomHex16()),
      bytes,
      replace: props['ifExists'] === 'replace',
      createDirectories: props['createDirectories'] === true ? directoriesUnder(base, remote) : [],
    })
    return { path, size: bytes.byteLength }
  })

const downloadedBytes = (answer: TransferAnswer): Uint8Array =>
  answer.kind === 'downloaded' ? answer.bytes : new Uint8Array()

const downloadProgram = (
  props: Props,
  [, app, automation, runContext]: Readonly<Parameters<ActionHandler>>
) =>
  Effect.gen(function* () {
    const connection = stringOf(props, 'connection')
    const remote = yield* confined(baseDirectoryOf(app, connection), stringOf(props, 'path'))
    const maxBytes = resolveAutomationMaxTransferBytes(yield* ProcessEnv)
    const answer = yield* send(app, props, { kind: 'download', remote, maxBytes })
    const output = (props['output'] ?? {}) as Readonly<Record<string, unknown>>
    const written = yield* writeGeneratedFile({
      output: { ...output, filename: output['filename'] ?? remoteNameOf(remote) },
      file: { bytes: downloadedBytes(answer), contentType: inferMimeFromKey(remote) },
      app,
      automation,
      runContext,
    }).pipe(Effect.mapError((error) => refused(error.message)))
    return { ...written }
  })

const listProgram = (props: Props, [, app]: Readonly<Parameters<ActionHandler>>) =>
  Effect.gen(function* () {
    const connection = stringOf(props, 'connection')
    const base = baseDirectoryOf(app, connection)
    const path = stringOf(props, 'path')
    const remote = path === '' ? transferBaseDirectory(base) : yield* confined(base, path)
    const maxEntries = numberOf(props, 'maxEntries', 1000)
    const answer = yield* send(app, props, {
      kind: 'list',
      remote,
      maxScanned: MAX_TRANSFER_LIST_ENTRIES * 10,
    })
    const pattern = stringOf(props, 'pattern')
    const listed = answer.kind === 'listed' ? answer : { entries: [], cut: false }
    const kept = listed.entries
      .filter((entry) => pattern === '' || matchesTransferPattern(pattern, entry.name))
      .toSorted((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    return {
      entries: kept.slice(0, maxEntries).map((entry) => ({
        name: entry.name,
        path: path === '' ? entry.name : `${path}/${entry.name}`,
        type: entry.type,
        size: entry.size,
        modifiedAt: entry.modifiedAt?.toISOString() ?? null,
      })),
      truncated: kept.length > maxEntries || listed.cut,
    }
  })

const renameProgram = (props: Props, [, app]: Readonly<Parameters<ActionHandler>>) =>
  Effect.gen(function* () {
    const base = baseDirectoryOf(app, stringOf(props, 'connection'))
    const from = stringOf(props, 'from')
    const to = stringOf(props, 'to')
    const request = {
      kind: 'rename' as const,
      from: yield* confined(base, from),
      to: yield* confined(base, to),
    }
    yield* send(app, props, request)
    return { from, to }
  })

const deleteProgram = (props: Props, [, app]: Readonly<Parameters<ActionHandler>>) =>
  Effect.gen(function* () {
    const path = stringOf(props, 'path')
    const remote = yield* confined(baseDirectoryOf(app, stringOf(props, 'connection')), path)
    yield* send(app, props, { kind: 'delete', remote })
    return { path }
  })

export const handleTransferUpload: ActionHandler = asStep('upload', uploadProgram)
export const handleTransferDownload: ActionHandler = asStep('download', downloadProgram)
export const handleTransferList: ActionHandler = asStep('list', listProgram)
export const handleTransferRename: ActionHandler = asStep('rename', renameProgram)
export const handleTransferDelete: ActionHandler = asStep('delete', deleteProgram)
