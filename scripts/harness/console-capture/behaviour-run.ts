/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The behaviour capture: boot each host × dataset from a temp copy, replay its
 * scenarios across the viewport × scheme matrix, and write a screenshot plus a
 * behaviour record per shot, then a `manifest.json` + `index.md` per
 * run folder.
 *
 *     bun run capture:behaviour --clock 2026-09-24T10:00:00Z --hosts airtable --datasets seeded
 *     bun run capture:behaviour --help
 *
 * An Effect program over `CommandService` (SC2): the host server is a scoped
 * resource, so a failure, a deadline or `^C` reaps it and its temp directory.
 * The browser half (`behaviour/step-runner.ts`) is plain async, bridged here
 * with `Effect.tryPromise` and a typed catch.
 *
 * Resumable: a shot whose record is complete is not re-shot without `--force`,
 * and a host whose every shot is complete is not even booted. The manifest and
 * the index are rebuilt from every record in the run folder at the end, so a
 * campaign spread over several invocations shares one run id and one index.
 *
 * See README.md, "Behaviour mode".
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { printJournal, printJournalWarning, printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive } from '../../lib/effect/command-service'
import { acquireAiMock } from './behaviour/ai-mock'
import {
  censusLine,
  censusOf,
  consoleRouteItems,
  readConsolePages,
  sourceItems,
} from './behaviour/console-sources'
import { createFaultAxis } from './behaviour/fault-steps'
import { captureHostDataset, loadHost, type RunServices } from './behaviour/host-capture'
import { datasetApplies, resolveHostNames, type HostProfile } from './behaviour/host-profile'
import { acquireMailpit, type MailService } from './behaviour/mailpit'
import { parseManifestHead } from './behaviour/manifest-layout'
import { type HostScenarios } from './behaviour/matrix'
import { orphanReasonOf, planOf } from './behaviour/orphans'
import {
  BEHAVIOUR_HELP,
  parseBehaviourArgs,
  USAGE_EXIT_CODE,
  type BehaviourArgs,
} from './behaviour/run-args'
import {
  engineIdentity,
  fail,
  readManifestAt,
  recordHostsIn,
  RunError,
  writeRunFolder,
} from './behaviour/run-output'
import { SCHEMES, VIEWPORT_NAMES } from './behaviour/scenario-schema'
import { runIdOf } from './behaviour/shot-paths'
import { type HostEntry, type ManifestHeader } from './behaviour/shot-record'

interface PlannedHost {
  readonly host: string
  readonly sources: readonly HostScenarios[]
  readonly profile: HostProfile
  readonly entry: HostEntry
}

/**
 * Load the plan of every host `folder` holds records of that `known` does not
 * cover yet: a folder outlives the invocation that wrote it, so its manifest
 * (hosts, orphan filter) is judged against all its hosts, not just this run's.
 * A host that does not load keeps all its records — no plan, no verdict.
 */
const completePlans = (
  folder: string,
  known: readonly PlannedHost[],
  scenarios: BehaviourArgs['scenarios']
) =>
  Effect.gen(function* () {
    const have = new Set(known.map((k) => k.host))
    const missing = (yield* recordHostsIn(folder)).filter((h) => !have.has(h))
    const added: PlannedHost[] = []
    for (const host of missing) {
      const loaded = yield* loadHost(host, scenarios).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            printStderr(`${host}: plan not loaded, its records are kept: ${String(cause)}`)
          )
        ),
        // Swallowed: an unloadable host keeps its records rather than losing them.
        Effect.orElseSucceed(() => undefined)
      )
      if (loaded !== undefined)
        added.push({ host, sources: loaded.sources, profile: loaded.profile, entry: loaded.entry })
    }
    return [...known, ...added]
  })

