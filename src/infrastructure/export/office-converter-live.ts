/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer, Semaphore } from 'effect'
import {
  OfficeConvertError,
  OfficeConverter,
  type OfficeFile,
} from '@/application/ports/services/office-converter'
import { parseOfficeEnv, type OfficeConfig } from '@/domain/models/process-env/office'
import { findSoffice, runSofficeConversion } from '@/infrastructure/process/soffice-convert'
import { postGotenbergForm } from './gotenberg-client'

/**
 * The live office engine: Gotenberg's LibreOffice route, or a LibreOffice
 * installed on the machine run headless through `Bun.spawn`.
 *
 * Either way the file it receives has already lost its external links and
 * fetching fields (the convert step cleans it), and the sidecar is meant to
 * run on a network with no outbound route. `soffice` has no such wall: it runs
 * on this host, with its network, so it is for files the operator trusts.
 *
 * The engine never sees the caller's file name: it gets `input.<type>` and
 * answers `input.pdf` ({@link engineFileName}), so no name can point a write
 * or a read outside the scratch directory. Only the office types are sent.
 */

/** The types the office engine is sent; RTF is not one (it cannot be cleaned). */
const OFFICE_EXTENSIONS: ReadonlySet<string> = new Set([
  'docx',
  'xlsx',
  'pptx',
  'odt',
  'ods',
  'odp',
])

/** The fixed name a file reaches the engine under, or `undefined` for a type it is not sent. */
export const engineFileName = (name: string): string | undefined => {
  const extension = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase()
  return extension !== undefined && OFFICE_EXTENSIONS.has(extension)
    ? `input.${extension}`
    : undefined
}

/** The PDF a conversion of {@link engineFileName} leaves beside it. */
const ENGINE_OUTPUT_NAME = 'input.pdf'

/** The largest PDF an office conversion may answer with: 100 MiB, checked before it is read. */
const MAX_OFFICE_OUTPUT_BYTES = 100 * 1024 * 1024

const fail = (reason: OfficeConvertError['reason'], message: string) =>
  new OfficeConvertError({ reason, message: `${reason}: ${message}` })

const timedOut = (config: OfficeConfig) =>
  fail(
    'render_timeout',
    `the conversion took longer than OFFICE_TIMEOUT_MS (${String(config.timeoutMs)} ms)`
  )

const isAbort = (cause: unknown): boolean =>
  cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')

/** Gotenberg `POST /forms/libreoffice/convert`. */
const viaGotenberg = (config: OfficeConfig, url: string) => (file: OfficeFile) =>
  Effect.tryPromise({
    try: () =>
      postGotenbergForm({
        baseUrl: url,
        route: '/forms/libreoffice/convert',
        files: [{ name: file.name, bytes: file.bytes, contentType: 'application/octet-stream' }],
        fields: {},
        timeoutMs: config.timeoutMs,
        maxOutputBytes: MAX_OFFICE_OUTPUT_BYTES,
      }),
    catch: (cause) =>
      isAbort(cause)
        ? timedOut(config)
        : fail(
            'office_unavailable',
            `the office engine at OFFICE_URL could not be reached (${String(cause)})`
          ),
  }).pipe(
    Effect.flatMap((result) =>
      result.ok
        ? Effect.succeed(result.bytes)
        : Effect.fail(
            fail(
              'office_conversion_failed',
              `the office engine refused "${file.name}" (${result.message})`
            )
          )
    ),
    Effect.withSpan('office.gotenberg-convert')
  )

/**
 * A LibreOffice conversion run as an Effect that, when its fiber is
 * interrupted (an import stopped with Ctrl+C, a request gone), aborts the
 * conversion and WAITS for it to settle: its process group is killed and its
 * scratch directory, the temporary copy of the document, removed before the
 * interruption completes. A plain `tryPromise` would let the fiber go on
 * while both are still there.
 */
const settledOnInterrupt = <A>(
  run: (signal: AbortSignal) => Promise<A>,
  onRejected: (cause: unknown) => OfficeConvertError
): Effect.Effect<A, OfficeConvertError> =>
  Effect.callback<A, OfficeConvertError>((resume) => {
    const controller = new AbortController()
    const running = run(controller.signal)
    running.then(
      (value) => resume(Effect.succeed(value)),
      (cause: unknown) => resume(Effect.fail(onRejected(cause)))
    )
    // effect-promise: total -- both outcomes of the conversion are caught into undefined.
    return Effect.promise(() => {
      controller.abort()
      return running.then(
        () => undefined,
        () => undefined
      )
    })
  })

