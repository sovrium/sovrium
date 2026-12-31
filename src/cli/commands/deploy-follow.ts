/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium deploy` and `sovrium preview` waiting for their deployment: the
 * answer announced, then the record read every two seconds (longer while the
 * cloud is busy), each state and attempt printed once, and — on `live` — the
 * address checked before the command says so.
 */

import { Cause, Console, Effect, Schema } from 'effect'
import { CliExit, CliRefusal, isCliStop, type CliStop } from '@/cli/runtime/run-command'
import { deploymentRecordFieldsSchema } from '@/domain/models/api/automations/automations'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { readCloudRecord, say } from './cloud-session'
import {
  attemptLines,
  describeDeploymentStatus,
  progressLines,
  type PrintedProgress,
  type ReadProgress,
} from './deploy-progress'
import { awaitAddress } from './deploy-target'
import type { SignedInCloud } from './cloud-sign-in'
import type { DeployResponse } from '@/domain/models/api/automations/automations'

/**
 * The line naming the app's operator console, from the deploy answer — only
 * when the cloud reports both its address and that its admins sign in with
 * their Sovrium Cloud account.
 */
export const adminLineOf = (answer: {
  readonly adminUrl?: string | undefined
  readonly platformSso?: boolean | undefined
}): string | undefined =>
  answer.platformSso === true && answer.adminUrl !== undefined && answer.adminUrl !== ''
    ? `Admin: ${answer.adminUrl} — sign in with Sovrium Cloud`
    : undefined

/**
 * One progress event of `--ci`, printed as one JSON line on standard output:
 * `started` (before the bundle is built), `uploaded`, a `state` per state the
 * deployment enters, then one of `live`, `accepted`, `replaced` (a newer push is
 * deploying), `failed` or `error`; a branch preview's removal prints `deleted`
 * or `error`. No event carries the key.
 */
export type DeployEvent =
  | { readonly event: 'started'; readonly app: string; readonly host: string }
  | { readonly event: 'uploaded'; readonly objectKey: string }
  | { readonly event: 'state'; readonly deploymentId: string; readonly status: string }
  | { readonly event: 'live'; readonly deploymentId: string; readonly url: string }
  | { readonly event: 'accepted'; readonly deploymentId: string }
  | { readonly event: 'replaced'; readonly deploymentId: string }
  | { readonly event: 'deleted'; readonly app: string; readonly branch: string }
  | { readonly event: 'failed'; readonly deploymentId: string; readonly report: string }
  | { readonly event: 'error'; readonly code: string; readonly message: string }

/** Where a command's progress events go. */
export type DeployReporter = (event: DeployEvent) => Effect.Effect<void>

/** Without `--ci`: the human lines say it all. */
export const quietReporter: DeployReporter = () => Effect.void

/** Under `--ci`: one JSON object per line, on standard output. */
export const jsonLinesReporter: DeployReporter = (event) =>
  Effect.sync(() => printLine(JSON.stringify(event)))

/** The refusal of a deployment the cloud marked failed: its `failed` event is already printed. */
const DEPLOYMENT_FAILED = 'deployment-failed'

/** The `error` event a stop ends `--ci` with, or none when its own event was printed. */
export const errorEventOf = (stop: CliStop): DeployEvent | undefined => {
  if (stop instanceof CliExit) {
    const message = stop.stderr?.trim().split('\n')[0] ?? 'The command stopped.'
    return { event: 'error', code: 'refused', message }
  }
  if (stop.code === DEPLOYMENT_FAILED) return undefined
  return {
    event: 'error',
    code: stop.code ?? 'refused',
    message: `${stop.headline} ${stop.guidance}`,
  }
}

/** A console whose `log` writes to standard error, so `--ci` keeps standard output for its events. */
const stderrConsole: Console.Console = Object.assign(Object.create(console) as Console.Console, {
  log: (...args: readonly unknown[]) => printStderr(args.map(String).join(' ')),
})

/**
 * Run a deploy or preview program under `--ci`: its human lines on standard
 * error, and a stop that ends it printed as an `error` event before the runner
 * prints its failure. Without `--ci` the program runs unchanged.
 */
export const withCiOutput = <A>(
  ci: boolean,
  program: Effect.Effect<A, CliStop>
): Effect.Effect<A, CliStop> =>
  ci
    ? program.pipe(
        Effect.provideService(Console.Console, stderrConsole),
        Effect.tapCause((cause) => {
          const stop = Cause.squash(cause)
          const event = isCliStop(stop) ? errorEventOf(stop) : undefined
          return event === undefined ? Effect.void : jsonLinesReporter(event)
        })
      )
    : program

/** How often the deployment is read while the command waits. */
const POLL_INTERVAL_MS = 2000

/** How long the command waits for `live`, `failed` or `replaced`. */
const WAIT_LIMIT_MS = 10 * 60 * 1000

/** The refusal once the 10 minutes run out with the deployment not yet at an end. */
const stillWaiting = (id: string, status: string): CliRefusal =>
  new CliRefusal({
    headline: `Deployment ${id} is still ${describeDeploymentStatus(status)} after 10 minutes; the command stopped waiting.`,
    guidance: 'The deployment may still go live; check it in the cloud.',
  })

/**
 * One read of the deployment record, waited through while the cloud is busy —
 * `status` is the last one read, for the refusal once the deadline passes.
 */
const readDeployment = (
  { origin, apiKey }: SignedInCloud,
  wait: { readonly id: string; readonly deadline: number; readonly status: string }
) =>
  readCloudRecord({
    origin,
    apiKey,
    table: 'deployments',
    id: wait.id,
    label: `deployment ${wait.id}`,
    decode: Schema.decodeUnknownOption(deploymentRecordFieldsSchema),
    stillRunning: `deployment ${wait.id} is still in progress there`,
    guidance: 'The deployment may still go live; check it in the cloud.',
    deadline: wait.deadline,
    expired: () => stillWaiting(wait.id, wait.status),
  })

/** What is said once the address answers: `Live at`, and the console line when there is one. */
const arrivalLines = (
  deployment: {
    readonly adminLine?: string
    readonly arrived?: (address: string) => readonly string[]
  },
  address: string
): readonly string[] =>
  deployment.arrived?.(address) ?? [
    `Live at ${address}.`,
    ...(deployment.adminLine === undefined ? [] : [deployment.adminLine]),
  ]

/** A deployment the cloud marked failed: its `failed` event, then the refusal carrying the report. */
const failedDeployment = (
  cloud: SignedInCloud,
  deployment: { readonly id: string; readonly verb?: string; readonly report: DeployReporter },
  report: string | null | undefined
) =>
  Effect.gen(function* () {
    yield* deployment.report({ event: 'failed', deploymentId: deployment.id, report: report ?? '' })
    return yield* new CliRefusal({
      headline: `Deployment ${deployment.id} failed on ${cloud.origin.origin}.`,
      ...(report == null ? {} : { detail: report.split('\n') }),
      guidance: `Fix what the report names, then run 'sovrium ${deployment.verb ?? 'deploy'}' again.`,
      code: DEPLOYMENT_FAILED,
    })
  })

/**
 * Read the deployment until it is `live`, `failed` or `replaced`, printing each
 * state it enters and each new attempt the cloud makes, and return which of
 * the two good ends it reached. A state this version
 * does not know is printed and waited through. Recursive so what was last
 * printed is a parameter.
 */
export const follow = (
  cloud: SignedInCloud,
  deployment: {
    readonly id: string
    readonly url: string
    readonly deadline: number
    /** The console line printed under `Live at`, when the cloud's answer names one. */
    readonly adminLine?: string
    /** The verb a failed deployment is run again with; `deploy` when absent. */
    readonly verb?: string
    /** What is said once the address answers, in place of `Live at <address>.` */
    readonly arrived?: (address: string) => readonly string[]
    /** Where the `--ci` events go. */
    readonly report: DeployReporter
  },
  printed: PrintedProgress
): Effect.Effect<'live' | 'replaced', CliRefusal> =>
  Effect.gen(function* () {
    const fields = yield* readDeployment(cloud, { ...deployment, status: printed.status })
    const read: ReadProgress = {
      status: fields.status,
      attempt: fields.attempt,
      previous: fields.previous_attempt,
    }
    if (fields.status === 'live') {
      // An attempt that went live between two reads is still announced before it.
      yield* Effect.forEach(attemptLines(deployment.id, printed.attempt, read), say, {
        discard: true,
      })
      const address = fields.url == null || fields.url === '' ? deployment.url : fields.url
      yield* awaitAddress(address, deployment.id)
      yield* Effect.forEach(arrivalLines(deployment, address), say, { discard: true })
      yield* deployment.report({ event: 'live', deploymentId: deployment.id, url: address })
      return 'live' as const
    }
    yield* Effect.forEach(progressLines(deployment.id, printed, read), say, { discard: true })
    if (fields.status === 'failed') return yield* failedDeployment(cloud, deployment, fields.report)
    if (fields.status !== printed.status) {
      yield* deployment.report({
        event: 'state',
        deploymentId: deployment.id,
        status: fields.status,
      })
    }
    // A newer deployment of the app went live: this one is over, and nothing failed.
    if (fields.status === 'replaced') {
      yield* deployment.report({ event: 'replaced', deploymentId: deployment.id })
      return 'replaced' as const
    }
    if (Date.now() > deployment.deadline) return yield* stillWaiting(deployment.id, fields.status)
    yield* Effect.sleep(POLL_INTERVAL_MS)
    return yield* follow(cloud, deployment, {
      status: fields.status,
      attempt: fields.attempt ?? printed.attempt,
    })
  })

/** How a command speaks of the deployment the cloud accepted, and where it waits for it. */
export interface Announcement {
  /** The app the deployment belongs to, named while it waits for a machine. */
  readonly slug: string
  /** Said in place of the first state when the cloud replayed a known request. */
  readonly replayed: string
  /** The address `live` is checked at, when the record names none. */
  readonly url: string
  /** Return once announced, saying `noWaitLines`, instead of following it. */
  readonly noWait: boolean
  readonly noWaitLines?: readonly string[]
  /** As {@link follow}'s `verb` and `arrived`. */
  readonly verb?: string
  readonly arrived?: (address: string) => readonly string[]
  /** Where the `--ci` events go; quiet when absent. */
  readonly report?: DeployReporter
}

/**
 * Announce an accepted deployment — its first state (or the replay), a wait
 * for a machine, the cloud's hint, its attempt — then, unless `noWait`,
 * {@link follow} it for up to 10 minutes. Returns how it ended, or `undefined`
 * under `noWait`.
 */
export const announceAndFollow = (
  cloud: SignedInCloud,
  answer: DeployResponse,
  announcement: Announcement
): Effect.Effect<'live' | 'replaced' | undefined, CliRefusal> =>
  Effect.gen(function* () {
    const id = answer.deploymentId
    const report = announcement.report ?? quietReporter
    yield* report({ event: 'state', deploymentId: id, status: answer.status })
    yield* say(
      answer.replayed
        ? announcement.replayed
        : `Deployment ${id}: ${describeDeploymentStatus(answer.status)}`
    )
    if (answer.placement === 'waiting') {
      yield* say(
        `Deployment ${id}: waiting for a machine — it starts once one takes ${announcement.slug}.`
      )
    }
    if (answer.hint !== undefined) yield* say(`Deployment ${id}: ${answer.hint}`)
    const first = { attempt: answer.attempt, previous: answer.previousAttempt }
    yield* Effect.forEach(attemptLines(id, undefined, first), say, { discard: true })
    if (announcement.noWait) {
      yield* Effect.forEach(announcement.noWaitLines ?? [], say, { discard: true })
      yield* report({ event: 'accepted', deploymentId: id })
      return undefined
    }
    const adminLine = adminLineOf(answer)
    return yield* follow(
      cloud,
      {
        id,
        url: announcement.url,
        deadline: Date.now() + WAIT_LIMIT_MS,
        ...(adminLine === undefined ? {} : { adminLine }),
        ...(announcement.verb === undefined ? {} : { verb: announcement.verb }),
        ...(announcement.arrived === undefined ? {} : { arrived: announcement.arrived }),
        report,
      },
      { status: answer.status, attempt: answer.attempt }
    )
  })