/** `--reindex <dir>`: re-render from the records, the header kept from the existing manifest. */
const reindex = (args: BehaviourArgs, dir: string) =>
  Effect.gen(function* () {
    const manifestFile = join(REPO_ROOT, dir, 'manifest.json')
    const previous = existsSync(manifestFile)
      ? yield* Effect.try({
          try: () => parseManifestHead(readFileSync(manifestFile, 'utf8'), manifestFile),
          catch: fail,
        })
      : undefined
    if (previous === undefined && args.clock === '')
      return yield* new RunError({
        message: `${dir} has no manifest.json to take the clock from; pass --clock`,
      })
    const identity = yield* engineIdentity
    const { folder: _folder, ...header } = previous?.header ?? {
      runId: args.runId,
      folder: dir,
      ...identity,
      clock: args.clock,
      seedDay: args.seedDay,
      args: args.raw,
      matrix: { viewports: VIEWPORT_NAMES, schemes: SCHEMES },
      narrowed: false,
    }
    const planned = yield* completePlans(dir, [], args.scenarios)
    const plan = planOf(planned)
    const loadedNames = new Set(planned.map((p) => p.host))
    yield* writeRunFolder(
      dir,
      header,
      [
        ...planned.map((p) => p.entry),
        ...(previous?.hosts ?? []).filter((h) => !loadedNames.has(h.host)),
      ],
      yield* readManifestAt(args.diffAgainst),
      (m) => m,
      (record) => (plan.has(record.host) ? orphanReasonOf(record, plan) : undefined)
    )
    return 0
  })

/** Start the services the run asked for, inside the run's scope. */
const acquireServices = (args: BehaviourArgs) =>
  Effect.gen(function* () {
    const mail: MailService | undefined =
      args.smtp === undefined ? undefined : yield* acquireMailpit
    if (mail?.kind === 'unavailable')
      printJournalWarning(
        'behaviour',
        `${mail.reason}; every mailLink shot is recorded not captured`
      )
    const ai = args.ai === undefined ? {} : yield* acquireAiMock.pipe(Effect.mapError(fail))
    const pages = yield* Effect.tryPromise({ try: readConsolePages, catch: fail })
    const census = censusOf(pages)
    printJournal('behaviour', `console sources: ${censusLine(census)}`)
    const services: RunServices = {
      ...(mail === undefined ? {} : { mail }),
      serviceEnv: { ...(mail?.kind === 'ready' ? mail.smtpEnv : {}), ...ai },
      faults: createFaultAxis(),
      sharedItems: { consoleRoutes: consoleRouteItems(pages), consoleSources: sourceItems(census) },
      consolePages: pages,
    }
    return services
  })

