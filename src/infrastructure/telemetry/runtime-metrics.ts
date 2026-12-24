/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The server's own health, as metric instruments beside the ones `metrics.ts`
 * declares, in the same process-wide registry:
 *
 * | Instrument | Kind | Unit | Source |
 * | --- | --- | --- | --- |
 * | `process.memory.rss` | gauge | bytes | `process.memoryUsage().rss` |
 * | `runtime.heap.size` | gauge | bytes | the heap kept after the last collection |
 * | `runtime.heap.capacity` | gauge | bytes | the heap the runtime has reserved |
 * | `process.cpu.time{state}` | counter | seconds | `process.cpuUsage()`, `user` and `system` |
 * | `runtime.gc.cpu_time` | counter | seconds | Linux only: the collector threads in `/proc/self/task` |
 * | `runtime.eventloop.delay{quantile}` | gauge | seconds | the event-loop delay sampler |
 * | `db.statement.abandoned` | gauge | statements | still running after their request was abandoned |
 * | `db.statement.timeouts` | counter | statements | stopped for time since the process started |
 * | `db.sqlite.readers.active` | gauge | readers | SQLite only: reads running on a reader of the pool now |
 * | `db.sqlite.readers.limit` | gauge | readers | SQLite only: how many reads may run at once |
 * | `db.sqlite.readers.set_aside` | gauge | readers | SQLite only: readers finishing a read nobody waits for |
 * | `db.sqlite.readers.waiting` | gauge | reads | SQLite only: reads waiting for a reader to free |
 * | `db.pool.waiting` | gauge | statements | PostgreSQL only: statements sent to the request pool beyond its connections, a floor |
 * | `http.admission.active` | gauge | requests | at work now (`request-admission-queue.ts`) |
 * | `http.admission.queued{class}` | gauge | requests | waiting their turn now, by class |
 * | `http.admission.refused{class}` | counter | requests | answered busy since the server started, by class |
 * | `http.admission.refused_early{class}` | counter | requests | of those, answered before their wait ran out |
 *
 * Nothing here samples on its own: {@link recordRuntimeFigures} is run by the
 * exposition before each scrape and by the sampler for the OTLP push
 * (`metrics-exposition-live.ts`). The readings are cheap on purpose: one
 * `process.memoryUsage()` (never `heapStats()`, which walks the whole heap),
 * one `process.cpuUsage()`, and on Linux a few `stat` files.
 *
 * The CPU counters hold the process's cumulative seconds: each recording adds
 * what the process spent since the counter's last value, so they only grow.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { platform } from 'node:os'
import { Effect, Metric } from 'effect'
import { postgresPoolWaiting, sqliteReaderFigures } from '@/infrastructure/database/drizzle/db-bun'
import { statementFigures } from '@/infrastructure/database/sql/statement-abandonment'
import { ADMISSION_CLASSES } from '@/infrastructure/server/admission-classes'
import type { AdmissionFigures } from '@/infrastructure/server/request-admission-queue'

/** The event-loop delay quantiles, `1` the longest delay of the window. */
export const DELAY_QUANTILES = ['0.5', '0.9', '0.99', '1'] as const

/** One reading of the event-loop delay: seconds per quantile. */
export type DelayQuantiles = Readonly<Record<(typeof DELAY_QUANTILES)[number], number>>

const processMemoryRss = Metric.gauge('process.memory.rss', {
  description: 'Resident memory of the server process, in bytes: what a memory limit counts.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const runtimeHeapSize = Metric.gauge('runtime.heap.size', {
  description: 'JavaScript heap kept after the last garbage collection, in bytes.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const runtimeHeapCapacity = Metric.gauge('runtime.heap.capacity', {
  description: 'JavaScript heap the runtime has reserved, in bytes.',
}).pipe(Metric.withAttributes({ unit: 'By' }))

const processCpuTime = Metric.counter('process.cpu.time', {
  description: 'CPU time the server process has used, in seconds, by state (user, system).',
}).pipe(Metric.withAttributes({ unit: 's' }))

