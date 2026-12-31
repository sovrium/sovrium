/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shipping pipeline behind `sovrium deploy` and `sovrium preview`: bundle the app into a
 * temporary file, settle the app it goes to, set its variables, upload the
 * archive to the cloud's `deployments` bucket, then post the small intake
 * request with an `Idempotency-Key` and link the project to the app.
 *
 * The intake it posts to is an {@link Intake} descriptor — its printed verb,
 * webhook path, refusal outcome and answer schema — so a sibling verb can ship
 * the same bundle through another door: `DEPLOY_INTAKE` for a live
 * deployment, `PREVIEW_INTAKE` for a preview at the app's share address, a
 * branch's for a preview per git branch. The doors and their keys live in
 * `deploy-intake.ts`; `deploy.ts` and `preview.ts` follow what comes back.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect, Option, Schema } from 'effect'
import {
  BUNDLE_CONFIG_ENTRY,
  BUNDLE_MANIFEST_ENTRY,
} from '@/application/use-cases/server/bundle-manifest'
import { defineFlags, flag, type FlagsOf } from '@/cli/runtime/flag-schema'
import { notCarriedNotices } from '@/cli/runtime/left-out-notice'
import { CliRefusal, tryCommandPromise } from '@/cli/runtime/run-command'
import { deployRequestSchema } from '@/domain/models/api/automations/automations'
import { branchPreviewRequestSchema } from '@/domain/models/api/automations/cloud/branch-preview'
import { bucketUploadResponseSchema } from '@/domain/models/api/buckets'
import { errorResponseSchema } from '@/domain/models/api/error'
import { formatBytes, inflect } from '@/infrastructure/logging/cli-output'
import { buildValidatedBundle } from './bundle'
import { configNameOf, resolveAddress, writeLink, type ResolvedAddress } from './cloud-app-lookup'
import { callCloud, callCloudThroughBusy, describeUnreachable, say } from './cloud-session'
import { quietReporter, type DeployReporter } from './deploy-follow'
import { intakeIdempotencyKey, intakeRefusal, type Intake } from './deploy-intake'
import { envFileFlags, pushEnvFile, refuseMissingEnv, settleTarget } from './deploy-target'
import type { SignedInCloud } from './cloud-sign-in'
import type { BundleManifest } from '@/application/use-cases/server/bundle-manifest'

/** How long the intake request is sent again while the cloud answers 429 or 503. */
const INTAKE_BUSY_LIMIT_MS = 2 * 60 * 1000

/** The upload is abandoned after this long without a byte moving. */
const UPLOAD_STALL_MS = 60_000

/** The `message` of an engine error envelope, when the body is one. */
const errorMessageOf = (body: unknown): string | undefined =>
  Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(errorResponseSchema)(body), (error) => error.message)
  )

const keyRefused = (origin: URL, outcome: string): CliRefusal =>
  new CliRefusal({
    headline: `${origin.origin} did not accept the stored API key — ${outcome}.`,
    guidance: "Run 'sovrium login' to sign in again.",
  })

/**
 * The `manifest.json` entry of the archive just written, as its exact UTF-8
 * text, and the config document it carries. Read back from the archive rather than re-serialised: the host signs
 * these bytes, and the machine applying the release verifies them as they sit
 * in the archive.
 */
const readArchiveTexts = async (
  archive: Uint8Array
): Promise<{ readonly manifestText: string; readonly document: Record<string, unknown> }> => {
  const files = await new Bun.Archive(archive).files()
  const textOf = async (name: string): Promise<string> => {
    const entry = files.get(name)
    // Thrown inside Effect.tryPromise, whose catch turns it into the refusal.
    if (entry === undefined) throw new Error(`the archive holds no ${name}`)
    return new TextDecoder('utf-8', { fatal: true }).decode(await entry.arrayBuffer())
  }
  const document = JSON.parse(await textOf(BUNDLE_CONFIG_ENTRY)) as Record<string, unknown>
  return { manifestText: await textOf(BUNDLE_MANIFEST_ENTRY), document }
}

