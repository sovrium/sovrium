/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--organization <id>] [--json]`
 *
 * Runs an automation, or one top-level step of it, on the host, on data the
 * developer chooses, and records the run under the trigger name `test`. It is
 * the road to re-run a step on pinned or earlier-run data without a console
 * write and without an HTTP route: whoever can run the binary beside the
 * database can run this. The rules are the `testAutomationRun` use-case's.
 * `--as <email>` makes the test a run that account started by hand; it is a
 * host command's flag, and no HTTP route takes an identity to act as.
 * `--organization <id>` names the customer organisation a test of an input file
 * works in.
 *
 * The database is brought forward first, as `sovrium reindex` does, then the
 * run executes on the same services a server would give it. Every import that
 * reaches the database is dynamic, as in the other database-capable verbs.
 */

import { Effect } from 'effect'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { CliExit, fromAsyncValue, withFlags, type CliStop } from '@/cli/runtime/run-command'
import { parseTestInput } from '@/domain/models/app/automations/automation-test-service'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { applyDatabaseMigrations, discoverConfigFile, refuse, requireApp } from './app-prelude'
import { printHeldOutcome, runHeldCommand, type HeldVerb } from './automations-held'
import { asNotifyingCommand } from './seed/writing-command'
import type {
  AutomationTestResult,
  TestDataSource,
} from '@/application/use-cases/automations/test-automation-run'
import type { App } from '@/domain/models/app'

const USAGE = [
  'Usage: sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--organization <id>] [--json]',
  '       sovrium automations held <automation> [config] [--release | --discard] [--run <id>] [--json]',
].join('\n')

/** The flags `sovrium automations test` reads. */
export const automationsFlags = defineFlags({
  step: flag.value('--step'),
  fromRun: flag.value('--from-run'),
  input: flag.path('--input'),
  as: flag.value('--as'),
  organization: flag.value('--organization'),
  json: flag.switch('--json'),
  release: flag.switch('--release'),
  discard: flag.switch('--discard'),
  run: flag.value('--run'),
})

/** The statuses a test run ends on without failing: completed, partly, or paused. */
const SUCCEEDED: ReadonlySet<string> = new Set([
  'completed',
  'completed-with-errors',
  'skipped',
  'waiting-approval',
  'waiting-delay',
])

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** The data the test runs on, from exactly one of the two flags. */
const dataSourceOf = async (flags: {
  readonly fromRun: string | undefined
  readonly input: string | undefined
}): Promise<TestDataSource> => {
  if ((flags.fromRun === undefined) === (flags.input === undefined)) {
    return refuse(
      'Error: Pass exactly one of --from-run <run id> and --input <file>: the data the test runs on.'
    )
  }
  if (flags.fromRun !== undefined) return { kind: 'run', runId: flags.fromRun }
  const path = flags.input ?? ''
  const raw = await Bun.file(path)
    .json()
    .catch((error: unknown) =>
      refuse(`Error: The input file ${path} could not be read as JSON: ${describeError(error)}`)
    )
  const input = parseTestInput(raw)
  if ('error' in input)
    return refuse(`Error: The input file ${path} is not usable: ${input.error}.`)
  return { kind: 'input', ...input }
}

/**
 * The config, read and validated, over a database brought up to it, with its
 * connections registered as a start registers them, so a connection-bound step
 * runs on a database no server has started on.
 */
const preparedApp = async (givenConfigFile: string | undefined): Promise<App> => {
  const configFile = givenConfigFile ?? (await discoverConfigFile())
  const { app, authoredTableIds } = await requireApp(configFile)
  await applyDatabaseMigrations(app, { authoredTableIds }).catch((error: unknown) =>
    refuse(`Error: The database could not be prepared: ${describeError(error)}`)
  )
  const { registerConfigConnections } =
    await import('@/infrastructure/server/connection-registration')
  await registerConfigConnections(app)
  return app
}

/** What the test printed about each step, and its outcome. */
interface TestReport {
  readonly result: AutomationTestResult
  readonly steps: readonly { readonly name: string; readonly status: string }[]
}

/** Run the test on the services a server would give it; a refusal stops the command. */
const runTest = async (input: {
  readonly app: App
  readonly automation: string
  readonly step: string | undefined
  readonly source: TestDataSource
  readonly as: string | undefined
  readonly organization: string | undefined
}): Promise<TestReport> => {
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { runOnDomain, servicesOfNobody } = await import('@/infrastructure/server/request-services')
  const { testAutomationRun } =
    await import('@/application/use-cases/automations/test-automation-run')
  const runtime = createDomainRuntime(input.app)
  try {
    const context = servicesOfNobody(await runtime.context(), input.app)
    // A test run writes what its steps write: a server on the same database is
    // told, before this runtime and its connections are let go.
    const outcome = await asNotifyingCommand(() =>
      runOnDomain(context, Effect.result(testAutomationRun(input)))
    )
    if (outcome._tag === 'Failure') {
      const { failure } = outcome
      return refuse(
        failure._tag === 'AutomationTestRefused'
          ? `Error: ${failure.message} Nothing was run.`
          : `Error: The run history could not be read: ${describeError(failure.cause)}`
      )
    }
    return { result: outcome.success, steps: outcome.success.steps }
  } finally {
    await runtime.dispose()
  }
}

/** The report as a person reads it: one line per step, then the run. */
const printReport = (report: TestReport): void => {
  const width = Math.max(0, ...report.steps.map((step) => step.name.length))
  report.steps.forEach((step) => printLine(`  ${step.name.padEnd(width)}  ${step.status}`))
  printLine(`Test run ${report.result.runId}: ${report.result.status}`)
  if (report.result.error !== undefined) printLine(`Error: ${report.result.error}`)
}

/** `held`: list, release or discard the runs flood protection held. */
const handleHeld = (input: {
  readonly automation: string
  readonly configFile: string | undefined
  readonly flags: {
    readonly release: boolean
    readonly discard: boolean
    readonly run: string | undefined
    readonly json: boolean
  }
}): Effect.Effect<never, CliStop> =>
  Effect.gen(function* () {
    const { flags } = input
    if (flags.release && flags.discard) {
      return yield* new CliExit({
        code: 2,
        stderr: 'Error: Pass --release or --discard, not both.',
      })
    }
    const verb: HeldVerb = flags.release ? 'release' : flags.discard ? 'discard' : 'list'
    const app = yield* fromAsyncValue(() => preparedApp(input.configFile))
    const outcome = yield* fromAsyncValue(() =>
      runHeldCommand({ app, automation: input.automation, verb, runId: flags.run })
    )
    yield* Effect.sync(() => printHeldOutcome(input.automation, outcome, flags.json))
    return yield* new CliExit({ code: 0 })
  })

/** Handle `sovrium automations <verb>`. The exit is explicit: a database client may outlive the run. */
export const handleAutomationsCommand = withFlags(
  automationsFlags,
  (args): Effect.Effect<void, CliStop> =>
    Effect.gen(function* () {
      const [verb, automation, configFile] = args.positionalArgs ?? []
      if ((verb !== 'test' && verb !== 'held') || automation === undefined || automation === '') {
        return yield* new CliExit({ code: 2, stderr: USAGE })
      }
      const { flags } = args
      if (verb === 'held') return yield* handleHeld({ automation, configFile, flags })
      const source = yield* fromAsyncValue(() => dataSourceOf(flags))
      const app = yield* fromAsyncValue(() => preparedApp(configFile))
      const report = yield* fromAsyncValue(() =>
        runTest({
          app,
          automation,
          step: flags.step,
          source,
          as: flags.as,
          organization: flags.organization,
        })
      )
      yield* Effect.sync(() =>
        flags.json
          ? printLine(
              JSON.stringify({
                runId: report.result.runId,
                automation,
                step: flags.step ?? null,
                status: report.result.status,
                output: report.result.output ?? null,
                error: report.result.error ?? null,
              })
            )
          : printReport(report)
      )
      if (!SUCCEEDED.has(report.result.status)) {
        printStderr(`The test run ended ${report.result.status}.`)
        return yield* new CliExit({ code: 1 })
      }
      return yield* new CliExit({ code: 0 })
    })
)
