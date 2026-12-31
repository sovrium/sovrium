/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of the places that write or send what a step was given or answered:
 * the run's rows, the requests that wait for a person, the MCP call ledger, the
 * answers given to whoever started a run, the notices, the server log.
 *
 * A secret is masked where a value is written or sent, never reader by reader.
 * Each place below says which side it is on:
 *
 *  - `masked`: the function that hides the secrets, in the file `at` (the file
 *    itself when absent). The census checks it is still called there.
 *  - `clear`: it carries the real value, and why.
 *  - `bare`: it carries no such value, and what it does carry.
 *
 * The clear side is a waiting run's cursor, a waiting call, the data that started
 * a run that has not completed, and what the app's author told a step to send. A
 * file that starts writing or sending such a value fails here until it is listed.
 *
 * What it does not see: a value a step hands to the outside because its author
 * wrote so (an email, a request, a record, a counter), which is the step's work;
 * and the log lines that name only things, which each carry a cause whose bound
 * values the logger itself removes (`format-runtime-error.ts`).
 */

import { join } from 'node:path'
import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'

/** What a place does with the value: hides it, carries it whole, or never has it. */
type Side =
  | { readonly masked: string; readonly at?: string }
  | { readonly clear: string }
  | { readonly bare: string }

type Places = Readonly<Record<string, Side>>

const AGENTS = 'application/use-cases/agents'
const RUNS = 'application/use-cases/automations'
const DB = 'infrastructure/database'

/** The recorded step: every one is made there, and an ending run masks them once more. */
const RECORDED: Side = { masked: 'withoutPasswords', at: `${RUNS}/run/run-persistence.ts` }
const RESUMES: Side = { clear: 'the waiting run it takes back: its cursor holds the real values' }
const FIXED_WORDS: Side = { bare: 'a status, and a sentence of the engine’s own' }
const IDS: Side = { bare: 'ids, names, statuses and dates' }
const AS_HANDED: Side = { bare: 'stores what the use-case hands it, masked there' }
const PASSES: Side = { clear: 'the run’s memory: hands the value to the steps that follow' }
/** The error of a run that just ended is told once, as its page shows it, to every road at once. */
const RUN_ERROR: Side = { masked: 'toldRunOf', at: `${RUNS}/run-automation.ts` }
/** An error told once the run is over reads as the run's own page shows it: one rule for all. */
const TOLD_ERROR: Side = { masked: 'shownRunError' }

/** Who writes a run, a step, a request that waits for a person, or a ledger row. */
const WRITES: Places = {
  [`${AGENTS}/agent-tool-call.ts`]: { bare: 'the action, its table and the record’s id' },
  [`${AGENTS}/approval.ts`]: { clear: 'the call that waits: approving it runs it as it was made' },
  [`${AGENTS}/held-call-sweep.ts`]: { masked: 'closedPayload' },
  [`${RUNS}/action-handlers/approval.ts`]: { masked: 'messageAsRead' },
  [`${RUNS}/action-handlers/browser/agent-park.ts`]: { masked: 'messageAsRead' },
  [`${RUNS}/action-handlers/browser/confirm.ts`]: { masked: 'messageAsRead' },
  [`${RUNS}/action-handlers/digest.ts`]: { clear: 'what the author’s step collects for later' },
  [`${RUNS}/browser-confirmation-resume.ts`]: FIXED_WORDS,
  [`${RUNS}/resume-approval.ts`]: { bare: 'the approver’s own answer' },
  [`${RUNS}/resume-delayed-runs.ts`]: FIXED_WORDS,
  [`${RUNS}/run/closed-organization.ts`]: FIXED_WORDS,
  [`${RUNS}/run/earlier-rows.ts`]: { masked: 'maskPasswords' },
  [`${RUNS}/run/flood-admission.ts`]: {
    clear: 'the data of a run that has not started, what readers are not shown listed beside it',
  },
  [`${RUNS}/run/handed-values.ts`]: { masked: 'sealed' },
  [`${RUNS}/run/resume-segment.ts`]: RECORDED,
  [`${RUNS}/run/run-body-storage.ts`]: {
    clear: 'the data of a run that goes on, cleared where its history is not kept',
  },
  [`${RUNS}/run/run-cancellation.ts`]: FIXED_WORDS,
  [`${RUNS}/run/run-persistence.ts`]: RECORDED,
  [`${RUNS}/run/run-row-start.ts`]: {
    clear: 'the data of a run that has not completed, what readers are not shown listed beside it',
  },
  [`${RUNS}/sweep-form-openings.ts`]: FIXED_WORDS,
  [`${RUNS}/trigger-config-applied.ts`]: FIXED_WORDS,
  'application/use-cases/mcp/tool-call-ledger.ts': {
    masked: 'ledgerEntryOf',
    at: 'presentation/api/mcp/audit.ts',
  },
  'presentation/api/agents/approval-store-access.ts': IDS,
}