/** Build the bundle into a temporary directory; the caller removes it. */
const bundleInto = (directory: string, configFile: string, verb: Intake<unknown>['verb']) =>
  tryCommandPromise({
    try: async () => {
      const summary = await buildValidatedBundle({
        configFile,
        outputPath: join(directory, 'bundle.tar.gz'),
        command: verb,
        outcome: 'nothing was sent',
      })
      const bytes = Uint8Array.from(await readFile(summary.archivePath))
      return { summary, bytes, ...(await readArchiveTexts(bytes)) }
    },
    catch: (cause) =>
      new CliRefusal({
        headline: 'Sovrium could not read the archive it just wrote — nothing was sent.',
        detail: [cause instanceof Error ? cause.message : String(cause)],
        guidance: 'Check that the temporary directory is writable, then run the command again.',
      }),
  })

/** Step 1: the archive, into the cloud's `deployments` bucket. Returns its object key. */
const upload = (
  { origin, apiKey }: SignedInCloud,
  app: string,
  bytes: Uint8Array<ArrayBuffer>,
  outcome: string
) =>
  Effect.gen(function* () {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: 'application/gzip' }), `${app}.tar.gz`)
    const answer = yield* callCloud(
      new URL('/api/buckets/deployments/files', origin),
      { method: 'POST', headers: { 'x-api-key': apiKey }, body: form },
      UPLOAD_STALL_MS
    ).pipe(Effect.mapError(describeUnreachable(outcome)))
    const stored = Schema.decodeUnknownOption(bucketUploadResponseSchema)(answer.body)
    if (answer.status === 201 && Option.isSome(stored)) return stored.value.key
    if (answer.status === 401) return yield* keyRefused(origin, outcome)
    const said = errorMessageOf(answer.body)
    return yield* new CliRefusal({
      headline:
        answer.status === 413
          ? `The archive (${formatBytes(bytes.byteLength)}) is over the upload limit of ${origin.origin} — ${outcome}.`
          : `${origin.origin} refused the archive (HTTP ${answer.status}) — ${outcome}.`,
      ...(said === undefined ? {} : { detail: [said] }),
      guidance:
        answer.status === 413
          ? 'Make the public/ and seed/ files smaller, then run the command again.'
          : 'Check that the cloud offers a deployments bucket to your account, then run it again.',
    })
  })

/** The headers of the intake request: JSON, the key, and its `Idempotency-Key`. */
const intakeHeaders = (apiKey: string, idempotencyKey: string) => ({
  'Content-Type': 'application/json',
  'x-api-key': apiKey,
  'Idempotency-Key': idempotencyKey,
})

/**
 * Step 2: the intake request, answered with the deployment (new, or replayed).
 * Sent again while the cloud is busy: the `Idempotency-Key` makes a second send
 * the same request, answered with the deployment the first one recorded.
 */
const requestIntake = <R>(
  { origin, apiKey }: SignedInCloud,
  request: Schema.Schema.Type<typeof deployRequestSchema>,
  idempotencyKey: string,
  intake: Intake<R>
) =>
  Effect.gen(function* () {
    const { outcome } = intake
    const { branch } = intake
    const encoded =
      branch === undefined
        ? Schema.encodeEffect(deployRequestSchema)(request)
        : Schema.encodeEffect(branchPreviewRequestSchema)({
            ...request,
            branch: branch.name,
            ...(branch.seed ? { seed: true as const } : {}),
          })
    const body = yield* encoded.pipe(
      Effect.mapError(
        (issue) =>
          new CliRefusal({
            headline: `The ${intake.verb} request would not be valid (${issue.message}) — the archive is uploaded, ${outcome}.`,
            guidance: 'Run the command again; if it persists, report it as a bug.',
          })
      )
    )
    const answer = yield* callCloudThroughBusy(
      new URL(intake.path, origin),
      {
        method: 'POST',
        headers: intakeHeaders(apiKey, idempotencyKey),
        body: JSON.stringify(body),
      },
      { deadline: Date.now() + INTAKE_BUSY_LIMIT_MS, onBusy: () => Effect.void }
    ).pipe(Effect.mapError(describeUnreachable(`the archive is uploaded, ${outcome}`)))
    const deployment = Schema.decodeUnknownOption(intake.response)(answer.body)
    if ((answer.status === 200 || answer.status === 201) && Option.isSome(deployment)) {
      return deployment.value
    }
    return yield* intakeRefusal(answer, { app: request.app, host: origin.origin }, intake)
  })

