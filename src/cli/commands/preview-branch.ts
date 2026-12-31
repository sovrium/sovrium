/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium preview --branch <name> [--seed] [--delete]`: a preview named after
 * a git branch, each branch with one preview of its own.
 *
 * - The branch name is checked before anything is built or sent: 1 to 100
 *   characters of letters, digits, `.`, `_`, `/` and `-`, not starting with
 *   `-` or `/`, holding no `..`.
 * - The bundle ships through {@link branchPreviewIntake}: the preview door of
 *   `deploy-ship.ts`, at `/api/automations/branch-preview/webhook`, with the
 *   branch (and `seed: true` on request) in the body and in the
 *   `Idempotency-Key`.
 * - `--delete` removes that one branch's preview and its data
 *   ({@link deleteBranchPreview}); nothing is built or uploaded, and there is
 *   no form that removes every preview.
 */

import { Effect, Option, Schema } from 'effect'
import { CliRefusal } from '@/cli/runtime/run-command'
import { deployRefusalSchema } from '@/domain/models/api/automations/automations'
import {
  branchNameSchema,
  branchPreviewDeleteResponseSchema,
  branchPreviewResponseSchema,
  type BranchPreviewResponse,
} from '@/domain/models/api/automations/cloud/branch-preview'
import { configNameOf, resolveAddress } from './cloud-app-lookup'
import { callCloud, describeUnreachable, say } from './cloud-session'
import type { SignedInCloud } from './cloud-sign-in'
import type { DeployReporter } from './deploy-follow'
import type { Intake } from './deploy-intake'
import type { FlagOccurrence } from '@/cli/runtime/flag-schema'

/** The rule a branch name follows, as the refusal states it. */
const BRANCH_RULE =
  "1 to 100 ASCII characters: letters a to z and A to Z, digits, '.', '_', '/' and '-', not starting with '-' or '/', and holding no '..'"

/** Whether `name` is a plain git branch name the preview may be named after. */
export const isPlainBranchName = (name: string): boolean =>
  Option.isSome(Schema.decodeOption(branchNameSchema)(name))

/**
 * The branch `--branch` names, read as given (`--branch <name>` or
 * `--branch=<name>`), or `undefined` when the flag is absent. A name that is
 * not a plain git branch name, or a flag given none, is refused before
 * anything is built or sent, naming it.
 */
export const branchOf = (
  occurrence: FlagOccurrence
): Effect.Effect<string | undefined, CliRefusal> => {
  // Absent: no branch, which `first` already reads as (it names no token).
  if (!occurrence.given) return Effect.succeed(occurrence.first)
  const joined = occurrence.first?.startsWith('--branch=') === true
  const name = joined ? occurrence.first?.slice('--branch='.length) : occurrence.next
  if (name === undefined || name === '') {
    return Effect.fail(
      new CliRefusal({
        headline: '--branch is given no branch name — nothing was built or sent.',
        guidance: 'Write --branch <name>, for example --branch feature/invoice-pdf.',
      })
    )
  }
  return isPlainBranchName(name)
    ? Effect.succeed(name)
    : Effect.fail(
        new CliRefusal({
          headline: `"${name}" is not a plain git branch name — nothing was built or sent.`,
          guidance: `Name the branch with ${BRANCH_RULE}.`,
        })
      )
}

/** The preview door of a branch: the plain preview's, with the branch in the body and the key. */
export const branchPreviewIntake = (
  name: string,
  seed: boolean
): Intake<BranchPreviewResponse> => ({
  verb: 'preview',
  path: '/api/automations/branch-preview/webhook',
  outcome: 'nothing was previewed',
  response: branchPreviewResponseSchema,
  branch: { name, seed },
})

/**
 * The app a branch preview is removed from: `--app`, else the project's link
 * for this cloud, else the address the config `name` gives, as a deploy
 * settles it. Nothing is built.
 */
export const appToClean = (explicit: string | undefined, configPath: string, origin: URL) =>
  Effect.gen(function* () {
    const appName = explicit === undefined ? yield* configNameOf(configPath) : ''
    const address = yield* resolveAddress({ explicit, configPath, appName, origin })
    return address.slug
  })

/** A 404 of the removal: no such preview, no such app, or no branch previews on this cloud at all. */
const notFound = (
  error: string | undefined,
  { app, branch, host }: { readonly app: string; readonly branch: string; readonly host: string }
): CliRefusal => {
  if (error === 'unknown-preview') {
    return new CliRefusal({
      headline: `No preview of branch ${branch} for ${app} on ${host}.`,
      guidance: "Check the branch name; 'sovrium preview --branch <name>' records one.",
    })
  }
  return error === 'unknown-app'
    ? new CliRefusal({
        headline: `No app ${app} on your account at ${host}.`,
        guidance: 'Check the app named with --app.',
      })
    : new CliRefusal({
        headline: `This cloud has no branch previews yet — ${host} does not answer sovrium preview --branch.`,
        guidance: "Ask the cloud's operator when branch previews come.",
      })
}

/** The refusal of an answer that is not a removal. */
const deleteRefusal = (
  answer: { readonly status: number; readonly body: unknown },
  { app, branch, host }: { readonly app: string; readonly branch: string; readonly host: string }
): CliRefusal => {
  const refusal = Option.getOrUndefined(
    Schema.decodeUnknownOption(deployRefusalSchema)(answer.body)
  )
  if (answer.status === 404) return notFound(refusal?.error, { app, branch, host })
  return new CliRefusal({
    headline:
      answer.status === 401
        ? `${host} did not accept the stored API key — no preview was removed.`
        : `${host} refused to remove the preview (HTTP ${answer.status}) — no preview was removed.`,
    ...(refusal === undefined ? {} : { detail: [refusal.message] }),
    guidance:
      answer.status === 401
        ? "Run 'sovrium login' to sign in again."
        : 'Run the command again; if it persists, the cloud may be misconfigured.',
  })
}

/** Remove one branch's preview and its data, saying so. Nothing is built or uploaded. */
export const deleteBranchPreview = (
  { origin, apiKey }: SignedInCloud,
  target: { readonly app: string; readonly branch: string },
  report: DeployReporter
) =>
  Effect.gen(function* () {
    const host = origin.origin
    const answer = yield* callCloud(
      new URL('/api/automations/branch-preview-delete/webhook', origin),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ app: target.app, branch: target.branch }),
      }
    ).pipe(Effect.mapError(describeUnreachable('no preview was removed')))
    const removed = Schema.decodeUnknownOption(branchPreviewDeleteResponseSchema)(answer.body)
    if (answer.status !== 200 || Option.isNone(removed)) {
      return yield* deleteRefusal(answer, { ...target, host })
    }
    yield* say(`Deleted the preview of ${removed.value.branch} and its data.`)
    yield* report({ event: 'deleted', app: target.app, branch: removed.value.branch })
  })