const runtimeGcCpuTime = Metric.counter('runtime.gc.cpu_time', {
  description: 'CPU time the garbage collector threads have used, in seconds (Linux only).',
}).pipe(Metric.withAttributes({ unit: 's' }))

const runtimeEventLoopDelay = Metric.gauge('runtime.eventloop.delay', {
  description:
    'How late the server got back to waiting work over the last minute, in seconds, by quantile; quantile 1 is the longest delay.',
}).pipe(Metric.withAttributes({ unit: 's' }))

const dbStatementAbandoned = Metric.gauge('db.statement.abandoned', {
  description:
    'Database statements still running although their request was abandoned (its reader left, or its deadline passed).',
}).pipe(Metric.withAttributes({ unit: '{statement}' }))

const dbStatementTimeouts = Metric.counter('db.statement.timeouts', {
  description:
    'Database statements of a request stopped for time: by the statement timeout, or at the request deadline.',
}).pipe(Metric.withAttributes({ unit: '{statement}' }))

const dbSqliteReadersActive = Metric.gauge('db.sqlite.readers.active', {
  description:
    'Reads running now on a SQLite reader, each a read-only connection beside the server.',
}).pipe(Metric.withAttributes({ unit: '{reader}' }))

const dbSqliteReadersLimit = Metric.gauge('db.sqlite.readers.limit', {
  description: 'How many reads may run at once on SQLite readers (DATABASE_SQLITE_READERS).',
}).pipe(Metric.withAttributes({ unit: '{reader}' }))

const dbSqliteReadersSetAside = Metric.gauge('db.sqlite.readers.set_aside', {
  description:
    'SQLite readers set aside, finishing a read nobody waits for; at the limit, new reads are answered busy.',
}).pipe(Metric.withAttributes({ unit: '{reader}' }))

const dbSqliteReadersWaiting = Metric.gauge('db.sqlite.readers.waiting', {
  description:
    'Reads waiting for a SQLite reader to free, below the admission line: above zero, requests at work outnumber the readers.',
}).pipe(Metric.withAttributes({ unit: '{read}' }))

const dbPoolWaiting = Metric.gauge('db.pool.waiting', {
  description:
    'Statements sent to the request pool beyond its connections (PostgreSQL only); a floor, exact once every connection is busy: above zero, more statements are in flight than the pool runs at once.',
}).pipe(Metric.withAttributes({ unit: '{statement}' }))

/** The database's gauges: the SQLite readers', or the PostgreSQL request pool's. */
const readerUpdates = (): Effect.Effect<void>[] => {
  const readers = sqliteReaderFigures()
  const poolWaiting = postgresPoolWaiting()
  if (poolWaiting !== undefined) return [Metric.update(dbPoolWaiting, poolWaiting)]
  return readers === undefined
    ? []
    : [
        Metric.update(dbSqliteReadersActive, readers.active),
        Metric.update(dbSqliteReadersLimit, readers.limit),
        Metric.update(dbSqliteReadersSetAside, readers.setAside),
        Metric.update(dbSqliteReadersWaiting, readers.waiting),
      ]
}

const httpAdmissionActive = Metric.gauge('http.admission.active', {
  description: 'Requests the instance is working on now, past its admission.',
}).pipe(Metric.withAttributes({ unit: '{request}' }))

const httpAdmissionQueued = Metric.gauge('http.admission.queued', {
  description: 'Requests waiting their turn now, by admission class.',
}).pipe(Metric.withAttributes({ unit: '{request}' }))

const httpAdmissionRefused = Metric.counter('http.admission.refused', {
  description:
    'Requests answered busy (503 with Retry-After) since the server started, by admission class.',
}).pipe(Metric.withAttributes({ unit: '{request}' }))

const httpAdmissionRefusedEarly = Metric.counter('http.admission.refused_early', {
  description:
    'Requests answered busy before their wait ran out, because the line could not reach them in time, by admission class; also counted in http.admission.refused.',
}).pipe(Metric.withAttributes({ unit: '{request}' }))

/** Clock ticks per second of `/proc/<pid>/task/<tid>/stat` (`USER_HZ`, 100 on every Linux build). */
const LINUX_CLOCK_TICKS_PER_SECOND = 100

