/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium automations held <automation> [config] [--release | --discard] [--run <id>] [--json]`
 *
 * Lists the runs flood protection held, oldest first; `--release` runs them in
 * that order, each once, as the run would have run (its automation's `runAs`
 * account, otherwise the system; never the shell's user); `--discard` cancels
 * them and clears the trigger data they kept. `--run <id>` takes that run
 * only. It reads the install's database as `automations test` does: the shell
 * is the operator's power, and there is no HTTP route for it.
 */

import { Effect } from 'effect'
import { printLine } from '@/infrastructure/logging/cli-output'
import { refuse } from './app-prelude'
import { asNotifyingCommand } from './seed/writing-command'
import type { HeldRunsTarget } from '@/application/use-cases/automations/held-runs'
import type { App } from '@/domain/models/app'

/** What the command was asked to do. */
export type HeldVerb = 'list' | 'release' | 'discard'

/** The shell, as the audit trail names it. */
const SHELL_ACTOR = { id: null, type: 'system', role: 'operator' } as const

/** What the command did: the runs it listed, released or discarded. */
interface HeldOutcome {
  readonly verb: HeldVerb
  readonly runs: readonly { readonly id: string; readonly heldAt: string }[]
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Run the command on the services a server would give it; a refusal stops it. */
export const runHeldCommand = async (input: {
  readonly app: App
  readonly automation: string
  readonly verb: HeldVerb
  readonly runId: string | undefined
}): Promise<HeldOutcome> => {
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { runOnDomain, servicesOfNobody } = await import('@/infrastructure/server/request-services')
  const held = await import('@/application/use-cases/automations/held-runs')
  const runtime = createDomainRuntime(input.app)
  const target: HeldRunsTarget = {
    app: input.app,
    automationName: input.automation,
    ...(input.runId === undefined ? {} : { runId: input.runId }),
  }
  try {
    const context = servicesOfNobody(await runtime.context(), input.app)
    const listed = await runOnDomain(context, Effect.result(held.listHeldRuns(target)))
    if (listed._tag === 'Failure') return refuse(`Error: ${describeError(listed.failure)}`)
    const heldAt = new Map(listed.success.map((row) => [row.id, row.createdAt.toISOString()]))
    if (input.verb === 'list') {
      return {
        verb: 'list',
        runs: listed.success.map((row) => ({ id: row.id, heldAt: row.createdAt.toISOString() })),
      }
    }
    const program =
      input.verb === 'release'
        ? held.releaseHeldRuns(target, SHELL_ACTOR)
        : held.discardHeldRuns(target, SHELL_ACTOR)
    // A released run writes what its steps write: a server on the same database is told.
    const done = await asNotifyingCommand(() => runOnDomain(context, Effect.result(program)))
    if (done._tag === 'Failure') return refuse(`Error: ${describeError(done.failure)}`)
    return {
      verb: input.verb,
      runs: done.success.map((id) => ({ id, heldAt: heldAt.get(id) ?? '' })),
    }
  } finally {
    await runtime.dispose()
  }
}

const PAST: Readonly<Record<HeldVerb, string>> = {
  list: 'Held',
  release: 'Released',
  discard: 'Discarded',
}

/** The outcome as a person reads it, or as one JSON line. */
export const printHeldOutcome = (automation: string, outcome: HeldOutcome, json: boolean): void => {
  if (json) {
    printLine(JSON.stringify({ automation, action: outcome.verb, runs: outcome.runs }))
    return
  }
  if (outcome.runs.length === 0) {
    printLine(`No held runs of ${automation}.`)
    return
  }
  outcome.runs.forEach((run) => printLine(`  ${run.id}  held ${run.heldAt}`))
  printLine(`${PAST[outcome.verb]} ${String(outcome.runs.length)} run(s) of ${automation}.`)
}