const viaSoffice = (config: OfficeConfig) => (file: OfficeFile) =>
  Effect.gen(function* () {
    const soffice = yield* Effect.tryPromise({
      try: () => findSoffice(config.sofficePath),
      catch: () => fail('office_unavailable', 'LibreOffice could not be looked for'),
    })
    if (soffice === undefined) {
      return yield* fail(
        'office_unavailable',
        config.sofficePath === undefined
          ? 'OFFICE_PROVIDER=soffice found no LibreOffice; set OFFICE_SOFFICE_PATH to its soffice executable'
          : `OFFICE_SOFFICE_PATH (${config.sofficePath}) is not a LibreOffice soffice executable`
      )
    }
    const outcome = yield* settledOnInterrupt(
      (signal) =>
        runSofficeConversion({
          soffice,
          bytes: file.bytes,
          inputName: file.name,
          format: 'pdf',
          outputName: ENGINE_OUTPUT_NAME,
          timeoutMs: config.timeoutMs,
          maxOutputBytes: MAX_OFFICE_OUTPUT_BYTES,
          signal,
        }),
      (cause) =>
        fail(
          'office_conversion_failed',
          `LibreOffice could not convert "${file.name}" (${String(cause)})`
        )
    )
    if (outcome.kind === 'timeout') return yield* timedOut(config)
    if (outcome.kind === 'too-large') {
      // Refused by its size on disk, before it is read: never held whole.
      return yield* fail(
        'office_conversion_failed',
        `the PDF LibreOffice made of "${file.name}" is larger than ${String(MAX_OFFICE_OUTPUT_BYTES / 1024 / 1024)} MiB`
      )
    }
    if (outcome.kind !== 'ok') {
      return yield* fail('office_conversion_failed', `LibreOffice could not convert "${file.name}"`)
    }
    return outcome.bytes
  }).pipe(Effect.withSpan('office.soffice-convert'))

/** A conversion handed the file under {@link engineFileName}, or refused for a type it is not sent. */
const underEngineName =
  (convert: (file: OfficeFile) => Effect.Effect<Uint8Array, OfficeConvertError>) =>
  (file: OfficeFile): Effect.Effect<Uint8Array, OfficeConvertError> => {
    const name = engineFileName(file.name)
    return name === undefined
      ? Effect.fail(
          fail(
            'office_conversion_failed',
            'the office engine converts docx, xlsx, pptx, odt, ods and odp files only'
          )
        )
      : convert({ name, bytes: file.bytes })
  }

/** A converter that refuses every file with one reason. */
const unavailable = (message: string) => () => Effect.fail(fail('office_unavailable', message))

/** The office engine an env snapshot configures. */
export const makeOfficeConverter = (
  env: Readonly<Record<string, string | undefined>>
): OfficeConverter['Service'] => {
  const parsed = parseOfficeEnv(env)
  if (!parsed.ok) return { convertToPdf: unavailable(parsed.error) }
  const { config } = parsed
  // `OFFICE_CONCURRENCY` conversions at once; the others wait their turn.
  const permits = Semaphore.makeUnsafe(config.concurrency)
  const bounded =
    (convert: (file: OfficeFile) => Effect.Effect<Uint8Array, OfficeConvertError>) =>
    (file: OfficeFile) =>
      permits.withPermits(1)(convert(file))
  if (config.provider === 'soffice')
    return { convertToPdf: bounded(underEngineName(viaSoffice(config))) }
  if (config.provider === 'gotenberg') {
    return config.url === undefined
      ? {
          convertToPdf: unavailable(
            'OFFICE_PROVIDER=gotenberg needs OFFICE_URL set to the Gotenberg base URL'
          ),
        }
      : { convertToPdf: bounded(underEngineName(viaGotenberg(config, config.url))) }
  }
  return {
    convertToPdf: unavailable(
      'no office engine is configured; set OFFICE_PROVIDER to gotenberg (with OFFICE_URL) or soffice'
    ),
  }
}

/** The live layer, reading `process.env` once when built; nothing is started. */
export const OfficeConverterLive = Layer.sync(OfficeConverter, () =>
  makeOfficeConverter(process.env)
)