/** Who names the columns that hold them: the adapters, which decide nothing. */
const ROWS: Places = {
  [`${DB}/account-export-ai-reads.ts`]: {
    bare: 'the account export: which tool ran and how it ended, no input, output or error',
  },
  [`${DB}/agent-approval-rows.ts`]: AS_HANDED,
  [`${DB}/ai-tool-call-retention.ts`]: { bare: 'deletes rows' },
  [`${DB}/automation-run-erased-organizations.ts`]: {
    bare: 'the run just written, answered empty when its reads are erased',
  },
  [`${DB}/automation-run-park.ts`]: { clear: 'the cursor of a waiting run' },
  [`${DB}/automation-run-refs.ts`]: { bare: 'the records a run names' },
  [`${DB}/automation-run-row-values.ts`]: AS_HANDED,
  [`${DB}/automation-run-withhold.ts`]: { bare: 'empties the columns' },
  [`${DB}/legacy-run-scrub.ts`]: { bare: 'rewrites the rows of an earlier version without theirs' },
  [`${DB}/repositories/ai/ai-activity-log-repository-live.ts`]: {
    bare: 'the activity feed: who, which action, which table',
  },
  [`${DB}/repositories/ai/approval-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/admin-automations-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/automation-digest-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/automation-held-run-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/automation-run-by-id-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/automation-run-list-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/automation-run-repository-live.ts`]: AS_HANDED,
  [`${DB}/repositories/automations/config-apply-repository-live.ts`]: {
    bare: 'which configuration was applied',
  },
  [`${DB}/repositories/automations/read-model-failure-repository-live.ts`]: {
    bare: 'the failure of a read model, which is given no secret',
  },
  [`${DB}/repositories/automations/submission-runs-repository-live.ts`]: IDS,
  [`${DB}/repositories/forms/form-opening-repository-live.ts`]: { bare: 'which form opened' },
  [`${DB}/repositories/mcp/mcp-audit-repository-live.ts`]: AS_HANDED,
  [`${DB}/unasked-held-calls.ts`]: { bare: 'empties the call of a request it closes' },
}

const CLOSES: Side = { bare: 'closes or finds a run: a status, and a sentence of the engine’s own' }
const EMPTIES: Side = { bare: 'empties the columns, or finds whose to empty: no value leaves it' }

