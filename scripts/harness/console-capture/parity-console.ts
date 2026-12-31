/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run parity:console -- --date <YYYY-MM-DD> --boards <dir>` — one console
 * parity run, end to end: every console design board measured against the parity
 * host. The boards are not in this repository: `--boards` names their folder, and
 * a run whose folder is absent or disagrees with the map stops before it boots.
 *
 * 1. Export the boards flat with `--console-frames`.
 * 2. For each dataset the selected pairs name (`seeded`, `seed-only`, `empty`):
 *    boot `behaviour/parity/` exactly as the behaviour corpus does (a temp copy,
 *    `sovrium seed --today <clock day>`, `SOVRIUM_DEV_CLOCK`, the one-second
 *    rate-limit window — `behaviour/host-boot.ts`); on `seeded`, run its `setup`
 *    blocks (`establish-parity-state`) and the runtime state; write the sign-in
 *    env file; take both floor captures, the live capture and G3; stop the host.
 * 3. Capture the boards, then the floor and G1/G2/G4 over every dataset at once.
 * 4. Write `<CONSOLE_PARITY>/<date>/{scores.json, structure.json, README.md}`,
 *    one record for the whole run, with the captures and diffs beside them. The
 *    dated folder is local working material, gitignored whole; the floor and the
 *    board copy stay in the scratch folder.
 *
 * A pair a capture cannot take is recorded as failed, with its reason, and the
 * run goes on (`parity-console-plan.ts`, `FailedCapture`).
 *
 * `--serve` boots one dataset, sets it up and holds the host open for a
 * hand-driven look. The host is a scoped resource: a failure, the end of a
 * dataset or `^C` stops the server and removes its temp copy.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { printJournal, printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive, spawn } from '../../lib/effect/command-service'
import { acquireAiMock } from './behaviour/ai-mock'
import { bootHost } from './behaviour/host-boot'
import { PARITY, profileOf, readHostFacts } from './behaviour/host-profile'
import { createRoleSessions, isUnavailable } from './behaviour/role-sessions'
import { fail, RunError, writeFormatted } from './behaviour/run-output'
import { decodeScenarioFile } from './behaviour/scenario-schema'
import { runSetup } from './behaviour/step-runner'
import { liveOnlyPairsOf } from './console-pairs'
import {
  boardFolderProblems,
  CONSOLE_PARITY,
  datasetGroupsOf,
  datasetOf,
  gateLine,
  mergeStructures,
  PARITY_HELP,
  parseFailures,
  parseParityArgs,
  planBoardCommands,
  planLiveCommands,
  readBoardFolder,
  renderEnvFile,
  renderRunReadme,
  scratchPaths,
  verdictsOf,
  type DatasetGroup,
  type DatasetRun,
  type FailedCapture,
  type ParityArgs,
  type PlannedCommand,
} from './parity-console-plan'
import { applyParityRuntime } from './parity-runtime'
import type { BootedHost } from './behaviour/host-boot'
import type { HostProfile } from './behaviour/host-profile'

const TAG = 'parity'

/** A capture step may walk 72 pairs twice; a gate reads files. Both are bounded. */
const STEP_TIMEOUT_MS = 90 * 60_000

/** A rate-limited setup step waits out a one-minute window, at most this many times. */
const SETUP_ATTEMPTS = 4
const RATE_LIMIT_WAIT_MS = 61_000

/** Run every `setup` block of the host's own scenario file, as its role, once. */
const runHostSetups = async (
  profile: HostProfile,
  host: BootedHost,
  clock: string
): Promise<readonly string[]> => {
  const file = profile.scenarioFiles.find((f) => f.kind === 'app')
  if (file === undefined) return []
  const decoded = decodeScenarioFile(
    JSON.parse(readFileSync(file.path, 'utf8')) as unknown,
    file.path
  )
  const setups = decoded.scenarios.filter(
    (s) =>
      s.setup !== undefined && s.setup.length > 0 && (s.datasets ?? ['seeded']).includes('seeded')
  )
  const browser = await chromium.launch()
  try {
    const sessions = createRoleSessions({
      browser,
      baseUrl: host.baseUrl,
      profile,
      dataset: 'seeded',
      boot: { admin: host.admin, seedPassword: host.seedPassword },
      onSignIn: (role, email) => printJournal(TAG, `signed in as ${role} (${email})`),
    })
    await sessions.signInAll([...new Set(['admin', ...setups.map((s) => s.as)])])
    for (const scenario of setups) {
      const state = sessions.get(scenario.as)
      if (isUnavailable(state)) throw new Error(`setup ${scenario.id}: ${state.unavailable}`)
      let jar = state
      // One step per call, so a step refused by a rate limit (the forms' per-IP
      // bucket is not shortened by RATE_LIMIT_WINDOW_SECONDS) is retried alone,
      // after the window, instead of failing the whole setup.
      for (const [index, step] of (scenario.setup ?? []).entries()) {
        const unit = {
          kind: 'setup' as const,
          host: PARITY,
          dataset: 'seeded' as const,
          scenario: scenario.id,
          role: scenario.as,
          steps: [step],
        }
        const rt = {
          browser,
          baseUrl: host.baseUrl,
          mount: '/_admin',
          clock,
          hostKind: 'synthetic' as const,
          runId: 'parity',
          repoRoot: REPO_ROOT,
          force: false,
          mail: undefined,
          seedPassword: host.seedPassword,
          ...(host.aiMock === undefined ? {} : { aiMock: host.aiMock }),
        }
        for (let attempt = 1; ; attempt += 1) {
          try {
            // A `signIn` step switches the session the REST of this setup acts as.
            jar = (await runSetup(unit, rt, jar)) ?? jar
            break
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (!message.includes('answered 429') || attempt === SETUP_ATTEMPTS) throw error
            printJournal(
              TAG,
              `setup ${scenario.id} step ${String(index)} rate-limited — retrying in ${String(RATE_LIMIT_WAIT_MS / 1000)} s`
            )
            await Bun.sleep(RATE_LIMIT_WAIT_MS)
          }
        }
      }
      printJournal(TAG, `setup ${scenario.id} ran`)
    }
    // What a scenario cannot write (ids, not emails): membership and bans.
    const admin = sessions.get('admin')
    if (isUnavailable(admin)) throw new Error(`runtime state: ${admin.unavailable}`)
    const context = await browser.newContext(admin === undefined ? {} : { storageState: admin })
    try {
      const applied = await applyParityRuntime(context.request, host.baseUrl)
      printJournal(
        TAG,
        `runtime state: ${String(applied.memberships)} group set(s), ${String(applied.bans)} ban(s)`
      )
    } finally {
      await context.close()
    }
    return [...setups.map((s) => s.id), 'parity-runtime.json']
  } finally {
    await browser.close()
  }
}

/** The `requests N / 429s M` line a capture prints last. */
const trafficLine = (stdout: string): string | undefined =>
  stdout
    .split('\n')
    .reverse()
    .find((line) => /^requests \d+ \/ 429s \d+/.test(line.trim()))
    ?.trim()

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T

/** Write one file of the run's local record (`writeFormatted` leaves a gitignored path as it is). */
const formatted = (file: string, text: string) =>
  Effect.tryPromise({ try: () => writeFormatted(file, text), catch: fail })

/** What the steps of a run collect as they go. */
interface RunLog {
  readonly traffic: Record<string, string>
  readonly failures: FailedCapture[]
  gateFailures: number
}

/**
 * Run planned commands in order. A gate's non-zero exit is a verdict, counted.
 * A capture's non-zero exit with pairs in its `--failures-out` is those pairs
 * failing: recorded with their reasons, and the run goes on. A capture that
 * fails WITHOUT naming a pair (a sign-in, a boot, a crash) stops the run.
 */
const runCommands = (commands: readonly PlannedCommand[], dataset: string, log: RunLog) =>
  Effect.gen(function* () {
    for (const command of commands) {
      if (command.failuresOut !== undefined) rmSync(command.failuresOut, { force: true })
      printJournal(TAG, `${command.step} (${dataset}): ${command.argv.slice(2).join(' ')}`)
      const result = yield* spawn(command.argv, {
        cwd: REPO_ROOT,
        throwOnError: false,
        timeout: STEP_TIMEOUT_MS,
      })
      process.stdout.write(result.stdout)
      process.stderr.write(result.stderr)
      const line = trafficLine(result.stdout)
      if (line !== undefined) log.traffic[`${command.step} (${dataset})`] = line
      if (result.exitCode === 0) continue
      if (command.gate) {
        log.gateFailures += 1
        continue
      }
      const named =
        command.failuresOut !== undefined && existsSync(command.failuresOut)
          ? parseFailures(readJson<readonly string[]>(command.failuresOut), command.step, dataset)
          : []
      if (named.length === 0)
        return yield* new RunError({
          message: `${command.step} (${dataset}) exited ${String(result.exitCode)} naming no failed pair — the run stops here`,
        })
      for (const failure of named)
        printJournal(
          TAG,
          `${failure.slug} (${failure.scheme}) failed in ${failure.step}: ${failure.reason}`
        )
      log.failures.push(...named)
    }
  })

/** Boot the host on one dataset, set it up, and run that dataset's live side. */
const liveSide = (
  args: ParityArgs,
  profile: HostProfile,
  input: { readonly group: DatasetGroup; readonly scratch: string; readonly runDir: string },
  log: RunLog
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { group, scratch, runDir } = input
      const host = yield* bootParityHost(args, profile, group.dataset)
      const setups =
        group.dataset === 'seeded'
          ? yield* Effect.tryPromise({
              try: () => runHostSetups(profile, host, args.clock),
              catch: (cause) => new RunError({ message: `setup: ${String(cause)}` }),
            })
          : []
      writeEnvFile(scratchPaths(scratch, group.dataset).envFile, profile, host, group.dataset)
      printJournal(
        TAG,
        `${group.dataset} host on ${host.baseUrl}; setups ${setups.join(', ') || 'none'}`
      )
      yield* runCommands(
        planLiveCommands({ args, baseUrl: host.baseUrl, scratch, runDir, group }),
        group.dataset,
        log
      )
      return { dataset: group.dataset, slugs: group.slugs, setups } satisfies DatasetRun
    })
  )

/** Boot the host the way a corpus run does, on one dataset. */
const bootParityHost = (args: ParityArgs, profile: HostProfile, dataset: string) =>
  Effect.gen(function* () {
    return yield* bootHost(profile, dataset === 'empty' ? 'empty' : 'seeded', {
      clock: args.clock,
      seedDay: args.clock.slice(0, 10),
      keepData: args.keepData,
      // L2/L3 exist only with SMTP configured; Mailpit's port, so a running
      // Mailpit receives what the capture never sends. The assistant needs a
      // provider: the E2E AI mock, as `capture:behaviour --ai mock`.
      serviceEnv: {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        ...(args.aiMock ? yield* acquireAiMock : {}),
      },
    })
  })

/** The sign-in env file of one dataset: one seeded account per role, or the bootstrap admin. */
const writeEnvFile = (path: string, profile: HostProfile, host: BootedHost, dataset: string) =>
  writeFileSync(
    path,
    renderEnvFile(
      dataset === 'empty'
        ? { admin: host.admin.email, password: host.admin.password }
        : {
            admin: profile.seededAdmin,
            member: profile.roles.member,
            viewer: profile.viewerEmail,
            password: host.seedPassword,
          }
    )
  )

/** `--serve`: one boot, set up, held open for a hand-driven look. */
const serve = (args: ParityArgs, profile: HostProfile, scratch: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const dataset = datasetOf(args)
      const host = yield* bootParityHost(args, profile, dataset)
      const setups =
        dataset === 'seeded'
          ? yield* Effect.tryPromise({
              try: () => runHostSetups(profile, host, args.clock),
              catch: (cause) => new RunError({ message: `setup: ${String(cause)}` }),
            })
          : []
      const { envFile } = scratchPaths(scratch, dataset)
      writeEnvFile(envFile, profile, host, dataset)
      printJournal(TAG, `parity host on ${host.baseUrl}; setups ${setups.join(', ') || 'none'}`)
      printJournal(TAG, `sign-in env file ${envFile}`)
      printJournal(TAG, 'serving until ^C')
      return yield* Effect.never
    })
  )

const program = (args: ParityArgs) =>
  Effect.gen(function* () {
    const profile = profileOf(readHostFacts(PARITY, true))
    const scratch = args.scratch ?? mkdtempSync(join(tmpdir(), 'sovrium-parity-console-'))
    mkdirSync(scratch, { recursive: true })
    if (args.serve) return yield* serve(args, profile, scratch)
    const map = readJson<Parameters<typeof boardFolderProblems>[0]>(args.map)
    const groups = datasetGroupsOf(map, args)
    const problems = boardFolderProblems(
      map,
      yield* Effect.try({ try: () => readBoardFolder(args.boards), catch: fail }),
      groups.flatMap((g) => g.slugs)
    )
    if (problems.length > 0)
      return yield* new RunError({
        message: `${args.map} and ${args.boards} disagree:\n  ${problems.join('\n  ')}`,
      })
    const runDir = join(CONSOLE_PARITY, args.date)
    mkdirSync(runDir, { recursive: true })
    writeFileSync(join(scratch, 'exemptions.json'), '{}\n')
    printJournal(
      TAG,
      `datasets ${groups.map((g) => `${g.dataset} (${String(g.slugs.length)})`).join(', ')}`
    )
    const log: RunLog = { traffic: {}, failures: [], gateFailures: 0 }
    const board = planBoardCommands({
      args,
      scratch,
      runDir,
      slugs: groups.flatMap((g) => g.slugs),
    })
    yield* runCommands(board.before, 'boards', log)
    const runs: DatasetRun[] = []
    for (const group of groups)
      runs.push(yield* liveSide(args, profile, { group, scratch, runDir }, log))
    yield* runCommands(board.after, 'all', log)

    const scoresFile = join(runDir, 'scores.json')
    if (!existsSync(scoresFile)) return yield* new RunError({ message: `no ${scoresFile}` })
    const structure = mergeStructures(
      groups.flatMap((g) => {
        const path = scratchPaths(scratch, g.dataset).structure
        return existsSync(path)
          ? [{ dataset: g.dataset, report: readJson<Record<string, unknown>>(path) }]
          : []
      })
    )
    const structureFile = join(runDir, 'structure.json')
    // The record is local: its folder is gitignored, so `format:check` never reads it
    // and `bun fmt` hands the text back unchanged.
    if (structure !== undefined)
      yield* formatted(structureFile, `${JSON.stringify(structure, null, 2)}\n`)
    // The record names its datasets and its failed pairs beside the scores.
    const scores = readJson<Record<string, unknown>>(scoresFile)
    yield* formatted(
      scoresFile,
      `${JSON.stringify({ ...scores, datasets: runs.map((r) => r.dataset), failedToCapture: log.failures }, null, 2)}\n`
    )
    const verdicts = verdictsOf(
      scores as unknown as Parameters<typeof verdictsOf>[0],
      structure as Parameters<typeof verdictsOf>[1],
      {
        failures: log.failures,
        datasetOf: Object.fromEntries(groups.flatMap((g) => g.slugs.map((s) => [s, g.dataset]))),
      }
    )
    for (const verdict of verdicts) console.log(gateLine(verdict))
    const readme = join(runDir, 'README.md')
    if (!existsSync(readme))
      yield* formatted(
        readme,
        renderRunReadme({
          date: args.date,
          clock: args.clock,
          verdicts,
          traffic: log.traffic,
          liveOnly: liveOnlyPairsOf(map),
          only: args.only,
          runs,
          failures: log.failures,
        })
      )
    const failedPairs = new Set(log.failures.map((f) => `${f.slug} (${f.scheme})`)).size
    printJournal(
      TAG,
      `${runDir}: ${String(verdicts.filter((v) => v.closed).length)}/${String(verdicts.length)} closed` +
        `, ${String(failedPairs)} failed to capture`
    )
    return log.gateFailures === 0 && log.failures.length === 0 ? 0 : 1
  })

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(PARITY_HELP)
  } else {
    const controller = new AbortController()
    process.once('SIGINT', () => controller.abort())
    process.once('SIGTERM', () => controller.abort())
    const exit = await Effect.runPromiseExit(
      Effect.suspend(() => program(parseParityArgs(argv))).pipe(Effect.provide(CommandServiceLive)),
      { signal: controller.signal }
    )
    if (Exit.isSuccess(exit)) process.exitCode = exit.value
    else {
      printStderr(
        controller.signal.aborted
          ? 'Interrupted — the parity host was stopped.'
          : `Error: ${String(exit.cause)}`
      )
      process.exitCode = controller.signal.aborted ? 130 : 1
    }
  }
}