/** The user and system ticks (fields 14 and 15) of one `stat` line, after the `(comm)` field. */
const ticksOfStat = (stat: string): number => {
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return Number(fields[11] ?? 0) + Number(fields[12] ?? 0)
}

/** Whether a thread name is one of the runtime's garbage-collector threads (`Heap Helper Thread`, `JSC Heap Collector`). */
const isCollectorThread = (comm: string): boolean => /heap/i.test(comm)

/**
 * The CPU seconds the garbage collector threads used, read from
 * `/proc/self/task`; `undefined` off Linux or when the directory cannot be
 * read, so the series is left out rather than reported as zero.
 */
const gcCpuSeconds = (): number | undefined => {
  if (platform() !== 'linux') return undefined
  try {
    const ticks = readdirSync('/proc/self/task')
      .map((tid) => {
        try {
          const comm = readFileSync(`/proc/self/task/${tid}/comm`, 'utf8').trim()
          return isCollectorThread(comm)
            ? ticksOfStat(readFileSync(`/proc/self/task/${tid}/stat`, 'utf8'))
            : 0
        } catch {
          // A thread that ended between the listing and the read used nothing we can still count.
          return 0
        }
      })
      .reduce((sum, value) => sum + value, 0)
    return ticks / LINUX_CLOCK_TICKS_PER_SECOND
  } catch {
    return undefined
  }
}

/** Add to a cumulative counter what `total` holds beyond its current value. */
const advanceTo = (counter: Metric.Counter<number>, total: number): Effect.Effect<void> =>
  Effect.flatMap(Metric.value(counter), (state) =>
    total > state.count ? Metric.update(counter, total - state.count) : Effect.void
  )

/** The admission gauges and counters of one reading, by class; nothing when no server admits. */
const admissionUpdates = (admission: AdmissionFigures | undefined): Effect.Effect<void>[] =>
  admission === undefined
    ? []
    : [
        Metric.update(httpAdmissionActive, admission.active),
        ...ADMISSION_CLASSES.flatMap((place) => [
          Metric.update(
            httpAdmissionQueued.pipe(Metric.withAttributes({ class: place })),
            admission.queued[place]
          ),
          advanceTo(
            httpAdmissionRefused.pipe(Metric.withAttributes({ class: place })),
            admission.refused[place]
          ),
          advanceTo(
            httpAdmissionRefusedEarly.pipe(Metric.withAttributes({ class: place })),
            admission.refusedEarly[place]
          ),
        ]),
      ]

/**
 * Record the server's memory, heap, CPU and garbage-collector figures, the
 * event-loop delay the sampler holds, its abandoned and timed-out
 * statements, and its admission (`admission`, when the server admits).
 * Writes the process-wide registry synchronously; the collector's time is
 * read before the process's, so it never reads above it.
 */
export const recordRuntimeFigures = (
  delay: DelayQuantiles,
  admission?: AdmissionFigures
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const gc = gcCpuSeconds()
    const cpu = process.cpuUsage()
    const memory = process.memoryUsage()
    const user = processCpuTime.pipe(Metric.withAttributes({ state: 'user' }))
    const system = processCpuTime.pipe(Metric.withAttributes({ state: 'system' }))
    const statements = statementFigures()
    return Effect.all(
      [
        Metric.update(dbStatementAbandoned, statements.abandonedRunning),
        advanceTo(dbStatementTimeouts, statements.timeouts),
        ...readerUpdates(),
        ...admissionUpdates(admission),
        Metric.update(processMemoryRss, memory.rss),
        Metric.update(runtimeHeapSize, memory.heapUsed),
        Metric.update(runtimeHeapCapacity, Math.max(memory.heapTotal, memory.heapUsed)),
        advanceTo(user, cpu.user / 1_000_000),
        advanceTo(system, cpu.system / 1_000_000),
        gc === undefined ? Effect.void : advanceTo(runtimeGcCpuTime, gc),
        ...DELAY_QUANTILES.map((quantile) =>
          Metric.update(
            runtimeEventLoopDelay.pipe(Metric.withAttributes({ quantile })),
            delay[quantile]
          )
        ),
      ],
      { discard: true }
    )
  })
