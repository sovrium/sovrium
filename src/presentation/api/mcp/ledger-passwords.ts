/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The passwords the MCP call ledger keeps none of: those an automation called as
 * a tool opens accounts with. The call itself ran with the real values.
 *
 *  - On writing, a password reads `***` in the arguments, in the answer and in
 *    the error: the one the automation's configuration takes from the arguments,
 *    and each its run carried, which the dispatch hands back.
 *  - On reading, a row an earlier version kept whole reads the same way, by every
 *    configuration the app was started with. An automation that opened accounts
 *    with a password none of them follows, or that none declares, hides every
 *    argument but an email address said to be one.
 *  - A call to a tool the app does not have keeps the names of its arguments and
 *    none of their values: nothing says which of them was a secret. A row an
 *    earlier version kept says it is such a call by its error code, and reads so.
 */

import { Effect } from 'effect'
import { passwordSourcesOf } from '@/application/use-cases/automations/run/account-password-sources'
import {
  maskPasswords,
  passwordsOfRecordedRun,
  type HeldPasswords,
} from '@/application/use-cases/automations/run/account-passwords'
import {
  hidesNothing,
  maskAnswer,
  maskShown,
  maskStartingData,
  pastMask,
  saidMask,
  type RunMask,
} from '@/application/use-cases/automations/run/unsaid-run'
import { judgeOf } from '@/application/use-cases/automations/run-password-view'
import { throughCell } from '@/application/use-cases/mcp/internal-run-rows'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { coerceTimestampToMs } from '@/domain/kernel/time/time-series-bucketing'
import {
  buildAutomationToolName,
  buildTableToolName,
  TABLE_TOOL_OPERATIONS,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import { withheldLedgerEntry, withWriteOnlyValuesMasked } from './ledger-withholding'
import type { RunJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'
import type { InternalTableEntry } from '@/domain/models/app/tables/internal-tables'

/** The JSON-RPC code of a call to a tool this caller does not have (`toolNotFound`). */
const TOOL_NOT_FOUND = -32_601

/** The automation a tool of the app `appName` calls, `undefined` for any other tool. */
const automationNameOf = (appName: string, toolName: string): string | undefined => {
  const prefix = buildAutomationToolName(appName, '')
  return toolName.startsWith(prefix) ? toolName.slice(prefix.length) : undefined
}

/** The passwords the arguments of a call to `toolName` hold. */
const passwordsInArguments = (app: App, toolName: string, args: unknown): HeldPasswords => {
  const name = automationNameOf(app.name, toolName)
  return name === undefined
    ? new Set()
    : passwordsOfRecordedRun(passwordSourcesOf(app, name), {
        triggerData: { body: args },
        steps: [],
      })
}

/** How a call ended, as the ledger reads it. */
interface Outcome {
  readonly result: unknown
  readonly errorCode: number | undefined
}

/** One call as the ledger is about to keep it. */
interface LedgerCall<O> {
  readonly inputArgs: Record<string, unknown>
  readonly outcome: O
}

/** The arguments of a call by their names alone, each value `***` whatever its type. */
const namesAlone = (args: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.keys(args).map((name) => [name, '***']))

/** `call` with no password in it, nor any argument of a tool the app does not have. */
const withPasswordsMasked = <O extends Outcome>(
  app: App,
  toolName: string,
  call: LedgerCall<O>,
  /** Those the run it started carried, once it ended. */
  carried: Iterable<string>
): LedgerCall<O> => {
  const held = new Set([...passwordsInArguments(app, toolName, call.inputArgs), ...carried])
  const masked = maskPasswords(call, held)
  if (call.outcome.errorCode !== TOOL_NOT_FOUND) return masked
  return { ...masked, inputArgs: namesAlone(call.inputArgs) }
}

/** What the ledger keeps of a call: `withholdAnswer` for an admin or internal read. */
export const ledgerEntryOf = <O extends Outcome>(
  call: {
    readonly app: App
    readonly toolName: string
    readonly args: Record<string, unknown>
    readonly withholdAnswer?: boolean
  },
  outcome: O,
  carried: Iterable<string>
): LedgerCall<O> =>
  call.withholdAnswer === true
    ? withheldLedgerEntry(call.args, outcome)
    : withPasswordsMasked(
        call.app,
        call.toolName,
        withWriteOnlyValuesMasked(call.app, call.args, outcome),
        carried
      )

type LedgerRow = Readonly<Record<string, unknown>>

/** Whether this registry entry is the table of the tool calls. */
export const isLedgerTable = (entry: InternalTableEntry): boolean =>
  entry.schema === 'system' && entry.name === 'ai_tool_calls'

/** Whether `toolName` is an operation on a table of the app, whatever the table is called. */
const isTableTool = (app: App, toolName: string): boolean =>
  (app.tables ?? []).some(({ name }) =>
    TABLE_TOOL_OPERATIONS.some((each) => buildTableToolName(app.name, name, each) === toolName)
  )

/**
 * Whether a row is a call to a tool the app does not have. The code it was stored
 * with decides, never the name alone: a call that ran on a table or an automation
 * since removed has none, and a refused call to a table's own tool is not one.
 */
const isCallToNoTool = (app: App, toolName: string, errorCode: unknown): boolean =>
  errorCode === TOOL_NOT_FOUND && !isTableTool(app, toolName)

/** The stored arguments of such a call: `null` once cleared, their names otherwise. */
const argumentsOfNoTool = (sent: unknown): unknown =>
  isRecord(sent) ? namesAlone(sent) : sent === null || sent === undefined ? sent : '***'

/** What stands between the name an app had then and the automation's, in the name of its tool. */
const AUTOMATION_TOOL = buildAutomationToolName('', '')

/**
 * The automation whose tool a recorded call named, under any name the app was
 * started with. A call older than every configuration kept is read by the shape
 * of the name alone: nothing says what the app was called then.
 */
const automationCalled = (
  app: App,
  judge: RunJudge,
  toolName: string,
  calledAt: number | undefined
): string | undefined => {
  if (isTableTool(app, toolName)) return undefined
  const known = judge.appNames.flatMap((name) => automationNameOf(name, toolName) ?? [])
  if (known[0] !== undefined) return known[0]
  const isOlder =
    judge.since === undefined || calledAt === undefined || calledAt < judge.since.getTime()
  const at = toolName.indexOf(AUTOMATION_TOOL)
  return isOlder && at > 0 && !toolName.slice(0, at).endsWith('_system')
    ? toolName.slice(at + AUTOMATION_TOOL.length)
    : undefined
}

/** What the row of a call to the tool of `automationName`, sent `args`, hides. */
const maskOfLedgerRow = (
  judge: RunJudge,
  automationName: string,
  args: unknown,
  calledAt: number | undefined
): RunMask => {
  const triggerData = { body: args }
  const sources = judge.sourcesOf(automationName)
  const passwords = passwordsOfRecordedRun(sources, { triggerData, steps: [] })
  // A row does not tell whether its call said which argument was the password.
  const past = judge.pastRunsOf(automationName, calledAt)
  return past.concerned
    ? pastMask({ passwords, triggerData, steps: [] }, past)
    : saidMask(passwords)
}

/** The answer of a call, hidden whole when a script or an agent of its run may have made a password up. */
const shownAnswer = (output: unknown, mask: RunMask): unknown => {
  const { answers } = mask
  return answers !== undefined && (answers.unknown || answers.answering.size > 0)
    ? maskAnswer(output, mask)
    : maskShown(output, mask)
}

/** A row of the ledger without the passwords of the automation its tool called, if it called one. */
const automationRowAsRead = (
  app: App,
  judge: RunJudge,
  toolName: string,
  row: LedgerRow
): LedgerRow => {
  const { input, output, error_message: error, created_at: at } = row
  const time = at === undefined || at === null ? Number.NaN : coerceTimestampToMs(at as Date)
  const calledAt = Number.isNaN(time) ? undefined : time
  const automationName = automationCalled(app, judge, toolName, calledAt)
  if (automationName === undefined) return row
  const args = typeof input === 'string' ? parseJsonText(input) : input
  const mask = maskOfLedgerRow(judge, automationName, args, calledAt)
  if (hidesNothing(mask)) return row
  return {
    ...row,
    input: throughCell(input, (sent) => maskStartingData({ body: sent }, mask).body),
    ...('output' in row ? { output: throughCell(output, (it) => shownAnswer(it, mask)) } : {}),
    ...('error_message' in row
      ? { error_message: throughCell(error, (it) => maskShown(it, mask)) }
      : {}),
  }
}

/**
 * A row of the ledger as anybody reads it: a password an earlier version kept reads
 * `***`, and every argument but an address when nothing follows the password. A
 * call to a tool the app does not have shows the names of its arguments alone.
 */
export const ledgerRowAsRead = (app: App, judge: RunJudge, row: LedgerRow): LedgerRow => {
  const { tool_name: toolName, error_code: errorCode } = row
  if (typeof toolName !== 'string') return row
  return isCallToNoTool(app, toolName, errorCode)
    ? { ...row, input: throughCell(row['input'], argumentsOfNoTool) }
    : automationRowAsRead(app, judge, toolName, row)
}

/** The rows of the ledger as anybody reads them: {@link ledgerRowAsRead}. */
export const ledgerRowsAsRead = (app: App, rows: readonly LedgerRow[]) =>
  Effect.map(judgeOf(app), (judge) => rows.map((row) => ledgerRowAsRead(app, judge, row)))
