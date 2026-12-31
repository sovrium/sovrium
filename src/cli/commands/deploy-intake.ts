/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cloud doors a bundle shipped by `deploy-ship.ts` goes through: each
 * {@link Intake} (`DEPLOY_INTAKE`, `PREVIEW_INTAKE`, and a branch preview's from
 * `preview-branch.ts`), the `Idempotency-Key` it is sent with, and the refusal
 * of an answer that is not an accepted request.
 */

import { createHash } from 'node:crypto'
import { Option, Schema } from 'effect'
import { CliRefusal } from '@/cli/runtime/run-command'
import {
  deployMissingEnvRefusalSchema,
  deployRefusalSchema,
  deployResponseSchema,
} from '@/domain/models/api/automations/automations'
import { previewResponseSchema } from '@/domain/models/api/automations/cloud/preview'
import type { BundleManifest } from '@/application/use-cases/server/bundle-manifest'
import type { DeployResponse } from '@/domain/models/api/automations/automations'
import type { PreviewResponse } from '@/domain/models/api/automations/cloud/preview'

/** The cloud door a shipped bundle goes through, and how the command speaks of it. */
export interface Intake<R> {
  /** The printed verb, and the `command` the bundle is built for. */
  readonly verb: 'deploy' | 'preview'
  /** The webhook path the intake request is posted to. */
  readonly path: string
  /** What did not happen, closing every refusal after the bundle is built. */
  readonly outcome: string
  /** The answer of an accepted request. */
  readonly response: Schema.Decoder<R>
  /** A preview named after a git branch: the branch, and whether its database is seeded. */
  readonly branch?: { readonly name: string; readonly seed: boolean }
}

/** `sovrium deploy`'s door: a live deployment. */
export const DEPLOY_INTAKE: Intake<DeployResponse> = {
  verb: 'deploy',
  path: '/api/automations/deploy/webhook',
  outcome: 'nothing was deployed',
  response: deployResponseSchema,
}

/** `sovrium preview`'s door: the same bundle, at the app's share address. */
export const PREVIEW_INTAKE: Intake<PreviewResponse> = {
  verb: 'preview',
  path: '/api/automations/preview/webhook',
  outcome: 'nothing was previewed',
  response: previewResponseSchema,
}

/**
 * The `Idempotency-Key`: sha256 of the target app slug, a newline, and the
 * manifest without its `createdAt`. Content plus target is what "the same
 * deployment" means; the build time and the tar metadata are not.
 *
 * @public
 */
export const deployIdempotencyKey = (app: string, manifest: BundleManifest): string => {
  const { createdAt: _createdAt, ...content } = manifest
  return createHash('sha256')
    .update(`${app}\n${JSON.stringify(content)}`)
    .digest('hex')
}

/**
 * The `Idempotency-Key` an intake is sent with. A deploy keeps
 * {@link deployIdempotencyKey}; a preview mixes in its kind — sha256 of the
 * app, `preview` and the same manifest text — so a preview and a deploy of one
 * bundle are never answered with each other. A branch preview adds the branch
 * after `preview`, so two branches never answer each other either, and a
 * seeded branch preview adds `seed` after the branch.
 *
 * @public
 */
export const intakeIdempotencyKey = (
  verb: Intake<unknown>['verb'],
  app: string,
  manifest: BundleManifest,
  branch?: { readonly name: string; readonly seed: boolean }
): string => {
  if (verb === 'deploy') return deployIdempotencyKey(app, manifest)
  const { createdAt: _createdAt, ...content } = manifest
  // A seeded branch preview carries `seed` on the line after the branch, so it
  // never replays an unseeded one; an unseeded request's key is unchanged.
  const seeded = branch?.seed === true ? '\nseed' : ''
  const kind = branch === undefined ? verb : `${verb}\n${branch.name}${seeded}`
  return createHash('sha256')
    .update(`${app}\n${kind}\n${JSON.stringify(content)}`)
    .digest('hex')
}

/** The refusal of a cloud that does not serve this door: before previews, or before branch previews. */
const missingRoute = (
  host: string,
  verb: Intake<unknown>['verb'],
  branch: Intake<unknown>['branch']
): CliRefusal | undefined => {
  if (branch !== undefined) {
    return new CliRefusal({
      headline: `This cloud has no branch previews yet — ${host} does not answer sovrium preview --branch.`,
      guidance: "Preview without --branch, or ask the cloud's operator when branch previews come.",
    })
  }
  return verb === 'preview'
    ? new CliRefusal({
        headline: `This cloud has no previews yet — ${host} does not answer sovrium preview.`,
        guidance: "Deploy with 'sovrium deploy', or ask the cloud's operator when previews come.",
      })
    : undefined
}

/** The refusal of an answer that is not an accepted intake request. */
export const intakeRefusal = (
  answer: { readonly status: number; readonly body: unknown },
  { app, host }: { readonly app: string; readonly host: string },
  { verb, outcome, branch }: Intake<unknown>
): CliRefusal => {
  const refusal = Schema.decodeUnknownOption(deployRefusalSchema)(answer.body)
  const unknownApp = Option.isSome(refusal) && refusal.value.error === 'unknown-app'
  if (answer.status === 404 && unknownApp) {
    return new CliRefusal({
      headline: `No app ${app} on your account at ${host}.`,
      guidance: `Run 'sovrium ${verb}' to create it, or create it at ${host}/apps.`,
    })
  }
  // A 404 that names no app is the route itself: a cloud released before previews.
  const missing = answer.status === 404 ? missingRoute(host, verb, branch) : undefined
  if (missing !== undefined) return missing
  const missingEnv = Schema.decodeUnknownOption(deployMissingEnvRefusalSchema)(answer.body)
  return new CliRefusal({
    headline: `${host} refused the ${verb === 'preview' ? 'preview' : 'deployment'} (HTTP ${answer.status}) — ${outcome}.`,
    ...(Option.isSome(refusal) ? { detail: [refusal.value.message] } : {}),
    guidance: Option.isSome(missingEnv)
      ? `Set the variables it names with 'sovrium ${verb} --env <file>' or 'sovrium env push <file>', then ${verb} again.`
      : answer.status === 404
        ? "Check the app's address, and run 'sovrium login' if your key was revoked."
        : 'Run the command again; if it persists, the cloud may be misconfigured.',
  })
}