const capture = (args: BehaviourArgs) =>
  Effect.gen(function* () {
    const identity = yield* engineIdentity
    const diffAgainst = yield* readManifestAt(args.diffAgainst)
    const names = yield* Effect.tryPromise({ try: () => resolveHostNames(args.hosts), catch: fail })
    if (args.concurrency > 1)
      printJournalWarning(
        'behaviour',
        'hosts run one at a time in this version; --concurrency is recorded only'
      )
    const services = yield* acquireServices(args)
    // Playwright's own signal handlers are OFF: by default it answers SIGINT by
    // killing the browser and calling `process.exit`, which ends the process
    // before this program's scope is released — on the first `^C` test the
    // run exited 130 without its closing line and left the host's temp copy
    // behind. The scope closes the browser instead.
    const browser = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }),
        catch: fail,
      }),
      (b) =>
        Effect.tryPromise({ try: () => b.close(), catch: fail }).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => printStderr(`closing the browser failed: ${String(cause)}`))
          ),
          // Swallowed: the run is over either way, and the process exits next.
          Effect.ignore
        )
    )
    const plannedHosts: PlannedHost[] = []
    const folders = new Set<string>()
    let failedHosts = 0
    for (const host of names) {
      const loaded = yield* loadHost(host, args.scenarios).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => printStderr(`${host} skipped: ${String(cause)}`))
        ),
        // Swallowed: a host whose config or scenarios do not load costs that host only.
        Effect.orElseSucceed(() => undefined)
      )
      if (loaded === undefined) {
        failedHosts += 1
        continue
      }
      plannedHosts.push({
        host,
        sources: loaded.sources,
        profile: loaded.profile,
        entry: loaded.entry,
      })
      if (loaded.sources.length === 0) {
        printJournalWarning('behaviour', `${host}: no scenario file, nothing to capture`)
        continue
      }
      if (loaded.appPages.dynamic.length > 0)
        printJournal(
          'behaviour',
          `${host}: ${String(loaded.appPages.dynamic.length)} parameterised page(s) not walked: ${loaded.appPages.dynamic.join(', ')}`
        )
      for (const dataset of args.datasets) {
        const notApplicable = datasetApplies(loaded.profile, dataset)
        if (notApplicable !== undefined) {
          printJournal('behaviour', `${host}: ${dataset} not applicable (${notApplicable})`)
          continue
        }
        const outcome = yield* captureHostDataset(args, browser, loaded, dataset, services).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() => printStderr(`${host} (${dataset}) skipped: ${String(cause)}`))
          ),
          // Swallowed: a scenario that cannot expand on one host costs that host only.
          Effect.orElseSucceed(() => ({ records: [], folders: [], failed: true }))
        )
        for (const folder of outcome.folders) folders.add(folder)
        if (outcome.failed) failedHosts += 1
      }
    }
    const header: Omit<ManifestHeader, 'folder'> = {
      runId: args.runId,
      ...identity,
      clock: args.clock,
      seedDay: args.seedDay,
      args: args.raw,
      matrix: { viewports: args.viewports ?? VIEWPORT_NAMES, schemes: args.schemes ?? SCHEMES },
      narrowed:
        args.viewports !== undefined ||
        args.schemes !== undefined ||
        args.only.length > 0 ||
        args.explorePages !== undefined,
    }
    let invalid = 0
    for (const folder of [...folders].toSorted()) {
      const planned = yield* completePlans(folder, plannedHosts, args.scenarios)
      const plan = planOf(planned)
      const manifest = yield* writeRunFolder(
        folder,
        header,
        planned.map((p) => p.entry),
        diffAgainst,
        (m) => m,
        (record) => (plan.has(record.host) ? orphanReasonOf(record, plan) : undefined)
      )
      invalid += manifest.totals.invalid
    }
    if (folders.size === 0)
      printJournalWarning('behaviour', 'no shot was taken; no run folder was written')
    return invalid > 0 || failedHosts > 0 ? 1 : 0
  })

const program = (args: BehaviourArgs) =>
  Effect.scoped(args.reindex === undefined ? capture(args) : reindex(args, args.reindex))

if (import.meta.main) {
  const outcome = parseBehaviourArgs(process.argv.slice(2), { today: runIdOf(new Date()) })
  if (outcome.kind === 'help') {
    process.stdout.write(BEHAVIOUR_HELP)
  } else if (outcome.kind === 'usage-error') {
    printStderr(`Error: ${outcome.message}`)
    process.exitCode = USAGE_EXIT_CODE
  } else {
    // `^C` aborts the run: the scope closes, the host server is SIGTERMed then
    // SIGKILLed, and its temp directory removed — before the process exits.
    const controller = new AbortController()
    const interrupt = (): void => controller.abort()
    process.once('SIGINT', interrupt)
    process.once('SIGTERM', interrupt)
    const exit = await Effect.runPromiseExit(
      program(outcome.args).pipe(Effect.provide(CommandServiceLive)),
      {
        signal: controller.signal,
      }
    )
    if (Exit.isSuccess(exit)) process.exitCode = exit.value
    else {
      printStderr(
        controller.signal.aborted
          ? 'Interrupted — the host server was stopped.'
          : `Error: ${String(exit.cause)}`
      )
      process.exitCode = controller.signal.aborted ? 130 : 1
    }
  }
}
