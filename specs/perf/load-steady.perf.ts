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
  filterPath,
  measuredWindow,
  openPage,
  recordKinds,
  recordPath,
  saveBody,
  seatAndWarm,
  sortPath,
  type CallAnswer,
  type PageAnswer,
  type Person,
} from './_load-people'
import { loadShape, type LoadContext } from './_load-run'
import { between, seededRandom } from './shapes/seed'

/**
 * Load shape `load-steady`: a working day's load, the second measurement
 * DEC-1782 F proposes. Report-only.
 *
 * **What happens.** 200 distinct people on PostgreSQL (50 on SQLite) arrive
 * over ten minutes (`SOVRIUM_PERF_STEADY_ARRIVAL_S`, 600), at times drawn
 * from a fixed seed. Each works for a while: opens the projects page, then,
 * with 5 to 15 seconds of thought between steps, sorts the grid, filters it,
 * opens a record, sorts again, saves now and then (one person in three, a new
 * request), and opens the page again. About a minute each, so some twenty
 * people are at work at any moment, against the burst's 200 in one second.
 *
 * **What is read**, over the whole window: first content and ready of every
 * page load, every interaction (sort, filter, record), every save, at p50 and
 * p95; answers by status and kind; the window's server rows (`_load-window.ts`).
 */

const PEOPLE: Readonly<Record<LoadContext['dialect'], number>> = { sqlite: 50, postgres: 200 }
const SCALES: readonly number[] = [100_000]
const ARRIVAL_ENV = 'SOVRIUM_PERF_STEADY_ARRIVAL_S'
const DEFAULT_ARRIVAL_S = 600
/** One person in three saves once. */
const SAVE_ONE_IN = 3

const arrivalSeconds = (): number => {
  const value = Number((process.env[ARRIVAL_ENV] ?? '').trim())
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_ARRIVAL_S
}

interface Day {
  readonly pages: readonly PageAnswer[]
  readonly interactions: readonly CallAnswer[]
  readonly saves: readonly CallAnswer[]
}

/** One person's working stretch, from their arrival. */
const workingStretch = async (
  person: Person,
  index: number,
  plan: { readonly arriveMs: number; readonly thinks: readonly number[]; readonly scale: number }
): Promise<Day> => {
  const pages: PageAnswer[] = []
  const interactions: CallAnswer[] = []
  const saves: CallAnswer[] = []
  const think = async (step: number) => sleep(plan.thinks[step] ?? 5000)
  await sleep(plan.arriveMs)
  pages.push(await openPage(person))
  await think(0)
  interactions.push(await callAs(person, sortPath(index)))
  await think(1)
  interactions.push(await callAs(person, filterPath(index)))
  await think(2)
  interactions.push(await callAs(person, recordPath(1 + ((index * 7919) % plan.scale))))
  await think(3)
  interactions.push(await callAs(person, sortPath(index + 13)))
  if (index % SAVE_ONE_IN === 0) {
    await think(4)
    saves.push(
      await callAs(person, SAVE_PATH, { method: 'POST', json: saveBody(index, plan.scale) })
    )
  }
  await think(5)
  pages.push(await openPage(person))
  return { pages, interactions, saves }
}

const steadyDay = async (context: LoadContext): Promise<void> => {
  const { record, scale } = context
  const people = PEOPLE[context.dialect]
  const arrival = arrivalSeconds()
  const scenario = `steady-${people}-people`
  const persons = await seatAndWarm(context, scenario, people)
  if (persons === undefined) return
  record(scenario, 'people', people)
  record(scenario, 'arrival-window-s', arrival)
  const random = seededRandom(20_261_211)
  const plans = persons.map(() => ({
    arriveMs: Math.round(random() * arrival * 1000),
    thinks: Array.from({ length: 6 }, () => between(random, 5000, 15_000)),
    scale,
  }))
  const started = performance.now()
  const days = await measuredWindow(
    context,
    scenario,
    () => Promise.all(persons.map((person, index) => workingStretch(person, index, plans[index]!))),
    (done) =>
      done.reduce((sum, d) => sum + d.pages.length + d.interactions.length + d.saves.length, 0)
  )
  record(scenario, 'window-ms', Math.round(performance.now() - started), 'ms')
  const pages = days.flatMap((d) => d.pages)
  const interactions = days.flatMap((d) => d.interactions)
  const saves = days.flatMap((d) => d.saves)
  for (const [prefix, answers] of [
    ['page-', pages],
    ['interaction-', interactions],
    ['save-', saves],
  ] as const) {
    recordStatuses(record, scenario, answers, prefix)
    recordKinds(record, scenario, prefix, answers)
  }
  record(scenario, 'page-without-grid', pages.filter((p) => p.status === 200 && !p.drawn).length)
  for (const [name, values] of [
    ['first-content', clocks(pages.map((p) => p.firstContent))],
    ['ready', clocks(pages.map((p) => p.ready))],
    ['interaction', clocks(interactions.map((i) => i.ms))],
    ['save', clocks(saves.map((s) => s.ms))],
  ] as const) {
    record(scenario, `${name}-count`, values.length)
    record(scenario, `${name}-p50`, percentile(values, 50), 'ms')
    record(scenario, `${name}-p95`, percentile(values, 95), 'ms')
    record(scenario, `${name}-max`, percentile(values, 100), 'ms')
  }
  record(scenario, 'saves-stored', await countStoredSaves(context))
}

loadShape(
  'load-steady',
  {},
  async (context) => {
    await context.fixtures.createAuthenticatedAdmin()
    await steadyDay(context)
  },
  { scales: SCALES }
)
