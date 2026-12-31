/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sleep } from './_load-answers'
import { measuredWindow, pageThenSort, recordBurstSessions, seatAndWarm } from './_load-people'
import { loadShape, type LoadContext } from './_load-run'

/**
 * Load shape `load-people`: scenario S5, people at once (ADR-073 D9). It is the
 * scenario that judges the crowd figure (DEC-1791: arrivals in the same second,
 * 200 on PostgreSQL, 50 on SQLite, everyone within N s, N set by this shape),
 * on the workspace at 100,000 rows. Report-only, like every load shape.
 *
 * **What a person does.** Each session arrives within one second of the first
 * (spread evenly), loads the projects page (`GET /projects`, the document the
 * server draws whole and sends in parts), then makes one interaction: it sorts
 * the page's grid on one of its columns, the read the grid sends for it
 * (`GET /api/tables/projects/records?limit=50&sort=<field>:<direction>`). The
 * sessions spread over the grid's 14 columns and both directions, so 28
 * questions are asked, each by several people, as a room of people sorting one
 * grid would.
 *
 * **Who the people are** (`_load-people.ts`): distinct accounts of one role by default
 * (`distinct-people: 200`), made before the window; `--same-account` runs every session
 * as the one admin (`distinct-people: 1`).
 *
 * **Counts, held to nothing but read against the promise:** answers by status
 * and by kind (busy at the admission line, busy from the idle guard, `429`),
 * page and interaction apart; `503`s with and without `Retry-After`; the
 * peaks of the admission line and the database waits; the busy answers by
 * class, early and at the deadline apart; the database time split into
 * execution and waiting (`_load-window.ts`). **Clocks, reported:** first content
 * (the document's first body bytes), ready (the whole document) and the
 * interaction's answer, at p50 and p95 over the sessions.
 *
 * **What a session is not.** An HTTP client, not a browser: it reads the
 * document and the interaction's answer, and loads no script, no stylesheet
 * and no page connection.
 */

const S5_PEOPLE: Readonly<Record<LoadContext['dialect'], number>> = { sqlite: 50, postgres: 200 }
const S5_SCALES: readonly number[] = [100_000]

/** S5: `people` sessions arriving within one second, each loading the page then sorting. */
const peopleAtOnce = async (context: LoadContext): Promise<void> => {
  const people = S5_PEOPLE[context.dialect]
  const scenario = `s5-${people}-people`
  const persons = await seatAndWarm(context, scenario, people)
  if (persons === undefined) return
  context.record(scenario, 'people', people)
  const gap = 1000 / people
  const sessions = await measuredWindow(
    context,
    scenario,
    () =>
      Promise.all(
        persons.map(async (person, index) => {
          await sleep(Math.round(index * gap))
          return pageThenSort(person, index)
        })
      ),
    (done) => done.reduce((sum, s) => sum + 1 + (s.interaction === null ? 0 : 1), 0)
  )
  recordBurstSessions(context, scenario, sessions)
}

loadShape(
  'load-people',
  {},
  async (context) => {
    await context.fixtures.createAuthenticatedAdmin()
    await peopleAtOnce(context)
  },
  { scales: S5_SCALES }
)
