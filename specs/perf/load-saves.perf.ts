/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { percentile, recordStatuses, sleep } from './_load-answers'
import {
  SAVE_PATH,
  callAs,
  clocks,
  countStoredSaves,
  measuredWindow,
  pageThenSort,
  recordBurstSessions,
  recordKinds,
  saveBody,
  saveVerdict,
  seatAndWarm,
} from './_load-people'
import { loadShape, type LoadContext } from './_load-run'

/**
 * Load shape `load-saves`: the `load-people` burst with saves inside it, the
 * measurement that reopens the save reserve (DEC-1782 A1, point 5). Report-only.
 *
 * **What happens.** The burst of `load-people` (200 distinct people on
 * PostgreSQL, 50 on SQLite, arriving within one second, each loading the
 * projects page then sorting its grid), and one person in four, as they
 * arrive, saves: a new request (`POST /api/tables/requests/records`), signed in
 * as themselves. 50 saves in the 200-person burst; 13 in SQLite's 50.
 *
 * **What is read.** Every save's answer and its time from sent to answered
 * (the `201` is sent once the row is committed: sent to stored); the rows the
 * window stored, counted in the database after it (`saves-stored`); the
 * burst's own rows, as `load-people` records them.
 *
 * **The verdict line** (`save-verdict-*`, and printed), on A1's two conditions:
 * the reserve reopens if any save is not stored or is answered anything but
 * `201`, or if the saves' p95 exceeds the same run's first-content p95 (a save
 * must never be the slowest thing a person does).
 */

const PEOPLE: Readonly<Record<LoadContext['dialect'], number>> = { sqlite: 50, postgres: 200 }
const SCALES: readonly number[] = [100_000]
/** One person in four saves. */
const SAVE_EVERY = 4

const burstWithSaves = async (context: LoadContext): Promise<void> => {
  const { record, scale } = context
  const people = PEOPLE[context.dialect]
  const scenario = `saves-${people}-people`
  const persons = await seatAndWarm(context, scenario, people)
  if (persons === undefined) return
  record(scenario, 'people', people)
  const gap = 1000 / people
  const { sessions, saves } = await measuredWindow(
    context,
    scenario,
    async () => {
      const saving: Promise<Awaited<ReturnType<typeof callAs>>>[] = []
      const sessions = await Promise.all(
        persons.map(async (person, index) => {
          await sleep(Math.round(index * gap))
          if (index % SAVE_EVERY === 0) {
            saving.push(callAs(person, SAVE_PATH, { method: 'POST', json: saveBody(index, scale) }))
          }
          return pageThenSort(person, index)
        })
      )
      return { sessions, saves: await Promise.all(saving) }
    },
    (done) =>
      done.saves.length +
      done.sessions.reduce((sum, s) => sum + 1 + (s.interaction === null ? 0 : 1), 0)
  )
  recordBurstSessions(context, scenario, sessions)
  recordStatuses(record, scenario, saves, 'save-')
  recordKinds(record, scenario, 'save-', saves)
  const saveClocks = clocks(saves.map((s) => s.ms))
  record(scenario, 'saves-sent', saves.length)
  record(scenario, 'save-p50', percentile(saveClocks, 50), 'ms')
  record(scenario, 'save-p95', percentile(saveClocks, 95), 'ms')
  record(scenario, 'save-max', percentile(saveClocks, 100), 'ms')
  const stored = await countStoredSaves(context)
  record(scenario, 'saves-stored', stored)
  const verdict = saveVerdict({
    sent: saves.length,
    created: saves.filter((s) => s.status === 201).length,
    stored,
    saveP95: percentile(saveClocks, 95),
    firstContentP95: percentile(clocks(sessions.map((s) => s.page.firstContent)), 95),
  })
  record(scenario, 'save-verdict-all-stored-and-201', verdict.allStoredAnd201 ? 1 : 0)
  record(
    scenario,
    'save-verdict-p95-within-first-content-p95',
    verdict.p95WithinFirstContent ? 1 : 0
  )
  record(scenario, 'save-verdict-reserve-reopens', verdict.reopens ? 1 : 0)
  console.log(`perf ${scenario}: ${verdict.line}`)
}

loadShape(
  'load-saves',
  {},
  async (context) => {
    await context.fixtures.createAuthenticatedAdmin()
    await burstWithSaves(context)
  },
  { scales: SCALES }
)
