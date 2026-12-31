/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One host × dataset, end to end: load its config and scenarios, expand them,
 * boot it, sign each role in once, run each scenario's `setup` once, then every
 * cell — and record every shot it could not take, with the reason.
 *
 * Resumable at two levels: a complete shot is not re-shot without `--force`
 * or an `--only` glob matching it,
 * and a host × dataset with nothing left to take is not even booted.
 */

import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import * as Effect from 'effect/Effect'
import { consoleRedirects } from '@/admin/config/redirects'
import { isCapabilityMet } from '@/domain/models/app/pages/page-requires'
import { loadSchemaFromFile } from '@/infrastructure/config'
import { printJournal, printJournalWarning, printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../../lib/drift/walk'
import { consoleRouteItemsWith, unmetPageRequirements, unservedReasonOf } from './console-sources'
import { exploreHost } from './explore-run'
import { bootHost } from './host-boot'
import { hostFailureReason, jobsToDegrade, type CaptureStage } from './host-failure'
import {
  appPagesOf,
  CONSOLE_MOUNT,
  profileOf,
  readHostFacts,
  unmetRequirement,
  withScenarioOverrides,
  type HostProfile,
} from './host-profile'
import {
  expandHost,
  faultFilter,
  keepShots,
  rolesToSignIn,
  shotsOf,
  type CellJob,
  type ForEachItem,
  type HostScenarios,
  type ShotJob,
} from './matrix'
import { createRoleSessions, isUnavailable } from './role-sessions'
import { fail, type RunError } from './run-output'
import { decodeScenarioFile, type Dataset, type ForEach } from './scenario-schema'
import { assertDistinctFiles, shotLocationOf } from './shot-paths'
import {
  degradedRecordOf,
  notApplicableRecordOf,
  skippedRecordOf,
  type HostEntry,
  type ShotRecord,
} from './shot-record'
import {
  isBrowserFetched,
  prepassCensus,
  readLiveCatalogue,
  requestedUrlsByPage,
} from './source-prepass'
import { isShotDone, runCell, runSetup, writeShotRecord, type FaultAxis } from './step-runner'
import type { CommandService } from '../../../lib/effect/command-service'
import type { MailService } from './mailpit'
import type { BehaviourArgs } from './run-args'
import type { App } from '@/domain/models/app'
import type { PageCapability } from '@/domain/models/app/pages/requires'
import type { Browser } from '@playwright/test'

export interface RunServices {
  readonly mail?: MailService
  /** Variables every host receives (SMTP, AI). */
  readonly serviceEnv: Readonly<Record<string, string>>
  readonly faults?: FaultAxis
  /** `forEach` lists that do not depend on the host (console routes, console sources). */
  readonly sharedItems: Partial<Readonly<Record<ForEach, readonly ForEachItem[]>>>
  /** The console page tree, for the live `consoleRoutes` corpus. */
  readonly consolePages: readonly { readonly path?: unknown }[]
}

export interface LoadedHost {
  /** The host's decoded config (encoded form), for its capability checks. */
  readonly config: unknown
  readonly profile: HostProfile
  readonly sources: readonly HostScenarios[]
  readonly appPages: ReturnType<typeof appPagesOf>
  readonly entry: HostEntry
}

const resolvePath = (path: string): string => (isAbsolute(path) ? path : join(REPO_ROOT, path))

/** Read a host's config and scenario files. A failure skips the host, loudly. */
export const loadHost = (
  host: string,
  overrides: BehaviourArgs['scenarios']
): Effect.Effect<LoadedHost, RunError> =>
  Effect.gen(function* () {
    const facts0 = yield* Effect.try({ try: () => readHostFacts(host, false), catch: fail })
    const config = yield* Effect.tryPromise({
      try: () => loadSchemaFromFile(join(REPO_ROOT, facts0.dir, 'app.yaml')),
      catch: fail,
    })
    const profile = withScenarioOverrides(
      profileOf({ ...facts0, hasAuth: config.auth !== undefined }),
      overrides
    )
    const sources = yield* Effect.try({
      try: () =>
        profile.scenarioFiles.map(({ kind, path }) => ({
          kind,
          file: decodeScenarioFile(JSON.parse(readFileSync(resolvePath(path), 'utf8')), path),
        })),
      catch: fail,
    })
    const appPages = appPagesOf(
      config as { readonly pages?: readonly { readonly path?: unknown }[] }
    )
    const entry: HostEntry = {
      host,
      hostKind: profile.kind,
      datasets: profile.datasets,
      console: profile.console,
      ...(sources.length === 0 ? { skipped: 'no scenario file' } : {}),
    }
    return { config, profile, sources, appPages, entry }
  })

const degradeAll = (
  jobs: readonly ShotJob[],
  profile: HostProfile,
  runId: string,
  reason: string
): void => {
  for (const job of jobs)
    writeShotRecord(
      { repoRoot: REPO_ROOT, hostKind: profile.kind, runId },
      job,
      degradedRecordOf(job, profile.kind, reason)
    )
}

export interface HostDatasetOutcome {
  readonly records: readonly ShotRecord[]
  /** Every run folder this host × dataset's shots belong to, taken or not. */
  readonly folders: readonly string[]
  readonly failed: boolean
}

const expansionFor = (
  args: BehaviourArgs,
  loaded: LoadedHost,
  dataset: Dataset,
  services: RunServices
) =>
  keepShots(
    expandHost({
      host: loaded.profile.host,
      dataset,
      sources: loaded.sources,
      items: { ...services.sharedItems, appPages: loaded.appPages.items },
      ...(args.viewports === undefined && args.schemes === undefined
        ? {}
        : {
            narrow: {
              ...(args.viewports === undefined ? {} : { viewports: args.viewports }),
              ...(args.schemes === undefined ? {} : { schemes: args.schemes }),
            },
          }),
      ...(args.only.length === 0 ? {} : { only: args.only }),
      faultMatrixAll: args.faultMatrix,
      ...(args.dpr === undefined ? {} : { dpr: args.dpr }),
    }),
    faultFilter(args.faults)
  )

/** Boot one host × dataset and run its setups and cells. */
export const captureHostDataset = (
  args: BehaviourArgs,
  browser: Browser,
  loaded: LoadedHost,
  dataset: Dataset,
  services: RunServices
): Effect.Effect<HostDatasetOutcome, RunError, CommandService> =>
  Effect.gen(function* () {
    const { profile } = loaded
    const expanded = yield* Effect.try({
      try: () => expansionFor(args, loaded, dataset, services),
      catch: fail,
    })
    // A scenario whose `requires` this host cannot meet is SKIPPED: its shots
    // are recorded with the reason, and it never boots the host for nothing.
    const unmet = new Map(
      loaded.sources.flatMap((source) =>
        source.file.scenarios.flatMap((scenario) => {
          const reason = unmetRequirement(scenario.requires, profile, dataset)
          return reason === undefined ? [] : [[scenario.id, reason] as const]
        })
      )
    )
    const skippedJobs = shotsOf(expanded).filter((job) => unmet.has(job.scenario))
    const skipRt = { repoRoot: REPO_ROOT, hostKind: profile.kind, runId: args.runId }
    for (const job of skippedJobs)
      writeShotRecord(
        skipRt,
        job,
        skippedRecordOf(job, profile.kind, unmet.get(job.scenario) ?? '')
      )
    if (unmet.size > 0)
      printJournal(
        'behaviour',
        `${profile.host} (${dataset}): skipped ${[...unmet].map(([id, reason]) => `${id} (${reason})`).join('; ')}`
      )
    // Console pages this host's config cannot serve (`requires` unmet): not
    // applicable, recorded with the requirement, never shot.
    const pageNotApplicable = unmetPageRequirements(services.consolePages, (capability) => {
      try {
        return isCapabilityMet(loaded.config as App, capability as PageCapability)
      } catch {
        return true
      }
    })
    // Followed through the console's redirects and matched against parametrised
    // pages too, so `/buckets/system` on a host without buckets is not applicable.
    const literalPages = new Set(
      services.consolePages.flatMap((p) =>
        typeof p.path === 'string' && !p.path.includes(':') ? [p.path] : []
      )
    )
    const notServed = (job: ShotJob): string | undefined =>
      job.surface === 'app'
        ? undefined
        : unservedReasonOf(job.route, pageNotApplicable, consoleRedirects, literalPages)
    for (const job of shotsOf(expanded))
      if (!unmet.has(job.scenario) && notServed(job) !== undefined)
        writeShotRecord(skipRt, job, notApplicableRecordOf(job, profile.kind, notServed(job) ?? ''))
    const plannedHere = (job: ShotJob): boolean =>
      !unmet.has(job.scenario) && notServed(job) === undefined
    const expansion = keepShots(expanded, plannedHere)
    for (const s of expansion.skipped)
      printJournalWarning(
        'behaviour',
        `${profile.host} (${dataset}): ${s.scenario} skipped — ${s.reason}`
      )
    const jobs = shotsOf(expansion)
    yield* Effect.try({
      try: () =>
        assertDistinctFiles(
          jobs.map((job) => ({ job, hostKind: profile.kind })),
          args.runId
        ),
      catch: fail,
    })
    const folders = [
      ...new Set(
        [...skippedJobs, ...jobs].map(
          (job) => shotLocationOf(job, profile.kind, args.runId).runFolder
        )
      ),
    ]
    const done = { repoRoot: REPO_ROOT, hostKind: profile.kind, runId: args.runId }
    // An `--only` run names the shots it wants re-taken: resume compares ids,
    // never steps, so a shot whose steps changed is retaken only this way or by `--force`.
    const pending = jobs.filter(
      (job) => args.force || args.only.length > 0 || !isShotDone(done, job)
    )
    const explores =
      args.explore &&
      profile.hasAuth &&
      // Every captured host unless `--explore-hosts` narrows it.
      (args.exploreHosts === undefined || args.exploreHosts.includes(profile.host))
    // The live corpus (every host component) is read off the running server, so
    // a host using it must boot even when every shot of the static expansion is
    // complete.
    const usesLiveRoutes = loaded.sources.some((source) =>
      source.file.scenarios.some(
        (scenario) =>
          scenario.forEach === 'consoleRoutes' &&
          (scenario.routesInclude === undefined || scenario.routesInclude.includes('components'))
      )
    )
    if (pending.length === 0 && !explores && !usesLiveRoutes) {
      printJournal(
        'behaviour',
        `${profile.host} (${dataset}): ${String(jobs.length)} shot(s) already complete`
      )
      return { records: [], folders, failed: false }
    }
    printJournal(
      'behaviour',
      `${profile.host} (${dataset}): ${String(pending.length)} of ${String(jobs.length)} shot(s) to take`
    )
    // Where the run is, and what it has written: a failure marks only the shots
    // it left behind, naming the stage (`host-failure.ts`).
    const progress: { stage: CaptureStage } = { stage: 'boot' }
    const recorded = new Set<string>()
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const booted = yield* bootHost(profile, dataset, {
          ...args,
          serviceEnv: services.serviceEnv,
        })
        const roles = rolesToSignIn({
          unitRoles: expansion.units.map((u) => u.role),
          exploreRoles: explores ? args.exploreRoles : [],
          needsAdmin: usesLiveRoutes || shotsOf(expansion).some((job) => job.source !== undefined),
        })
        const states = createRoleSessions({
          browser,
          baseUrl: booted.baseUrl,
          profile,
          dataset,
          boot: booted,
          onSignIn: (role, email) => printJournal('behaviour', `signed in as ${role} (${email})`),
        })
        progress.stage = 'sign-in'
        yield* Effect.tryPromise({ try: () => states.signInAll(roles), catch: fail })
        const keepAlive = (role: string) =>
          Effect.tryPromise({ try: () => states.renewIfDead(role), catch: fail }).pipe(
            Effect.tap((renewed) =>
              Effect.sync(() => {
                if (renewed)
                  printJournalWarning('behaviour', `${role}'s session had ended; signed in again`)
              })
            )
          )
        const rt = {
          browser,
          baseUrl: booted.baseUrl,
          mount: CONSOLE_MOUNT,
          clock: args.clock,
          hostKind: profile.kind,
          runId: args.runId,
          repoRoot: REPO_ROOT,
          force: args.force,
          mail: services.mail,
          ...(services.faults === undefined ? {} : { faults: services.faults }),
          seedPassword: booted.seedPassword,
          ...(booted.aiMock === undefined ? {} : { aiMock: booted.aiMock }),
        }
        const failedSetups = new Map<string, string>()
        const mutations: string[] = []
        const records: ShotRecord[] = []
        // Server-fetched sources: decided by one passive load per page, before
        // the fault template runs (see `source-prepass.ts`).
        const adminJarForCatalogue = states.get('admin')
        progress.stage = 'catalogue'
        const liveExpansion = usesLiveRoutes
          ? yield* Effect.tryPromise({
              try: async () => {
                const catalogue = await readLiveCatalogue({
                  browser,
                  baseUrl: booted.baseUrl,
                  ...(adminJarForCatalogue === undefined || isUnavailable(adminJarForCatalogue)
                    ? {}
                    : { storageState: adminJarForCatalogue }),
                })
                printJournal(
                  'behaviour',
                  `console routes on ${profile.host}: ${String(catalogue.components.length)} host component(s)`
                )
                const live = keepShots(
                  expansionFor(args, loaded, dataset, {
                    ...services,
                    sharedItems: {
                      ...services.sharedItems,
                      consoleRoutes: consoleRouteItemsWith(services.consolePages, catalogue),
                    },
                  }),
                  plannedHere
                )
                assertDistinctFiles(
                  shotsOf(live).map((job) => ({ job, hostKind: profile.kind })),
                  args.runId
                )
                return live
              },
              catch: fail,
            })
          : expansion
        for (const job of shotsOf(liveExpansion))
          folders.push(shotLocationOf(job, profile.kind, args.runId).runFolder)
        const sourceJobs = shotsOf(liveExpansion).filter((job) => job.source !== undefined)
        const adminJar = states.get('admin')
        progress.stage = 'prepass'
        const requested =
          sourceJobs.length === 0
            ? new Map<string, readonly string[]>()
            : yield* Effect.tryPromise({
                try: () =>
                  requestedUrlsByPage({
                    browser,
                    baseUrl: booted.baseUrl,
                    mount: CONSOLE_MOUNT,
                    clock: args.clock,
                    ...(adminJar === undefined || isUnavailable(adminJar)
                      ? {}
                      : { storageState: adminJar }),
                    pages: [...new Set(sourceJobs.map((job) => job.route))],
                  }),
                catch: fail,
              })
        if (sourceJobs.length > 0)
          printJournal(
            'behaviour',
            `console sources on ${profile.host}: ${prepassCensus(sourceJobs, requested)}`
          )
        const serverFetched = sourceJobs.filter((job) => !isBrowserFetched(job, requested))
        for (const job of serverFetched) {
          writeShotRecord(rt, job, notApplicableRecordOf(job, profile.kind, 'server-fetched'))
          recorded.add(job.id)
        }
        const notApplicable = new Set(serverFetched.map((job) => job.id))
        const work = keepShots(liveExpansion, (job) => !notApplicable.has(job.id)).units
        for (const unit of work) {
          const state = states.get(unit.role)
          progress.stage = unit.kind === 'setup' ? 'setup' : 'cells'
          if (unit.kind === 'setup') {
            if (isUnavailable(state)) {
              failedSetups.set(unit.scenario, `setup cannot sign in: ${state.unavailable}`)
              continue
            }
            const ran = yield* Effect.tryPromise({
              try: () => runSetup(unit, rt, state),
              catch: fail,
            }).pipe(
              Effect.asVoid,
              Effect.tapCause((cause) =>
                Effect.sync(() => printStderr(`setup of ${unit.scenario} failed: ${String(cause)}`))
              ),
              // Swallowed: the scenario's cells are recorded not captured, with this reason.
              Effect.catch((error) =>
                Effect.succeed(error.message.split('\n')[0] ?? 'setup failed')
              )
            )
            if (ran === undefined) mutations.push(unit.scenario)
            else failedSetups.set(unit.scenario, `setup failed: ${ran}`)
            yield* keepAlive(unit.role)
            continue
          }
          const cell: CellJob = unit
          const reason = isUnavailable(state) ? state.unavailable : failedSetups.get(cell.scenario)
          if (reason !== undefined) {
            degradeAll(cell.shots, profile, args.runId, reason)
            for (const job of cell.shots) recorded.add(job.id)
            continue
          }
          const written = yield* Effect.tryPromise({
            try: () =>
              runCell(cell, {
                ...rt,
                mutations: [...mutations],
                ...(state === undefined || isUnavailable(state) ? {} : { storageState: state }),
              }),
            catch: fail,
          })
          records.push(...written)
          for (const r of written) recorded.add(r.id)
          yield* keepAlive(cell.role)
          for (const r of written)
            if (r.invalid !== undefined)
              printJournalWarning('behaviour', `${r.id} INVALID — ${r.invalid}`)
        }
        if (!explores) return { records, folders: [...new Set(folders)], failed: false }
        const exploreRoles = args.exploreRoles.filter((role) => {
          const state = states.get(role)
          if (state !== undefined && !isUnavailable(state)) return true
          printJournalWarning(
            'behaviour',
            `explore: role ${role} cannot sign in on ${profile.host}, not explored`
          )
          return false
        })
        progress.stage = 'explore'
        const explored = yield* Effect.tryPromise({
          try: () =>
            exploreHost({
              browser,
              baseUrl: booted.baseUrl,
              mount: CONSOLE_MOUNT,
              clock: args.clock,
              host: profile.host,
              dataset,
              runId: args.runId,
              repoRoot: REPO_ROOT,
              force: args.force,
              allowDestructive: args.exploreAllowDestructive,
              roles: exploreRoles,
              session: (role) => {
                const state = states.get(role)
                return state === undefined || isUnavailable(state) ? undefined : state
              },
              renew: (role) => states.renewIfDead(role),
              ...(args.explorePages === undefined ? {} : { pages: args.explorePages }),
            }),
          catch: fail,
        })
        return { records, folders: [...new Set([...folders, ...explored])], failed: false }
      })
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          printStderr(`${profile.host} (${dataset}) failed at ${progress.stage}: ${String(cause)}`)
        )
      ),
      // Swallowed on purpose: one host failing must not cost the others. Only the
      // shots it never reached are written not captured, with the stage; a record
      // this run or an earlier one completed is kept.
      Effect.catch((error) =>
        Effect.sync(() => {
          const lost = jobsToDegrade(pending, recorded, (job) => isShotDone(done, job))
          degradeAll(
            lost,
            profile,
            args.runId,
            hostFailureReason(progress.stage, String(error.message))
          )
          printJournalWarning(
            'behaviour',
            `${profile.host} (${dataset}): failed at ${progress.stage}; ${String(lost.length)} of ${String(pending.length)} pending shot(s) recorded not captured, ${String(recorded.size)} kept`
          )
          return { records: [], folders, failed: true }
        })
      )
    )
  })