/** Who names the rows of a run, or of its steps, in SQL written by hand. */
const RAW_ROWS: Places = {
  [`${DB}/account-purge-automation-coverage.ts`]: { bare: 'the name of the table' },
  [`${DB}/account-purge-held-runs.ts`]: EMPTIES,
  [`${DB}/account-purge-inbound-emails.ts`]: {
    bare: 'the ids of the runs to delete, those that have not ended told by their status',
  },
  [`${DB}/account-purge-record-locks.ts`]: CLOSES,
  [`${DB}/account-purge-run-locks.ts`]: IDS,
  [`${DB}/account-purge-run-people.ts`]: EMPTIES,
  [`${DB}/account-purge-run-reach.ts`]: IDS,
  [`${DB}/account-purge-run-scrub.ts`]: EMPTIES,
  [`${DB}/account-purge-run-starter.ts`]: {
    bare: 'takes one account id out of the data that started a run, the rest left where it stands',
  },
  [`${DB}/account-purge-waiting-runs.ts`]: IDS,
  [`${DB}/automation-run-cut-organizations.ts`]: EMPTIES,
  [`${DB}/automation-run-erased-organizations.ts`]: EMPTIES,
  [`${DB}/automation-run-index-place.ts`]: IDS,
  [`${DB}/automation-run-lease.ts`]: IDS,
  [`${DB}/automation-run-participant-removal.ts`]: {
    clear: 'rewrites the row in place, less one address: what it holds goes back where it was',
  },
  [`${DB}/automation-run-people-index.ts`]: {
    bare: 'reads whom a trigger names, and keeps their account ids alone',
  },
  [`${DB}/automation-run-retention.ts`]: { bare: 'deletes rows' },
  [`${DB}/automation-run-write-organization.ts`]: IDS,
  [`${DB}/generators/approval-lock-triggers.ts`]: IDS,
  [`${DB}/legacy-run-scrub.ts`]: { bare: 'rewrites the rows of an earlier version without theirs' },
  [`${DB}/mail-led-runs-left.ts`]: {
    bare: 'reads which email started a run, to look for it in the ledger, and keeps the run’s id alone',
  },
  [`${DB}/mail-led-runs.ts`]: {
    bare: 'reads which email started a run and who sent it, keeps the run’s id alone, and deletes rows',
  },
  [`${DB}/organizations/organization-erasure-runs.ts`]: IDS,
  [`${DB}/organizations/organization-erasure-wait.ts`]: { bare: 'the name of the table' },
  [`${DB}/repositories/admin-search-fixed-sources.ts`]: {
    bare: 'the console search: the automation’s name and the run’s status',
  },
  [`${DB}/repositories/admin-search-repository-live.ts`]: IDS,
  [`${DB}/schema-migration/constants.ts`]: { bare: 'the name of the table' },
  [`${DB}/seed-reset-coverage.ts`]: { bare: 'the name of the table' },
  [`${DB}/seed-reset-record-locks.ts`]: CLOSES,
  [`${DB}/sqlite-to-postgres-table-map.ts`]: { clear: 'the move of a database, row for row' },
  [`${DB}/table-retention.ts`]: CLOSES,
  'presentation/api/mcp/internals.ts': { masked: 'answeredRunTables' },
}

/** Who reads them back. A row an earlier version wrote is masked here. */
const READS: Places = {
  'application/use-cases/admin/attention-blocks.ts': { bare: 'counts by automation' },
  'application/use-cases/admin/automations-overview.ts': { masked: 'maskedRunRow' },
  'application/use-cases/admin/automations-run-detail-read.ts': { masked: 'withPasswordsMasked' },
  'application/use-cases/admin/connection-usages.ts': TOLD_ERROR,
  'application/use-cases/admin/runs-error-search.ts': { masked: 'maskShown' },
  'application/use-cases/admin/weekly-digest-blocks.ts': TOLD_ERROR,
  [`${AGENTS}/held-call-sweep.ts`]: { masked: 'closedPayload' },
  [`${AGENTS}/kept-approvals.ts`]: { clear: 'the call that waits, back in the server’s memory' },
  [`${RUNS}/browser-confirmation-resume.ts`]: RESUMES,
  [`${RUNS}/held-burst-approval.ts`]: { clear: 'the runs it lets start' },
  [`${RUNS}/held-runs.ts`]: { clear: 'the runs it lets start' },
  [`${RUNS}/judged-run.ts`]: { bare: 'which records a run read, to judge its reader' },
  [`${RUNS}/notify-platform-failure.ts`]: RUN_ERROR,
  [`${RUNS}/replay-automation-run.ts`]: { clear: 'the data the replay starts from' },
  [`${RUNS}/request-message.ts`]: { masked: 'maskShown' },
  [`${RUNS}/resume-approval.ts`]: RESUMES,
  [`${RUNS}/resume-delayed-runs.ts`]: RESUMES,
  [`${RUNS}/resume-past-approval.ts`]: RESUMES,
  [`${RUNS}/run-history-reads.ts`]: { masked: 'withPasswordsMasked' },
  [`${RUNS}/run-links.ts`]: IDS,
  [`${RUNS}/run-password-view.ts`]: { masked: 'maskShown' },
  [`${RUNS}/run/earlier-rows.ts`]: { masked: 'maskPasswords' },
  [`${RUNS}/run/ending-run.ts`]: { masked: 'maskShown' },
  [`${RUNS}/run/resume-segment.ts`]: { masked: 'toGoOnFrom' },
  [`${RUNS}/run/told-run.ts`]: { masked: 'maskShown' },
  [`${RUNS}/send-failure-rollup.ts`]: TOLD_ERROR,
  [`${RUNS}/sweep-browser-artifacts.ts`]: { bare: 'the keys of the pictures it deletes' },
  [`${RUNS}/test-automation-run.ts`]: { masked: 'maskPasswords' },
  'application/use-cases/mcp/internal-run-rows.ts': { masked: 'maskShown' },
  'application/use-cases/mcp/tool-call-ledger.ts': {
    masked: 'ledgerRowsAsRead',
    at: 'presentation/api/mcp/audit.ts',
  },
  'cli/commands/automations-held.ts': IDS,
  'presentation/api/mcp/audit.ts': { masked: 'ledgerRowsAsRead' },
  'presentation/api/mcp/internals.ts': { masked: 'answeredRunTables' },
  'presentation/api/mcp/ledger-passwords.ts': { masked: 'maskShown' },
}