const temporaryDirectory = (verb: Intake<unknown>['verb']) =>
  Effect.tryPromise({
    try: () => mkdtemp(join(tmpdir(), `sovrium-${verb}-`)),
    catch: (cause) =>
      new CliRefusal({
        headline: 'Sovrium could not create a temporary directory — nothing was sent.',
        detail: [cause instanceof Error ? cause.message : String(cause)],
        guidance: 'Check that the temporary directory is writable, then run the command again.',
      }),
  })

/** The flags a shipped bundle reads: `--yes` to create the app, and the `--env` file's. */
export const shipFlags = defineFlags({ ...envFileFlags, yes: flag.switch('--yes') })

/** What one run ships: its flags, the config, and the app `--app` names. */
export interface ShipRequest {
  readonly flags: FlagsOf<typeof shipFlags>
  readonly configPath: string
  readonly explicit: string | undefined
  /** Where the `--ci` events go; quiet when absent. */
  readonly report?: DeployReporter
}

/**
 * The app the bundle goes to, settled before anything is uploaded: its
 * address, created or confirmed (never asked under `--ci`), its `--env`
 * variables set and the variables it lacks refused.
 */
const settleApp = (
  cloud: SignedInCloud,
  request: ShipRequest,
  address: ResolvedAddress,
  bundled: { readonly manifest: BundleManifest; readonly document: Record<string, unknown> }
) =>
  Effect.gen(function* () {
    const { manifest, document } = bundled
    const target = yield* settleTarget(cloud, address, {
      appName: manifest.app.name,
      yes: request.flags.yes,
      prompt: request.report === undefined,
    })
    const justSet = yield* pushEnvFile(request.flags, cloud, target, document)
    yield* refuseMissingEnv(cloud, target, manifest.requiredEnv ?? [], justSet)
    return { address, target }
  })

/**
 * Bundle into `directory`, settle the app, set its variables, upload and
 * request the deployment through `intake`, then link the project to the app.
 */
const shipFrom = <R>(
  directory: string,
  cloud: SignedInCloud,
  request: ShipRequest,
  intake: Intake<R>
) =>
  Effect.gen(function* () {
    const { configPath } = request
    const report = request.report ?? quietReporter
    // The app's address first, so `started` is said before the bundle is built.
    const settled = yield* resolveAddress({
      explicit: request.explicit,
      configPath,
      appName: yield* configNameOf(configPath),
      origin: cloud.origin,
    })
    yield* report({ event: 'started', app: settled.slug, host: cloud.origin.origin })
    const { summary, bytes, manifestText, document } = yield* bundleInto(
      directory,
      configPath,
      intake.verb
    )
    const { manifest } = summary
    const { address, target } = yield* settleApp(cloud, request, settled, { manifest, document })
    const app = target.slug
    yield* say(
      `Bundled ${manifest.app.name} (${inflect(manifest.entries.length, 'file')}, ${formatBytes(bytes.byteLength)}).`
    )
    yield* Effect.forEach(notCarriedNotices(summary.leftOut), say)
    const objectKey = yield* upload(cloud, app, bytes, intake.outcome)
    yield* say(`Uploaded to ${cloud.origin.origin}.`)
    yield* report({ event: 'uploaded', objectKey })
    const deployment = yield* requestIntake(
      cloud,
      {
        app,
        objectKey,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        configHash: manifest.configHash,
        engineVersion: manifest.engine.minVersion,
        manifest: manifestText,
      },
      intakeIdempotencyKey(intake.verb, app, manifest, intake.branch),
      intake
    )
    if (address.source !== 'link') yield* writeLink(configPath, cloud.origin.origin, app)
    return { deployment, target }
  })

/** {@link shipFrom} in a temporary directory, removed either way. */
export const ship = <R>(cloud: SignedInCloud, request: ShipRequest, intake: Intake<R>) =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory(intake.verb)
    return yield* shipFrom(directory, cloud, request, intake).pipe(
      Effect.ensuring(
        Effect.tryPromise({
          try: () => rm(directory, { recursive: true, force: true }),
          catch: () => undefined,
        }).pipe(
          // The deployment's outcome does not depend on removing it.
          // effect-swallow: a leftover temporary archive is the OS's to clear
          Effect.ignore
        )
      )
    )
  })
