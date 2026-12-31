/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every place that writes the end of a run, its pause or its cancelling, and
 * what makes the row keep nothing of an organisation whose erasure has begun. A
 * place that is new, or that is written once more, fails here until it says so:
 * the write asks it itself, the runs it closed are asked about after, or the row
 * can hold nothing the erasure has not already found.
 */

import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'

const SRC = new URL('../../../../', import.meta.url).pathname

/** The write asks whose data the run holds, in its own statement. */
const ASKS = { how: 'asks in its own write', shows: /forgetsErasedOverlay\(/ }
/** The runs it answers are asked about once their writes are undone or kept. */
const AFTER = {
  how: 'asked about after',
  shows: /\bforgetErasedReads\(\s*app,|\bsettleInterrupted\(app, closed\)/,
}
/** The run paused with its index written: the erasure finds a paused run, and empties it. */
const PAUSED = { how: 'was paused: the erasure finds it by the index its pause wrote' }
/** Nothing ran: the row holds what queued it, an event of the app itself. */
const NEVER_RAN = { how: 'never ran, and was queued by an event of no organisation' }
/** Back to work, or not begun: it writes its own end later. */
const GOES_ON = { how: 'not an end: the run writes its own later' }

interface Place {
  readonly how: string
  readonly shows?: RegExp
}

const ENDS =
  /\.(finaliseRun|create(?=\(\{\s+automationId)|cancelWaitingRun|failOrphanedRuns|failLapsedRuns|closeOwnRunsAtStop|timeOutStuckRuns|claimSoleSlot)\(|\b(?:runs|repo|runRepo|AutomationRunRepository\))\s*\.(updateStatus)\(/g

/** Each place in the order it is written, `file method`, one entry a call. */
const PLACES: Readonly<Record<string, readonly Place[]>> = {
  'action-handlers/browser/confirm.ts finaliseRun': [PAUSED],
  'run/run-persistence.ts create': [ASKS],
  'run/run-row-start.ts create': [GOES_ON],
  'run/flood-admission.ts create': [ASKS],
  'browser-confirmation-resume.ts finaliseRun': [ASKS, PAUSED],
  'browser-confirmation-resume.ts updateStatus': [GOES_ON],
  'reap-interrupted-runs.ts closeOwnRunsAtStop': [AFTER],
  'reap-interrupted-runs.ts failLapsedRuns': [AFTER],
  'reap-interrupted-runs.ts failOrphanedRuns': [AFTER],
  'resolve-automation-approval.ts updateStatus': [PAUSED],
  'resume-approval.ts finaliseRun': [ASKS],
  'resume-approval.ts updateStatus': [GOES_ON],
  'resume-delayed-runs.ts finaliseRun': [ASKS],
  'run/closed-organization.ts finaliseRun': [
    { how: 'the row of a closed organisation itself, which goes with it' },
  ],
  'run/flood-admission.ts updateStatus': [NEVER_RAN],
  'run/run-cancellation.ts cancelWaitingRun': [PAUSED],
  'run/run-cancellation.ts updateStatus': [AFTER],
  'run/run-persistence.ts finaliseRun': [ASKS],
  'run/run-row-start.ts updateStatus': [GOES_ON],
  'run/sole-slot-admission.ts claimSoleSlot': [
    { how: 'answers the runs it closed to `run/admission.ts`, which settles them (below)' },
  ],
  'sweep-form-openings.ts finaliseRun': [NEVER_RAN],
  'sweep-stuck-runs.ts timeOutStuckRuns': [AFTER],
  'trigger-config-applied.ts finaliseRun': [NEVER_RAN],
  'trigger-form-submission.ts updateStatus': [
    { how: 'the status of a form submission, not of a run' },
  ],
}

/** The parenthesised text opening at `open`, strings and comments taken as they stand. */
const callAt = (text: string, open: number): string => {
  let depth = 0
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === '(') depth += 1
    if (text[at] === ')') depth -= 1
    if (depth === 0) return text.slice(open, at + 1)
  }
  return text.slice(open)
}

interface Call {
  readonly method: string
  readonly call: string
  readonly file: string
}

const callsIn = (text: string): readonly Call[] =>
  [...text.matchAll(ENDS)].map((found) => ({
    method: (found[1] ?? found[2])!,
    call: callAt(text, found.index + found[0].length - 1),
    file: text,
  }))

const sources = async (under: string) => {
  const files = await Array.fromAsync(new Glob('**/*.ts').scan({ cwd: SRC + under }))
  return Promise.all(
    files
      .filter((file) => !file.endsWith('.test.ts'))
      .toSorted()
      .map(async (file) => ({ file, text: await Bun.file(`${SRC}${under}/${file}`).text() }))
  )
}

const USE_CASES = 'application/use-cases/automations'

const found = async () => {
  const calls = (await sources(USE_CASES)).flatMap(({ file, text }) =>
    callsIn(text).map((call) => ({ ...call, place: `${file} ${call.method}` }))
  )
  return Map.groupBy(calls, ({ place }) => place)
}

/** A statement writing the status of a run, in what is left of the file from its table's name. */
const WRITES_STATUS =
  /\.(?:update|insert)\((?:automationRuns|runs)\)\s*\.(?:set|values)\(\{(?:(?!\n\s*\}\)|\}\)\n)[\s\S])*?\bstatus:|\.set\(finalisedColumns\(|UPDATE \$\{(?:runs|dialect\.sql\.systemTableRef\('automation_runs'\))\} SET status/g

/** The statements of the database that write it, by file: how many, and who answers for each. */
const STATEMENTS: Readonly<Record<string, { readonly count: number; readonly how: string }>> = {
  'database/account-purge-held-runs.ts': { count: 1, how: 'empties the held run it cancels' },
  'database/account-purge-record-locks.ts': { count: 1, how: PAUSED.how },
  'database/account-purge-run-scrub.ts': { count: 1, how: 'empties the paused run it cancels' },
  'database/automation-run-park.ts': { count: 2, how: `${GOES_ON.how}; or ${PAUSED.how}` },
  'database/automation-run-sole-slot.ts': { count: 1, how: GOES_ON.how },
  'database/automation-run-sweeps.ts': { count: 2, how: 'the sweeps of the port, above' },
  'database/repositories/automations/automation-held-run-repository-live.ts': {
    count: 2,
    how: `${GOES_ON.how}; or was held, its index written with its row`,
  },
  'database/repositories/automations/automation-run-repository-live.ts': {
    count: 3,
    how: 'the methods of the port, above',
  },
  'database/repositories/automations/config-apply-repository-live.ts': {
    count: 2,
    how: GOES_ON.how,
  },
  'database/repositories/automations/read-model-failure-repository-live.ts': {
    count: 1,
    how: 'no automation: the read of a page that failed, filed under its reader’s organisation',
  },
  'database/repositories/forms/form-opening-repository-live.ts': { count: 2, how: GOES_ON.how },
  'database/seed-reset-record-locks.ts': { count: 1, how: PAUSED.how },
  'database/table-retention.ts': { count: 1, how: PAUSED.how },
}

describe('the places that end, pause or cancel a run', () => {
  test('are these, and no other', async () => {
    const counted = [...(await found())].map(([place, calls]) => [place, calls.length])
    expect(Object.fromEntries(counted.toSorted())).toEqual(
      Object.fromEntries(Object.entries(PLACES).map(([place, each]) => [place, each.length]))
    )
  })

  test('are nowhere outside the automations', async () => {
    const elsewhere = [...(await sources('application')), ...(await sources('presentation'))]
      .filter(({ file }) => !file.startsWith('use-cases/automations/'))
      .filter(({ text }) => callsIn(text).some(({ method }) => method !== 'updateStatus'))
    expect(elsewhere.map(({ file }) => file)).toEqual([])
  })

  test('show the answer they give', async () => {
    const calls = await found()
    const silent = Object.entries(PLACES).flatMap(([place, each]) =>
      each.flatMap(({ shows, how }, at) => {
        const one = calls.get(place)?.[at]
        // A write shows it in its own arguments; what is asked after, in its file.
        const where = how === ASKS.how ? one?.call : one?.file
        return shows === undefined || (where !== undefined && shows.test(where)) ? [] : [place]
      })
    )
    expect(silent).toEqual([])
  })

  test('a claimed slot hands the runs it closed to those who ask', async () => {
    const admission = await Bun.file(`${SRC}${USE_CASES}/run/admission.ts`).text()
    expect(admission).toContain('settleReplacedRuns(run.app, taken.replaced)')
  })

  test('are written by these statements of the database, and no other', async () => {
    const counted = (await sources('infrastructure')).flatMap(({ file, text }) => {
      const count = [...text.matchAll(WRITES_STATUS)].length
      return count === 0 ? [] : [[file, count] as const]
    })
    expect(Object.fromEntries(counted)).toEqual(
      Object.fromEntries(Object.entries(STATEMENTS).map(([file, { count }]) => [file, count]))
    )
  })

  test('a call that asks nothing would be told', () => {
    const [call] = callsIn("runs.finaliseRun({ id, status: 'cancelled', ...more(a, b) })")
    expect(call?.call).toBe("({ id, status: 'cancelled', ...more(a, b) })")
    expect(ASKS.shows.test(call!.call)).toBe(false)
  })
})