/** A request's message, read as the page of the run that raised it. */
const REQUEST: Side = { masked: 'requestsAsTheirRunsRead' }

/** Who shows a person, by a list, an email or a page, what an approval request asks. */
const REQUESTS: Places = {
  [`${RUNS}/action-handlers/approval.ts`]: { masked: 'emailedAtRaise' },
  [`${RUNS}/decide-approval-by-email.ts`]: REQUEST,
  [`${RUNS}/list-automation-approvals.ts`]: {
    masked: 'requestsAsTheirRunsRead',
    at: 'presentation/api/automations/approvals-handlers.ts',
  },
  [`${RUNS}/list-record-approvals.ts`]: REQUEST,
  [`${RUNS}/list-table-approvals.ts`]: REQUEST,
  [`${RUNS}/remind-automation-approvals.ts`]: REQUEST,
  [`${RUNS}/run/flood-admission.ts`]: { bare: 'the automation’s name and how many runs wait' },
  'presentation/api/tables/record-approvals-handler.ts': {
    masked: 'requestsAsTheirRunsRead',
    at: `${RUNS}/list-record-approvals.ts`,
  },
  'presentation/api/tables/table-approvals-handler.ts': {
    masked: 'requestsAsTheirRunsRead',
    at: `${RUNS}/list-table-approvals.ts`,
  },
}

/** Who says what a run hides: one function, which the runs that led to it are part of. */
const JUDGES: Places = {
  [`${RUNS}/request-message.ts`]: { masked: 'judgedByRow' },
  [`${RUNS}/run-password-view.ts`]: { masked: 'maskAmong' },
  [`${RUNS}/run/started-run.ts`]: { masked: 'maskOfRun' },
}

/** Who answers the person, the page, the caller or the AI client that started a run. */
const ANSWERS: Places = {
  [`${RUNS}/action-handlers/flow.ts`]: PASSES,
  [`${RUNS}/action-handlers/loop-tally.ts`]: PASSES,
  [`${RUNS}/action-handlers/loop.ts`]: PASSES,
  [`${RUNS}/action-handlers/nested-sequence.ts`]: PASSES,
  [`${RUNS}/action-handlers/path.ts`]: PASSES,
  [`${RUNS}/action-handlers/shared.ts`]: PASSES,
  [`${RUNS}/action-handlers/webhook.ts`]: PASSES,
  [`${RUNS}/run-person-address-mask.ts`]: { masked: 'maskPasswords' },
  [`${RUNS}/run/client-error.ts`]: PASSES,
  [`${RUNS}/run/run-result.ts`]: { masked: 'maskPasswords' },
  [`${RUNS}/run/step-outcome.ts`]: PASSES,
  [`${RUNS}/run/told-run.ts`]: { masked: 'maskShown' },
  [`${RUNS}/run/types.ts`]: PASSES,
  [`${RUNS}/run/unkept-runs.ts`]: { bare: 'whether the run answered at all' },
  [`${RUNS}/test-automation-run.ts`]: { masked: 'maskPasswords' },
  'presentation/api/automations/trigger-response-body.ts': { masked: 'lastOutputAsSeenBy' },
  'presentation/api/automations/webhook-sync-response.ts': {
    clear: 'the `webhook/response` step: its author wrote what the caller is told',
  },
  'presentation/api/mcp/automation-call.ts': { masked: 'lastOutputAsSeenBy' },
}

/** Who shows a call an agent makes, or one that waits for a person. */
const CALLS: Places = {
  [`${AGENTS}/approval.ts`]: { clear: 'the call that waits: approving it runs it as it was made' },
  [`${AGENTS}/held-call-closing.ts`]: { masked: 'maskHeldArguments' },
  [`${AGENTS}/held-call-sweep.ts`]: { masked: 'closedPayload' },
  [`${AGENTS}/kept-approvals.ts`]: {
    clear: 'the call that waits, put back as it was made when its decision could not be saved',
  },
  [`${RUNS}/run/secret-props.ts`]: { masked: 'maskProps' },
  'presentation/api/agents/approval-decision.ts': {
    clear: 'the call that waits, read to judge who may approve it',
  },
  'presentation/api/agents/approval-presenter.ts': { masked: 'maskHeldArguments' },
  'presentation/api/agents/chat-stream-events.ts': {
    clear: 'what the agent was answered, told to the person it works for; its arguments are masked',
  },
  'presentation/api/agents/chat-tool-preview.ts': { masked: 'maskHeldArguments' },
}

/** Who tells a failure: operators by email, and the `automation-failure` automations. */
const NOTICES: Places = {
  'application/use-cases/admin/weekly-digest-blocks.ts': TOLD_ERROR,
  [`${RUNS}/action-handlers/approval.ts`]: { masked: 'messageAsRead' },
  [`${RUNS}/notify-failure-streak.ts`]: RUN_ERROR,
  [`${RUNS}/notify-platform-failure.ts`]: RUN_ERROR,
  [`${RUNS}/run-automation.ts`]: RUN_ERROR,
  [`${RUNS}/run/flood-admission.ts`]: { bare: 'the automation’s name and how many runs wait' },
  [`${RUNS}/run/resume-segment.ts`]: { masked: 'toldRunOf' },
  [`${RUNS}/run/unrecorded-start-alert.ts`]: FIXED_WORDS,
  [`${RUNS}/send-failure-rollup.ts`]: TOLD_ERROR,
  [`${RUNS}/sweep-stuck-runs.ts`]: FIXED_WORDS,
}

/** Who reads the error a run holds as it ends, which no road may be handed as it is. */
const RAW_ERRORS: Places = {
  [`${RUNS}/run/action-loop.ts`]: PASSES,
  [`${RUNS}/run/client-error.ts`]: PASSES,
  [`${RUNS}/run/closed-organization.ts`]: PASSES,
  [`${RUNS}/run/confidential-run-storage.ts`]: { masked: 'withheldError' },
  [`${RUNS}/run/ending-run.ts`]: { masked: 'maskShown' },
  [`${RUNS}/run/resume-segment.ts`]: { masked: 'toldRunOf' },
  [`${RUNS}/run/run-result.ts`]: { masked: 'maskPasswords' },
  [`${RUNS}/run/settle-write-journal.ts`]: PASSES,
  [`${RUNS}/run/step-outcome.ts`]: PASSES,
}

/** Which log lines quote an error's text or a value. An author's own `console` line is hers. */
const LOGS: Places = {
  [`${AGENTS}/agent-tool-call-content.ts`]: { masked: 'maskPasswords' },
  [`${AGENTS}/member-allowance.ts`]: { bare: 'the names of errors' },
  [`${RUNS}/action-handlers/code.ts`]: { masked: 'hide' },
  [`${RUNS}/action-handlers/computer/computer-outcome.ts`]: { bare: 'a folder or file refused' },
  [`${RUNS}/action-handlers/long-lived-token-renewal.ts`]: { bare: 'the provider’s refusal' },
  [`${RUNS}/approval-email.ts`]: { bare: 'the mail server’s refusal' },
  'presentation/api/agents/agent-schedule-runner.ts': FIXED_WORDS,
  'presentation/api/agents/chat-agent-turn.ts': { bare: 'the model provider’s refusal' },
  'presentation/api/agents/chat-automation-flow.ts': {
    masked: 'maskPasswords',
    at: `${RUNS}/run/run-result.ts`,
  },
  'presentation/api/mcp/admin-reads.ts': {
    bare: 'why an answer, its secrets masked already, had the wrong shape',
  },
}

const SRC = join(import.meta.dir, '../../../..')

/** Where such a value may be named without being written or sent: types, tables, wiring, screens. */
const NOT_A_PLACE =
  /^(application\/ports|domain|docs|library|admin|presentation\/islands|infrastructure\/(layers|database\/drizzle))\/|\.(test|generated)\.tsx?$/

const codeOf = async (file: string): Promise<string> =>
  (await Bun.file(join(SRC, file)).text())
    .replaceAll(/^\s*\/\*[\s\S]*?\*\//gm, '')
    .replaceAll(/^\s*\/\/.*$/gm, '')

/** Every file under `src/` that could be a place, with its code. */
const sources = async (): Promise<ReadonlyMap<string, string>> => {
  const files = [...new Glob('**/*.{ts,tsx}').scanSync(SRC)].filter(
    (file) => !NOT_A_PLACE.test(file)
  )
  // A floor: a scan that lost the tree would find nothing to classify, and pass.
  expect(files.length).toBeGreaterThan(1000)
  return new Map(await Promise.all(files.map(async (file) => [file, await codeOf(file)] as const)))
}

const scanned = sources()

const naming = async (what: RegExp, within = /^/): Promise<readonly string[]> =>
  [...(await scanned)]
    .filter(([file, code]) => within.test(file) && what.test(code))
    .map(([file]) => file)
    .toSorted()

/** The text of the call that opens at `from`, its arguments included. */
const callAt = (code: string, from: number): string => {
  const steps = [...code.slice(from).matchAll(/[()]/g)]
  const depths = steps.reduce<readonly number[]>(
    (all, [sign]) => [...all, (all.at(-1) ?? 0) + (sign === '(' ? 1 : -1)],
    []
  )
  const end = steps[depths.indexOf(0)]?.index
  return code.slice(from, end === undefined ? undefined : from + end + 1)
}

/** The run's memory of why it ended, read off it. */
const RAW_ERROR = /\.(?:runError|engineError)\b/

const LOG_CALL = /\b(?:log(?:Error|Warning|WarningOnce|Info|Debug)|console\.\w+|Effect\.log\w*)\(/g

/** What a log line says beyond names and ids: an error's text, or a value a step held. */
const SAID =
  /\.(?:error|message|output|props|data|body|logs|clientError|content|runError|engineError)\b(?!\.length)|\b(?:detail|triggerData|resolvedProps|payload)\b/

const logging = async (): Promise<readonly string[]> =>
  [...(await scanned)]
    .filter(([file]) =>
      /^(application\/use-cases\/(automations|agents|mcp)|presentation\/api\/(automations|agents|mcp))\//.test(
        file
      )
    )
    .filter(([, code]) =>
      [...code.matchAll(LOG_CALL)].some(({ index }) => SAID.test(callAt(code, index)))
    )
    .map(([file]) => file)
    .toSorted()

const listed = (places: Places): readonly string[] => Object.keys(places).toSorted()

describe('the places that write or send what a step was given or answered', () => {
  test('a run, a step, a request or a ledger row is written by these', async () => {
    const writes =
      /\.(?:finaliseRun|replaceTriggerData|recordStepOutput|updateStep|cancelWaitingRun|insertPending|recordToolCall|insertApprovalRow|updateApprovalRow|replaceClosedAgentCall|recordAction|addItem)\(|\b(?:repo|repository|runs)\.create\(|\binsertApprovalRequest\(/
    const within = /^(application\/use-cases\/(automations|agents|mcp|ai|admin)|presentation)\//
    expect(await naming(writes, within)).toEqual(listed(WRITES))
  })

  test('the columns that hold them are named by these', async () => {
    const columns =
      /\b(?:triggerData|handedValues|resumeCursor|actionPayload|inputArgs|automationRunSteps|aiToolCalls|aiActivityLogs|automationDigestItems)\b/
    expect(await naming(columns, /^(infrastructure|cli)\//)).toEqual(listed(ROWS))
  })

  test('their rows are named by these in SQL written by hand, which names no column above', async () => {
    const rows =
      /systemTableRef\('automation_run(?:s|_steps)'\)|\bname: 'automation_run(?:s|_steps)'|\bsystem(?:_|\.|"\.")automation_run(?:s|_steps)\b/
    expect(await naming(rows)).toEqual(listed(RAW_ROWS))
  })

  test('they are read back by these', async () => {
    const reads =
      /\.(?:listAll|listByAutomationName|findStepsByRunIds?|findRunsByIds|listAdminRuns|findAdminRunById|findLastFailureError|lastFailures|listFinalFailures|findLatestRunPerStep|listHeldRuns|listToolCalls|findAgentApprovalRow|listAgentApprovalRows|listClosedAgentCalls)\(|\b(?:answered\w+(?:Rows|Tables)|ledgerRowsAsRead|shownRunError|judgedRuns|runMasksOf|runMaskOf|toGoOnFrom)\(|\bjudgeOf\(app\)/
    expect(await naming(reads, /^(application|presentation|cli)\//)).toEqual(listed(READS))
  })

  test('what an approval request asks is shown by these', async () => {
    const requests =
      /\.(?:listAutomationStepRequests|listRemindable|listRecordRequests|listTableRequests)\(|\bemailApprovalRequest\(|\b(?:asked|approval|request|row)\.message \?\?/
    expect(await naming(requests, /^(application|presentation|cli)\//)).toEqual(listed(REQUESTS))
  })

  test('and what a run hides, those that led to it included, is decided by these', async () => {
    const judges = /(?<!const )\b(?:maskOfRun|maskAmong|judgedByRow)\(/
    expect(await naming(judges, /^(application|presentation|cli)\//)).toEqual(listed(JUDGES))
  })

  test('whoever started a run is answered by these', async () => {
    const answers = /\b(?:lastOutput|responseOverride|carriedPasswords|asItsPageShows)\b/
    expect(await naming(answers)).toEqual(listed(ANSWERS))
  })

  test('a call an agent holds or makes is shown by these', async () => {
    const calls = /\b(?:actionPayload|maskHeldArguments|toolResultPayload)\b/
    expect(await naming(calls, /^(application|presentation)\//)).toEqual(listed(CALLS))
  })

  test('a failure is told by these', async () => {
    const notices =
      /\b(?:summariseRunError|dispatchPostRunFailureEffects|notifyPlatformFailure|unrecordedRunError|dispatchFailureHandlers|emailApprovalRequest)\(/
    expect(await naming(notices, /^(application|presentation)\//)).toEqual(listed(NOTICES))
  })

  test('the error a run holds as it ends is read by these', async () => {
    expect(await naming(RAW_ERROR, /^(application|presentation|cli)\//)).toEqual(listed(RAW_ERRORS))
  })

  test('and no road out of a run is handed it: each is told what the page of the run shows', async () => {
    const roads =
      /\b(?:notifyPlatformFailure|notifyFailureStreak|dispatchFailureHandlers|dispatchPostRunFailureEffects|deliverAutomationNotice|cascadeToFailureHandlers)\(/g
    const handed = [...(await scanned)].flatMap(([file, code]) =>
      [...code.matchAll(roads)].map(({ index }) => ({ file, call: callAt(code, index) }))
    )
    expect(handed.length).toBeGreaterThan(8)
    expect(
      handed.filter(({ call }) => /\b(?:runError|engineError)\b/.test(call)).map(({ file }) => file)
    ).toEqual([])
  })

  test('the server log quotes an error or a value in these', async () => {
    expect(await logging()).toEqual(listed(LOGS))
  })

  test('the code named as the mask is still where the census says', async () => {
    const all = [
      WRITES,
      ROWS,
      RAW_ROWS,
      READS,
      REQUESTS,
      JUDGES,
      ANSWERS,
      CALLS,
      NOTICES,
      RAW_ERRORS,
      LOGS,
    ]
    const masks = all.flatMap((places) =>
      Object.entries(places).flatMap(([file, side]) =>
        'masked' in side ? [{ by: side.masked, at: side.at ?? file }] : []
      )
    )
    expect(masks.length).toBeGreaterThan(20)
    const missing = await Promise.all(
      masks.map(async ({ by, at }) =>
        new RegExp(`\\b${by}\\b(?:<[^>]*>)?\\(`).test(await codeOf(at)) ? [] : [`${by} ${at}`]
      )
    )
    expect(missing.flat()).toEqual([])
  })
})
